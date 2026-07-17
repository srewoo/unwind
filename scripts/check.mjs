// Syntax-check every source module + validate manifest.json.
// Run: npm run check
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === 'vendor') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, acc);
    else if (name.endsWith('.js') || name.endsWith('.mjs')) acc.push(full);
  }
  return acc;
}

let failures = 0;

// 1. manifest.json is valid JSON and has required MV3 fields.
try {
  const m = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  for (const key of ['manifest_version', 'name', 'version', 'background', 'side_panel']) {
    if (!(key in m)) throw new Error(`manifest.json missing "${key}"`);
  }
  if (m.manifest_version !== 3) throw new Error('manifest_version must be 3');
  console.log('✓ manifest.json valid');
} catch (e) {
  failures++;
  console.error('✗ manifest.json:', e.message);
}

// 2. Syntax-check every module (skips vendored library).
const files = [join(root, 'background.js'), ...walk(join(root, 'src')), ...walk(join(root, 'scripts'))];
for (const f of files) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (e) {
    failures++;
    console.error('✗', f.replace(root, ''), '\n', e.stderr?.toString() || e.message);
  }
}

if (failures === 0) console.log(`✓ ${files.length} modules OK`);
else {
  console.error(`\n${failures} problem(s) found`);
  process.exit(1);
}
