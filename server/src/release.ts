import fs from 'node:fs'

export const version = fs.readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim()
export const stable = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/

export function newer(candidate: string, current = version) {
  if (!stable.test(candidate) || !stable.test(current)) return false
  const parts = current.split('.').map(Number)
  for (const [i, part] of candidate.split('.').entries()) {
    if (+part !== parts[i]) return +part > parts[i]
  }
  return false
}
