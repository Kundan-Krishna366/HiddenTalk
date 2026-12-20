import { redis } from "./redis"
import { roomMembers } from "./room-members"
import type { Message, Typing, Presence } from "./realtime"

type Event = ["chat.presence", { tab: string, active: boolean, sequence: number }] | ["chat.message", Message] | ["chat.typing", Typing] | ["chat.destroy", {isDestroyed: true}]

const commitEvent = `
local meta, users, history, channel, rate, receipts = unpack(KEYS)
local ttl = redis.call("PTTL", meta)
if ttl <= 0 then return 404 end
local token, event, data = unpack(ARGV)
${roomMembers}
local tabs = leases[token]
if not tabs then
  if changed then saveMembers() end
  return 401
end
if event == "chat.presence" then
  local body = cjson.decode(data)
  local last = tabs[body.tab]
  if not last then return 401 end
  if body.sequence > last.sequence then
    if body.active then
      last.sequence = body.sequence
      last.expires = deadline
    else
      tabs[body.tab] = nil
      if not next(tabs) then
        for i, id in ipairs(members) do
          if id == token then table.remove(members, i) break end
        end
        removeMember(token)
      end
    end
  end
  local snapshot = cjson.decode(saveMembers())
  snapshot.count = redis.call("LLEN", history)
  return cjson.encode(snapshot)
end
if changed then saveMembers() end
local member = redis.call("HGET", users, token)
if not member then return 401 end
local receipt
if event ~= "chat.destroy" then
  local body = cjson.decode(data)
  if member ~= body.sender then return 403 end
  if event == "chat.message" then
    receipt = body.clientId
    local index = redis.call("HGET", receipts, receipt)
    if index then return redis.call("LINDEX", history, index) end
  end
  local count = redis.call("INCR", rate)
  if count == 1 then redis.call("EXPIRE", rate, 1) end
  if count > (event == "chat.message" and 10 or 4) then return 429 end
end
if event == "chat.message" then
  local position = redis.call("LLEN", history)
  data = '{"position":' .. position .. ',' .. string.sub(data, 2)
  local length = redis.call("RPUSH", history, data)
  redis.call("HSET", receipts, receipt, length - 1)
  redis.call("PEXPIRE", receipts, ttl)
  redis.call("PEXPIRE", history, ttl)
end
emit(event, data)
if event == "chat.destroy" then redis.call("DEL", meta, users, history, channel, receipts) end
if receipt then return data end
return 200
`

export function publish(roomId: string, token: string, ...[event, data]: Event) {
  return redis.eval<string[], number | Message | Presence>(commitEvent, [
    `meta:${roomId}`, `room:${roomId}:users`, `messages:${roomId}`, roomId,
    `rate:${roomId}:${token}:${event}`, `receipts:${roomId}`,
  ], [token, event, JSON.stringify(data)])
}
