import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../src/navigationModel.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
const { searchSources, outlineSections, maskLatex } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))

const fixes = await readFile(new URL('../src/quickFix.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(fixes, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
const { quickFix, diagnosticHint } = await import('data:text/javascript;base64,' + Buffer.from(js.outputText).toString('base64'))
function applyFix(source, message = 'Undefined control sequence.', main = true) {
  const fix = quickFix(maskLatex(source), source.lastIndexOf('\n') + 1, source.length, message, main)
  if (fix) return source.slice(0, fix.from) + fix.insert + source.slice(fix.to)
}

test('box warnings only offer manual hints', () => {
  for (const warning of ['Underfull \\hbox (badness 10000)', 'Overfull \\hbox (3.4pt too wide)']) {
    assert.ok(diagnosticHint(warning))
    assert.equal(applyFix('\\texbf{x}', warning), undefined)
  }
})

test('quick fixes only replace a unique known typo in live LaTeX', () => {
  assert.equal(applyFix('Привет \\texbf{x} % \\secton{x}'), 'Привет \\textbf{x} % \\secton{x}')
  for (const source of ['% \\texbf{x}', '\\verb|\\texbf{x}|', '\\begin{verbatim}\n\\texbf{x}', '\\texbf{x}\\unknown', '\\\\texbf{x}', '\\unknown{x}']) {
    assert.equal(applyFix(source), undefined)
  }
  assert.equal(applyFix('\\texbf{x}', 'Some unrelated message'), undefined)
})

test('package fixes require an unambiguous main preamble', () => {
  const start = '\\documentclass{article}\n'
  const end = '\\begin{document}\n\\includegraphics{photo}'
  assert.equal(applyFix(start + end), start + '\\usepackage{graphicx}\n' + end)
  assert.equal(applyFix(start + end, undefined, false), undefined)
  assert.equal(applyFix(start + '\\usepackage{graphicx}\n' + end), undefined)
  assert.equal(applyFix(start + '\\input{setup}\n' + end), undefined)
})

test('environment fixes validate both ends and reject nested ambiguity', () => {
  const message = 'LaTeX Error: \\begin{itemize} on input line 1 ended by \\end{enumerate}.'
  assert.equal(applyFix('\\begin{itemize}\n  \\end{enumerate}', message), '\\begin{itemize}\n  \\end{itemize}')
  for (const start of ['\\begin{table}', '\n\\begin{itemize}', '\\begin{itemize}\n\\begin{center}']) {
    assert.equal(applyFix(start + '\n\\end{enumerate}', message), undefined)
  }
})

test('project search locates Unicode whole words and validates regex', () => {
  const sources = [{ path: 'chapter/nested.tex', content: 'Слово словообразование\nслово.' }]
  const options = { query: 'слово', caseSensitive: false, wholeWord: true, regexp: false }
  const result = searchSources(sources, options)
  assert.equal(result.count, 2)
  assert.equal(result.groups[0].path, sources[0].path)
  assert.deepEqual(result.groups[0].matches.map(hit => [hit.line, hit.column, hit.length]), [[1, 1, 5], [2, 1, 5]])
  assert.equal(searchSources(sources, { ...options, query: '^', regexp: true, wholeWord: false }).count, 2)
  assert.throws(() => searchSources(sources, { ...options, query: '[', regexp: true }), SyntaxError)
  assert.equal(searchSources([{ path: 'literal.tex', content: 'x.y xay' }], { ...options, query: 'x.y' }).count, 1)
  assert.equal(searchSources([{ path: 'large.tex', content: 'x '.repeat(510) }], { ...options, query: 'x' }).groups[0].matches.length, 500)
})

test('outline handles starred commands, nested groups, comments and literal code', () => {
  const source = String.raw`% \section{Hidden}
\section*[Short]{A {nested} title}
\begin{verbatim}
\subsection{Invisible}
\end{verbatim}
\verb|\section{Ignore}|
  \subsection{
Next title}
\paragraph{Final}`
  const sections = outlineSections(source)
  assert.deepEqual(sections.map(({ title, line, column, depth }) => ({ title, line, column, depth })), [
    { title: 'A {nested} title', line: 2, column: 1, depth: 0 },
    { title: 'Next title', line: 7, column: 3, depth: 1 },
    { title: 'Final', line: 9, column: 1, depth: 3 },
  ])
})
