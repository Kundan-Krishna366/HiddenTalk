import { handle } from "@upstash/realtime"
import { realtime } from "@/lib/realtime"
import { redis } from "@/lib/redis"
import { roomIdSchema } from "@/lib/session"
import type { NextRequest } from "next/server"

export const dynamic = "force-dynamic"

const subscribe = handle({ realtime })

export async function GET(request: NextRequest) {
  const url = new URL(request.url)
  const channels = url.searchParams.getAll("channel")
  const channel = channels[0]
  if (channels.length !== 1 || !roomIdSchema.safeParse(channel).success) {
    return new Response("Exactly one room is required", { status: 400 })
  }
  const token = request.cookies.get(`x-auth-token-${channel}`)?.value
  if (!token) return new Response("Unauthorized", { status: 401 })

  const membership = () => redis.hmget<{ connected: string[], generation: number }>(
    `meta:${channel}`, "connected", "generation"
  )
  const initial = await membership()
  if (!initial?.connected.includes(token)) return new Response("Forbidden", { status: 403 })

  const key = `last_ack_${channel}`
  const cursor = url.searchParams.get(key)
  if (!cursor || /^\d+$/.test(cursor)) {
    url.searchParams.set(key, String(Date.now() - 15000))
  }
  const response = await subscribe(new Request(url, { signal: request.signal }))
  if (!response) return new Response(null, { status: 503 })
  response.headers.set("Cache-Control", "private, no-store, no-transform")
  response.headers.set("X-Accel-Buffering", "no")
  if (!response.body) return new Response(null, { status: 503 })
  let generation = initial.generation
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, controller) {
      const frame = JSON.parse(decoder.decode(chunk).slice(6))
      if (!frame.event || frame.data?.generation === undefined) {
        controller.enqueue(chunk)
        return
      }
      if (frame.data.generation > generation) {
        const latest = await membership()
        if (!latest?.connected.includes(token)) {
          controller.terminate()
          return
        }
        generation = latest.generation
      }
      frame.data = frame.data.value
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`))
    },
  }))
  return new Response(stream, { headers: response.headers })
}
