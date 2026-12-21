import { LanguageContext, ru, translate } from './i18n'
import { useEffect, useRef, useContext, type Dispatch, type SetStateAction } from 'react'
import { basicSetup, EditorView } from 'codemirror'
import { tooltips } from '@codemirror/view'
import { Annotation, Compartment, EditorState, Prec } from '@codemirror/state'
import { StreamLanguage } from '@codemirror/language'
import { autocompletion, snippet, snippetCompletion, type Completion, type CompletionContext } from '@codemirror/autocomplete'
import { lintGutter, linter, setDiagnostics, type Diagnostic as LintDiagnostic } from '@codemirror/lint'
import { useWorkspace, type Diagnostic } from './store'
import { maskLatex } from './navigationModel'
import { diagnosticHint, quickFix } from './quickFix'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { oneDark } from '@codemirror/theme-one-dark'
import { studioFind } from './FindPanel'
import './panes.css'

type Resource = { path: string; content?: string }
type Props = {
  path: string
  value: string
  onChange: (value: string) => void
  theme: 'light' | 'dark'
  resources: Resource[]
  diagnostics?: Diagnostic[]
  onPdf?: (line: number, column: number) => void
  jump?: { line: number; column?: number; length?: number; token: number }
  fontSize: number
  setFontSize: Dispatch<SetStateAction<number>>
}

const commands = [
  'documentclass', 'usepackage', 'title', 'author', 'date', 'maketitle', 'tableofcontents',
  'section', 'subsection', 'subsubsection', 'paragraph', 'textbf', 'textit', 'emph', 'underline',
  'texttt', 'footnote', 'label', 'ref', 'eqref', 'pageref', 'autoref', 'cref', 'Cref', 'nameref', 'nocite', 'cite', 'citep', 'citet', 'autocite', 'parencite', 'textcite', 'bibliography', 'addbibresource', 'printbibliography',
  'bibliographystyle', 'includegraphics', 'input', 'include', 'caption', 'centering',
  'item', 'frac', 'sqrt', 'sum', 'int', 'lim', 'left', 'right', 'mathbb', 'mathrm', 'operatorname',
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'theta', 'lambda', 'mu', 'pi', 'rho', 'sigma',
  'phi', 'omega', 'times', 'cdot', 'infty', 'leq', 'geq', 'neq', 'newcommand', 'hline', 'url',
]
const environments = [
  'document', 'abstract', 'itemize', 'enumerate', 'description', 'figure', 'table',
  'tabular', 'equation', 'equation*', 'align', 'align*', 'gather', 'multline', 'matrix',
  'pmatrix', 'bmatrix', 'cases', 'center', 'quote', 'verbatim', 'theorem', 'proof', 'tikzpicture', 'axis', 'minted', 'lstlisting', 'frame',
]
const packages = [
  'amsmath', 'amssymb', 'amsthm', 'graphicx', 'geometry', 'hyperref', 'xcolor', 'booktabs',
  'babel', 'fontenc', 'inputenc', 'fontspec', 'biblatex', 'natbib', 'mathtools', 'tikz', 'pgfplots', 'minted', 'float',
  'caption', 'subcaption', 'listings', 'enumitem', 'siunitx', 'microtype', 'fancyhdr',
]

const bibtex = StreamLanguage.define({
  token(stream) {
    if (stream.match(/%.*/)) return 'comment'
    if (stream.match(/@[a-z]+/i)) return 'keyword'
    if (stream.match(/[a-z_][\w-]*(?=\s*=)/i)) return 'propertyName'
    if (stream.match(/"(?:[^"\\]|\\.)*"/)) return 'string'
    if (stream.match(/\d+/)) return 'number'
    if (stream.match(/[{}(),=]/)) return 'punctuation'
    stream.next()
    return null
  },
})

const externalUpdate = Annotation.define<boolean>()

function options(values: string[], type: string): Completion[] {
  return [...new Set(values)].sort().map(label => ({ label, type }))
}

export function completionSource(resources: Resource[], context: CompletionContext, path: string) {
  if (/\.bib$/i.test(path)) {
    const entry = context.matchBefore(/@[a-zA-Z]*/)
    if (entry) return {from: entry.from, options: ['article','book','inbook','incollection','inproceedings','misc','online','phdthesis','techreport'].map(type =>
      snippetCompletion('@'+type+'{${key},\n  author = {${author}},\n  title = {${title}},\n  year = {${year}}\n}', {label:'@'+type, type:'class'}))}
    const field = context.matchBefore(/(?:^|,)\s*[a-zA-Z]*/)
    if (!field || (!context.explicit && !field.text.trim())) return null
    return {from:context.pos - /[a-zA-Z]*$/.exec(field.text)![0].length,
      options:['author','title','year','date','journal','booktitle','publisher','volume','number','pages','editor','doi','url','isbn','note'].map(label =>
        snippetCompletion(label+' = {${value}},', {label,type:'property'}))}
  }
  const argument = context.matchBefore(/\\(?:begin|end|usepackage|ref|eqref|pageref|autoref|[cC]ref|nameref|cite\w*|autocite|parencite|textcite|nocite|footcite|includegraphics|input|include|addbibresource|bibliography)\*?(?:\[[^\]]*\]){0,2}\{[^{}\n]*/)
  if (argument) {
    const prefix = argument.text.slice(0, argument.text.indexOf('{'))
    const typed = argument.text.slice(prefix.length + 1)
    const from = argument.to - typed.length
    if (prefix === '\\begin') {
      return {
        from,
        options: environments.map((label): Completion => ({
          label,
          type: 'class',
          apply(view, completion, start, end) {
            const closingBrace = view.state.sliceDoc(end, end + 1) === '}'
            snippet(label + '}\n  ${body}\n\\end{' + label + '}')(view, completion, start, end + Number(closingBrace))
          },
        })),
      }
    }
    if (prefix === '\\end') return { from, options: options(environments, 'class') }
    if (prefix.startsWith('\\usepackage')) {
      const local = resources.filter(resource => resource.path.endsWith('.sty')).map(resource => resource.path.slice(0, -4))
      return { from: from + typed.lastIndexOf(',') + 1, options: options([...packages, ...local], 'module') }
    }
    const reference = /^\\(?:ref|eqref|pageref|autoref|[cC]ref|nameref)/.test(prefix)
    if (reference || /cite/i.test(prefix)) {
      const used = typed.split(',').slice(0,-1).map(key=>key.trim())
      const keys = new Map<string,Completion>()
      for (const resource of [...resources.filter(item=>item.path!==path),{path,content:context.state.doc.toString()}]) {
        if (!resource.content || !/\.(tex|ltx|latex|sty|cls|bib)$/i.test(resource.path)) continue
        const bib = /\.bib$/i.test(resource.path)
        if (reference && bib) continue
        const pattern = reference ? /\\label\s*\{([^}]+)\}/g : bib
          ? /@(?!comment\b|string\b|preamble\b)[a-z]+\s*[{(]\s*([^,\s]+)\s*,/gi
          : /\\bibitem(?:\[[^\]]*\])?\s*\{([^}]+)\}/g
        for (const match of maskLatex(resource.content).matchAll(pattern)) {
          const label = match[1].trim()
          if (label && !used.includes(label)) keys.set(label,{label,type:'constant',detail:resource.path})
        }
      }
      return {from:argument.to-typed.split(',').pop()!.trimStart().length, options:[...keys.values()],validFor:/^[^,{}\s]*$/}
    }
    if (prefix.startsWith('\\bibliography')) {
      const files = resources.filter(r=>/\.bib$/i.test(r.path)).map(r=>r.path.slice(0,-4))
      return {from:argument.to-typed.split(',').pop()!.trimStart().length,options:options(files,'file')}
    }
    const images = prefix.startsWith('\\includegraphics')
    const extension = images ? /\.(pdf|png|jpe?g|eps|svg)$/i : prefix.startsWith('\\addbibresource') ? /\.bib$/i : /\.tex$/i
    const paths = resources.map(resource => resource.path).filter(path => extension.test(path))
    return { from, options: options(paths, 'file') }
  }
  const command = context.matchBefore(/\\[a-zA-Z]*/)
  if (!command && !context.explicit) return null
  return {
    from: command?.from ?? context.pos,
    options: [
      ...commands.map(label => ({ label: '\\' + label, type: 'keyword' })),
      snippetCompletion('\\begin{${environment}}\n  ${body}\n\\end{${environment}}', { label: '\\begin', detail: context.state.phrase('environment'), type: 'keyword' }),
      snippetCompletion('\\frac{${numerator}}{${denominator}}', { label: '\\frac', detail: context.state.phrase('fraction'), type: 'function', boost: 1 }),
      snippetCompletion('\\section{${title}}', { label: '\\section', detail: context.state.phrase('section'), type: 'function', boost: 1 }),
    ],
  }
}

const closeEnvironment = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== '}' || from !== to) return false
  const line = view.state.doc.lineAt(from)
  const match = /\\begin\{([\w*]+)$/.exec(view.state.sliceDoc(line.from, from))
  if (!match) return false
  const closing = '\\end{' + match[1] + '}'
  if (view.state.sliceDoc(to).replace(/^}/, '').trimStart().startsWith(closing)) return false
  const indent = /^\s*/.exec(line.text)?.[0] ?? ''
  const body = '}\n' + indent + '  '
  const end = view.state.sliceDoc(to, to + 1) === '}' ? to + 1 : to
  view.dispatch({ changes: { from, to: end, insert: body + '\n' + indent + closing }, selection: { anchor: from + body.length } })
  return true
})

const lightTheme = EditorView.theme({ '&': { color: '#20252d' }, '.cm-gutters': { backgroundColor: '#f5f6f8', color: '#707a89' } })

export default function EditorPane({ path, value, onChange, theme, resources, diagnostics, jump, fontSize, setFontSize, onPdf }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const themeConfig = useRef(new Compartment())
  const languageConfig = useRef(new Compartment())
  const language = useContext(LanguageContext)
  const locale = () => [EditorState.phrases.of(language === 'ru' ? ru : {}), EditorView.contentAttributes.of({ 'aria-label': translate(language, 'Source code editor') })]
  const callbacks = useRef({ onChange, resources, onPdf })
  callbacks.current = { onChange, resources, onPdf }

  useEffect(() => {
    if (!host.current) return
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          studioFind,
          linter(null),
          lintGutter(),
          tooltips({position: 'absolute', tooltipSpace: view => view.dom.getBoundingClientRect()}),
          path.toLowerCase().endsWith('.bib') ? bibtex : StreamLanguage.define(stex),
          themeConfig.current.of(theme === 'dark' ? oneDark : lightTheme),
          Prec.highest(closeEnvironment),
          autocompletion({ override: [context => completionSource(callbacks.current.resources, context, path)] }),
          EditorView.lineWrapping,
          EditorView.domEventHandlers({
            dblclick(event, editor) {
              if (!callbacks.current.onPdf || !editor.contentDOM.contains(event.target as Node)) return
              const pos = editor.posAtCoords({x: event.clientX, y: event.clientY})
              if (pos == null) return
              const line = editor.state.doc.lineAt(pos)
              callbacks.current.onPdf(line.number, pos - line.from + 1)
            },
          }),
          languageConfig.current.of(locale()),
          EditorView.updateListener.of(update => {
            if (update.docChanged && !update.transactions.some(transaction => transaction.annotation(externalUpdate))) {
              callbacks.current.onChange(update.state.doc.toString())
            }
          }),
        ],
      }),
    })
    viewRef.current = view
    function wheel(event: WheelEvent) {
      if (!event.ctrlKey || !event.deltaY) return
      event.preventDefault()
      setFontSize(size => Math.min(32, Math.max(9, size - Math.sign(event.deltaY))))
    }
    view.dom.addEventListener('wheel', wheel, { passive: false })
    return () => { view.dom.removeEventListener('wheel', wheel); view.destroy(); viewRef.current = null }
  }, [path])

  useEffect(() => {
    const view = viewRef.current
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        annotations: externalUpdate.of(true),
      })
    }
  }, [value])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: themeConfig.current.reconfigure(theme === 'dark' ? oneDark : lightTheme) })
  }, [theme])

  useEffect(() => { viewRef.current?.dispatch({ effects: languageConfig.current.reconfigure(locale()) }) }, [language])

  useEffect(() => { viewRef.current?.requestMeasure() }, [fontSize])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const markers: LintDiagnostic[] = []
    const doc = view.state.doc
    let clean: string | undefined
    for (const diagnostic of diagnostics ?? []) {
      if (diagnostic.file?.replace(/^\.\//, '') !== path || !diagnostic.line ||
          !Number.isInteger(diagnostic.line) || diagnostic.line < 1 || diagnostic.line > view.state.doc.lines) continue
      const line = view.state.doc.line(diagnostic.line)
      const marker: LintDiagnostic = {from: line.from, to: line.to, severity: diagnostic.severity, message: diagnostic.message}
      const hint = diagnosticHint(diagnostic.message)
      const fix = hint && diagnostic.severity === 'error' && /\.tex$/i.test(path)
        ? quickFix(clean ??= maskLatex(doc.toString()), line.from, line.to, diagnostic.message, useWorkspace.getState().project?.mainFile === path)
        : undefined
      if (fix) {
        marker.actions = [{
          name: translate(language, fix.from === fix.to ? 'Insert' : 'Replace with') + ' ' + fix.insert.trim(),
          apply(editor) {
            const state = useWorkspace.getState()
            if (editor.state.doc !== doc || !state.diagnosticsCurrent || state.active !== path || state.result?.diagnostics !== diagnostics) return
            editor.dispatch({changes: fix, userEvent: 'input.quickfix'})
            editor.focus()
          },
        }]
      }
      if (hint) marker.source = translate(language, hint)
      markers.push(marker)
    }
    view.dispatch(setDiagnostics(view.state, markers))
  }, [path, diagnostics, value, language])

  useEffect(() => {
    const view = viewRef.current
    if (!view || !jump) return
    const line = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, Math.trunc(jump.line))))
    const anchor = line.from + Math.min(line.length, Math.max(0, (jump.column ?? 1) - 1))
    view.dispatch({ selection: { anchor, head: Math.min(line.to, anchor + (jump.length ?? 0)) }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) })
    view.focus()
  }, [jump, path])

  return <div ref={host} className="source-editor" style={{ fontSize }} />
}
