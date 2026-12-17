import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const base = process.env.BASE_URL ?? 'http://localhost:3000/api';
const projects = await (await fetch(`${base}/projects`)).json();
const project = projects.find(item => item.name === 'Benchmark copy');
assert.ok(project, 'Run only against an isolated copy named Benchmark copy.');
const root = `${base}/projects/${encodeURIComponent(project.id)}`;
const file = `${root}/file?path=Syntez.tex`;
const original = await (await fetch(file)).text();

async function compile(scenario) {
  const start = performance.now();
  const response = await fetch(`${root}/compile`, { method: 'POST', signal: AbortSignal.timeout(600_000) });
  const result = await response.json();
  const milliseconds = Math.round(performance.now() - start);
  assert.ok(response.ok && result.success, result.log?.slice(-4000) || 'Compilation failed');
  const log = await (await fetch(`${root}/log/raw`)).text();
  const pdf = Buffer.from(await (await fetch(`${root}/pdf`)).arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const runCount = rule => [...log.matchAll(new RegExp(`Run number \\d+ of rule '[^'\\n]*${rule}[^'\\n]*'`, 'gi'))].length;
  const cached = result.cacheHit === true;
  const sample = {
    scenario,
    milliseconds,
    cacheHit: cached,
    latexRuns: cached ? 0 : runCount('pdflatex'),
    biberRuns: cached ? 0 : runCount('biber'),
    fontGenerationLines: cached ? 0 : [...log.matchAll(/kpathsea: Running mktex(?:pk|tfm|mf)/gi)].length,
    pdfBytes: pdf.length,
    pdfHash: createHash('sha256').update(pdf).digest('hex'),
  };
  console.log(JSON.stringify(sample));
}

await compile('cold');
if (process.env.BENCHMARK_COLD_ONLY === '1') process.exit(0);
for (let index = 1; index <= 3; index++) await compile(`unchanged-${index}`);

for (let index = 1; index <= 3; index++) {
  const content = `${original}\n\\par Benchmark measurement ${index}.\n`;
  const saved = await fetch(file, { method: 'PUT', body: content, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  assert.ok(saved.ok, 'Unable to edit the isolated benchmark copy');
  await compile(`edited-${index}`);
}
