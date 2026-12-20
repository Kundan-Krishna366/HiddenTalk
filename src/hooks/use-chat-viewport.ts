import { useLayoutEffect, useRef } from "react"

export function useChatViewport() {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const viewport = window.visualViewport
    let frame = 0
    let settle = 0
    const update = () => {
      frame = 0
      if (viewport && Math.abs(viewport.scale - 1) > 0.01) return
      const top = Math.max(0, viewport?.offsetTop ?? 0)
      const height = Math.min(viewport?.height ?? Infinity, window.innerHeight, document.documentElement.clientHeight)
      el.style.height = Math.floor(height) + "px"
      el.style.top = Math.floor(top) + "px"
      el.toggleAttribute("data-keyboard", window.innerHeight - height > 100 || (el.matches(":focus-within") && height < 500))
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    const focusChanged = () => {
      schedule()
      clearTimeout(settle)
      settle = window.setTimeout(schedule, 350)
    }
    update()
    window.addEventListener("resize", schedule)
    window.addEventListener("pageshow", schedule)
    viewport?.addEventListener("resize", schedule)
    viewport?.addEventListener("scroll", schedule)
    el.addEventListener("focusin", focusChanged)
    el.addEventListener("focusout", focusChanged)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(settle)
      window.removeEventListener("resize", schedule)
      window.removeEventListener("pageshow", schedule)
      viewport?.removeEventListener("resize", schedule)
      viewport?.removeEventListener("scroll", schedule)
      el.removeEventListener("focusin", focusChanged)
      el.removeEventListener("focusout", focusChanged)
    }
  }, [])
  return ref
}
