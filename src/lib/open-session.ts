import type { Message, Presence } from "./realtime"

export interface RoomBootstrap {
  roomId: string
  tab: string
  presence: Presence
  username: string
  firstIndex: number
  ttl: number
  messages: Message[]
}

export async function openSession(sender: string, roomId?: string): Promise<RoomBootstrap> {
  const url = roomId ? `/api/room/join?roomId=${encodeURIComponent(roomId)}` : "/api/room"
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sender }),
    signal: AbortSignal.timeout(12000),
  })
  if (response.status === 404) throw new Error("room-closed")
  if (!response.ok) {
    throw new Error(response.status === 429 ? "Please wait a minute before creating another room."
      : response.status === 409 ? "room-full" : "room-unavailable")
  }
  return response.json()
}
