import type { Project } from './projects.js'

type Engine = Project['engine']

// Only literal TeX references are followed. Dynamic macros can use a manual override.
export function detectEngine(main: string, read: (file: string) => string | undefined, fallback: Engine): Engine {
  const pending = new Set([main])
  let unicode = false
  let legacy = false
  let cyrillic = false
  for (const file of pending) {
    const source = read(file)
    if (source === undefined) {
      if (file === main) return fallback
      continue
    }
    if (file === main) {
      for (const line of source.split(/\r?\n/, 50)) {
        if (/^\s*[^%\s]/.test(line)) break
        const magic = /^\s*%\s*!\s*tex\s+program\s*=\s*(pdflatex|xelatex|lualatex|latex)\s*$/i.exec(line)
        if (magic) return magic[1].toLowerCase() as Engine
      }
    }
    const code = source.replace(/\\[%\\]|%[^\r\n]*|\\verb\*?([^a-zA-Z\s])[^\r\n]*?\1|\\begin\s*\{(verbatim\*?|Verbatim|lstlisting|minted|comment)\}[\s\S]*?\\end\s*\{\2\}/g, ' ')
    if (/\\(?:directlua|luadirect|latelua|luaexec)\b|\\begin\s*\{luacode\*?\}/.test(code)) return 'lualatex'
    unicode ||= /\\(?:setmainfont|setsansfont|setmonofont|setmathfont|newfontfamily|babelfont|fontspec|XeTeX[a-zA-Z]*)\b/.test(code)
    cyrillic ||= file.endsWith('.tex') && /[А-Яа-яЁё]/.test(code)
    for (const [, command, names] of code.matchAll(/\\(input|include|usepackage|RequirePackage|documentclass|LoadClass)\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/g)) {
      const ext = command === 'input' || command === 'include' ? '.tex'
        : command === 'documentclass' || command === 'LoadClass' ? '.cls' : '.sty'
      for (const item of names.split(',')) {
        const name = item.trim().replace(/^\.\//, '')
        if (ext === '.sty') {
          if (/^(luacode|luatexja(?:-.*)?|luaotfload|luatexbase|luamplib)$/.test(name)) return 'lualatex'
          unicode ||= /^(fontspec|polyglossia|unicode-math|xunicode|xltxtra|xeCJK)$/.test(name)
          legacy ||= /^(inputenc|fontenc|ucs|cmap)$/.test(name)
        }
        legacy ||= name === 'ncc'
        pending.add(name.endsWith(ext) ? name : name + ext)
      }
    }
  }
  return unicode || (cyrillic && !legacy) ? 'xelatex' : 'pdflatex'
}
