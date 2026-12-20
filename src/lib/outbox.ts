import type { Message } from "./realtime"

type Pending = Pick<Message, "timestamp" | "text"> & { clientId: string }
type Delivery = {
  sender: string
  confirm: (message: Message) => void
  rejoin: () => void
  expired: () => void
}

export function createOutbox(roomId: string) {
  const key = "ht:pending:" + roomId
  const listeners = new Set<() => void>()
  let items: Pending[] = []
  let expires = 0
  let wake: ((confirmed?: string) => void) | undefined
  if (typeof window !== "undefined") {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "null")
      if (saved?.expires > Date.now() && Array.isArray(saved.items)) {
        expires = saved.expires
        items = saved.items.filter((m: Pending) => typeof m?.text === "string" &&
          typeof m.clientId === "string" && Number.isFinite(m.timestamp))
      }
    } catch {}
  }
  let retrying = false
  let snapshot = { items, retrying }

  function update(next: Pending[], waiting = false) {
    items = next
    retrying = waiting
    snapshot = { items, retrying }
    try {
      if (items.length) sessionStorage.setItem(key, JSON.stringify({ items, expires }))
      else sessionStorage.removeItem(key)
    } catch {}
    listeners.forEach(notify => notify())
  }

  function restore(ttl: number, messages: Message[]) {
    expires = Date.now() + ttl * 1000
    const confirmed = new Set(messages.map(m => m.clientId))
    update(items.filter(m => !confirmed.has(m.clientId)))
  }

  function acknowledge(message: Message) {
    if (!message.clientId || !items.some(m => m.clientId === message.clientId)) return
    update(items.filter(m => m.clientId !== message.clientId))
    wake?.(message.clientId)
  }

  function connect({ sender, confirm, rejoin, expired }: Delivery) {
    let stopped = false
    let sending: string | undefined
    let request: AbortController | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let failures = 0
    async function drain() {
      if (stopped || request || retry || !items.length) return
      if (Date.now() >= expires) return expired()
      if (!navigator.onLine) {
        if (!retrying) update(items, true)
        return
      }
      const next = items[0]
      const controller = new AbortController()
      sending = next.clientId
      request = controller
      const timeout = setTimeout(() => controller.abort(), 10000)
      let delay = 0
      try {
        const response = await fetch(`/api/messages?roomId=${roomId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sender, text: next.text, clientId: next.clientId }),
          signal: controller.signal,
        })
        if (stopped) return
        if (response.status === 404) return expired()
        if (response.status === 401 || response.status === 403) return rejoin()
        if (response.status === 429) delay = 1050
        if (!response.ok) throw new Error("Send unavailable")
        const { message } = await response.json()
        if (stopped) return
        if (message?.clientId !== next.clientId || message.roomId !== roomId) throw new Error("Missing receipt")
        confirm(message)
        acknowledge(message)
      } catch {
        if (!stopped && items[0] === next) {
          delay ||= Math.min(8000, 500 * 2 ** failures++)
          update(items, true)
        }
      } finally {
        clearTimeout(timeout)
        request = undefined
        sending = undefined
      }
      if (stopped) return
      if (items[0] !== next) {
        failures = 0
        delay = 0
      }
      if (delay) retry = setTimeout(resume, delay)
      else void drain()
    }
    function resume() {
      clearTimeout(retry)
      retry = undefined
      void drain()
    }
    function offline() {
      request?.abort()
      if (items.length) update(items, true)
    }
    wake = confirmed => {
      if (confirmed && confirmed === sending) request?.abort()
      resume()
    }
    window.addEventListener("online", resume)
    window.addEventListener("offline", offline)
    void drain()
    return () => {
      stopped = true
      wake = undefined
      clearTimeout(retry)
      request?.abort()
      window.removeEventListener("online", resume)
      window.removeEventListener("offline", offline)
    }
  }

  return {
    restore, connect, acknowledge,
    enqueue(text: string) {
      const empty = !items.length
      update([...items, { text, timestamp: Date.now(), clientId: crypto.randomUUID() }], retrying)
      if (empty) wake?.()
    },
    clear: () => update([]),
    getSnapshot: () => snapshot,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => { listeners.delete(notify) }
    },
  }
}

export type Outbox = ReturnType<typeof createOutbox>
