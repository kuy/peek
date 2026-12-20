import { execFileSync } from 'node:child_process'
import { copyFile, chmod, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from './build.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = join(root,'dist')
const main = join(dist,'twk.mjs')
const { version } = JSON.parse(await readFile(join(root,'package.json'),'utf8'))
const [target, runtime] = process.argv.slice(2)
const host = process.platform+'-'+process.arch
const platform = target || host
if (!/^(darwin|linux)-(arm64|x64)$/.test(platform) || (platform !== host && !runtime)) {
  throw new Error('Usage: npm run package [-- linux-x64 /path/to/node/bin/node]')
}
const executable = runtime ? resolve(runtime) : process.execPath
const name = 'twk-'+version+'-'+platform.replace('darwin','macos').replace('linux','ubuntu')
const directory = join(dist,name)
const output = join(directory,'twk')
const config = join(dist,name+'.json')
await mkdir(directory,{recursive:true})
await build(main)
await writeFile(config, JSON.stringify({
  main:basename(main), mainFormat:'module', executable, output, disableExperimentalSEAWarning:true,
  useCodeCache:false, useSnapshot:false, execArgvExtension:'none'
}))
execFileSync(process.execPath,['--build-sea='+config],{cwd:dist,stdio:'inherit'})
await rm(config)
await chmod(output,0o755)
if (platform.startsWith('darwin')) {
  execFileSync('codesign',['--force','--sign','-','--identifier','dev.kuy.twk',output],{stdio:'inherit'})
  execFileSync('codesign',['--verify','--strict',output],{stdio:'inherit'})
}
if (platform === host) execFileSync(output,['--help'],{stdio:'inherit'})
await copyFile(resolve(dirname(executable),'../LICENSE'),join(directory,'NODE-LICENSE.txt'))
await copyFile(join(root,'README.md'),join(directory,'README.md'))
const archive = join(dist,basename(directory)+'.tar.gz')
execFileSync('tar',['-czf',archive,'-C',dist,name+'/twk',name+'/README.md',name+'/NODE-LICENSE.txt'],{env:{...process.env,COPYFILE_DISABLE:'1'}})
console.log(archive)
