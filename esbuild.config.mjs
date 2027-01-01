import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as esbuild from 'esbuild';

const isProduction = process.argv.includes('--production');
const isWatch = process.argv.includes('--watch');

async function writeDistCommonJsMarker() {
  await mkdir('dist', { recursive: true });
  await writeFile(
    path.join('dist', 'package.json'),
    `${JSON.stringify({ type: 'commonjs' }, null, 2)}\n`,
    'utf8',
  );
}

/** @type {import('esbuild').Plugin} */
const watchStatusPlugin = {
  name: 'logprism-watch-status',
  setup(build) {
    build.onStart(() => {
      console.log('[esbuild] build started');
    });
    build.onEnd(async (result) => {
      if (result.errors.length > 0) {
        for (const error of result.errors) {
          console.error(`[esbuild] error: ${error.text}`);
        }
      } else {
        await writeDistCommonJsMarker();
      }
      console.log('[esbuild] build finished');
    });
  },
};

/** @type {import('esbuild').BuildOptions} */
const buildOptions = {
  entryPoints: {
    extension: 'src/extension/extension.ts',
    worker: 'src/engine/worker.ts',
  },
  outdir: 'dist',
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  external: ['vscode'],
  sourcemap: !isProduction,
  minify: isProduction,
  sourcesContent: false,
  logLevel: 'warning',
  plugins: [watchStatusPlugin],
};

async function main() {
  if (isWatch) {
    const context = await esbuild.context(buildOptions);
    await context.watch();
  } else {
    await esbuild.build(buildOptions);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
