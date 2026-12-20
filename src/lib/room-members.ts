import { PRESENCE_INTERVAL } from "./room-limits"

export const roomMembers = `
local time = redis.call("TIME")
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local deadline = now + ${PRESENCE_INTERVAL * 3}
local leases = cjson.decode(redis.call("HGET", meta, "leases") or "{}")
local members = {}
local generation = tonumber(redis.call("HGET", meta, "generation") or "0")
local changed = false

local function emit(event, data)
  local frame = '{"generation":' .. generation .. ',"value":' .. data .. '}'
  local id = redis.call("XADD", channel, "MAXLEN", "=", 200, "*", "data", frame, "event", event, "channel", channel)
  redis.call("PEXPIRE", channel, ttl)
  local payload = '{"data":' .. frame .. ',"event":"' .. event .. '","channel":"' .. channel .. '","id":"' .. id .. '"}'
  redis.call("PUBLISH", channel, payload)
end

local function removeMember(id)
  leases[id] = nil
  redis.call("HDEL", users, id)
  generation = generation + 1
  changed = true
end

for _, id in ipairs(cjson.decode(redis.call("HGET", meta, "connected"))) do
  local tabs = leases[id] or {}
  for tab, lease in pairs(tabs) do
    if not lease.active or lease.expires <= now then tabs[tab] = nil end
  end
  if next(tabs) then
    table.insert(members, id)
  else
    removeMember(id)
  end
end

local function saveMembers()
  redis.call("HSET", meta, "leases", cjson.encode(leases))
  if not changed then return redis.call("HGET", meta, "presence") end
  local version = redis.call("HINCRBY", meta, "presenceVersion", 1)
  local snapshot = cjson.encode({active=#members, members=#members, version=version})
  local connected = #members == 0 and "[]" or cjson.encode(members)
  redis.call("HSET", meta, "connected", connected, "generation", generation, "presence", snapshot)
  emit("chat.presence", snapshot)
  return snapshot
end
`
