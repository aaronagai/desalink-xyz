import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Minus, Navigation2, Plus } from 'lucide-react'
import { ROADS, SEATS, STATE, VIEW } from './geo'
import { T, VILLAGES, coords, shortName, villageOf, villagesIn, zoneOf, type Status, type Village } from './model'
import type { TerrainView } from './scene/terrain'
import { loadKit } from './kit'
import { CITIES, MapView, nameSeats, type MapProps } from './MapView'

// The map: Sarawak's 82 constituencies on a model of its real terrain. Drag
// turns it, scroll or pinch zooms, Shift-drag or two fingers move it; click a
// constituency to lift it out, then a village to open it. Village dots are
// painted on a canvas over the model; names and the marker are SVG.

const GEO = { view: VIEW, state: STATE, seats: SEATS, roads: ROADS }

export const Map3D = memo(function Map3D(props: MapProps) {
  const { zoneId, villageId, filter, statuses, hero, target, onZone, onVillage } = props
  const box = useRef<HTMLDivElement>(null)
  const gl = useRef<TerrainView | null>(null)
  const [state, setState] = useState<'wait' | 'on' | 'none'>('wait')
  const [flat, setFlat] = useState(false)
  const [moving, setMoving] = useState(true)
  const [labels, setLabels] = useState<{ id: string; left: boolean }[]>([])
  const [tip, setTip] = useState<{ a: string; b: string; x: number; y: number } | null>(null)
  const lastTip = useRef(tip)
  if (tip) lastTip.current = tip
  const dots = useRef<HTMLCanvasElement>(null)
  const aim = useRef<SVGGElement>(null)
  const hot = useRef<Village | null>(null)
  const [named, setNamed] = useState<string[]>([])
  const names = useRef<Record<string, SVGGElement | null>>({})
  const zones = useRef<Record<string, SVGGElement | null>>({})
  const here = useRef<SVGGElement>(null)
  const cities = useRef<(SVGGElement | null)[]>([])
  const north = useRef<SVGSVGElement>(null)
  const zone = zoneOf(zoneId), village = villageOf(villageId)
  const now = useRef({ ...props, flat })
  now.current = { ...props, flat }

  // Every village as a dot: white online, a red ring without coverage, blue
  // scheduled. They grow as the view comes closer, and all but the open
  // constituency's fall back.
  const paint = (m: TerrainView) => {
    const el = dots.current!, c = el.getContext('2d')!, w = box.current!.clientWidth, h = box.current!.clientHeight, r = Math.min(2, devicePixelRatio || 1)
    if (el.width !== Math.round(w * r) || el.height !== Math.round(h * r)) {
      el.width = Math.round(w * r)
      el.height = Math.round(h * r)
    }
    c.setTransform(r, 0, 0, r, 0, 0)
    c.clearRect(0, 0, w, h)
    const { zoneId: z, filter: f, statuses: st, hero: small, villageId: open } = now.current
    const wide = Math.max(0, Math.min(1, Math.log(m.scale / (small ? 0.7 : 1.5)) / Math.log(12))), far = 1 - 0.86 * m.focused
    for (const pass of ['connected', 'none', 'scheduled'] as Status[]) {
      const on = pass === 'connected'
      for (const v of VILLAGES) {
        if (st[v.id] !== pass || v.id === open) continue
        // The open constituency's dots are full size however far away it is seen from
        const mine = v.zone === z, near = mine ? Math.max(wide, m.focused) : wide
        const size = on ? (small ? 0.75 : 1.05) + near * 2.9 : (small ? 1.2 : 1.8) + near * 2.8
        const p = m.project(v.x, v.y)
        if (p[0] < -8 || p[1] < -8 || p[0] > w + 8 || p[1] > h + 8) continue
        c.globalAlpha = (z && !mine ? far * 0.8 : f !== 'all' && f !== pass ? 0.12 : mine && m.hidden(v.x, v.y) ? 0.25 : on ? 0.75 + near * 0.25 : 1)
        c.beginPath()
        c.arc(p[0], p[1], v === hot.current ? size * 1.5 : size, 0, 7)
        c.fillStyle = on ? '#fff' : pass === 'scheduled' ? '#4a8af4' : near > 0.35 ? '#000' : '#f0503c'
        c.fill()
        if (!on && near > 0.35) {
          c.lineWidth = pass === 'none' ? 2.2 : 1.5
          c.strokeStyle = pass === 'none' ? '#f0503c' : '#fff'
          c.stroke()
        }
      }
    }
    c.globalAlpha = 1
  }

  const place = () => {
    const m = gl.current
    if (!m) return
    const put = (el: SVGGElement | null | undefined, x: number, y: number) => {
      if (!el) return
      const p = m.project(x, y)
      el.setAttribute('transform', `translate(${p[0].toFixed(1)} ${p[1].toFixed(1)})`)
    }
    paint(m)
    const t = villageOf(now.current.target)
    if (t) put(aim.current, t.x, t.y)
    for (const [id, el] of Object.entries(names.current)) {
      const v = villageOf(id)
      if (v) put(el, v.x, v.y)
    }
    for (const [id, el] of Object.entries(zones.current)) {
      const z = zoneOf(id)
      if (z) put(el, z.cx, z.cy)
    }
    CITIES.forEach((c, i) => put(cities.current[i], c.x, c.y))
    const v = villageOf(now.current.villageId)
    if (v) put(here.current, v.x, v.y)
    north.current?.style.setProperty('transform', `rotate(${(m.yaw * 180) / Math.PI}deg)`)
  }

  // Once the view rests, name as many of the open zone's villages as fit
  const nameThem = () => {
    const m = gl.current, { zoneId: z, villageId: open, statuses: st, hero: h } = now.current
    if (!m) return
    setMoving(false)
    const w = box.current!.clientWidth
    if (!z) {
      setNamed(nameSeats((x, y) => m.project(x, y), w, box.current!.clientHeight, !!h))
      return setLabels([])
    }
    const taken: number[][] = [], out: { id: string; left: boolean }[] = [], o = villageOf(open)
    if (o) {
      const [x, y] = m.project(o.x, o.y), half = o.name.length * 4
      taken.push([x - 22, y - 22, x + 22, y + 22], [x - half, y + 14, x + half, y + 42])
    }
    for (const v of villagesIn(z).filter((n) => n.id !== open).sort((a, b) => (st[a.id] === 'none' ? 0 : 1) - (st[b.id] === 'none' ? 0 : 1))) {
      const [px, y] = m.project(v.x, v.y), len = shortName(v.name).length * 6.6 + 6
      const left = px + 9 + len > w - (h ? 6 : 76), x = left ? px - 9 - len : px + 9, r = [x, y - 8, x + len, y + 9]
      if (x < 4 || m.hidden(v.x, v.y) || taken.some((t) => r[0]! < t[2]! && r[2]! > t[0]! && r[1]! < t[3]! && r[3]! > t[1]!)) continue
      taken.push(r)
      out.push({ id: v.id, left })
    }
    setLabels(out)
  }

  useEffect(() => {
    let live = true
    loadKit().then(async (k) => {
      if (!k) return live && setState('none')
      try {
        const m = await k.TerrainView.create(GEO)
        if (!live) return m.dispose()
        gl.current = m
        m.onFrame = place
        m.onMove = () => (setMoving(true), setTip(null))
        m.onSettle = nameThem
        box.current!.prepend(m.el)
        setState('on')
      } catch {
        if (live) setState('none')
      }
    })
    return () => {
      live = false
      gl.current?.dispose()
      gl.current = null
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const v = villageOf(villageId)
    setTip(null)
    gl.current?.look(SEATS.findIndex((z) => z.id === zoneId), v ? [v.x, v.y] : null, hero ? { t: 104, b: 52, x: 12, tilt: zoneId ? 1.02 : 1.05, turn: zoneId ? -0.12 : 0.06 } : { t: 96, b: 70, x: 44, turn: zoneId ? -0.22 : 0.08 })
  }, [state, zoneId, villageId, hero])
  useEffect(() => gl.current?.setFlat(flat), [flat])
  useEffect(place) // newly drawn names and markers take their places
  useEffect(() => { gl.current?.redraw() }, [filter])
  useEffect(() => { if (!moving) nameThem() }, [statuses, villageId]) // eslint-disable-line react-hooks/exhaustive-deps

  const text = (st: Status) => (st === 'connected' ? T.online : st === 'scheduled' ? T.scheduled : T.none)
  const counts = useMemo(() => SEATS.map((z) => {
    const vs = villagesIn(z.id)
    return { n: vs.length, none: vs.filter((v) => statuses[v.id] === 'none').length }
  }), [statuses])
  const latest = useRef(counts)
  latest.current = counts

  // Pointer: turn, move, zoom, pick
  useEffect(() => {
    const el = box.current
    if (state !== 'on' || !el) return
    const m = gl.current!
    const at = new Map<number, { x: number; y: number }>()
    let start = { x: 0, y: 0 }, last = { x: 0, y: 0, t: 0 }, speed = 0, drag = false, lost = false, pinch = 0, mid = { x: 0, y: 0 }, slide = false
    const local = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect(), k = el.clientWidth / r.width
      return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k }
    }
    // The village under a point, then the zone
    const find = (x: number, y: number, touch: boolean) => {
      const { zoneId: z, hero: h, filter: f, statuses: st } = now.current
      // From afar the dots are too close to tell apart: a click means the constituency
      if (z || (!h && m.scale > 9)) {
        let best = touch ? 26 : 12, hit: Village | null = null
        for (const v of z ? villagesIn(z) : VILLAGES) {
          if (f !== 'all' && st[v.id] !== f) continue
          const p = m.project(v.x, v.y), d = Math.hypot(p[0] - x, p[1] - y)
          if (d < best && !m.hidden(v.x, v.y)) (best = d), (hit = v)
        }
        if (hit) return { v: hit }
      }
      const p = m.pick(x, y), i = p ? m.zoneAt(...p) : -1
      return { z: i }
    }
    const light = (v: Village | null) => {
      if (hot.current === v) return
      hot.current = v
      paint(m)
    }
    const control = (e: Event) => !!(e.target as Element).closest('button')
    const down = (e: PointerEvent) => {
      if (control(e) || (e.pointerType === 'mouse' && e.button > 0 && e.button !== 2)) return
      const p = local(e)
      at.set(e.pointerId, p)
      if (at.size === 1) {
        start = p
        last = { ...p, t: e.timeStamp }
        speed = 0
        drag = lost = false
        slide = e.shiftKey || e.button === 2
      } else if (at.size === 2) {
        const [a, b] = [...at.values()] as [typeof p, typeof p]
        pinch = Math.hypot(a.x - b.x, a.y - b.y)
        mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        drag = true
        for (const id of at.keys()) el.setPointerCapture(id)
      }
    }
    const move = (e: PointerEvent) => {
      const p = local(e)
      if (!at.has(e.pointerId)) {
        if (e.pointerType !== 'mouse' || control(e) || now.current.hero) return
        const f = find(p.x, p.y, false)
        el.dataset.over = f.v || (f.z ?? -1) >= 0 ? '' : undefined!
        if (!(f.v || (f.z ?? -1) >= 0)) delete el.dataset.over
        m.hover(f.v ? -1 : (f.z ?? -1))
        light(f.v ?? null)
        const x = Math.min(p.x, el.clientWidth - 230), y = Math.min(p.y, el.clientHeight - 80)
        if (f.v) setTip({ a: f.v.name, b: `${text(now.current.statuses[f.v.id]!)} · ${f.v.homes} ${T.homes}`, x, y })
        else if (f.z! >= 0 && SEATS[f.z!]!.id !== now.current.zoneId) setTip({ a: `${SEATS[f.z!]!.id} ${SEATS[f.z!]!.name}`, b: latest.current[f.z!]!.n ? `${latest.current[f.z!]!.n} ${T.village} · ${latest.current[f.z!]!.none} ${T.without}` : T.emptyTitle, x, y })
        else setTip(null)
        return
      }
      at.set(e.pointerId, p)
      if (lost) return
      if (at.size === 2) {
        const [a, b] = [...at.values()] as [typeof p, typeof p], d = Math.hypot(a.x - b.x, a.y - b.y), c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
        if (pinch) m.zoom(d / pinch, c.x, c.y, 20)
        m.pan(c.x - mid.x, c.y - mid.y)
        pinch = d
        mid = c
        return
      }
      if (!drag) {
        const dx = Math.abs(p.x - start.x), dy = Math.abs(p.y - start.y)
        if (Math.hypot(dx, dy) < (e.pointerType === 'mouse' ? 4 : 8)) return
        // On the phone a mostly vertical swipe scrolls the page
        if (now.current.hero && e.pointerType !== 'mouse' && dy > dx) return void (lost = true)
        drag = true
        el.setPointerCapture(e.pointerId)
        el.dataset.held = ''
        leave()
      }
      const dx = p.x - last.x, dy = p.y - last.y
      if (slide) m.pan(dx, dy)
      else m.turn(dx, dy)
      speed = speed * 0.6 + (dx / Math.max(6, e.timeStamp - last.t)) * 0.4
      last = { ...p, t: e.timeStamp }
    }
    const up = (e: PointerEvent) => {
      if (!at.delete(e.pointerId)) return
      if (at.size === 1) {
        last = { ...[...at.values()][0]!, t: e.timeStamp }
        pinch = 0
        return
      }
      delete el.dataset.held
      if (e.type === 'pointercancel' || lost) return
      if (drag) {
        if (!slide && e.timeStamp - last.t < 60 && Math.abs(speed) > 0.15) m.coast(speed * 1.6)
        return
      }
      if (e.button === 2) return
      const p = local(e), f = find(p.x, p.y, e.pointerType !== 'mouse')
      if (f.v) return onVillage(f.v)
      if (f.z! >= 0) onZone(SEATS[f.z!]!.id)
      else if (!now.current.hero) onZone(null)
    }
    const wheel = (e: WheelEvent) => {
      if (now.current.hero) return
      e.preventDefault()
      const p = local(e)
      m.zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.018 : 0.006)), p.x, p.y)
    }
    const leave = () => (setTip(null), m.hover(-1), light(null))
    const menu = (e: Event) => e.preventDefault()
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('pointerleave', leave)
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('contextmenu', menu)
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('pointerleave', leave)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('contextmenu', menu)
    }
  }, [state, onZone, onVillage])

  if (state === 'none') return <MapView {...props} />
  return (
    <div className="tm-map tm-map--3d" ref={box} data-on={state === 'on' || undefined} data-hero={hero || undefined} data-moving={moving || undefined}>
      <canvas className="tm-dots" ref={dots} aria-hidden />
      <svg className="tm-over" aria-hidden>
        <defs>
          <linearGradient id="tm-ray" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset="0.5" stopColor="#fff" stopOpacity="0.7" /><stop offset="1" stopColor="#fff" /></linearGradient>
          <filter id="tm-ray-b" x="-40" y="-700" width="80" height="740" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="5" /></filter>
        </defs>
        {target && <g ref={aim}><circle r={9} fill="transparent" data-target="pin" /></g>}
        {named.map((id) => (
          <g key={id} ref={(el) => { if (el) zones.current[id] = el; else delete zones.current[id] }}><text className="tm-zlabel" data-hide={zone ? '' : undefined}>{zoneOf(id)!.name}</text></g>
        ))}
        {CITIES.map((c, i) => (
          <g key={c.name} ref={(el) => { cities.current[i] = el }}><g className="tm-town" data-hide={zone ? '' : undefined}><rect x={-3} y={-3} width={6} height={6} /><text x={c.left ? -9 : 9} y={4} textAnchor={c.left ? 'end' : 'start'}>{c.name}</text></g></g>
        ))}
        {zone && labels.map(({ id, left }) => (
          <g key={id} ref={(el) => { if (el) names.current[id] = el; else delete names.current[id] }}>
            <text className="tm-vlabel" data-status={statuses[id]} x={left ? -10 : 10} y={4} textAnchor={left ? 'end' : 'start'}>{shortName(villageOf(id)!.name)}</text>
          </g>
        ))}
        {village && (
          <g ref={here} key={village.id}>
            <g className="tm-here">
              {statuses[village.id] === 'connected' && (
                <g className="tm-here__ray">
                  <rect x={-7} y={-640} width={14} height={626} fill="url(#tm-ray)" opacity="0.4" filter="url(#tm-ray-b)" />
                  <rect x={-1.2} y={-640} width={2.4} height={626} fill="url(#tm-ray)" />
                </g>
              )}
              <g className="tm-here__pin" data-status={statuses[village.id]}>
                <circle r={15} />
                <path d="M-6.500 0.500L0 -5.500L6.500 0.500M-4.500 -1V5.500H4.500V-1" />
              </g>
              <text y={33}>{village.name}</text>
            </g>
          </g>
        )}
      </svg>
      <div className="tm-map__fade" aria-hidden />
      {!hero && (
        <>
          <div className="tm-zoom">
            <button type="button" className="tm-zoom__mode" aria-label={flat ? T.see3d : T.see2d} onClick={() => setFlat(!flat)}>{flat ? '3D' : '2D'}</button>
            <button type="button" aria-label={T.zoomIn} onClick={() => gl.current?.zoom(1.5, undefined, undefined, 7)}><Plus size={18} strokeWidth={1.5} /></button>
            <button type="button" aria-label={T.zoomOut} onClick={() => gl.current?.zoom(1 / 1.5, undefined, undefined, 7)}><Minus size={18} strokeWidth={1.5} /></button>
          </div>
          <button type="button" className="tm-locate" aria-label={T.reset} onClick={() => (onZone(null), gl.current?.reset())}><Navigation2 ref={north} size={18} strokeWidth={1.6} /></button>
          {village && <div className="tm-coords">{coords(village)}</div>}
          <div className="tm-credit">© OpenStreetMap contributors · SRTM · MECo · {T.sample}</div>
          <div className="tm-tip" data-on={tip ? '' : undefined} style={lastTip.current ? { transform: `translate(${lastTip.current.x + 14}px, ${lastTip.current.y + 14}px)` } : undefined} aria-hidden>
            <strong>{lastTip.current?.a}</strong><span>{lastTip.current?.b}</span>
          </div>
        </>
      )}
    </div>
  )
})
