import { useLayoutEffect, useRef, useState } from "react"

export function useChatScroll(lastId: string | undefined, firstIndex: number | undefined, typing: string | null) {
  const list = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const anchor = useRef<{height: number, top: number, index: number} | null>(null)
  const [away, setAway] = useState(false)

  function onScroll() {
    const el = list.current
    if (!el) return
    follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 48
    setAway(!follow.current)
  }

  function jumpToLatest() {
    follow.current = true
    const el = list.current
    if (el) el.scrollTop = el.scrollHeight
    setAway(false)
  }

  function beforePrepend() {
    const el = list.current
    if (el && firstIndex) {
      anchor.current = {height: el.scrollHeight, top: el.scrollTop, index: firstIndex}
    }
  }

  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const previous = anchor.current
    if (previous && firstIndex !== previous.index) {
      el.scrollTop = previous.top + el.scrollHeight - previous.height
      anchor.current = null
      onScroll()
    } else if (follow.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [lastId, firstIndex, typing])

  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight
      onScroll()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return { list, onScroll, jumpToLatest, beforePrepend, away }
}
