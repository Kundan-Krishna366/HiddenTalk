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
  const guests = await Promise.all(Array.from({length: 3}, () => post("room/join" + query, user)))
  assert.deepEqual(guests.map(g => g.status).sort(), [200, 200, 409])
  const members = guests.filter(g => g.ok)
  const guest = sessionCookie(members[0])
  const names = await Promise.all(members.map(async g => (await g.json()).username))
  assert.equal(new Set([...names, room.username]).size, 3)
  const rejoined = await post("room/join" + query, user, guest)
  const history = await rejoined.json()
  assert.equal(history.username, names[0])
  assert.equal(history.messages.length, 1)
  assert.equal(history.messages[0].text, message.text)
  assert.ok(!("token" in history.messages[0]))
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
  } finally {
    controller.abort()
  }
  const page = await fetch(base + "/api/messages" + query + "&before=1", {headers: { cookie: guest }})
  assert.equal(page.status, 200)
  assert.deepEqual((await page.json()).messages, history.messages)
  assert.equal((await close()).status, 200)
  closed = true
  assert.equal((await post("room/join" + query, user, guest)).status, 404)
})
