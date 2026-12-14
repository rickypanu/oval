// Builds the real Android JavaScript bundle and checks for code that works in Node.js (where the
// tests run) but not on the phone's Hermes engine. Run: npm run check:bundle
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const out = '.bundle-check';
rmSync(out, { recursive: true, force: true });
execSync(`npx expo export --platform android --no-bytecode --output-dir ${out}`, { stdio: 'inherit', env: { ...process.env, CI: '1' } });

const files = [];
const walk = (d) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.js') && files.push(join(d, f))));
walk(out);
const code = files.map((f) => readFileSync(f, 'utf8')).join('\n');

const problems = [];
if (code.includes('THREE_CJS_DEPRECATED')) problems.push("three.cjs is bundled (it calls process.emitWarning): check metro.config.js");
const firstModules = code.slice(code.indexOf('__d('), code.indexOf('__d(') + 600);
if (!/emitWarning/.test(firstModules)) problems.push('src/polyfills.ts is not the first module (index.js must import it first)');
for (const fn of ['nextTick', 'hrtime', 'cwd', 'binding', 'umask']) {
  const n = (code.match(new RegExp(`[^.\\w]process\\.${fn}\\(`, 'g')) || []).length;
  if (n) problems.push(`${n} unguarded call(s) to process.${fn}()`);
}
rmSync(out, { recursive: true, force: true });
if (problems.length) {
  console.error('\nAndroid bundle check FAILED:\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log('\nAndroid bundle check passed.');
