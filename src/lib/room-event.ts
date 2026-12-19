import { redis } from "./redis"
import type { Message, Typing } from "./realtime"

type Event = ["chat.message", Message] | ["chat.typing", Typing] | ["chat.destroy", {isDestroyed: true}]

// Commit the message, Upstash Realtime stream entry and notification together.
// The stream uses the same absolute lifetime as the room, including typing
// events. A concurrent close must never recreate either copy of the history.
const commitEvent = `
local meta, users, history, channel, rate = unpack(KEYS)
local ttl = redis.call("PTTL", meta)
if ttl <= 0 then return 404 end
local token, event, data = unpack(ARGV)
if event ~= "chat.destroy" then
  if redis.call("HGET", users, token) ~= cjson.decode(data).sender then return 403 end
  local count = redis.call("INCR", rate)
  if count == 1 then redis.call("EXPIRE", rate, 1) end
  if count > 4 then return 429 end
end
if event == "chat.message" then
  redis.call("RPUSH", history, data)
  redis.call("PEXPIRE", history, ttl)
end
local id = redis.call("XADD", channel, "MAXLEN", "=", 200, "*", "data", data, "event", event, "channel", channel)
redis.call("PEXPIRE", channel, ttl)
local payload = '{"data":' .. data .. ',"event":"' .. event .. '","channel":"' .. channel .. '","id":"' .. id .. '"}'
redis.call("PUBLISH", channel, payload)
if event == "chat.destroy" then redis.call("DEL", meta, users, history, channel) end
return 200
`

export function publish(roomId: string, token: string, ...[event, data]: Event) {
  return redis.eval<string[], number>(commitEvent, [
    `meta:${roomId}`, `room:${roomId}:users`, `messages:${roomId}`, roomId,
    `rate:${roomId}:${token}:${event}`,
  ], [token, event, JSON.stringify(data)])
}
