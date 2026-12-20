import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspace } from '../workspace.js'

test('browse folders outside Git, open a nested path, cancel a failed switch and change repositories',async t => {
  const base = realpathSync(mkdtempSync(join(tmpdir(),'peek-picker-')))
  t.after(() => rmSync(base,{recursive:true,force:true}))
  const first = join(base,'テスト A'), second = join(base,'B')
  const env = {...process.env,GIT_CONFIG_GLOBAL:'/dev/null'}
  for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR']) delete env[k]
  for (const dir of [first,second]) {
    execFileSync('git',['init','-b','main',dir],{env,stdio:'pipe'})
    execFileSync('git',['config','core.fsmonitor','false'],{cwd:dir,env})
  }
  mkdirSync(join(first,'sub'))
  writeFileSync(join(first,'hello.txt'),'Hello\n')
  const ask = workspace(base)
  assert.deepEqual((await ask({op:'trees'})).trees,[])
  const listing = await ask({op:'browse',path:first})
  assert.equal(listing.parent,base)
  assert.equal(listing.root,true)
  assert.deepEqual(listing.folders.map(f=>f.name),['sub'])
  const result = await ask({op:'open',path:listing.folders[0].path})
  assert.equal(result.trees[0].path,first)
  const {snapshot} = await ask({op:'others',tree:first})
  await assert.rejects(ask({op:'open',path:base}))
  assert.match(await ask({op:'diff',tree:first,snapshot,index:0}),/Hello/)
  assert.equal((await ask({op:'open',path:second})).trees[0].path,second)
  await assert.rejects(ask({op:'diff',tree:first,snapshot,index:0}),/Unknown worktree/)
  await assert.rejects(ask({op:'diff',tree:second,snapshot,index:0}),/expired/)
})
