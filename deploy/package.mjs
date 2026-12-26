import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Include source and runtime artwork only. Never archive the entire project.
const vercel = process.argv.includes('--vercel');
const files = [
  'package.json', 'package-lock.json', '.gitignore', '.env.example', 'deploy/package.mjs',
  'next.config.ts', 'tsconfig.json', 'app/icon.svg', 'public/heart-pals.webp', 'public/sky-portrait.webp',
];
if (vercel) {
  files.push('.vercelignore', 'vercel.json', 'docs/vercel.md', 'supabase/just-us.sql',
    'deploy/import-sqlite.mjs', 'qa/test_cloud_schema.mjs');
} else {
  files.push('.dockerignore', 'Dockerfile', 'compose.yaml', 'deploy/Caddyfile', 'deploy/data.mjs',
    'deploy/setup.sh', 'deploy/backup.sh', 'docs/hosting.md');
}
for (const dir of ['app', 'lib']) {
  for (const path of readdirSync(dir, { recursive: true })) {
    if (/\.(tsx?|css)$/.test(path)) files.push(join(dir, path).replaceAll('\\', '/'));
  }
}
mkdirSync('release', { recursive: true });
const archive = vercel ? 'release/just-us-vercel.tar.gz' : 'release/just-us.tar.gz';
execFileSync('tar', ['-czf', archive, ...files]);
console.log('Deployment package created at ' + archive);
