import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const project = path.resolve(process.env.PROJECTS_DIR, 'Benchmark copy');
const source = path.join(project, 'Syntez.tex');
const original = fs.readFileSync(source, 'utf8');
const output = 'benchmark-output';
const fontCache = path.join(project, '.tex-cache');
fs.mkdirSync(path.join(project, output));
fs.mkdirSync(fontCache);
const environment = { ...process.env, HOME: project, TMPDIR: project, TEXMFVAR: fontCache,
  TEXMFCACHE: fontCache, LANG: 'C.UTF-8', openin_any: 'p', openout_any: 'p', shell_escape: 'f' };
const flags = ['-synctex=1', '-no-shell-escape', '-interaction=nonstopmode', '-file-line-error', '-halt-on-error'];

function run(command, args) {
  const logfile = path.join(project, 'benchmark-process.log');
  const fd = fs.openSync(logfile, 'w');
  const start = performance.now();
  const result = spawnSync(command, args, { cwd: project, env: environment, stdio: ['ignore', fd, fd], timeout: 600_000 });
  const milliseconds = Math.round(performance.now() - start);
  fs.closeSync(fd);
  assert.equal(result.status, 0, fs.readFileSync(logfile, 'utf8').slice(-4000));
  return milliseconds;
}

const warmup = run('latexmk', ['-norc', '-pdf', ...flags, `-outdir=${output}`, './main.tex']);
console.log(JSON.stringify({ scenario: 'engine-warmup', milliseconds: warmup }));

for (let index = 1; index <= 3; index++) {
  fs.writeFileSync(source, `${original}\n\\par Benchmark measurement ${index}.\n`);
  const milliseconds = run('pdflatex', [...flags, `-output-directory=${output}`, './main.tex']);
  const log = fs.readFileSync(path.join(project, output, 'main.log'), 'utf8');
  const pdf = fs.readFileSync(path.join(project, output, 'main.pdf'));
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  console.log(JSON.stringify({ scenario: `direct-pdflatex-${index}`, milliseconds,
    pdfBytes: pdf.length, rerunRequested: /Rerun to get|Please rerun (?:LaTeX|Biber)/i.test(log) }));
}
