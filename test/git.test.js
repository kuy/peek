import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { repository } from '../git.js'
import { parsePatch, spans } from '../public/diff.js'

async function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'peek test-')))
  t.after(() => rmSync(dir,{ recursive:true, force:true }))
  const env = { ...process.env, GIT_CONFIG_GLOBAL:'/dev/null' }
  for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR']) delete env[k]
  const git = (...args) => execFileSync('git',args,{ cwd:dir, env, encoding:'utf8', stdio:'pipe' }).trim()
  git('init','-b','main')
  git('config','user.name','Tester')
  git('config','user.email','test@example.invalid')
  git('config','core.fsmonitor','false')
  git('config','core.hooksPath','/dev/null')
  const put = (path,text) => writeFileSync(join(dir,path),text)
  const request = await repository(dir)
  const call = (op,params = {}) => request({op,tree:dir,...params})
  await call('trees')
  const diff = ({snapshot},index=0) => call('diff',{ snapshot,index })
  return { dir,git,put,call,diff }
}

test('unborn branch, literal filenames, binary and untracked files',async t => {
  const {put,git,call,diff} = await fixture(t)
  assert.deepEqual(await call('log'),[])
  put('file [1]\n名前','a\n')
  git('add','.')
  const staged = await call('files')
  assert.equal(staged.files[0].path,'file [1]\n名前')
  assert.match(await diff(staged),/\+a/)
  put('a.bin',Buffer.from([1,0,1,2]))
  put('b.md','hello\n')
  const others = await call('others')
  assert.equal(others.files.length,2)
  assert.match(await diff(others),/Binary files/)
  assert.match(await diff(others,1),/\+hello/)
  await assert.rejects(diff(others,-1),/expired/)
  await assert.rejects(call('files',{tree:'/'}),/Unknown worktree/)
  await assert.rejects(call('files',{commit:'--help'}),/Invalid revision/)
})

test('staged and unstaged changes are independent, including missing final newline',async t => {
  const {put,git,call,diff} = await fixture(t)
  put('a','before')
  git('add','.'); git('commit','-m','first')
  put('a','staged'); git('add','a'); put('a','after')
  const files = await call('files')
  assert.deepEqual(files.files.map(f=>f.group),['Unstaged','Staged'])
  const work = parsePatch(await diff(files))
  assert.equal(work.split[1].l.text,'staged')
  assert.equal(work.split[1].r.text,'after')
  assert.match(await diff(files,1),/-before[\s\S]*\+staged/)
  const log = await call('log')
  const first = await call('files',{commit:log[0].hash})
  assert.match(await diff(first),/\+before/)
})

test('linked worktree, rename, log pagination and filtering',async t => {
  const {dir,put,git,call,diff} = await fixture(t)
  put('x','init\n')
  git('add','.'); git('commit','-m','1st')
  git('mv','x','renamed')
  git('commit','-m','Rename file')
  git('worktree','add','-b','other',join(dir,'linked'))
  const {trees} = await call('trees')
  assert.deepEqual(trees.map(t=>t.branch),['main','other'])
  put('linked/renamed','linked worktree\n')
  const other = await call('files',{tree:trees[1].id})
  assert.equal(other.files[0].path,'renamed')
  assert.match(await call('diff',{tree:trees[1].id,snapshot:other.snapshot,index:0}),/\+linked worktree/)
  const log = await call('log',{search:'rename'})
  assert.equal(log.length,1)
  assert.equal((await call('log',{skip:1}))[0].subject,'1st')
  const rename = await call('files',{commit:log[0].hash})
  assert.equal(rename.files[0].old,'x')
  assert.match(await diff(rename),/rename to renamed/)
})

test('character ranges preserve graphemes and match multiple edits',() => {
  const [a,b] = spans('名前👩🏽‍💻 100円','名前👨🏻‍💻 120円')
  assert.deepEqual(a.filter(s=>s[1]).map(s=>s[0]),['👩🏽‍💻','0'])
  assert.deepEqual(b.filter(s=>s[1]).map(s=>s[0]),['👨🏻‍💻','2'])
  for (const [a,b] of [['','a'],['a',''],['abcde','abcde'],['hello','helxo'],['a'.repeat(10000),'b']]) {
    assert.deepEqual(spans(a,b).map(side=>side.map(s=>s[0]).join('')),[a,b])
  }
})

test('hunk line numbers, file metadata and large patches',() => {
  const data = parsePatch('@@ -1,2 +1,2 @@\n a\n-b\n+c\n@@ -10 +10,2 @@ fn\n d\n+e\n')
  assert.deepEqual(data.stats,{added:2,removed:1})
  assert.equal(data.split[2].r.b,2)
  assert.equal(data.hunks[1].unified,4)
  assert.equal(data.unified.at(-1).b,11)
  assert.throws(()=>parsePatch('+x\n'.repeat(150001)),/limit/)
})
