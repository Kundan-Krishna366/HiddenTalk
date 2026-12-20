import { test } from "node:test"
import assert from "node:assert/strict"

const base = `http://127.0.0.1:${Number(process.env.PORT || 3000)}`
function post(path, body, cookie = "") {
  return fetch(base + "/api/" + path, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

function sessionCookie(response) {
  const cookie = response.headers.get("set-cookie")
  assert.ok(cookie?.includes("HttpOnly") && cookie.includes("Max-Age="))
  return cookie.split(";")[0]
}

test("create, chat, join concurrently, reload and close", async (t) => {
  const user = { sender: "TestPanda" }
  const created = await post("room", user)
  assert.equal(created.status, 200)
  const owner = sessionCookie(created)
  const room = await created.json()
  const query = "?roomId=" + room.roomId
  const close = () => fetch(base + "/api/room" + query, {
    method: "DELETE", headers: { cookie: owner },
  })
  let closed = false
  t.after(async () => { if (!closed) await close() })
  assert.equal(room.username, user.sender)
  assert.equal(room.ttl, 1800)
  assert.deepEqual(room.messages, [])
  const message = { ...user, text: "test message", clientId: crypto.randomUUID() }
  const sent = await post("messages" + query, message, owner)
  assert.equal(sent.status, 200)
  const confirmed = await sent.json()
  assert.equal(confirmed.message.clientId, message.clientId)
  const retried = await post("messages" + query, message, owner)
  assert.equal(retried.status, 200)
  assert.deepEqual(await retried.json(), confirmed)
  const guests = await Promise.all(Array.from({length: 5}, () => post("room/join" + query, user)))
  assert.deepEqual(guests.map(g => g.status).sort(), [200, 200, 200, 200, 409])
  const members = guests.filter(g => g.ok)
  const guest = sessionCookie(members[0])
  const sessions = await Promise.all(members.map(g => g.json()))
  const names = sessions.map(s => s.username)
  assert.equal(new Set([...names, room.username]).size, 5)
  const rejoined = await post("room/join" + query, user, guest)
  const history = await rejoined.json()
  assert.equal(history.username, names[0])
  assert.equal(history.messages.length, 1)
  assert.equal(history.messages[0].text, message.text)
  assert.ok(!("token" in history.messages[0]))
  const presence = (cookie, tab, active = true, sequence = 1) =>
    post("room/presence" + query, { tab, active, sequence }, cookie)
  assert.equal((await presence("", room.tab)).status, 401)
  assert.equal((await presence(owner + "x", room.tab)).status, 401)
  assert.equal((await presence(owner, history.tab)).status, 401)
  assert.equal((await (await presence(owner, room.tab)).json()).active, 5)
  const page = await fetch(base + "/api/messages" + query + "&before=1", {headers: { cookie: guest }})
  assert.equal(page.status, 200)
  assert.deepEqual((await page.json()).messages, history.messages)
  const controller = new AbortController()
  const stream = await fetch(base + "/api/realtime?channel=" + room.roomId, {
    headers: { cookie: guest },
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
  })
  assert.equal(stream.status, 200)
  try {
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
    let received = ""
    while (!received.includes(message.clientId)) {
      const chunk = await reader.read()
      assert.ok(!chunk.done)
      received += chunk.value
    }
    const firstLeave = await presence(guest, sessions[0].tab, false, 3)
    assert.equal((await firstLeave.json()).active, 5)
    assert.equal((await presence(guest, sessions[0].tab, true, 2)).status, 401)
    assert.equal((await post("room/join" + query, user)).status, 409)
    const secondLeave = await presence(guest, history.tab, false)
    assert.equal((await secondLeave.json()).active, 4)
    const contenders = await Promise.all(Array.from({length: 4}, () => post("room/join" + query, user)))
    assert.deepEqual(contenders.map(r => r.status).sort(), [200, 409, 409, 409])
    assert.equal((await post("room/join" + query, user, guest)).status, 409)
    assert.equal((await presence(guest, history.tab, true, 2)).status, 401)
    assert.equal((await fetch(base + "/api/messages" + query, {headers:{cookie:guest}})).status, 401)
    assert.equal((await post("messages" + query, {...message, sender:names[0]}, guest)).status, 401)
    assert.equal((await (await presence(owner, room.tab, true, 2)).json()).active, 5)
    const later = {...message, text:"after departure", clientId:crypto.randomUUID()}
    assert.equal((await post("messages" + query, later, owner)).status, 200)
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      received += chunk.value
    }
    assert.ok(received.includes("chat.presence"))
    assert.ok(!received.includes(later.clientId))
    assert.ok(!received.includes(owner.split("=")[1]))
  } finally {
    controller.abort()
  }
  assert.equal((await close()).status, 200)
  closed = true
  assert.equal((await presence(owner, room.tab)).status, 404)
  assert.equal((await post("room/join" + query, user, guest)).status, 404)
})

test("a dropped connection frees one spot after its last heartbeat", async t => {
  const created = await post("room", {sender:"TimeoutTest"})
  const owner = sessionCookie(created)
  const room = await created.json()
  const query = "?roomId=" + room.roomId
  t.after(() => fetch(base + "/api/room" + query, {method:"DELETE", headers:{cookie:owner}}))
  const join = () => post("room/join" + query, {sender:"Guest"})
  const guests = await Promise.all(Array.from({length:4}, join))
  const sessions = await Promise.all(guests.map(async response => ({
    cookie: sessionCookie(response), tab: (await response.json()).tab,
  })))
  const dropped = sessions.pop()
  sessions.push({cookie:owner, tab:room.tab})
  const beat = ({cookie, tab}, sequence) =>
    post("room/presence" + query, {tab, sequence, active:true}, cookie)
  assert.equal((await join()).status, 409)
  for (let sequence = 1; sequence <= 3; sequence++) {
    await new Promise(resolve => setTimeout(resolve, 10200))
    const results = await Promise.all(sessions.map(s => beat(s, sequence)))
    assert.ok(results.every(r => r.ok))
  }
  const replacement = await join()
  assert.equal(replacement.status, 200)
  assert.equal((await replacement.json()).presence.active, 5)
  assert.equal((await beat(dropped, 1)).status, 401)
  assert.equal((await join()).status, 409)
})

test("a lost response and a new room cookie cannot duplicate a committed send", async t => {
  const user = { sender:"RecoveryTest" }
  const created = await post("room", user)
  const original = sessionCookie(created)
  const room = await created.json()
  const query = "?roomId=" + room.roomId
  let cookie = original
  t.after(() => fetch(base + "/api/room" + query, {method:"DELETE", headers:{cookie}}))
  const body = {...user, text:"reconnect 🐼", clientId:crypto.randomUUID()}
  const initial = await post("messages" + query, body, cookie)
  assert.equal(initial.status,200)
  const saved = await initial.json()
  assert.equal(saved.message.position,0)
  const leave = await post("room/presence" + query,{tab:room.tab,active:false,sequence:1},cookie)
  assert.equal((await leave.json()).active,0)
  const joined = await post("room/join" + query,user,original)
  cookie = sessionCookie(joined)
  assert.notEqual(cookie, original)
  const session = await joined.json()
  const results = await Promise.all(Array.from({length:6}, () => post("messages" + query,body,cookie)))
  for (const r of results) assert.deepEqual(await r.json(),saved)
  const another = await post("messages" + query,{...body,clientId:crypto.randomUUID()},cookie)
  assert.equal((await another.json()).message.position,1)
  const report = await post("room/presence" + query,{tab:session.tab,active:true,sequence:1},cookie)
  const state = await report.json()
  assert.equal(state.count,2)
  assert.equal(state.active,1)
  const page = await fetch(base + "/api/room/bootstrap" + query + "&after=1",{headers:{cookie}})
  assert.deepEqual((await page.json()).messages.map(m=>m.position),[1])
})
