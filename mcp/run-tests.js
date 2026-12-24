// npm test: every offline test, with the delegate tests' parts as separate
// processes. Run: node mcp/run-tests.js [name ...]  (a name is unit, smoke or a delegate part)
// Each prints only its failures and its last line; the full output is kept when it fails.
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const parts = execFileSync(process.execPath, [path.join(here, 'delegate-test.js'), '--list'], { encoding: 'utf8' }).trim().split(/\r?\n/);
const jobs = [
  { name: 'unit', args: ['unit-test.js'] },
  { name: 'smoke', args: ['smoke-test.js'] },
  ...parts.map((part) => ({ name: part, args: ['delegate-test.js', part] }))
];
const wanted = process.argv.slice(2);
for (const name of wanted) if (!jobs.some((job) => job.name === name)) { console.error(`No test named ${name}. Names: ${jobs.map((job) => job.name).join(', ')}`); process.exit(2); }
const queue = jobs.filter((job) => wanted.length === 0 || wanted.includes(job.name));

// Many tests time real processes and fail on a crowded machine, so there are two lanes and no more: the
// supervisor parts, which already start four processes at a time, one after the other in the first, the rest in the second.
const lanes = [queue.filter((job) => job.name.startsWith('supervisor')), queue.filter((job) => !job.name.startsWith('supervisor'))];
let failures = 0;
let passed = 0;

function runJob(job) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, job.args, { cwd: here, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (text) => { output += text; });
    child.stderr.setEncoding('utf8').on('data', (text) => { output += text; });
    child.on('close', (code) => {
      const seconds = Math.round((Date.now() - started) / 1000);
      const count = (output.match(/^PASS /gm) || []).length;
      passed += count;
      if (code !== 0) { failures++; console.log(output); }
      console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${job.name}: ${count} passed, ${seconds} s`);
      resolve();
    });
  });
}

await Promise.all(lanes.map(async (lane) => {
  for (const job of lane) await runJob(job);
}));
console.log(failures === 0 ? `ALL PASSED (${passed})` : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
