// Shared by both views: a frame loop that only runs while its element can be seen
export const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

export function runWhileSeen(el: HTMLElement, frame: (dt: number, t: number) => void) {
  let id = 0, last = 0, seen = false, checked = -1e9
  const look = () => {
    if (!el.isConnected || !el.clientWidth) return false
    // A homepage preview behind the open dashboard rests
    if (document.querySelector('.tm') && !el.closest('.tm')) return false
    if (el.checkVisibility && !el.checkVisibility({ checkVisibilityCSS: true } as CheckVisibilityOptions)) return false
    const r = el.getBoundingClientRect()
    return r.bottom > -40 && r.top < innerHeight + 40 && r.right > 0 && r.left < innerWidth
  }
  const step = (t: number) => {
    id = requestAnimationFrame(step)
    if (t - checked > 200) {
      checked = t
      const was = seen
      seen = look()
      if (seen && !was) last = t
    }
    if (!seen) return
    const dt = Math.min(0.05, (t - last) / 1000)
    last = t
    frame(dt, t / 1000)
  }
  id = requestAnimationFrame(step)
  return () => cancelAnimationFrame(id)
}
