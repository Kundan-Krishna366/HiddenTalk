import { redis } from "./redis"
import type { Message, Typing } from "./realtime"

type Event = ["chat.message", Message] | ["chat.typing", Typing] | ["chat.destroy", {isDestroyed: true}]

const commitEvent = `
local meta, users, history, channel, rate, receipts = unpack(KEYS)
local ttl = redis.call("PTTL", meta)
if ttl <= 0 then return 404 end
local token, event, data = unpack(ARGV)
local admitted = false
for _, value in ipairs(cjson.decode(redis.call("HGET", meta, "connected"))) do
  if value == token then admitted = true break end
end
if not admitted then return 401 end
local member = redis.call("HGET", users, token)
if not member then return 401 end
local receipt
if event ~= "chat.destroy" then
  local body = cjson.decode(data)
  if member ~= body.sender then return 403 end
  if event == "chat.message" then
    receipt = token .. ":" .. body.clientId
    local index = redis.call("HGET", receipts, receipt)
    if index then return redis.call("LINDEX", history, index) end
  end
  local count = redis.call("INCR", rate)
  if count == 1 then redis.call("EXPIRE", rate, 1) end
  if count > 4 then return 429 end
end
if event == "chat.message" then
  local length = redis.call("RPUSH", history, data)
  redis.call("HSET", receipts, receipt, length - 1)
  redis.call("PEXPIRE", receipts, ttl)
  redis.call("PEXPIRE", history, ttl)
end
local id = redis.call("XADD", channel, "MAXLEN", "=", 200, "*", "data", data, "event", event, "channel", channel)
redis.call("PEXPIRE", channel, ttl)
local payload = '{"data":' .. data .. ',"event":"' .. event .. '","channel":"' .. channel .. '","id":"' .. id .. '"}'
redis.call("PUBLISH", channel, payload)
if event == "chat.destroy" then redis.call("DEL", meta, users, history, channel, receipts) end
if receipt then return data end
return 200
`

export function publish(roomId: string, token: string, ...[event, data]: Event) {
  return redis.eval<string[], number | Message>(commitEvent, [
    `meta:${roomId}`, `room:${roomId}:users`, `messages:${roomId}`, roomId,
    `rate:${roomId}:${token}:${event}`, `receipts:${roomId}`,
  ], [token, event, JSON.stringify(data)])
}
