import { useEffect, useRef } from "react"

export function useChatViewport() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    const viewport = window.visualViewport
    if (!el || !viewport) return
    let frame = 0
    const update = () => {
      frame = 0
      if (Math.abs(viewport.scale - 1) > 0.01) return
      el.style.height = viewport.height < window.innerHeight ? viewport.height + "px" : ""
      el.style.top = viewport.offsetTop + "px"
      el.toggleAttribute("data-keyboard", window.innerHeight - viewport.height > 100)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    viewport.addEventListener("resize", schedule)
    viewport.addEventListener("scroll", schedule)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener("resize", schedule)
      viewport.removeEventListener("scroll", schedule)
    }
  }, [])
  return ref
}
