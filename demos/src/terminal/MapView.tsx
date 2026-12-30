import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Minus, Navigation, Plus } from 'lucide-react'
import { DISTRICT, RIVERS, ROADS_MAJOR, ROADS_MINOR, TOWN, VIEW, ZONES } from './geo'
import { T, VILLAGES, coords, shortName, zoneOf, type Filter, type Status, type Village } from './model'

// The flat map, for browsers that cannot draw the 3D one (Map3D.tsx).
// Every village on one map: Serian's real outline, rivers and roads over its
// terrain, in greys. White dots are online, red rings have no coverage, blue
// is scheduled. Drag to pan, scroll to zoom, click a zone or a village. The
// open village gets the house marker and a beam from above.

export type MapProps = {
  zoneId: string | null
  villageId: string | null
  filter: Filter
  statuses: Record<string, Status>
  /** The map as the picture at the top of a phone page: zones only, no pan or zoom */
  hero?: boolean
  /** Village marked as a target for the scripted preview */
  target?: string
  onZone: (id: string | null) => void
  onVillage: (v: Village) => void
}
const HOME = { k: 1, x: 0, y: 0 }

export const MapView = memo(function MapView({ zoneId, villageId, filter, statuses, hero, target, onZone, onVillage }: MapProps) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 900, h: 760 })
  const [view, setView] = useState(HOME)
  const [live, setLive] = useState(false)
  const [tip, setTip] = useState<{ a: string; b: string; x: number; y: number } | null>(null)
  const lastTip = useRef(tip)
  if (tip) lastTip.current = tip
  const drag = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null)
  const zone = zoneOf(zoneId)
  const village = VILLAGES.find((v) => v.id === villageId) ?? null

  useEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(([e]) => setSize({ w: e!.contentRect.width, h: e!.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    setLive(false)
    setView(HOME)
    setTip(null)
  }, [zoneId, villageId])

  // Fit the district, or the zone, in the free space
  const base = useMemo(() => {
    const [x0, y0, x1, y1] = zone ? zone.box : [66, 54, 930, 790]
    const pad = hero ? { t: 96, b: 26, x: 18 } : { t: 92, b: 64, x: 56 }
    const s = Math.min((size.w - pad.x * 2) / (x1 - x0), (size.h - pad.t - pad.b) / (y1 - y0))
    // The open village sits right of and below the middle of its zone's view, clear of the header
    const cx = village ? (village.x + (x0 + x1) / 2) / 2 : (x0 + x1) / 2
    const cy = village ? (village.y + (y0 + y1) / 2) / 2 : (y0 + y1) / 2
    return { s, tx: size.w / 2 - cx * s, ty: (pad.t + size.h - pad.b) / 2 - cy * s }
  }, [zone, village, size, hero])
  const s = base.s * view.k, tx = base.tx * view.k + view.x, ty = base.ty * view.k + view.y

  const zoomAt = (f: number, mx: number, my: number) =>
    setView((v) => {
      const k = Math.min(8, Math.max(0.8, v.k * f)), r = k / v.k
      return { k, x: mx - r * (mx - v.x), y: my - r * (my - v.y) }
    })
  useEffect(() => {
    const el = box.current
    if (!el || hero) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      setLive(true)
      zoomAt(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.006), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [hero])

  const down = (e: React.PointerEvent) => {
    if (hero || e.button !== 0) return
    drag.current = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y, moved: false }
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 5) return
    if (!d.moved) {
      d.moved = true
      box.current!.setPointerCapture(e.pointerId)
      setLive(true)
      setTip(null)
    }
    setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }))
  }
  // Keep a finished drag until its click has been ignored
  const up = () => setTimeout(() => (drag.current = null))
  const pick = (fn: () => void) => () => {
    if (!drag.current?.moved) fn()
  }
  const hint = (a: string, b: string) => (e: React.PointerEvent) => {
    if (drag.current?.moved || hero || e.pointerType === 'touch') return
    const r = box.current!.getBoundingClientRect()
    setTip({ a, b, x: Math.min(e.clientX - r.left, r.width - 230), y: Math.min(e.clientY - r.top, r.height - 80) })
  }

  const text = (st: Status) => (st === 'connected' ? T.online : st === 'scheduled' ? T.scheduled : T.none)
  const stats = useMemo(() => Object.fromEntries(ZONES.map((z) => {
    const vs = VILLAGES.filter((v) => v.zone === z.id)
    return [z.id, { n: vs.length, none: vs.filter((v) => statuses[v.id] === 'none').length }]
  })), [statuses])

  // Name as many villages as fit in the open zone, those without coverage first
  const labels = useMemo(() => {
    if (!zone) return []
    const taken: number[][] = []
    const order = VILLAGES.filter((v) => v.zone === zone.id).sort((a, b) => (statuses[a.id] === 'none' ? 0 : 1) - (statuses[b.id] === 'none' ? 0 : 1))
    if (village) taken.push([village.x * s - 24, village.y * s - 24, village.x * s + 24, village.y * s + 24], [village.x * s - village.name.length * 4, village.y * s + 14, village.x * s + village.name.length * 4, village.y * s + 40])
    const out: { v: Village; left: boolean }[] = []
    for (const v of order) {
      if (v.id === villageId) continue
      const w = shortName(v.name).length * 6.6 + 6
      // On the phone's fixed map, a name that would run off the right edge goes on the left
      const left = !!hero && v.x * s + base.tx + 9 + w > size.w
      const x = left ? v.x * s - 9 - w : v.x * s + 9, y = v.y * s - 8, r = [x, y, x + w, y + 17]
      if (taken.some((t) => r[0]! < t[2]! && r[2]! > t[0]! && r[1]! < t[3]! && r[3]! > t[1]!)) continue
      taken.push(r)
      out.push({ v, left })
    }
    return out
  }, [zone, village, villageId, s, statuses, hero, base.tx, size.w])
  const at = (p: { x: number; y: number }) => ({ transform: `translate(${p.x}px, ${p.y}px) scale(${1 / s})` })

  return (
    <div className="tm-map" ref={box} data-live={live || undefined} data-hero={hero || undefined} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <svg width={size.w} height={size.h}>
        <defs>
          <linearGradient id="tm-ray" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset="0.5" stopColor="#fff" stopOpacity="0.7" /><stop offset="1" stopColor="#fff" /></linearGradient>
          <filter id="tm-ray-b" x="-40" y="-700" width="80" height="740" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="5" /></filter>
          <linearGradient id="tm-e-l" x1="0" x2="1"><stop offset="0" stopColor="#000" /><stop offset="1" stopColor="#000" stopOpacity="0" /></linearGradient>
          <linearGradient id="tm-e-r" x1="1" x2="0"><stop offset="0" stopColor="#000" /><stop offset="1" stopColor="#000" stopOpacity="0" /></linearGradient>
          <linearGradient id="tm-e-t" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#000" /><stop offset="1" stopColor="#000" stopOpacity="0" /></linearGradient>
          <linearGradient id="tm-e-b" x1="0" x2="0" y1="1" y2="0"><stop offset="0" stopColor="#000" /><stop offset="1" stopColor="#000" stopOpacity="0" /></linearGradient>
        </defs>
        <g className="tm-cam" style={{ transform: `translate(${tx}px, ${ty}px) scale(${s})` }}>
          <image href="/images/terminal-terrain-mono.jpg" width={VIEW.w} height={VIEW.h} preserveAspectRatio="none" onClick={pick(() => onZone(null))} />
          <path d={`M-3000 -3000H4000V4000H-3000Z${DISTRICT}`} fillRule="evenodd" className="tm-outside" onClick={pick(() => onZone(null))} />
          {RIVERS.map((r, i) => <path key={i} d={r.d} className="tm-river" data-main={r.main || undefined} />)}
          {ROADS_MINOR.map((d, i) => <path key={i} d={d} className="tm-road tm-road--minor" />)}
          {ROADS_MAJOR.map((d, i) => <path key={i} d={d} className="tm-road" />)}
          {/* The survey's own edges melt into the black */}
          <rect x={-1} y={-1} width={62} height={VIEW.h + 2} fill="url(#tm-e-l)" className="tm-edge" />
          <rect x={VIEW.w - 61} y={-1} width={62} height={VIEW.h + 2} fill="url(#tm-e-r)" className="tm-edge" />
          <rect x={-1} y={-1} width={VIEW.w + 2} height={50} fill="url(#tm-e-t)" className="tm-edge" />
          <rect x={-1} y={VIEW.h - 41} width={VIEW.w + 2} height={42} fill="url(#tm-e-b)" className="tm-edge" />
          {ZONES.map((z) => (
            <path
              key={z.id}
              d={z.path}
              className="tm-zone"
              data-on={z.id === zoneId || undefined}
              data-dim={(zoneId && z.id !== zoneId) || undefined}
              tabIndex={0}
              role="button"
              aria-label={`${z.name}, ${stats[z.id]!.n} ${T.village}, ${stats[z.id]!.none} ${T.without}`}
              onClick={pick(() => onZone(z.id))}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onZone(z.id))}
              onPointerMove={hint(z.name, `${stats[z.id]!.n} ${T.village} · ${stats[z.id]!.none} ${T.without}`)}
              onPointerLeave={() => setTip(null)}
            />
          ))}
          <path d={DISTRICT} className="tm-district" />
          {VILLAGES.map((v) => {
            const st = statuses[v.id]!
            return (
              // Reached by keyboard through the village lists, not 170 tab stops here
              <g
                key={v.id}
                className="tm-pin"
                data-status={st}
                data-dim={(filter !== 'all' && filter !== st) || (zoneId && v.zone !== zoneId) || undefined}
                data-still={(hero && !zoneId) || undefined}
                style={at(v)}
                onClick={pick(() => onVillage(v))}
                onPointerMove={hint(v.name, `${text(st)} · ${v.homes} ${T.homes}`)}
                onPointerLeave={() => setTip(null)}
              >
                <circle className="tm-pin__hit" r={hero ? 15 : 10} data-target={v.id === target ? 'pin' : undefined} />
                <circle className="tm-pin__dot" r={st === 'connected' ? (zone ? 4 : hero ? 1.7 : 2.8) : hero && !zone ? 2.6 : 4.6} />
              </g>
            )
          })}
          {ZONES.filter((z) => hero || z.name !== TOWN.name).map((z) => <text key={z.id} className="tm-zlabel" data-hide={zone ? '' : undefined} style={at({ x: z.cx, y: z.cy })}>{z.name}</text>)}
          {labels.map(({ v, left }) => <text key={v.id} className="tm-vlabel" data-status={statuses[v.id]} style={at(v)}><tspan x={left ? -10 : 10} y={4} textAnchor={left ? 'end' : 'start'}>{shortName(v.name)}</tspan></text>)}
          {!zone && !hero && (
            <g className="tm-town" style={at(TOWN)}><rect x={-4} y={-4} width={8} height={8} /><text x={10} y={4}>{TOWN.name}</text></g>
          )}
          {village && (
            <g className="tm-here" style={at(village)} key={village.id}>
              {statuses[village.id] === 'connected' && (
                <g className="tm-here__ray">
                  <rect x={-7} y={-640} width={14} height={630} fill="url(#tm-ray)" opacity="0.4" filter="url(#tm-ray-b)" />
                  <rect x={-1.2} y={-640} width={2.4} height={630} fill="url(#tm-ray)" />
                </g>
              )}
              <g className="tm-here__pin" data-status={statuses[village.id]}>
                <circle r={15} />
                <path d="M-6.500 0.500L0 -5.500L6.500 0.500M-4.500 -1V5.500H4.500V-1" />
              </g>
              <text y={33}>{village.name}</text>
            </g>
          )}
        </g>
      </svg>
      <div className="tm-map__fade" aria-hidden />
      {!hero && (
        <>
          <div className="tm-zoom">
            <button type="button" aria-label={T.zoomIn} onClick={() => (setLive(false), zoomAt(1.5, size.w / 2, size.h / 2))}><Plus size={18} strokeWidth={1.5} /></button>
            <button type="button" aria-label={T.zoomOut} onClick={() => (setLive(false), zoomAt(1 / 1.5, size.w / 2, size.h / 2))}><Minus size={18} strokeWidth={1.5} /></button>
          </div>
          <button type="button" className="tm-locate" aria-label={T.reset} onClick={() => (setLive(false), setView(HOME), onZone(null))}><Navigation size={18} strokeWidth={1.6} /></button>
          {village && <div className="tm-coords">{coords(village)}</div>}
          <div className="tm-credit">© OpenStreetMap contributors · SRTM</div>
          <div className="tm-tip" data-on={tip ? '' : undefined} style={lastTip.current ? { transform: `translate(${lastTip.current.x + 14}px, ${lastTip.current.y + 14}px)` } : undefined} aria-hidden>
            <strong>{lastTip.current?.a}</strong><span>{lastTip.current?.b}</span>
          </div>
        </>
      )}
    </div>
  )
})
