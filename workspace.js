import { homedir } from 'node:os'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { repository } from './git.js'
import { resolve as resolvePath, dirname as parentPath } from 'node:path'

function directory(value) {
  if (typeof value !== 'string' || !value || value.includes('\0')) throw new Error('Enter a directory path.')
  if (value === '~') return homedir()
  return value.startsWith('~/') ? join(homedir(),value.slice(2)) : resolvePath(value)
}

async function browse(value) {
  const path = directory(value)
  const entries = await readdir(path,{withFileTypes:true})
  const folders = entries.filter(e => e.isDirectory() && e.name !== '.git')
    .map(e => ({ name:e.name, path:join(path,e.name) }))
    .sort((a,b) => a.name.localeCompare(b.name))
  return { path, parent:parentPath(path), folders, root:entries.some(e => e.name === '.git') }
}

// Keep the current repository until the candidate's worktrees have been read successfully.
export function workspace(initialPath) {
  let current, revision = 0
  async function open(value,signal) {
    const ticket = ++revision
    const candidate = await repository(directory(value),signal)
    const result = await candidate({op:'trees'},signal)
    if (!result.trees.length) throw new Error('No available worktrees.')
    signal?.throwIfAborted()
    if (ticket !== revision) throw new Error('A newer repository selection is active.')
    current = candidate
    return result
  }
  return async (args,signal) => {
    if (args.op === 'browse') return browse(args.path)
    if (args.op === 'open') return open(args.path,signal)
    if (!current && args.op === 'trees') {
      try { return await open(initialPath || '.',signal) }
      catch (e) {
        if (signal?.aborted) throw e
        const message = e.code === 'ENOENT' && e.syscall === 'spawn git'
          ? 'Git or the selected directory could not be found.'
          : initialPath || !e.message.includes('not a git repository') ? e.message : ''
        return { trees:[], message }
      }
    }
    if (!current) throw new Error('Open a repository first.')
    return current(args,signal)
  }
}
