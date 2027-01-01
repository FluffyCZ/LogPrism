import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  normalizeSourceLinkPath,
  resolveSourceLinkPath,
  scoreSuffixMatch,
} from '../src/extension/sourceLinks';

describe('source link path resolution', () => {
  it('normalizes file:// URLs and trims surrounding whitespace', () => {
    expect(normalizeSourceLinkPath('  src/app.py  ')).toBe('src/app.py');
    expect(normalizeSourceLinkPath('file:///C:/repo/src/app.ts')).toBe('C:/repo/src/app.ts');
    expect(normalizeSourceLinkPath('file:///home/dev/app.py')).toBe('/home/dev/app.py');
  });

  it('ranks suffix matches accurately for disambiguating duplicate basenames', () => {
    const authScore = scoreSuffixMatch('src/auth/index.ts', '/repo/packages/api/src/auth/index.ts');
    const billingScore = scoreSuffixMatch(
      'src/auth/index.ts',
      '/repo/packages/api/src/billing/index.ts',
    );
    expect(authScore).toBeGreaterThan(billingScore);
  });

  it('resolves direct absolute paths without invoking workspace search', async () => {
    const absPath = path.resolve('/project/src/server.ts');
    const findWorkspaceFiles = vi.fn(async () => []);

    const resolved = await resolveSourceLinkPath(
      {
        filePath: absPath,
        workspaceRoots: [path.resolve('/project')],
      },
      {
        fileExists: (candidate) => candidate === absPath,
        findWorkspaceFiles,
      },
    );

    expect(resolved).toBe(absPath);
    expect(findWorkspaceFiles).not.toHaveBeenCalled();
  });

  it('resolves workspace-relative paths directly', async () => {
    const workspaceRoot = path.resolve('/workspace');
    const expected = path.resolve(workspaceRoot, 'src/app.py');
    const findWorkspaceFiles = vi.fn(async () => []);

    const resolved = await resolveSourceLinkPath(
      {
        filePath: 'src/app.py',
        workspaceRoots: [workspaceRoot],
      },
      {
        fileExists: (candidate) => candidate === expected,
        findWorkspaceFiles,
      },
    );

    expect(resolved).toBe(expected);
    expect(findWorkspaceFiles).not.toHaveBeenCalled();
  });

  it('resolves container-prefixed absolute paths against workspace roots', async () => {
    const workspaceRoot = path.resolve('/local/checkout');
    const expected = path.resolve(workspaceRoot, 'src/worker/jobs.ts');
    const findWorkspaceFiles = vi.fn(async () => []);

    const resolved = await resolveSourceLinkPath(
      {
        filePath: '/app/src/worker/jobs.ts',
        workspaceRoots: [workspaceRoot],
      },
      {
        fileExists: (candidate) => candidate === expected,
        findWorkspaceFiles,
      },
    );

    expect(resolved).toBe(expected);
    expect(findWorkspaceFiles).not.toHaveBeenCalled();
  });

  it('falls back to paths relative to the opened log file directory', async () => {
    const logDir = path.resolve('/var/service/logs');
    const expected = path.resolve(logDir, '../src/handler.go');
    const findWorkspaceFiles = vi.fn(async () => []);

    const resolved = await resolveSourceLinkPath(
      {
        filePath: '../src/handler.go',
        workspaceRoots: [path.resolve('/unrelated-workspace')],
        logFileDir: logDir,
      },
      {
        fileExists: (candidate) => candidate === expected,
        findWorkspaceFiles,
      },
    );

    expect(resolved).toBe(expected);
    expect(findWorkspaceFiles).not.toHaveBeenCalled();
  });

  it('falls back to workspace findFiles and picks the best suffix match', async () => {
    const authMatch = path.resolve('/repo/services/auth/src/index.ts');
    const billingMatch = path.resolve('/repo/services/billing/src/index.ts');
    const findWorkspaceFiles = vi.fn(async () => [authMatch, billingMatch]);

    const resolved = await resolveSourceLinkPath(
      {
        filePath: 'billing/src/index.ts',
        workspaceRoots: [path.resolve('/repo')],
      },
      {
        fileExists: () => false,
        findWorkspaceFiles,
      },
    );

    expect(findWorkspaceFiles).toHaveBeenCalledWith('**/index.ts', 25);
    expect(resolved).toBe(billingMatch);
  });

  it('returns null when the source file cannot be located anywhere', async () => {
    const resolved = await resolveSourceLinkPath(
      {
        filePath: 'missing/nonexistent.rs',
        workspaceRoots: [path.resolve('/repo')],
        logFileDir: path.resolve('/repo/logs'),
      },
      {
        fileExists: () => false,
        findWorkspaceFiles: async () => [],
      },
    );

    expect(resolved).toBeNull();
  });
});
