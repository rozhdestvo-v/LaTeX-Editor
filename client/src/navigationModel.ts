export type Source = { path: string; content?: string }
export type SearchOptions = { query: string; caseSensitive: boolean; wholeWord: boolean; regexp: boolean }
export type Match = { line: number; column: number; length: number; before: string; match: string; after: string }
export type SearchResult = { groups: { path: string; matches: Match[]; count: number }[]; count: number; limited: boolean }
export const resultLimit = 500

export function searchSources(sources: Source[], options: SearchOptions): SearchResult {
  const pattern = options.regexp ? options.query : options.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(pattern, options.caseSensitive ? 'gu' : 'giu')
  const word = /[\p{L}\p{N}\p{M}_]/u
  const result: SearchResult = { groups: [], count: 0, limited: false }
  for (const { path, content } of sources) {
    if (content === undefined || !options.query) continue
    const group = { path, matches: [] as Match[], count: 0 }
    const lines = content.split(/\r?\n/)
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]
      for (const hit of line.matchAll(regex)) {
        const start = hit.index
        const end = start + hit[0].length
        if (options.wholeWord && (word.test(line[start - 1] ?? '') || word.test(line[end] ?? ''))) continue
        if (result.count < resultLimit) {
          const left = Math.max(0, start - 60)
          group.matches.push({ line: index + 1, column: start + 1, length: end - start,
            before: (left ? '…' : '') + line.slice(left, start),
            match: line.slice(start, Math.min(end, start + 180)),
            after: line.slice(end, end + 80) + (end + 80 < line.length ? '…' : '') })
        }
        group.count++
        result.count++
      }
    }
    if (group.count) result.groups.push(group)
  }
  result.limited = result.count > resultLimit
  return result
}

export type Section = { title: string; kind: string; depth: number; line: number; column: number }
const levels = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph']
const excluded = /^(verbatim\*?|Verbatim\*?|lstlisting|minted|comment|filecontents\*?)$/

export function maskLatex(source: string) {
  // Preserve newlines and offsets while removing comments, escaped symbols and literal code.
  const mask = source.split('')
  const erase = (start: number, end: number) => {
    for (let index = start; index < end; index++) if (mask[index] !== '\n') mask[index] = ' '
  }
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '%') {
      const end = source.indexOf('\n', i)
      erase(i, end < 0 ? source.length : end)
      i = (end < 0 ? source.length : end) - 1
    } else if (source[i] === '\\') {
      const begin = /^\\begin\s*\{([^}]+)\}/.exec(source.slice(i, i + 100))
      if (begin && excluded.test(begin[1])) {
        const close = new RegExp('\\\\end\\s*\\{' + begin[1].replace(/\*/g, '\\*') + '\\}', 'g')
        close.lastIndex = i + begin[0].length
        const match = close.exec(source)
        const end = match ? match.index + match[0].length : source.length
        erase(i, end)
        i = end - 1
      } else {
        const verb = /^\\verb\*?([^\w\s])/.exec(source.slice(i, i + 10))
        if (verb) {
          const end = source.indexOf(verb[1], i + verb[0].length)
          const lineEnd = source.indexOf('\n', i)
          const stop = end >= 0 && (lineEnd < 0 || end < lineEnd) ? end + 1 : (lineEnd < 0 ? source.length : lineEnd)
          erase(i, stop)
          i = stop - 1
        } else if (/[%\\{}]/.test(source[i + 1] ?? '')) {
          erase(i, i + 2)
          i++
        }
      }
    }
  }
  return mask.join('')
}

export function outlineSections(source: string): Section[] {
  const clean = maskLatex(source)
  const result: Section[] = []
  const command = /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*/g
  let match: RegExpExecArray | null
  let line = 1
  let lineStart = 0
  let previous = 0
  while ((match = command.exec(clean))) {
    let start = command.lastIndex
    if (clean[start] === '[') {
      const end = clean.indexOf(']', start + 1)
      if (end < 0) continue
      start = end + 1
      while (/\s/.test(clean[start] ?? '')) start++
    }
    if (clean[start] !== '{') continue
    let end = start + 1
    let depth = 1
    while (end < clean.length && depth) {
      if (clean[end] === '{') depth++
      if (clean[end] === '}') depth--
      end++
    }
    if (depth) continue
    for (let index = previous; index < match.index; index++) {
      if (clean[index] === '\n') { line++; lineStart = index + 1 }
    }
    previous = match.index
    result.push({ kind: match[1], depth: levels.indexOf(match[1]), line,
      column: match.index - lineStart + 1, title: clean.slice(start + 1, end - 1).replace(/\s+/g, ' ').trim() || '…' })
    command.lastIndex = end
  }
  const minimum = result.length ? Math.min(...result.map(section => section.depth)) : 0
  return result.map(section => ({ ...section, depth: section.depth - minimum }))
}
