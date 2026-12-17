import assert from 'node:assert/strict';

const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000';

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    ...options,
    signal: AbortSignal.timeout(180_000),
  });
  assert.ok(response.ok, `${options.method ?? 'GET'} ${path}: ${response.status} ${response.statusText}`);
  return response;
}

function json(method, body) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

const name = `Проверка LaTeX ${new Date().toISOString().replaceAll(':', '-').slice(0, 19)}`;
const project = await (await request('/projects', json('POST', { name, template: 'russian' }))).json();
const root = `/projects/${encodeURIComponent(project.id)}`;
assert.equal(project.mainFile, 'main.tex');
assert.equal(project.engine, 'xelatex');

const main = await (await request(`${root}/file?path=main.tex`)).text();
assert.match(main, /[А-Яа-яЁё]/u, 'Expected Cyrillic in the Russian template');
assert.match(main, /\\(?:cite|parencite|textcite|autocite)\b/, 'Expected a bibliography citation');

await request(`${root}/folder`, json('POST', { path: 'scratch' }));
await request(`${root}/file?path=scratch%2Ftest.tex`, { method: 'PUT', body: 'Test' });
await request(`${root}/entry`, json('PATCH', { path: 'scratch/test.tex', newPath: 'scratch/moved.tex' }));
assert.equal(await (await request(`${root}/file?path=scratch%2Fmoved.tex`)).text(), 'Test');
await request(`${root}/entry?path=scratch`, { method: 'DELETE' });

const result = await (await request(`${root}/compile`, { method: 'POST' })).json();
if (!result.success) console.error(result.log.slice(-12_000));
assert.equal(result.success, true, 'LaTeX compilation failed');
assert.equal(result.pdfAvailable, true);

const pdf = Buffer.from(await (await request(`${root}/pdf`)).arrayBuffer());
assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
assert.ok(pdf.length > 1000, 'Expected a non-empty PDF');

const log = await (await request(`${root}/log`)).json();
assert.equal(log.success, true);
console.log(`Проверка пройдена: ${project.name} (${pdf.length} bytes PDF).`);
console.log(`Проект оставлен в списке для проверки PDF в интерфейсе. ID: ${project.id}`);

const second = await (await request('/projects', json('POST', { name: `${name} pdfLaTeX`, template: 'blank' }))).json();
const secondRoot = `/projects/${encodeURIComponent(second.id)}`;
try {
  await request(secondRoot, json('PATCH', { engine: 'pdflatex' }));
  await request(`${secondRoot}/file?path=main.tex`, { method: 'PUT', body: String.raw`\documentclass{article}
\usepackage{makeidx}
\makeindex
\begin{document}
An indexed term\index{term}. See \cite{texbook}.
\bibliographystyle{plain}
\bibliography{references}
\printindex
\end{document}
` });
  await request(`${secondRoot}/file?path=references.bib`, { method: 'PUT', body: '@book{texbook, title={The TeXbook}, author={Donald Knuth}, year={1984}}' });
  const secondResult = await (await request(`${secondRoot}/compile`, { method: 'POST' })).json();
  if (!secondResult.success) console.error(secondResult.log.slice(-12_000));
  assert.equal(secondResult.success, true);
  assert.match(secondResult.log, /\bbibtex\b/i);
  assert.match(secondResult.log, /\bmakeindex\b/i);
  console.log('Проверка pdfLaTeX, BibTeX и MakeIndex пройдена.');

  await request(secondRoot, json('PATCH', { engine: 'latex' }));
  const dviResult = await (await request(`${secondRoot}/compile`, { method: 'POST' })).json();
  if (!dviResult.success) console.error(dviResult.log.slice(-12_000));
  assert.equal(dviResult.success, true);
  assert.equal(dviResult.pdfAvailable, true);
  console.log('Проверка LaTeX и преобразования DVI в PDF пройдена.');

  await request(secondRoot, json('PATCH', { engine: 'lualatex' }));
  const references = await (await request(`${root}/file?path=references.bib`)).text();
  await request(`${secondRoot}/file?path=main.tex`, { method: 'PUT', body: main });
  await request(`${secondRoot}/file?path=references.bib`, { method: 'PUT', body: references });
  const luaResult = await (await request(`${secondRoot}/compile`, { method: 'POST' })).json();
  if (!luaResult.success) console.error(luaResult.log.slice(-12_000));
  assert.equal(luaResult.success, true);
  assert.equal(luaResult.pdfAvailable, true);
  console.log('Проверка LuaLaTeX, кириллицы и Biber пройдена.');
} finally {
  await request(secondRoot, { method: 'DELETE' });
}
