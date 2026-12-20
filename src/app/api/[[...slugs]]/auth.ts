import { Elysia } from "elysia"
import { redis } from "@/lib/redis"
import { roomIdSchema } from "@/lib/session"

export const authMiddleware = new Elysia({ name: "auth" })
  .derive({ as: "scoped" }, async ({ query, cookie, status, request }) => {
    const roomId = query.roomId
    if (!roomId || !roomIdSchema.safeParse(roomId).success) {
      return status(400, { error: "Invalid room" })
    }
    const token = cookie[`x-auth-token-${roomId}`]?.value
    if (typeof token !== "string" || !token) {
      return status(401, { error: "Unauthorized" })
    }
    if (request.method !== "POST" && request.method !== "DELETE") {
      const members = await redis.hget<string[]>(`meta:${roomId}`, "connected")
      if (!members?.includes(token)) return status(401, { error: "Unauthorized" })
    }
    return { auth: { roomId, token } }
  })
