"use client"

import { useRef } from "react"
import type { Presence } from "@/lib/realtime"
import { ROOM_CAPACITY } from "@/lib/room-limits"

export function RoomPresence({ current, stale }: { current: Presence, stale: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const label = `${current.active} active, ${ROOM_CAPACITY} maximum${stale ? " (last known)" : ""}`
  return (
    <>
      <button type="button" title={label} aria-label={label} aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
        className="flex items-center justify-center gap-1.5 rounded-lg px-1.5 text-sm font-medium tabular-nums text-zinc-200 hover:bg-zinc-900">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5a5 5 0 0 1 4 5" />
        </svg>
        <span aria-live="polite" aria-atomic="true" className={stale ? "text-amber-300" : undefined}>{current.active}<span className="text-zinc-400">/{ROOM_CAPACITY}</span><span className="sr-only"> active</span></span>
      </button>
      <dialog ref={dialog} aria-labelledby="people-title" className="m-auto w-[min(21rem,92vw)] max-h-[90dvh] rounded-2xl border border-zinc-700 bg-zinc-950 p-5 text-white backdrop:bg-black/80">
        <h2 id="people-title" className="text-lg font-semibold">People in this room</h2>
        <p className="mt-3 text-sm" aria-live="polite">{`${current.active} active now · ${ROOM_CAPACITY - current.active} ${current.active === ROOM_CAPACITY - 1 ? "spot" : "spots"} left`}</p>
        {stale && <p className="mt-2 text-sm text-amber-300">Last known count. Reconnecting…</p>}
        <p className="mt-2 text-sm text-zinc-400">Your spot opens when you leave or switch away from your last visible chat tab. You can return if there’s space.</p>
        <button className="mt-5 w-full rounded-xl bg-white font-medium text-black" onClick={() => dialog.current?.close()}>Done</button>
      </dialog>
    </>
  )
}
