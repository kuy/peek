import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { Server } from 'node:http'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { build } from '../scripts/build.js'
import { readAsset } from '../assets.js'

test('standalone CLI loads its embedded UI and reads a repository in another directory',async t => {
  const temp = mkdtempSync(join(tmpdir(),'peek portable-'))
  t.after(() => rmSync(temp,{recursive:true,force:true}))
  const cli = join(temp,'downloads','pk.mjs')
  await build(cli)
  const bundle = readFileSync(cli,'utf8')
  assert.ok(!bundle.includes(process.cwd()))
  assert.ok(!bundle.includes('atlas/feat/retry'))
  const help = execFileSync(process.execPath,[cli,'--help'],{cwd:temp,encoding:'utf8'})
  assert.match(help,/^peek /)
  assert.match(help,/Usage: pk \[--no-open\]/)
  const dir = join(temp,'別の repo')
  mkdirSync(dir)
  const env = {...process.env,GIT_CONFIG_GLOBAL:'/dev/null'}
  for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR']) delete env[k]
  const git = (...args) => execFileSync('git',args,{cwd:dir,env,stdio:'pipe'})
  git('init','-b','main')
  git('config','core.fsmonitor','false')
  writeFileSync(join(dir,'example.txt'),'first line\n')
  git('add','example.txt')
  writeFileSync(join(dir,'example.txt'),'second line\n')

  // Run the real CLI initialization, intercepting only the socket bind.
  let serve, token
  t.mock.method(console,'log',line=>{ token = line.match(/#([a-f0-9-]+)/)?.[1] })
  t.mock.method(Server.prototype,'listen',function(port,host,ready) {
    assert.equal(host,'127.0.0.1')
    serve = this.listeners('request')[0]
    this.address = () => ({port:3456})
    ready()
    return this
  })
  const original = process.argv
  try {
    process.argv = [process.execPath,cli,'--no-open',dir]
    await import(pathToFileURL(cli).href)
  } finally { process.argv = original }
  assert.ok(token)
  async function request(url,body) {
    const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []),{
      socket:{localPort:3456},headers:{host:'127.0.0.1:3456','x-peek':token},method:body?'POST':'GET',url
    })
    const res = Object.assign(new EventEmitter(),{
      setHeader(){},writeHead(code){this.code=code},end(data){this.data=data}
    })
    await serve(req,res)
    assert.equal(res.code,200,res.data?.slice(0,200))
    return body ? JSON.parse(res.data).result : res.data
  }
  const html = await request('/')
  assert.equal(html,await readAsset('/index.html'))
  assert.ok(html.includes('<title>peek</title>'))
  assert.ok(!html.includes('logo.svg'))
  assert.ok(html.includes('id="openRepo"'))
  for (const path of ['/app.js','/diff.js','/style.css']) {
    assert.equal(await request(path),await readAsset(path))
  }
  const {trees:[{id:tree}]} = await request('/api',{op:'trees'})
  const {files,snapshot} = await request('/api',{op:'files',tree})
  const index = files.findIndex(f=>f.group==='Unstaged')
  const patch = await request('/api',{op:'diff',tree,snapshot,index})
  assert.match(patch,/-first line\n\+second line/)
})
