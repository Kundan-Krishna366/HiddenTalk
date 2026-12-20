"use client"

import { useEffect, useRef, useState } from "react"
import type { Presence } from "@/lib/realtime"
import { PRESENCE_INTERVAL, ROOM_CAPACITY } from "@/lib/room-limits"

export function RoomPresence({ roomId, tab, initial, connected, update, onEnd }: {
  roomId: string
  tab: string
  initial: Presence
  connected: boolean
  update?: Presence
  onEnd: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [snapshot, setSnapshot] = useState<Presence | undefined>(initial)
  useEffect(() => {
    let sequence = 0
    async function report() {
      const current = ++sequence
      try {
        const response = await fetch(`/api/room/presence?roomId=${roomId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tab, active: true, sequence: current }),
          signal: AbortSignal.timeout(8000),
        })
        if (sequence !== current) return
        if (response.status === 401 || response.status === 404) return onEnd()
        if (!response.ok) throw new Error()
        const next: Presence = await response.json()
        if (sequence === current) setSnapshot(next)
      } catch {
        if (sequence === current) setSnapshot(undefined)
      }
    }
    const interval = setInterval(report, PRESENCE_INTERVAL)
    return () => {
      sequence++
      clearInterval(interval)
    }
  }, [roomId, tab, onEnd])

  const latest = snapshot && update && update.version > snapshot.version ? update : snapshot
  const current = connected ? latest : undefined
  const label = current ? `${current.active} active, ${ROOM_CAPACITY} maximum` : "Checking who’s active"
  return (
    <>
      <button type="button" title={label} aria-label={label} aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
        className="flex items-center justify-center gap-1.5 rounded-lg px-1.5 text-sm font-medium tabular-nums text-zinc-200 hover:bg-zinc-900">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5a5 5 0 0 1 4 5" />
        </svg>
        <span aria-live="polite" aria-atomic="true">{current?.active ?? "–"}<span className="text-zinc-400">/{ROOM_CAPACITY}</span><span className="sr-only"> active</span></span>
      </button>
      <dialog ref={dialog} aria-labelledby="people-title" className="m-auto w-[min(21rem,92vw)] max-h-[90dvh] rounded-2xl border border-zinc-700 bg-zinc-950 p-5 text-white backdrop:bg-black/80">
        <h2 id="people-title" className="text-lg font-semibold">People in this room</h2>
        <p className="mt-3 text-sm" aria-live="polite">{current ? `${current.active} active now · ${ROOM_CAPACITY - current.active} ${current.active === ROOM_CAPACITY - 1 ? "spot" : "spots"} left` : label}</p>
        <p className="mt-2 text-sm text-zinc-400">Your spot opens when you leave or switch away from your last visible chat tab. You can return if there’s space.</p>
        <button className="mt-5 w-full rounded-xl bg-white font-medium text-black" onClick={() => dialog.current?.close()}>Done</button>
      </dialog>
    </>
  )
}
