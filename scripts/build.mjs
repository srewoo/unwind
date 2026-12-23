// Build a Chrome-Web-Store-ready .zip of the extension (runtime files only).
// Run: npm run build   →   dist/unwind-<version>.zip
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const version = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')).version;

// Only ship what the extension needs at runtime — no tests or docs.
const include = [
  'manifest.json',
  'background.js',
  'sidepanel.html',
  'window.html',
  'help.html',
  'privacy.html',
  'page.css',
  'icons',
  'src',
  'vendor',
];

for (const p of include) {
  if (!existsSync(join(root, p))) {
    console.error(`✗ missing required path: ${p}`);
    process.exit(1);
  }
}

rmSync(join(root, 'dist'), { recursive: true, force: true });
mkdirSync(join(root, 'dist'));
const out = `dist/unwind-${version}.zip`;

execFileSync('zip', ['-r', '-q', '-X', out, ...include, '-x', '*.DS_Store',
  // Only the asyncify build is ever loaded; leaving this out saves 13 MB unpacked.
  '-x', 'vendor/ort/ort-wasm-simd-threaded.wasm', '-x', 'vendor/ort/ort-wasm-simd-threaded.mjs', '-x', '__MACOSX*'], {
  cwd: root,
  stdio: 'inherit',
});

const bytes = statSync(join(root, out)).size;
console.log(`✓ Built ${out} (${(bytes / 1048576).toFixed(1)} MB)`);
console.log('  Load unpacked from this folder, or upload the zip to the Chrome Web Store.');
