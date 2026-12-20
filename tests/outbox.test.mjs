import { test } from "node:test"
import assert from "node:assert/strict"
import { createOutbox } from "../src/lib/outbox.ts"

const roomId = "queue-test"
const storage = new Map()
const browser = new EventTarget()
const network = {onLine:false}
Object.defineProperties(globalThis, {
  navigator: { value:network, configurable:true },
  window: { value:browser, configurable:true },
  sessionStorage: { value:{
    setItem:(key,value) => storage.set(key,value),
    getItem:key => storage.get(key),
    removeItem:key => storage.delete(key),
  }, configurable:true },
})
function connect(outbox, confirm, rejoin = assert.fail) {
  outbox.restore(300, [])
  return outbox.connect({sender:"Test", confirm, rejoin, expired:assert.fail})
}

test("offline sends survive reload, a dropped acknowledgement, 429 and 503 in order", {timeout:10000}, async t => {
  const first = createOutbox(roomId)
  const stop = connect(first, assert.fail)
  first.enqueue("one")
  first.enqueue("two")
  first.enqueue("two")
  const ids = first.getSnapshot().items.map(m => m.clientId)
  assert.equal(new Set(ids).size, 3)
  stop()
  const second = createOutbox(roomId)
  const saved = new Map()
  const received = []
  let attempts = 0
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const data = JSON.parse(options.body)
    attempts++
    if (attempts === 2) return new Response(null,{status:429})
    if (attempts === 3) return new Response(null,{status:503})
    if (!saved.has(data.clientId)) saved.set(data.clientId,{...data,roomId,id:crypto.randomUUID()})
    if (attempts === 1) throw new TypeError("Connection lost after commit")
    return Response.json({message:saved.get(data.clientId)})
  })
  const done = Promise.withResolvers()
  t.after(connect(second, m => {
    received.push(m.clientId)
    if (received.length === 3) done.resolve()
  }))
  assert.equal(second.getSnapshot().items.length,3)
  network.onLine = true
  browser.dispatchEvent(new Event("online"))
  await done.promise
  assert.deepEqual(received,ids)
  assert.deepEqual([...saved.keys()],ids)
  assert.equal(storage.size,0)
  assert.equal(attempts,6)
})

test("rejoining reconciles a stored message and retries only the missing one", {timeout:3000}, async t => {
  network.onLine = true
  const outbox = createOutbox(roomId)
  const reconnect = Promise.withResolvers()
  const sent = Promise.withResolvers()
  const calls = []
  t.mock.method(globalThis,"fetch", async (_,options) => {
    const data = JSON.parse(options.body)
    calls.push(data.clientId)
    if (calls.length === 1) return new Response(null,{status:401})
    return Response.json({message:{...data,roomId,id:"confirmed"}})
  })
  const stop = connect(outbox, assert.fail, reconnect.resolve)
  outbox.enqueue("saved")
  outbox.enqueue("pending")
  const [first, second] = outbox.getSnapshot().items
  await reconnect.promise
  stop()
  outbox.restore(200, [first])
  t.after(outbox.connect({sender:"Test",confirm:sent.resolve,rejoin:assert.fail,expired:assert.fail}))
  await sent.promise
  assert.deepEqual(calls,[first.clientId,second.clientId])
  assert.equal(outbox.getSnapshot().items.length,0)
})

test("a realtime receipt unblocks the next send while the HTTP response is stalled", {timeout:2000}, async t => {
  network.onLine = true
  const outbox = createOutbox(roomId)
  const complete = Promise.withResolvers()
  const sent = []
  t.mock.method(globalThis, "fetch", async (_,options) => {
    const data = JSON.parse(options.body)
    sent.push(data.clientId)
    if (sent.length === 1) {
      return new Promise((_,reject) => options.signal.addEventListener("abort",() => reject(new Error("aborted"))))
    }
    return Response.json({message:{...data,roomId,id:"second"}})
  })
  t.after(connect(outbox,complete.resolve))
  outbox.enqueue("first")
  outbox.enqueue("second")
  const [first,second] = outbox.getSnapshot().items
  outbox.acknowledge(first)
  await complete.promise
  assert.deepEqual(sent,[first.clientId,second.clientId])
  assert.equal(outbox.getSnapshot().items.length,0)
})
