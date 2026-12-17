// Bundle de production de l'API (un seul fichier ESM). Les modules natifs restent externes.
import { build } from 'esbuild';
import { cpSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/main.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: ['better-sqlite3', '@node-rs/argon2'],
  banner: {
    js: [
      "import { createRequire as __createRequire } from 'node:module';",
      'const require = __createRequire(import.meta.url);',
      "import { fileURLToPath as __fileURLToPath } from 'node:url';",
      "process.env.POPOCHE_MIGRATIONS ??= __fileURLToPath(new URL('./migrations', import.meta.url));",
    ].join('\n'),
  },
  logLevel: 'info',
});
cpSync('../../packages/db/migrations', 'dist/migrations', { recursive: true });
