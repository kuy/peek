// A disposable monorepo-shaped fixture. Time Git and parsing separately from browser rendering.
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { repository } from '../git.js'
import { parsePatch } from '../public/diff.js'
import assert from 'node:assert/strict'

const count = 20000
const dir = realpathSync(mkdtempSync(join(tmpdir(),'peek-bench-')))
const env = { ...process.env, GIT_CONFIG_GLOBAL:'/dev/null' }
for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR']) delete env[k]
const git = (...args) => execFileSync('git',args,{ cwd:dir, env, stdio:'pipe' })
function write(i,body) {
  const folder = join(dir,'packages','pkg-'+Math.floor(i/100))
  if (i%100 === 0) mkdirSync(folder,{recursive:true})
  writeFileSync(join(folder,i+'.ts'),body)
}
try {
  git('init','-b','main')
  git('config','core.fsmonitor','false')
  git('config','core.hooksPath','/dev/null')
  for (let i=0;i<count;i++) write(i,'export const value = 1\n')
  git('add','.')
  git('-c','user.name=Bench','-c','user.email=bench@example.invalid','commit','-qm','seed')
  const ask = await repository(dir)
  const {trees:[{id:tree}]} = await ask({op:'trees'})
  for (const changed of [100,10000]) {
    for (let i=0;i<changed;i++) write(i,'export const value = 2\n')
    const times = []
    for (let i=0;i<5;i++) {
      const start = performance.now()
      const others = ask({op:'others',tree}), log = ask({op:'log',tree})
      const {files,snapshot} = await ask({op:'files',tree})
      const listed = performance.now()
      assert.equal(files.length,changed)
      const patch = parsePatch(await ask({op:'diff',tree,snapshot,index:0}))
      assert.equal(patch.stats.added,1)
      const ready = performance.now()
      await Promise.all([others,log])
      times.push([listed-start,ready-listed,ready-start].map(Math.round))
    }
    console.log({count,changed,times,medianMs:times.map(t=>t[2]).sort((a,b)=>a-b)[2]})
  }
} finally { rmSync(dir,{recursive:true,force:true}) }
