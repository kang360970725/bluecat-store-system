// Run from the main repository. Only update an explicitly named employee mini app.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const [mode, target, ...rest] = process.argv.slice(2);
if (!['--check', '--write'].includes(mode) || !target || rest.length) {
  throw Error(
    'Usage: node scripts/sync-ui-guide.mjs --check|--write <employee-mini-taro>'
  );
}
const root = resolve(target);
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
if (pkg.name !== '@bluecat/employee-mini')
  throw Error('Expected the employee mini app');
const src = fileURLToPath(new URL('../docs/', import.meta.url));
const dest = join(root, 'docs');
for (const file of ['v2-ui-foundation.md', 'ui-examples.html']) {
  const expected = await readFile(join(src, file), 'utf8');
  const out = join(dest, file);
  const actual = await readFile(out, 'utf8').catch((err) => {
    if (err.code !== 'ENOENT') throw err;
    return null;
  });
  if (actual === expected) continue;
  if (mode === '--check') {
    console.error('Missing or outdated: ' + file);
    process.exitCode = 1;
  } else {
    await mkdir(dest, { recursive: true });
    await writeFile(out, expected);
    console.log('Updated ' + file);
  }
}
