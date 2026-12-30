import { useEffect, useRef, useState } from 'react'
import type { SceneKit } from './scene'
import type { DishView, Mood } from './scene/dish'
import { DishArt, MarsArt } from './art'

// Fetches the 3D half once, and lends out dishes. Without WebGL (or if the
// file fails) everything falls back to the drawn dish and the flat map.

let kit: Promise<SceneKit | null> | null = null
export function loadKit() {
  return (kit ??= new Promise((done) => {
    const ok = typeof DecompressionStream !== 'undefined' && !!document.createElement('canvas').getContext('webgl2')
    if (!ok) return done(null)
    const s = document.createElement('script')
    s.src = '/js/scene.js?v=1'
    s.onload = () => done((window as unknown as { __tmScene?: SceneKit }).__tmScene ?? null)
    s.onerror = () => done(null)
    document.head.appendChild(s)
  }))
}

// Dishes are kept and reused: building one takes a moment, and doing it while
// a page slides in would make the slide stutter
const idle: DishView[] = []
let made = 0
async function borrow(): Promise<DishView | null> {
  const k = await loadKit()
  if (!k) return null
  const d = idle.pop()
  if (d) return d
  try {
    made++
    return new k.DishView()
  } catch {
    return null
  }
}
/** Have one spare ready before the next page asks for it */
export function warmDish() {
  const id = setTimeout(async () => {
    if (idle.length || made > 3) return
    const d = await borrow()
    if (d) idle.push(d)
  }, 900)
  return () => clearTimeout(id)
}

/** The model for a page's picture. The drawing holds its place until it is ready. */
export function Dish({ mood, arrive, label }: { mood: Mood; arrive?: boolean; label: string }) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<DishView | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    borrow().then((d) => {
      if (!d) return
      if (!live) return void idle.push(d)
      view.current = d
      d.setMood(moodRef.current)
      if (arrive) d.arrive()
      host.current!.appendChild(d.el)
      requestAnimationFrame(() => live && setReady(true))
    })
    return () => {
      live = false
      if (!view.current) return
      view.current.el.remove()
      idle.push(view.current)
      view.current = null
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const moodRef = useRef(mood)
  useEffect(() => {
    if (moodRef.current === mood) return
    moodRef.current = mood
    view.current?.setMood(mood)
  }, [mood])
  const key = (e: React.KeyboardEvent) => {
    const by = { ArrowLeft: [-0.25, 0], ArrowRight: [0.25, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] }[e.key]
    if (!by) return
    e.preventDefault()
    view.current?.nudge(by[0]!, by[1]!)
  }
  return (
    <div className="tm-dish" ref={host} data-ready={ready || undefined} data-mood={mood} tabIndex={0} role="img" aria-label={label} onKeyDown={key}>
      <div className="tm-dish__flat">{mood === 'red' ? <MarsArt /> : <DishArt lit={mood === 'lit'} />}</div>
    </div>
  )
}
