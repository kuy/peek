import { parsePatch, spans } from './diff.js'

const $ = id => document.getElementById(id)
const escapeHTML = str => String(str).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c])
const icons = {
  branch:'M6 3v12m12-6c0 6-12 2-12 6 M6 15a3 3 0 1 0 .01 0 M18 3a3 3 0 1 0 .01 0',
  home:'M3 10l9-7 9 7v11h-6v-7H9v7H3z',
  repo:'M5 18V5a2 2 0 0 1 2-2h12v18H7a2 2 0 1 1 0-4h12 M9 7v6',
  refresh:'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  moon:'M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z',
  sun:'M12 7a5 5 0 1 0 .01 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5M18.5 18.5 20 20M4 20l1.5-1.5M18.5 5.5 20 4',
  keyboard:'M2 5h20v14H2z M6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8',
  history:'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2',
  search:'M10.5 3a7.5 7.5 0 1 0 .01 0M16 16l5 5',
  files:'M8 3h8l5 5v10H8zM16 3v5h5M4 7v15h12',
  copy:'M9 9h12v12H9zM5 15H3V3h12v2',
  unified:'M3 4h18v16H3zM3 12h18', split:'M3 4h18v16H3zM12 4v16',
  up:'M6 15l6-6 6 6', down:'M6 9l6 6 6-6', right:'M9 6l6 6-6 6',
  tree:'M4 3h7v5H4zM7 8v11h5M7 13h5M13 11h7v4h-7zM13 17h7v4h-7z',
  working:'M12 3a9 9 0 1 1-.01 0M12 9a3 3 0 1 1-.01 0',
  folder:'M2 5h8l2 2h10v13H2z', file:'M5 3h9l5 5v13H5zM14 3v5h5',
  x:'M5 5l14 14M19 5 5 19'
}
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>'
for (const el of document.querySelectorAll('[data-icon]')) {
  el.innerHTML = icon(el.dataset.icon)
  if (el.title) el.setAttribute('aria-label',el.title)
}
function typeIcon(name) {
  const ext = name.split('.').pop().toLowerCase()
  const tag = ({ts:'TS',tsx:'⚛',js:'JS',jsx:'⚛',json:'{}',css:'#',scss:'#',md:'M↓',py:'Py',rs:'Rs',go:'Go',rb:'◆',yml:'≡',yaml:'≡',html:'<>'})[ext]
  return '<span class="type '+(ext === 'js' || ext === 'json' ? 'js' : ext === 'css' ? 'css' : '')+'">'+(typeof tag === 'string' ? escapeHTML(tag) : icon('file'))+'</span>'
}
const notice = (id, msg) => { $(id).innerHTML = '<div class="notice">'+escapeHTML(msg)+'</div>' }
const active = (id, on) => $(id).setAttribute('aria-pressed', String(on))
const demo = window.peekDemo
const token = demo ? '' : window.location.hash.slice(1)
if (demo) $('openRepo').disabled = true
const state = { tree:null, commit:null, logs:[], files:[], file:null, patch:null,
  layout:'unified', chars:true, treeView:false, folded:new Set(), list:[], hunk:0 }
const pending = new Map()
function abort(...keys) {
  for (const key of keys) {
    pending.get(key)?.abort()
    pending.delete(key)
  }
}
async function load(op, params, done, error) {
  abort(op)
  const control = new AbortController()
  pending.set(op,control)
  const args = { tree:state.tree?.id, op, ...params }
  try {
    let result
    if (demo) {
      result = await demo(args)
    } else {
      const response = await fetch('/api', { method:'POST', headers:{ 'X-Peek':token }, body:JSON.stringify(args), signal:control.signal })
      if (!response.ok && response.status === 403) throw new Error('Open the complete URL printed by peek.')
      const body = await response.json()
      if (body.error) throw new Error(body.error)
      result = body.result
    }
    if (!control.signal.aborted) done(result)
  } catch (err) {
    if (!control.signal.aborted) error(err.message)
  } finally {
    if (pending.get(op) === control) pending.delete(op)
  }
}

// Keep just the visible rows and a small buffer in the DOM. Reuse nodes across scroll events.
function virtual(id) {
  const box = $(id)
  let inner, size, row, top, nodes, after
  function paint() {
    if (!inner?.isConnected) return
    const low = Math.max(0, Math.floor(box.scrollTop/size)-10)
    const high = Math.min(top, Math.ceil((box.scrollTop+box.clientHeight)/size)+10)
    for (const [i, node] of nodes) {
      if (i < low || i >= high) { node.remove(); nodes.delete(i) }
    }
    for (let i = low; i < high; i++) {
      if (nodes.has(i)) continue
      const node = row(i)
      node.style.top = (i*size)+'px'
      nodes.set(i,node)
      inner.append(node)
    }
    after?.()
  }
  box.addEventListener('scroll',paint)
  new ResizeObserver(paint).observe(box)
  return (count, height, render, scroll = 0, width = '', callback) => {
    top = count; size = height; row = render; nodes = new Map(); after = callback
    inner = document.createElement('div')
    inner.className = 'virtual'
    inner.style.height = count*height+'px'
    if (width) inner.style.minWidth = width
    box.replaceChildren(inner)
    box.scrollTop = scroll
    paint()
  }
}
const timeline = virtual('timeline'), paths = virtual('paths'), diff = virtual('diff')
function button(cls, title, html, onclick) {
  const el = document.createElement('button')
  el.className = cls; el.title = title; el.innerHTML = html; el.onclick = onclick
  return el
}
let directoryView
function info(text, error=false) {
  $('repoInfo').textContent = text
  $('repoInfo').classList.toggle('error',error)
}
function renderFolders() {
  if (!directoryView) return
  const showHidden = $('hiddenFolders').checked
  const nodes = directoryView.folders.filter(f => showHidden || !f.name.startsWith('.')).map(f => {
    const row = button('',f.path,icon('folder')+'<span class="trunc">'+escapeHTML(f.name)+'</span>'+icon('right'),() => browse(f.path))
    row.type = 'button'
    return row
  })
  $('folders').replaceChildren(...nodes)
  $('folders').scrollTop = 0
  if (!nodes.length) notice('folders','No subfolders')
}
function browse(path, warning='') {
  $('location').value = path
  info('Loading folders…')
  load('browse',{ path },result => {
    directoryView = result
    $('location').value = result.path
    $('parent').disabled = result.path === result.parent
    renderFolders()
    info(warning || (result.root ? 'Git repository detected' : 'Choose a folder or enter a repository path.'),!!warning)
  },error => info(error,true))
}
function showPicker(warning='') {
  if (demo || $('picker').open) return
  $('picker').showModal()
  browse(state.tree?.path || '~',warning)
  $('location').focus()
}
$('home').onclick = () => browse('~')
$('parent').onclick = () => browse(directoryView?.parent || '~')
$('go').onclick = () => browse($('location').value)
$('location').oninput = () => { abort('browse'); info('Go lists subfolders. Open repository loads the working tree.') }
$('hiddenFolders').onchange = renderFolders
$('openRepo').onclick = () => showPicker()
$('cancelPicker').onclick = () => $('picker').close()
$('picker').oncancel = e => { if (pending.has('open')) e.preventDefault() }
$('picker').onclose = () => abort('browse')
$('repoForm').onsubmit = e => {
  e.preventDefault()
  if (pending.has('open')) return
  abort('trees','browse')
  $('refresh').disabled = false
  const busy = value => { for (const el of $('repoForm').elements) el.disabled = value }
  const path = $('location').value
  busy(true)
  info('Opening repository…')
  load('open',{path}, result => {
    busy(false)
    $('picker').close()
    clearTimeout(timer)
    applyTrees(result,false)
  },error => {
    busy(false)
    info(error,true)
  })
}
function applyTrees({ name,trees,message },keep) {
  $('refresh').disabled = false
  if (!trees.length) {
    notice('diff','Select a local Git repository to view changes.')
    showPicker(message)
    return
  }
  $('name').textContent = name
  document.title = name
  $('tabs').replaceChildren(...trees.map(tree => {
    const el = button('',tree.path,icon('branch')+'<span>'+escapeHTML(tree.branch)+'</span>',() => switchTree(tree))
    el.dataset.tree = tree.id
    return el
  }))
  const tree = (keep && trees.find(t => t.id === state.tree?.id)) || trees.find(t => t.current) || trees[0]
  switchTree(tree,keep && tree.id === state.tree?.id)
}
function refresh() {
  $('refresh').disabled = true
  load('trees',{},result => applyTrees(result,true),err => {
    $('refresh').disabled = false
    notice('diff',err)
  })
}
function switchTree(tree, keep = false) {
  state.tree = tree
  for (const tab of $('tabs').children) {
    const current = tab.dataset.tree === tree.id
    tab.classList.toggle('active', current)
    tab.setAttribute('aria-current',String(current))
    if (current) tab.scrollIntoView({ block:'nearest',inline:'nearest' })
  }
  $('message').textContent = demo ? 'Demo repository' : tree.path
  $('message').title = tree.path
  if (!keep) { $('search').value = ''; $('searchBox').hidden = true; $('filter').value = '' }
  historyPage()
  choose(keep ? state.commit : null,keep)
}
function ago(time) {
  const seconds = Math.max(0, Math.floor((demo?.now ?? Date.now()/1000)-time))
  if (seconds < 60) return 'now'
  for (const [scale,unit] of [[31536000,'y'],[2592000,'mo'],[86400,'d'],[3600,'h'],[60,'m']]) {
    if (seconds >= scale) return Math.floor(seconds/scale)+unit+' ago'
  }
}
function historyPage(more = false) {
  if (!more) { state.logs = []; state.more = false; $('timeline').scrollTop = 0; renderLog() }
  load('log', { skip:state.logs.length, search:$('search').value }, logs => {
    state.more = logs.length === 80
    state.logs.push(...logs)
    renderLog()
  }, err => { $('message').textContent = err })
}
function renderLog() {
  const logs = state.logs
  timeline(1+logs.length+Number(state.more),64,i => {
    if (!i) return button('commit working'+(!state.commit?' active':''),'Working tree',
      icon('working')+'<span class="title">Working tree</span><span class="sub">Uncommitted changes</span>', () => choose(null))
    const c = logs[i-1]
    if (!c) return button('more','','Load more',() => historyPage(true))
    return button('commit'+(c.hash === state.tree.head?' head':'')+(c.hash === state.commit?' active':''),
      c.subject+'\n'+c.hash+'\n'+c.author+' · '+new Date(c.time*1000).toLocaleString(),
      '<span class="title">'+escapeHTML(c.subject || '(empty message)')+'</span><span class="sub"><code>'+c.hash.slice(0,7)+'</code><span class="trunc">'+escapeHTML(c.author)+'</span><time>'+ago(c.time)+'</time></span>',
      () => choose(c.hash))
  },$('timeline').scrollTop)
}
const key = f => f.group+'\0'+f.path
function choose(commit,keep = false) {
  abort('files','others','diff')
  const previous = keep && state.file && key(state.file)
  state.commit = commit; state.files = []; state.file = null
  state.folded.clear()
  $('branch').innerHTML = icon('branch')+'<span class="trunc">'+escapeHTML(state.tree.branch)+'</span><code>'+escapeHTML((commit || state.tree.head || '').slice(0,7))+'</code>'
  if (!keep) $('filter').value = ''
  $('paths').scrollTop = 0
  $('total').textContent = '…'
  state.list = []
  renderLog()
  notice('paths','Loading changes…')
  clearDiff('Loading changes…')
  let remaining = commit ? 1 : 2
  const errors = []
  function receive(data, err) {
    remaining--
    if (err) errors.push(err)
    if (data) {
      const batch = data.files.map((f,index) => ({ ...f, index, snapshot:data.snapshot }))
      state.files = batch[0]?.group === 'Untracked' ? state.files.concat(batch) : batch.concat(state.files)
    }
    $('total').textContent = state.files.length
    if (!state.files.length) {
      if (!remaining) {
        const msg = errors.join('\n') || (commit ? 'No changes in this commit' : 'Working tree clean')
        notice('paths',msg); clearDiff(msg)
      }
      return
    }
    if (errors.length) $('message').textContent = errors.join(' · ')
    const saved = previous && state.files.find(f => key(f) === previous)
    if (!state.file && (saved || !remaining || (!previous && state.files[0].group !== 'Untracked'))) {
      renderFiles()
      select(saved || state.list.find(row => row.f)?.f || state.files[0])
    } else renderFiles()
  }
  for (const op of commit ? ['files'] : ['files','others']) {
    load(op, { commit }, data => receive(data), msg => receive(null,msg))
  }
}
function renderFiles() {
  const rows = [], groups = new Map()
  const query = $('filter').value.toLowerCase()
  for (const f of state.files) {
    if (query && !f.path.toLowerCase().includes(query)) continue
    if (!groups.has(f.group)) groups.set(f.group,[])
    groups.get(f.group).push(f)
  }
  function folders(files, prefix, depth) {
    const dirs = new Map(), local = []
    for (const f of files) {
      const slash = f.path.indexOf('/',prefix.length)
      if (slash < 0 || depth >= 20) { local.push(f); continue }
      const path = f.path.slice(0,slash+1)
      if (!dirs.has(path)) dirs.set(path,[])
      dirs.get(path).push(f)
    }
    for (const [path,items] of dirs) {
      const id = items[0].group+'\0'+path
      rows.push({ group:path.slice(prefix.length,-1), id, depth })
      if (!state.folded.has(id)) folders(items,path,depth+1)
    }
    for (const f of local) rows.push({ f, depth })
  }
  for (const group of ['Conflicts','Unstaged','Staged','Untracked','Changed files']) {
    const files = groups.get(group)
    if (!files) continue
    rows.push({ group,id:group,count:files.length })
    if (state.folded.has(group)) continue
    if (state.treeView) folders(files,'',0)
    else for (const f of files) rows.push({ f })
  }
  state.list = rows
  for (const [index,row] of rows.entries()) if (row.f) row.f.position = index
  if (!rows.length) { notice('paths','No matching files'); return }
  paths(rows.length,34,i => {
    const { f,group,id,count,depth } = rows[i]
    const inset = Math.min(7,depth || 0)*13 + 14
    if (!f) {
      const collapsed = state.folded.has(id)
      const el = button(count ? 'group' : 'folder entry',group,icon(collapsed?'right':'down')+
        (count?'':icon('folder'))+'<span class="trunc">'+escapeHTML(group)+'</span>'+(count ? '<span class="badge">'+count+'</span>' : ''), () => {
          if (collapsed) state.folded.delete(id)
          else state.folded.add(id)
          renderFiles()
        })
      el.style.height = '34px'
      el.style.paddingLeft = inset+'px'
      el.setAttribute('aria-expanded',String(!collapsed))
      return el
    }
    const pos = f.path.lastIndexOf('/')+1
    const el = button('entry'+(state.file === f?' active':''), (f.old ? f.old+' → ' : '')+f.path,
      typeIcon(f.path)+'<span class="base">'+escapeHTML(f.path.slice(pos))+'</span>'+
      (pos && !state.treeView ? '<span class="dir"><bdi>'+escapeHTML(f.path.slice(0,pos-1))+'</bdi></span>' : '')+
      '<span class="status '+(f.status === '?'?'Q':escapeHTML(f.status))+'">'+escapeHTML(f.status)+'</span>',() => select(f))
    el.dataset.row = i
    el.style.paddingLeft = inset+'px'
    return el
  },$('paths').scrollTop)
}
function clearDiff(msg) {
  state.patch = null; state.hunk = 0
  $('path').textContent = ''; $('stats').textContent = ''; $('count').textContent = ''
  $('prev').disabled = $('next').disabled = $('copy').hidden = true
  $('diff').scrollLeft = 0
  $('diff').classList.toggle('side-by-side',false)
  notice('diff', msg)
}
function select(f) {
  state.file = f
  for (const el of $('paths').querySelectorAll('[data-row]')) {
    el.classList.toggle('active',state.list[el.dataset.row].f === f)
  }
  clearDiff('Loading diff…')
  const pos = f.path.lastIndexOf('/')+1
  $('path').innerHTML = typeIcon(f.path)+'<span class="dir"><bdi>'+escapeHTML(f.path.slice(0,pos))+'</bdi></span><span class="base">'+escapeHTML(f.path.slice(pos))+'</span>'
  $('path').title = f.path+' · '+f.group
  $('copy').hidden = false
  load('diff',{ snapshot:f.snapshot, index:f.index }, raw => {
    state.patch = parsePatch(raw)
    const { stats,meta,hunks } = state.patch
    $('stats').innerHTML = '<span class="positive">+'+stats.added+'</span> &nbsp;<span class="negative">−'+stats.removed+'</span>'
    if (!hunks.length) { notice('diff',meta.join('\n')); return }
    renderDiff()
  },msg => notice('diff',msg))
}
const lex = /\/\/.*|#[^\s].*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`|\b(?:const|let|var|function|return|import|export|default|from|type|interface|class|async|await|if|else|for|of|in|def|fn|pub|use|new|true|false|null|undefined|try|catch|throw|void|string|number|boolean|extends|as|readonly|static)\b|\b\d+(?:\.\d+)?\b/g
function highlight(src) {
  if (src.length > 1500) return escapeHTML(src)
  let out = '', last = 0
  for (const m of src.matchAll(lex)) {
    const text = m[0]
    const cls = /^['"`]/.test(text)?'str':/^[#\/]/.test(text)?'comment':/^\d/.test(text)?'num':'kw'
    out += escapeHTML(src.slice(last,m.index))+'<span class="'+cls+'">'+escapeHTML(text)+'</span>'
    last = m.index+text.length
  }
  return out+escapeHTML(src.slice(last))
}
function cell(row, side) {
  if (!row) return '<div class="cell empty"></div>'
  const gutter = n => '<span class="gutter">'+(n || '')+'</span>'
  let content
  if (state.chars && row.pair) {
    const [a,b] = row.pair
    if (!row.spans) [a.spans,b.spans] = spans(a.text,b.text)
    content = row.spans.map(([s,changed]) => changed?'<mark>'+escapeHTML(s)+'</mark>':highlight(s)).join('')
  } else content = highlight(row.text)
  return '<div class="cell '+row.kind+'">'+(side?gutter(row[side]):gutter(row.a)+gutter(row.b))+
    '<span class="sign">'+(row.kind === 'del'?'−':row.kind === 'add'?'+':'')+'</span><span class="code"><span>'+content+'</span></span></div>'
}
function updateHunk() {
  if (!state.patch) return
  if (state.layout === 'split') $('diff').style.setProperty('--offset',$('diff').scrollLeft+'px')
  const hunks = state.patch.hunks
  const pos = $('diff').scrollTop/23
  let index = 0, hi = hunks.length
  while (index+1 < hi) {
    const mid = (index+hi) >> 1
    if (hunks[mid][state.layout] <= pos+.1) index = mid
    else hi = mid
  }
  const end = $('diff').scrollHeight-$('diff').clientHeight
  if (pos*23 >= end-1 && hunks[state.hunk]?.[state.layout] >= pos) index = state.hunk
  state.hunk = index
  $('count').textContent = (index+1)+' / '+hunks.length
  $('prev').disabled = !index
  $('next').disabled = index === hunks.length-1
}
function jump(i) {
  const hunk = state.patch?.hunks[i]
  if (!hunk) return
  state.hunk = i
  $('diff').scrollTop = hunk[state.layout]*23
  updateHunk()
}
function renderDiff(scroll = 0) {
  if (!state.patch?.hunks.length) return
  const rows = state.patch[state.layout]
  const split = state.layout === 'split'
  if (!state.patch.columns) {
    let longest = 0
    for (const row of state.patch.unified) {
      const width = row.text.length + (row.text.includes('\t') ? (row.text.split('\t').length-1)*3 : 0)
      // Leave room for full-width glyphs in side-by-side mode.
      const extra = /[^\x00-\x7f]/.test(row.text) ? row.text.replace(/[\x00-\x7f]/g,'').length : 0
      longest = Math.max(longest,width+extra)
    }
    state.patch.columns = longest
  }
  $('diff').classList.toggle('side-by-side',split)
  // Each split pane has half the viewport. The scrollbar travels by one pane's excess width.
  const width = 'calc('+(split?'50cqw + 90px':'145px')+' + '+state.patch.columns+'ch)'
  diff(rows.length,23,i => {
    const r = rows[i], el = document.createElement('div')
    el.className = 'row'
    if (r.kind === 'hunk') {
      el.classList.add('hunk')
      el.innerHTML = '<span class="hash">@@</span>'+escapeHTML(r.text.slice(3))
    } else el.innerHTML = split ? cell(r.l,'a')+cell(r.r,'b') : cell(r)
    return el
  },scroll,width,updateHunk)
}
function layout(value) {
  const hunk = state.patch?.hunks[state.hunk]
  const offset = $('diff').scrollTop - (hunk?.[state.layout] || 0)*23
  state.layout = value
  active('unified',value === 'unified'); active('split',value === 'split')
  $('diff').scrollLeft = 0
  renderDiff(Math.max(0,(hunk?.[value] || 0)*23+offset))
}
function characters(on) {
  state.chars = on; active('line',!on); active('char',on)
  renderDiff($('diff').scrollTop)
}
function step(n) {
  const rows = state.list
  let i = state.file?.position
  if (i === undefined || rows[i]?.f !== state.file) i = n < 0 ? rows.length : -1
  for (i += n; rows[i]; i += n) {
    if (!rows[i].f) continue
    select(rows[i].f)
    const box = $('paths')
    if (i*34 < box.scrollTop) box.scrollTop = i*34
    if (i*34 + 34 > box.scrollTop + box.clientHeight) box.scrollTop = (i+1)*34-box.clientHeight
    break
  }
}
function theme(dark) {
  document.documentElement.classList.toggle('dark',dark)
  $('theme').innerHTML = icon(dark?'sun':'moon')
  try { localStorage.setItem('peek-dark',String(dark)) } catch {}
}
try { theme(localStorage.getItem('peek-dark') === 'true') } catch {}
$('theme').onclick = () => theme(!document.documentElement.classList.contains('dark'))
$('refresh').onclick = refresh
$('keys').onclick = () => $('shortcuts').showModal()
$('close').onclick = () => $('shortcuts').close()
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(state.file.path)
    $('message').textContent = 'Path copied'
  } catch { $('message').textContent = state.file.path }
}
$('tree').onclick = () => {
  state.treeView = !state.treeView
  active('tree',state.treeView)
  state.folded.clear(); renderFiles()
}
$('find').onclick = () => {
  $('searchBox').hidden = !$('searchBox').hidden
  if (!$('searchBox').hidden) $('search').focus()
  else if ($('search').value) { $('search').value = ''; historyPage() }
}
let timer
$('search').oninput = () => { clearTimeout(timer); timer = setTimeout(() => historyPage(),200) }
$('filter').oninput = () => { state.folded.clear(); $('paths').scrollTop = 0; renderFiles() }
$('prev').onclick = () => jump(state.hunk-1)
$('next').onclick = () => jump(state.hunk+1)
$('unified').onclick = () => layout('unified')
$('split').onclick = () => layout('split')
$('char').onclick = () => characters(true)
$('line').onclick = () => characters(false)
document.addEventListener('keydown', e => {
  if ($('picker').open || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || $('shortcuts').open) return
  if (!e.target.matches('input') && e.key === 'o') { showPicker(); return }
  if (!state.tree) return
  if (e.target.matches('input')) {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.target.value = ''; e.target.oninput(); e.target.blur()
    } else if (e.key === 'Enter' && e.target === $('filter')) {
      const first = state.list.find(r => r.f)
      if (first) { select(first.f); e.target.blur() }
    }
    return
  }
  const action = new Map([
    ['j',() => step(1)],['ArrowDown',() => step(1)],['k',() => step(-1)],['ArrowUp',() => step(-1)],
    ['[',$('prev').onclick],[']',$('next').onclick],['?', $('keys').onclick],
    ['s',() => layout(state.layout === 'split'?'unified':'split')],['c',() => characters(!state.chars)],
    ['/',() => $('filter').focus()],['r',refresh],['w',() => { $('timeline').scrollTop = 0; choose(null) }]
  ]).get(e.key)
  if (action) { e.preventDefault(); action() }
})
refresh()
