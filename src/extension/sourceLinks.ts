import path from 'node:path';

export interface SourceLinkResolveInput {
  readonly filePath: string;
  readonly workspaceRoots: readonly string[];
  readonly logFileDir?: string;
}

export interface SourceLinkResolverDeps {
  readonly fileExists: (candidatePath: string) => Promise<boolean> | boolean;
  readonly findWorkspaceFiles: (
    globPattern: string,
    maxResults: number,
  ) => Promise<readonly string[]>;
}

const MAX_FIND_FILES_RESULTS = 25;
const GLOB_SPECIAL_CHARS_REGEX = /[*?[\]{}()!]/g;

/**
 * Strips optional `file://` URL prefix and normalizes slashes for consistent matching.
 */
export function normalizeSourceLinkPath(rawPath: string): string {
  let cleaned = rawPath.trim();
  if (cleaned.startsWith('file://')) {
    cleaned = cleaned.slice('file://'.length);
    if (cleaned.startsWith('/') && /^\/[A-Za-z]:[\\/]/.test(cleaned)) {
      cleaned = cleaned.slice(1);
    }
  }
  return cleaned;
}

function isAbsoluteAnyPlatform(filePath: string): boolean {
  return path.isAbsolute(filePath) || /^[A-Za-z]:[\\/]/.test(filePath) || filePath.startsWith('/');
}

function toPosixSegments(filePath: string): readonly string[] {
  return filePath
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.');
}

function escapeGlobLiteral(value: string): string {
  return value.replace(GLOB_SPECIAL_CHARS_REGEX, '\\$&');
}

/**
 * Computes how many trailing path segments match between a requested path and a candidate path.
 * Higher score means a tighter suffix match.
 */
export function scoreSuffixMatch(requestedPath: string, candidatePath: string): number {
  const reqSegments = toPosixSegments(requestedPath);
  const candSegments = toPosixSegments(candidatePath);

  if (reqSegments.length === 0 || candSegments.length === 0) {
    return 0;
  }

  let exactMatches = 0;
  let ciMatches = 0;
  const maxCheck = Math.min(reqSegments.length, candSegments.length);

  for (let offset = 1; offset <= maxCheck; offset += 1) {
    const reqSeg = reqSegments[reqSegments.length - offset];
    const candSeg = candSegments[candSegments.length - offset];
    if (reqSeg === undefined || candSeg === undefined) {
      break;
    }
    if (reqSeg === candSeg) {
      exactMatches += 1;
      ciMatches += 1;
    } else if (reqSeg.toLowerCase() === candSeg.toLowerCase()) {
      ciMatches += 1;
    } else {
      break;
    }
  }

  if (ciMatches === 0) {
    return 0;
  }

  // Prefer exact case matches slightly over case-insensitive matches, and prefer shorter extra prefix.
  return ciMatches * 1000 + exactMatches * 10 - Math.min(candSegments.length, 500);
}

/**
 * Resolves a source link path extracted from logs to an existing local file path:
 * 1. Direct absolute path check
 * 2. Relative to each open workspace root (including suffix stripping for container paths like `/app/src/a.ts`)
 * 3. Relative to the opened log file's directory
 * 4. Fast workspace `findFiles` basename lookup ranked by longest matching path suffix
 */
export async function resolveSourceLinkPath(
  input: SourceLinkResolveInput,
  deps: SourceLinkResolverDeps,
): Promise<string | null> {
  const normalized = normalizeSourceLinkPath(input.filePath);
  if (normalized.length === 0) {
    return null;
  }

  const checked = new Set<string>();
  const tryCandidate = async (candidate: string): Promise<string | null> => {
    const key = candidate.toLowerCase();
    if (checked.has(key)) {
      return null;
    }
    checked.add(key);
    try {
      const exists = await deps.fileExists(candidate);
      return exists ? candidate : null;
    } catch {
      return null;
    }
  };

  // 1. Direct absolute path
  if (isAbsoluteAnyPlatform(normalized)) {
    const direct = await tryCandidate(normalized);
    if (direct !== null) {
      return direct;
    }
  }

  const segments = toPosixSegments(normalized);
  const relativeFromSegments = segments.join(path.sep);

  // 2. Workspace-relative paths (direct and container-prefix stripped suffixes)
  for (const root of input.workspaceRoots) {
    if (!isAbsoluteAnyPlatform(normalized)) {
      const directWorkspacePath = path.resolve(root, normalized);
      const found = await tryCandidate(directWorkspacePath);
      if (found !== null) {
        return found;
      }
    } else if (relativeFromSegments.length > 0) {
      // Handle container/CI absolute paths like `/app/src/server.ts` by checking trailing suffixes
      const startStripIndex = /^[A-Za-z]:$/.test(segments[0] ?? '') ? 1 : 0;
      const maxPrefixDepth = Math.min(segments.length - 1, startStripIndex + 4);
      for (let i = startStripIndex; i <= maxPrefixDepth; i += 1) {
        const suffix = segments.slice(i).join(path.sep);
        if (suffix.length === 0) {
          continue;
        }
        const candidate = path.resolve(root, suffix);
        const found = await tryCandidate(candidate);
        if (found !== null) {
          return found;
        }
      }
    }
  }

  // 3. Relative to the opened log file's directory
  if (
    input.logFileDir !== undefined &&
    input.logFileDir.length > 0 &&
    !isAbsoluteAnyPlatform(normalized)
  ) {
    const logRelative = path.resolve(input.logFileDir, normalized);
    const found = await tryCandidate(logRelative);
    if (found !== null) {
      return found;
    }
  }

  // 4. Fast workspace basename search fallback with suffix ranking
  const basename = segments[segments.length - 1];
  if (basename === undefined || basename.length === 0) {
    return null;
  }

  const globPattern = `**/${escapeGlobLiteral(basename)}`;
  let matches: readonly string[];
  try {
    matches = await deps.findWorkspaceFiles(globPattern, MAX_FIND_FILES_RESULTS);
  } catch {
    return null;
  }

  if (matches.length === 0) {
    return null;
  }

  let bestPath: string | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const matchPath of matches) {
    const score = scoreSuffixMatch(normalized, matchPath);
    if (score > bestScore) {
      bestScore = score;
      bestPath = matchPath;
    }
  }

  return bestScore > 0 ? bestPath : (matches[0] ?? null);
}
