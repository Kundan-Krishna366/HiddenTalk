import { nanoid } from "nanoid"
import { z } from "zod"
import { redis } from "./redis"
import type { Message } from "./realtime"

export const roomIdSchema = z.string().regex(/^[\w-]{21}$/)
export const senderSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,29}$/)
export const sessionBody = z.object({ sender: senderSchema })
const lifetime = 1800

// Admission, the three-person limit and name assignment must be atomic.
// Never adopt an unrecognized client cookie as a new session credential.
const openRoom = `
local meta, users, history = KEYS[1], KEYS[2], KEYS[3]
local mode, previous, fresh, name = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
if mode == "create" then
  local count = redis.call("INCR", KEYS[4])
  if count == 1 then redis.call("EXPIRE", KEYS[4], 60) end
  if count > 20 then return {-3} end
  if redis.call("EXISTS", meta) == 1 then return {-2} end
  redis.call("HSET", meta, "connected", "[]", "createdAt", ARGV[5])
  redis.call("EXPIRE", meta, ARGV[6])
end
local ttl = redis.call("PTTL", meta)
if ttl <= 0 then return {-1} end
local tokens = cjson.decode(redis.call("HGET", meta, "connected"))
local token = fresh
for _, member in ipairs(tokens) do
  if member == previous then token = previous end
end
if token == fresh then
  if #tokens >= 3 then return {-2} end
  table.insert(tokens, token)
  redis.call("HSET", meta, "connected", cjson.encode(tokens))
end
local assigned = redis.call("HGET", users, token)
if not assigned then
  local taken = {}
  for _, value in ipairs(redis.call("HVALS", users)) do taken[string.lower(value)] = true end
  assigned = name
  local suffix = 1
  while taken[string.lower(assigned)] do
    suffix = suffix + 1
    assigned = string.sub(name, 1, 27) .. "-" .. suffix
  end
  redis.call("HSET", users, token, assigned)
  redis.call("PEXPIRE", users, ttl)
end
return {ttl, token, assigned, redis.call("LRANGE", history, -200, -1), redis.call("LLEN", history)}
`

export async function startSession(request: Request, sender: string, existingRoom?: string) {
  const roomId = existingRoom ?? nanoid()
  const cookie = `x-auth-token-${roomId}`
  const previous = request.headers.get("cookie")?.split(";").map(s => s.trim())
    .find(s => s.startsWith(cookie + "="))?.slice(cookie.length + 1)
  const ip = process.env.VERCEL ? request.headers.get("x-real-ip") : null
  const [ms, token, username, history, count] = await redis.eval<string[], [number, string, string, Message[], number]>(
    openRoom,
    [`meta:${roomId}`, `room:${roomId}:users`, `messages:${roomId}`, `rate:create:${ip ?? "local"}`],
    [existingRoom ? "join" : "create", previous ?? "", nanoid(), sender, String(Date.now()), String(lifetime)]
  )
  if (ms < 0) return { status: ms === -3 ? 429 : ms === -2 ? 409 : 404 } as const
  const ttl = Math.ceil(ms / 1000)
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : ""
  return {
    status: 200,
    cookie: `${cookie}=${token}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${ttl}${secure}`,
    data: { roomId, ttl, username, firstIndex: count - history.length, messages: history.map(publicMessage) },
  } as const
}

// Older rooms may still have a private token attached to each message.
export function publicMessage({ id, sender, text, timestamp, roomId, clientId }: Message): Message {
  return { id, sender, text, timestamp, roomId, clientId }
}
