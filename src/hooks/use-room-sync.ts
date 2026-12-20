import { useCallback, useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import type { RoomBootstrap } from "@/lib/open-session"
import type { Message, Presence } from "@/lib/realtime"
import type { Outbox } from "@/lib/outbox"
import { PRESENCE_INTERVAL } from "@/lib/room-limits"

export function useRoomSync(
  room: RoomBootstrap, queryKey: readonly string[], outbox: Outbox,
  onEnd: () => void, rejoin: () => void
) {
  const cache = useQueryClient()
  const { roomId, username, tab } = room
  const [presence, setPresence] = useState(room.presence)
  const [stale, setStale] = useState(false)
  const sequence = useRef(0)
  const refresh = useRef<() => void>(() => {})
  const [initial] = useState(room)

  const updatePresence = useCallback((next: Presence) => {
    setPresence(last => next.version > last.version ? next : last)
  }, [])

  const acceptMessage = useCallback((message: Message) => {
    cache.setQueryData<RoomBootstrap>(queryKey, old => {
      if (!old || old.messages.some(m => m.id === message.id)) return old
      if (message.position !== undefined && message.position < old.firstIndex) return old
      const messages = old.messages.slice()
      const index = messages.findIndex(m => (m.position ?? -1) > (message.position ?? Infinity))
      messages.splice(index < 0 ? messages.length : index, 0, message)
      return { ...old, messages }
    })
    outbox.acknowledge(message)
  }, [cache, queryKey, outbox])

  useEffect(() => {
    outbox.restore(initial.ttl, initial.messages)
    return outbox.connect({ sender: username, confirm: acceptMessage, rejoin, expired: onEnd })
  }, [initial, username, acceptMessage, onEnd, rejoin, outbox])

  useEffect(() => {
    let stopped = false
    let request: AbortController | undefined
    let timer: ReturnType<typeof setTimeout>
    const schedule = (delay: number) => {
      clearTimeout(timer)
      timer = setTimeout(check, delay)
    }
    async function check() {
      if (stopped || request) return
      if (!navigator.onLine) {
        setStale(true)
        schedule(3000)
        return
      }
      const controller = new AbortController()
      request = controller
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
      try {
        const response = await fetch(`/api/room/presence?roomId=${roomId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tab, active: true, sequence: ++sequence.current }),
          signal,
        })
        if (stopped) return
        if (response.status === 404) return onEnd()
        if (response.status === 401 || response.status === 403) return rejoin()
        if (!response.ok) throw new Error()
        const next: Presence = await response.json()
        if (stopped) return
        updatePresence(next)
        setStale(false)
        const current = cache.getQueryData<RoomBootstrap>(queryKey)
        if (!current) return
        let after = current.firstIndex
        for (const message of current.messages) {
          if (message.position !== undefined && message.position !== after) break
          after++
        }
        while (!stopped && after < (next.count ?? 0)) {
          const page = await fetch(`/api/room/bootstrap?roomId=${roomId}&after=${after}`, { signal, cache: "no-store" })
          if (stopped) return
          if (page.status === 401) return rejoin()
          if (page.status === 404) return onEnd()
          if (!page.ok) throw new Error()
          const { messages, ttl }: RoomBootstrap = await page.json()
          if (stopped) return
          if (ttl <= 0) return onEnd()
          if (!messages.length) throw new Error()
          for (const message of messages) acceptMessage(message)
          after += messages.length
        }
        schedule(PRESENCE_INTERVAL)
      } catch {
        if (!stopped) {
          setStale(true)
          schedule(1500)
        }
      } finally {
        request = undefined
      }
    }
    function offline() {
      setStale(true)
      request?.abort()
    }
    refresh.current = check
    schedule(PRESENCE_INTERVAL)
    window.addEventListener("online", check)
    window.addEventListener("offline", offline)
    return () => {
      stopped = true
      clearTimeout(timer)
      request?.abort()
      window.removeEventListener("online", check)
      window.removeEventListener("offline", offline)
    }
  }, [roomId, tab, cache, queryKey, updatePresence, acceptMessage, rejoin, onEnd])

  const refreshPresence = useCallback(() => refresh.current(), [])
  return { presence, updatePresence, stale, acceptMessage, refreshPresence }
}
