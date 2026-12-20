// Build a self-contained, offline sample with real Git data from a disposable repository.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { repository } from '../git.js'

process.env.GIT_CONFIG_GLOBAL = '/dev/null'
for (const k of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR']) delete process.env[k]
const tmp = mkdtempSync(join(tmpdir(),'peek-demo-'))
const root = join(tmp,'atlas')
let cwd = root
const now = Math.floor(Date.now()/1000)
const git = (...args) => execFileSync('git',args,{ cwd, stdio:'pipe' })
function put(path,body) {
  mkdirSync(join(cwd,path,'..'),{recursive:true})
  writeFileSync(join(cwd,path),body)
}
function commit(subject,minutes,author) {
  git('add','.')
  const date = '@'+(now-minutes*60)+' +0900'
  execFileSync('git',['-c','user.name='+author,'-c','user.email=demo@example.invalid','commit','-qm',subject],{
    cwd,env:{...process.env,GIT_AUTHOR_DATE:date,GIT_COMMITTER_DATE:date}
  })
}
const source = `import { sleep } from './time'
import type { RequestOptions } from './types'

const DEFAULT_TIMEOUT = 5000
const MAX_RETRIES = 2

export async function request<T>(
  url: string,
  options: RequestOptions = {}
): Promise<T> {
  const { headers, method = 'GET' } = options
  const timeout = options.timeout ?? DEFAULT_TIMEOUT

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)

    try {
      const response = await fetch(url, {
        method,
        headers,
        signal: controller.signal,
      })

      if (response.ok) return await response.json()
      if (response.status !== 503) break
      await sleep(1000)
    } finally {
      clearTimeout(timer)
    }
  }

  throw new Error('Request failed')
}
`
async function build() {
  mkdirSync(root)
  git('init','-q','-b','main')
  git('config','core.fsmonitor','false')
  git('config','commit.gpgsign','false')
  git('config','core.hooksPath','/dev/null')
  const items = [
    ['README.md','# Atlas\n\nA client for the Atlas API.\n','Initialize Atlas workspace'],
    ['package.json','{ "name": "atlas", "version": "0.1.0" }\n','Set up package metadata'],
    ['src/lib/time.ts','export const sleep = (ms: number) =>\n  new Promise(resolve => setTimeout(resolve, ms))\n','Add async timing helpers'],
    ['src/lib/types.ts','export interface RequestOptions {\n  headers?: Record<string, string>\n  method?: string\n  timeout?: number\n}\n','Define request options'],
    ['src/lib/client.ts',source,'Implement HTTP client'],
    ['src/ui/theme.css',':root {\n  --accent: #3267de;\n  --radius: 6px;\n}\n','Introduce shared theme tokens'],
    ['src/ui/Status.tsx','export const Status = () => <span>Online</span>\n','Show network status'],
    ['src/config.json','{\n  "timeout": 5000,\n  "retries": 2\n}\n','Move defaults into config'],
    ['test/client.test.ts',"import { request } from '../src/lib/client'\n",'Set up client tests'],
    ['src/lib/format.ts','export const format = (ms: number) => ms + "ms"\n','Format request duration'],
    ['src/index.ts',"export { request } from './lib/client'\n",'Export client entry point'],
    ['docs/api.md','# API reference\n\nUse request() to fetch data.\n','Document request options'],
    ['src/lib/cache.ts','export const cache = new Map()\n','Add in-memory response cache'],
  ]
  for (const [i,[path,body,msg]] of items.entries()) {
    put(path,body)
    commit(msg,[12550,10920,9210,7410,5900,4520,3040,1700,1270,450,190,64,18][i],['Alex Chen','Yuki Sato','Mia Park'][i%3])
  }
  git('worktree','add','-q','-b','feat/retry',join(tmp,'retry'))
  git('worktree','add','-q','-b','fix/cache-key',join(tmp,'cache'))
  cwd = join(tmp,'retry')
  put('README.md','# Atlas\n\nA fast, typed client for the Atlas API.\n')
  put('src/lib/backoff.ts','export function backoff(attempt: number) {\n  return 500 * 2 ** attempt\n}\n')
  put('src/lib/types.ts',items[3][1].replace('  timeout','  retries?: number\n  timeout'))
  git('add','.')
  put('src/lib/client.ts',source.replace('5000','10000').replace('RETRIES = 2','RETRIES = 4')
    .replace('method = \'GET\'','method = \'GET\', retries = MAX_RETRIES').replace('<= MAX_RETRIES','<= retries')
    .replace('response.status !== 503','response.status < 500').replace('await sleep(1000)','const delay = 500 * 2 ** attempt\n      await sleep(delay)'))
  put('src/ui/Status.tsx',items[6][1].replace('Online','Connected'))
  put('src/ui/theme.css',items[5][1].replace('6px','8px'))
  put('test/client.test.ts',items[8][1]+"\ntest('retries failed requests', async () => {\n  await request('/health', { retries: 2 })\n})\n")
  put('test/backoff.test.ts',"import { backoff } from '../src/lib/backoff'\n\nexpect(backoff(2)).toBe(2000)\n")
  put('docs/retries.md','# Retry policy\n\nFailed requests use exponential backoff.\n')
  cwd = join(tmp,'cache')
  put('src/lib/cache.ts','export const cache = new Map<string, Response>()\n\nexport function key(url: string, method: string) {\n  return method + ":" + url\n}\n')
  const run = await repository(join(tmp,'retry'))
  const { name,trees } = await run({op:'trees'})
  const sample = { name, trees:[], now, files:{}, logs:{}, patches:{} }
  for (const t of trees) {
    const id = t.branch
    sample.trees.push({ ...t,id,path:'~/Projects/'+name+'/'+id })
    const log = await run({ op:'log',tree:t.id })
    sample.logs[id] = log
    for (const commit of [null,...log.map(c=>c.hash)]) {
      for (const op of commit ? ['files'] : ['files','others']) {
        const key = commit || (id+'/'+op)
        if (sample.files[key]) continue
        const result = await run({ tree:t.id,op,commit })
        sample.files[key] = result
        sample.patches[result.snapshot] = await Promise.all(result.files.map((_,index) => run({op:'diff',tree:t.id,snapshot:result.snapshot,index})))
      }
    }
  }
  return sample
}
function offline(data) {
  window.peekDemo = ({ op,tree,commit,snapshot,index,search,skip }) => {
    if (op === 'trees') return data
    if (op === 'log') return data.logs[tree].filter(c => c.subject.toLowerCase().includes(search.toLowerCase())).slice(skip,skip+80)
    if (op === 'diff') return data.patches[snapshot][index]
    return data.files[commit || tree+'/'+op]
  }
  window.peekDemo.now = data.now
}
try {
  const sample = await build()
  const get = path => readFileSync(new URL('../public/'+path, import.meta.url),'utf8')
  const script = '('+offline+')('+JSON.stringify(sample).replaceAll('<','\\u003c')+');\n'+
    get('diff.js').replaceAll('export function','function')+'\n'+get('app.js').replace(/^import .*\n/,'')
  const html = get('index.html')
    .replace('<link rel="stylesheet" href="style.css">',()=>'<style>'+get('style.css')+'</style>')
    .replace('<script type="module" src="app.js"></script>',()=>'<script type="module">'+script+'</script>')
  writeFileSync(new URL('../demo.html',import.meta.url),html)
  console.log('Generated demo.html')
} finally {
  rmSync(tmp,{recursive:true,force:true})
}
