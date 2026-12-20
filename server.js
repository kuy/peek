import { readAsset } from './assets.js'

export const assets = new Map(Object.entries({
  '/': 'text/html', '/style.css': 'text/css', '/diff.js': 'text/javascript', '/app.js': 'text/javascript'
}))

export function handler(request, token) {
  if (!token) throw new Error('Missing session token')
  return async (req, res) => {
    const authority = '127.0.0.1:' + req.socket.localPort
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
    function send(code, type, value) {
      res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' })
      res.end(value)
    }
    const deny = () => send(403, 'text/plain', 'Forbidden')
    if (req.headers.host !== authority || (req.headers.origin && req.headers.origin !== 'http://' + authority)) return deny()
    const control = new AbortController()
    res.on('close', () => { if (!res.writableEnded) control.abort() })
    try {
      if (req.method === 'GET' && assets.has(req.url)) {
        const name = req.url === '/' ? '/index.html' : req.url
        const body = await readAsset(name)
        send(200, assets.get(req.url), body)
      } else if (req.method === 'POST' && req.url === '/api') {
        if (req.headers['x-peek'] !== token) return deny()
        let body = ''
        req.setEncoding('utf8')
        for await (const chunk of req) {
          body += chunk
          if (body.length > 16384) return deny()
        }
        const result = await request(JSON.parse(body), control.signal)
        send(200, 'application/json', JSON.stringify({ result }))
      } else send(404, 'text/plain', 'Not found')
    } catch (e) {
      if (!control.signal.aborted) send(400, 'application/json', JSON.stringify({ error: e.message }))
    }
  }
}
