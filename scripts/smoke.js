// Exercise the packaged executable and its actual HTTP transport on the target OS.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const temp = realpathSync(mkdtempSync(join(tmpdir(),'peek-smoke-')))
const repo = join(temp,'repo with spaces')
const executable = resolve(process.argv[2])
let child
try {
  execFileSync('git',['init','-q','-b','main',repo])
  writeFileSync(join(repo,'hello.txt'),'hello\n')
  const started = Promise.withResolvers()
  child = spawn(executable,['--no-open'],{cwd:temp,stdio:['ignore','pipe','inherit']})
  child.once('error',started.reject)
  child.once('exit',code=>started.reject(new Error('Unexpected exit '+code)))
  let output = ''
  child.stdout.on('data',chunk=>{
    output += chunk
    const match = output.match(/http:\/\/127\.0\.0\.1:\d+\/#[-0-9a-f]+(?=\s)/)
    if (match) started.resolve(new URL(match[0]))
  })
  const url = await started.promise
  const post = async args => {
    const response = await fetch(url.origin+'/api',{method:'POST',headers:{'x-peek':url.hash.slice(1)},body:JSON.stringify(args)})
    assert.equal(response.status,200)
    return (await response.json()).result
  }
  assert.match(await (await fetch(url)).text(),/id="openRepo"/)
  assert.deepEqual((await post({op:'trees'})).trees,[])
  assert.equal((await post({op:'browse',path:temp})).folders[0].path,repo)
  const {trees:[{id:tree}]} = await post({op:'open',path:repo})
  const {snapshot} = await post({op:'others',tree})
  assert.match(await post({op:'diff',tree,snapshot,index:0}),/\+hello/)
  console.log('Packaged executable opened a repository and returned the expected patch.')
} finally {
  if (child?.pid && child.exitCode === null && !child.signalCode) {
    const exited = once(child,'exit')
    child.kill()
    await exited
  }
  rmSync(temp,{recursive:true,force:true})
}
