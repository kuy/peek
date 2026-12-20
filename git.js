import { spawn } from 'node:child_process'
import { basename, dirname, resolve } from 'node:path'
import { realpath, lstat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'

export const PAGE = 80
const PATCH_LIMIT = 4 * 1024 * 1024
const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[key]

// Keep pathspecs literal, including file names starting with ":" or containing glob characters.
function git(cwd, args, { signal, codes = [0], limit = 64 * 1024 * 1024 } = {}) {
  return new Promise((ok, fail) => {
    const child = spawn('git', ['--no-pager', '--literal-pathspecs', '-c', 'color.ui=false',
      '-c', 'core.quotePath=false', ...args], { cwd, env, signal, stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks = []
    let bytes = 0, error = '', stopped
    function stop(message) {
      stopped = new Error(message)
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => stop('Git took longer than 45 seconds.'), 45000)
    child.stdout.on('data', chunk => {
      bytes += chunk.length
      if (bytes > limit) stop(limit === PATCH_LIMIT ? 'Diff exceeds the 4 MiB display limit.' : 'Git output exceeds 64 MiB.')
      else chunks.push(chunk)
    })
    child.stderr.on('data', chunk => { if (error.length < 4096) error += chunk })
    child.on('error', fail)
    child.on('close', code => {
      clearTimeout(timer)
      if (stopped) fail(stopped)
      else if (!codes.includes(code)) fail(new Error(error.trim() || 'Git command failed'))
      else ok(Buffer.concat(chunks).toString('utf8'))
    })
  })
}

const records = str => str.split('\0').slice(0, -1)
const hash = value => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)
const patchFlags = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-relative', '--unified=3',
  '--src-prefix=a/', '--dst-prefix=b/', '--submodule=short', '--output-indicator-new=+',
  '--output-indicator-old=-', '--output-indicator-context= ']

export function parseStatus(raw) {
  const parts = records(raw), files = []
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i], x = entry[0], y = entry[1], path = entry.slice(3)
    const old = 'RC'.includes(x) || 'RC'.includes(y) ? parts[++i] : undefined
    if (['DD','AU','UD','UA','DU','AA','UU'].includes(x+y)) {
      files.push({ group: 'Conflicts', status: 'U', path })
    } else {
      if (y !== ' ') files.push({ group: 'Unstaged', status: y, path, old: 'RC'.includes(y) ? old : undefined })
      if (x !== ' ') files.push({ group: 'Staged', status: x, path, old: 'RC'.includes(x) ? old : undefined })
    }
  }
  return files
}

export async function repository(directory,signal) {
  const root = (await git(directory, ['rev-parse','--show-toplevel'], { signal })).replace(/\n$/, '')
  let trees = new Map()
  const snapshots = new Map()
  let cachedFiles = 0
  async function list(signal) {
    const data = await git(root, ['worktree','list','--porcelain','-z'], { signal })
    const available = []
    for (const block of data.split('\0\0')) {
      if (!block) continue
      const [location, ...details] = block.split('\0')
      if (details.includes('bare') || details.some(x => x.startsWith('prunable'))) continue
      const path = location.slice(9)
      const head = details.find(x => x.startsWith('HEAD '))?.slice(5)
      const branch = details.find(x => x.startsWith('branch '))?.slice(7).replace(/^refs\/heads\//, '')
      available.push({ id: path, path, head, branch: branch || head?.slice(0,8) || basename(path), current: path === root })
    }
    trees = new Map(available.map(t => [t.id, t]))
    return { name: basename(available[0]?.path || root), trees: available }
  }

  return async function request({ op, tree, commit, skip = 0, search = '', snapshot, index }, signal) {
    if (op === 'trees') return list(signal)
    const cwd = trees.get(tree)?.path
    if (!cwd) throw new Error('Unknown worktree. Refresh the viewer.')
    const run = (args, opts) => git(cwd, args, { signal, ...opts })
    if (commit && !hash(commit)) throw new Error('Invalid revision')
    if (op === 'log') {
      if (!Number.isSafeInteger(skip) || skip < 0 || typeof search !== 'string' || search.length > 256) throw new Error('Invalid query')
      const head = (await run(['rev-parse','--verify','-q','HEAD'], { codes: [0,1] })).trim()
      if (!head) return []
      const data = await run(['log','--no-show-signature','--no-decorate','--no-patch','-z',
        '--format=%H%x00%an%x00%at%x00%s', '--max-count='+PAGE, '--skip='+skip,
        ...(search ? ['--fixed-strings','-i','--grep='+search] : []), head, '--'])
      const parts = records(data), result = []
      for (let i = 0; i < parts.length; i += 4) {
        result.push({ hash: parts[i], author: parts[i+1], time: Number(parts[i+2]), subject: parts[i+3] })
      }
      return result
    }
    if (op === 'files' || op === 'others') {
      let files = [], base = []
      if (op === 'others') {
        files = records(await run(['ls-files','--others','--exclude-standard','-z']))
          .filter(path => !path.endsWith('/')).map(path => ({ path, status: '?', group: 'Untracked' }))
      } else if (!commit) {
        files = parseStatus(await run(['status','--porcelain=v1','-z','-uno','--find-renames=100%']))
      } else {
        // A merge is compared with its first parent. Shallow boundaries are treated as roots.
        const [,parent] = (await run(['rev-list','-1','--parents',commit,'--'])).trim().split(' ')
        base = parent ? [parent,commit] : [commit]
        const parts = records(await run(['diff-tree','--no-commit-id','-r','--root','-M100%',
          '--name-status','-z',...base,'--']))
        for (let i = 0; i < parts.length;) {
          const status = parts[i++][0]
          const old = 'RC'.includes(status) ? parts[i++] : undefined
          files.push({ path: parts[i++], status, old, group: 'Changed files' })
        }
      }
      const id = randomUUID()
      snapshots.set(id, { cwd, files, base })
      cachedFiles += files.length
      while (snapshots.size > 24 || (snapshots.size > 2 && cachedFiles > 250000)) {
        const first = snapshots.keys().next().value
        cachedFiles -= snapshots.get(first).files.length
        snapshots.delete(first)
      }
      return { snapshot: id, files }
    }
    if (op !== 'diff') throw new Error('Unknown operation')
    const data = snapshots.get(snapshot)
    const file = Number.isInteger(index) && data?.files[index]
    if (!file || data.cwd !== cwd) throw new Error('File list expired. Refresh the viewer.')
    const { group, path, old } = file
    const opts = { limit: PATCH_LIMIT }
    if (group === 'Untracked') {
      const abs = resolve(cwd,path)
      const info = await lstat(abs)
      if ((!info.isFile() && !info.isSymbolicLink()) || await realpath(dirname(abs)) !== dirname(abs)) {
        throw new Error('Cannot preview this file type or path.')
      }
      if (info.size > PATCH_LIMIT) throw new Error('File exceeds the 4 MiB display limit.')
      return run(['diff','--no-index',...patchFlags,'--','/dev/null',path], { ...opts, codes: [0,1] })
    }
    const paths = old ? [old,path] : [path]
    if (data.base.length) {
      return run(['diff-tree','-r','--root','--no-commit-id','-p','-M100%',...patchFlags,...data.base,'--',...paths], opts)
    }
    return run(['diff', ...patchFlags,'-M100%', ...(group === 'Staged' ? ['--cached'] : group === 'Conflicts' ? ['--ours'] : []),
      '--',...paths], opts)
  }
}
