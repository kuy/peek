import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { handler } from '../server.js'

// Exercise the HTTP adapter without needing a listening socket.
test('only same-origin requests with a session token can read Git data',async () => {
  let calls = 0
  const token = 'test-launch-token'
  const serve = handler(async body => { calls++; return body.op },token)
  async function send(url,headers = {},method = 'GET') {
    const req = Object.assign(Readable.from(['{"op":"trees"}']),{
      socket:{ localPort:4321 }, headers:{host:'127.0.0.1:4321',...headers},method,url
    })
    const res = Object.assign(new EventEmitter(),{
      setHeader(){}, writeHead(code){ this.code = code }, end(data){ this.body = data }
    })
    await serve(req,res)
    return res
  }
  const index = await send('/')
  assert.equal(index.code,200)
  assert.ok(!index.body.includes(token))
  for (const url of ['/style.css','/diff.js','/app.js']) assert.equal((await send(url)).code,200)
  assert.equal((await send('/../git.js')).code,404)
  assert.equal((await send('/',{host:'example.com'})).code,403)
  assert.equal((await send('/api',{},'POST')).code,403)
  assert.equal((await send('/api',{'x-peek':token,origin:'https://example.com'},'POST')).code,403)
  const res = await send('/api',{'x-peek':token,origin:'http://127.0.0.1:4321'},'POST')
  assert.equal(calls,1)
  assert.deepEqual(JSON.parse(res.body),{ result:'trees' })
})
