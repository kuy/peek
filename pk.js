#!/usr/bin/env node
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import { workspace } from './workspace.js'
import { handler } from './server.js'

const args = process.argv.slice(2)
const usage = `peek — a read-only Git diff viewer

Usage: pk [--no-open] [path/to/repository]

Open a Git worktree in the default browser. Select a folder in the browser or pass a path.
--no-open  Print the local URL without launching a browser.
--help     Show this help.
Requires Git. Press Ctrl+C to stop.`
if (args.includes('--help') || args.includes('-h')) {
  console.log(usage)
  process.exit(0)
}
const paths = args.filter(x => x !== '--no-open')
if (paths.length > 1 || paths[0]?.startsWith('-')) {
  console.error(usage)
  process.exit(1)
}
function openBrowser(url) {
  const [program, ...params] = process.platform === 'darwin' ? ['open', url]
    : process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url]
    : ['xdg-open', url]
  execFile(program, params, { windowsHide:true }, error => {
    if (error) console.warn('Open the URL above in a browser.')
  })
}
try {
  const token = crypto.randomUUID()
  const server = createServer(handler(workspace(paths[0]),token))
  server.on('error', err => { console.error(err.message); process.exitCode = 1 })
  server.listen(0, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + server.address().port + '/#' + token
    console.log('peek  ' + url + '   (Ctrl+C to stop)')
    if (!args.includes('--no-open')) openBrowser(url)
  })
} catch (e) {
  console.error((e.code === 'ENOENT' ? 'Check the repository path and that Git is on PATH.' : e.message) + '\n' + usage)
  process.exitCode = 1
}
