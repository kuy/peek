import { readFile } from 'node:fs/promises'

export function readAsset(name) {
  return readFile(new URL('./public' + name, import.meta.url), 'utf8')
}
