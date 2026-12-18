const typos = new Map(Object.entries({
  textfb: 'textbf', texbf: 'textbf', textbff: 'textbf', texit: 'textit',
  secton: 'section', seciton: 'section', setcion: 'section', subsecton: 'subsection',
  begn: 'begin', beign: 'begin', edn: 'end', frca: 'frac', fraq: 'frac',
  inclduegraphics: 'includegraphics', includegrapics: 'includegraphics', usepakage: 'usepackage',
}))
const packages = new Map(Object.entries({
  includegraphics: 'graphicx', mathbb: 'amsfonts', eqref: 'amsmath', dfrac: 'amsmath',
  href: 'hyperref', textcolor: 'xcolor', toprule: 'booktabs', midrule: 'booktabs', bottomrule: 'booktabs',
}))

export function diagnosticHint(message: string) {
  if (/^Underfull \\hbox/.test(message)) return 'Check forced line breaks and rephrase short lines to reduce uneven spacing.'
  if (/^Overfull \\hbox/.test(message)) return 'Look for long words, URLs or formulas that extend into the margin.'
  if (/^Undefined control sequence/.test(message)) return 'Check the command spelling and required packages.'
  if (/ended by \\end|Environment .+ undefined/.test(message)) return 'Check matching environments and required packages.'
  if (/Missing \$ inserted/.test(message)) return 'Check math delimiters and escape literal underscores.'
  if (/Missing } inserted|Extra }|Runaway argument/.test(message)) return 'Check the braces before this line.'
  if (/Citation .+ undefined|Reference .+ undefined/.test(message)) return 'Check the citation key or label.'
}

// Offsets refer to the current CodeMirror document, masked to exclude comments and literal code.
export function quickFix(clean: string, from: number, to: number, message: string, main: boolean) {
  const line = clean.slice(from, to)
  if (/^Undefined control sequence\.?$/.test(message)) {
    const commands = Array.from(line.matchAll(/\\([a-zA-Z@]+)/g))
    if (commands.length !== 1) return
    const [command] = commands
    const replacement = typos.get(command[1])
    if (replacement && /^\s*[{[]/.test(line.slice(command.index + command[0].length))) {
      const start = from + command.index
      return {from: start, to: start + command[0].length, insert: '\\' + replacement}
    }
    const pkg = packages.get(command[1])
    if (!main || !pkg) return
    const begin = /^[ \t]*\\begin\{document\}/m.exec(clean)
    if (!begin || begin.index >= from) return
    const preamble = clean.slice(0, begin.index)
    if (!/^\s*\\documentclass\b/.test(preamble) || preamble.includes(pkg) ||
        /\\(?:input|include|RequirePackage|if\w*|def|newcommand)\b/.test(preamble)) return
    return {from: begin.index, to: begin.index, insert: '\\usepackage{' + pkg + '}\n'}
  }
  const mismatch = /^(?:LaTeX Error: )?\\begin\{([a-zA-Z*]+)\} on input line (\d+) ended by \\end\{([a-zA-Z*]+)\}\.?$/.exec(message)
  if (!mismatch || mismatch[1] === mismatch[3] || mismatch[1] === 'document' || mismatch[3] === 'document') return
  const ending = '\\end{' + mismatch[3] + '}'
  if (line.trim() !== ending) return
  const before = clean.slice(0, from)
  const opening = '\\begin{' + mismatch[1] + '}'
  const start = before.lastIndexOf(opening)
  if (start < 0 || before.slice(0, start).split('\n').length !== Number(mismatch[2]) ||
      /\\(?:begin|end|input|include)\b/.test(before.slice(start + opening.length))) return
  const offset = from + line.indexOf(ending)
  return {from: offset, to: offset + ending.length, insert: '\\end{' + mismatch[1] + '}'}
}
