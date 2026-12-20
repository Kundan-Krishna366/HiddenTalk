import { Elysia } from "elysia"
import { nanoid } from "nanoid"
import { z } from "zod"
import { redis } from "@/lib/redis"
import { publish } from "@/lib/room-event"
import { publicMessage, roomIdSchema, senderSchema, sessionBody, startSession } from "@/lib/session"
import type { Message } from "@/lib/realtime"
import { authMiddleware } from "./auth"

export const dynamic = "force-dynamic"

const query = z.object({ roomId: roomIdSchema })

async function session(request: Request, sender: string, roomId?: string) {
  const result = await startSession(request, sender, roomId)
  if (!result.data) {
    return Response.json({ error: "Session unavailable" }, { status: result.status })
  }
  return Response.json(result.data, { headers: { "Set-Cookie": result.cookie } })
}

const app = new Elysia({ prefix: "/api" })
  .onError(({ code, status }) => {
    if (code === "UNKNOWN" || code === "INTERNAL_SERVER_ERROR") {
      return status(503, { error: "Service temporarily unavailable" })
    }
  })
  .onRequest(({ request, set, status }) => {
    set.headers["cache-control"] = "private, no-store"
    if (request.method !== "GET" && request.headers.get("sec-fetch-site") === "cross-site") {
      return status(403, { error: "Cross-site request denied" })
    }
  })
  .post("/room", ({ request, body }) => session(request, body.sender), { body: sessionBody })
  .post("/room/join", ({ request, body, query }) => session(request, body.sender, query.roomId),
    { query, body: sessionBody })
  .use(authMiddleware)
  .get("/room/bootstrap", async ({ auth, query }) => {
    const start = Number(query.after ?? 0)
    const [ttl, messages] = await redis.pipeline().ttl(`meta:${auth.roomId}`)
      .lrange(`messages:${auth.roomId}`, query.after ? start : -200, query.after ? start + 199 : -1).exec<[number, Message[]]>()
    return { ttl: Math.max(ttl, 0), messages: messages.map(publicMessage) }
  }, { query: query.extend({ after: z.string().regex(/^\d{1,9}$/).optional() }) })
  .delete("/room", async ({ auth, set }) => {
    const code = await publish(auth.roomId, auth.token, "chat.destroy", { isDestroyed: true })
    if (typeof code !== "number") throw new Error("Invalid response")
    set.status = code
    return { ok: code === 200 }
  }, { query })
  .post("/messages", async ({ auth, body, set }) => {
    const message = { ...body, roomId: auth.roomId, timestamp: Date.now(), id: nanoid() }
    const code = await publish(auth.roomId, auth.token, "chat.message", message)
    if (typeof code === "number") {
      set.status = code
      return { error: "Message rejected" }
    }
    return { message: code }
  }, {
    query,
    body: z.object({
      sender: senderSchema,
      text: z.string().trim().min(1).max(1000),
      clientId: z.string().uuid(),
    }),
  })
  .get("/messages", async ({ auth, query }) => {
    const before = Number(query.before)
    const firstIndex = Math.max(0, before - 200)
    const messages = await redis.lrange<Message>(`messages:${auth.roomId}`, firstIndex, before - 1)
    return { firstIndex, messages: messages.map(publicMessage) }
  }, { query: query.extend({ before: z.string().regex(/^[1-9]\d{0,7}$/) }) })
  .post("/room/presence", async ({ auth, body, set }) => {
    const result = await publish(auth.roomId, auth.token, "chat.presence", body)
    if (typeof result !== "number") return result
    set.status = result
    return { error: "Presence unavailable" }
  }, { query, body: z.object({ tab: roomIdSchema, active: z.boolean(), sequence: z.number().int().positive() }) })
  .post("/room/typing", async ({ auth, body, set }) => {
    const code = await publish(auth.roomId, auth.token, "chat.typing", body)
    if (typeof code !== "number") throw new Error("Invalid response")
    set.status = code
    return { ok: code === 200 }
  }, { query, body: z.object({ sender: senderSchema, isTyping: z.boolean() }) })

export const GET = app.fetch
export const POST = app.fetch
export const DELETE = app.fetch
export type app = typeof app
