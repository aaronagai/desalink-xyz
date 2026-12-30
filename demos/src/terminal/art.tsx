import { memo } from 'react'

// The illustrations, drawn here as vectors: a flat-panel dish on its stand
// with a router beside it, joined by beams of light; the same dish unlit when
// an installation is on its way; and a slab on red low-poly ground where
// there is no Starlink yet.

type P = [number, number]
// A closed polygon with softly rounded corners
const soft = (pts: P[], r: number) =>
  pts.map((p, i) => {
    const a = pts[(i + pts.length - 1) % pts.length]!, b = pts[(i + 1) % pts.length]!
    const to = (q: P): P => {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1])
      return [p[0] + ((q[0] - p[0]) * r) / d, p[1] + ((q[1] - p[1]) * r) / d]
    }
    const s = to(a), e = to(b)
    return `${i ? 'L' : 'M'}${s[0].toFixed(1)} ${s[1].toFixed(1)}Q${p[0]} ${p[1]} ${e[0].toFixed(1)} ${e[1].toFixed(1)}`
  }).join('') + 'Z'
const poly = (pts: P[]) => `M${pts.map((p) => p.join(' ')).join('L')}Z`
const shift = (pts: P[], x: number, y: number): P[] => pts.map(([a, b]) => [a + x, b + y])
const inset = (pts: P[], k: number): P[] => {
  const cx = pts.reduce((n, p) => n + p[0], 0) / pts.length, cy = pts.reduce((n, p) => n + p[1], 0) / pts.length
  return pts.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k])
}

const PANEL: P[] = [[194, 84], [264, 144], [212, 178], [138, 101]]
const ROUTER: P[] = [[49, 208], [77, 202], [78, 253], [47, 261]]
const FOOT: P[] = [[47, 261], [78, 253], [87, 258], [50, 268]]
// Stand legs: hub end, foot end, half-widths
const LEGS: [P, P, number, number][] = [
  [[199, 204], [236, 197], 3.4, 1.8],
  [[193, 204], [124, 211], 4.4, 2.2],
  [[200, 206], [274, 232], 4.8, 2.6],
  [[196, 207], [211, 253], 5.2, 3],
]
const leg = ([a, b, wa, wb]: (typeof LEGS)[number]): { top: P[]; side: P[] } => {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / d, ny = (b[0] - a[0]) / d
  const top: P[] = [[a[0] + nx * wa, a[1] + ny * wa], [b[0] + nx * wb, b[1] + ny * wb], [b[0] - nx * wb, b[1] - ny * wb], [a[0] - nx * wa, a[1] - ny * wa]]
  return { top, side: [...top.map(([x, y]) => [x, y + 3.2] as P)] }
}

function Beam({ from, to, id }: { from: P; to: P; id: string }) {
  const line = { x1: from[0], y1: from[1], x2: to[0], y2: to[1] }
  return (
    <g className="tm-beam">
      <line {...line} stroke={`url(#${id})`} strokeWidth={20} opacity={0.16} filter="url(#tm-soft-l)" />
      <line {...line} stroke={`url(#${id})`} strokeWidth={8} opacity={0.5} filter="url(#tm-soft-s)" />
      <line {...line} stroke={`url(#${id})`} strokeWidth={2.6} />
      <line {...line} stroke="#fff" strokeWidth={4} className="tm-beam__pulse" pathLength={100} filter="url(#tm-soft-xs)" />
    </g>
  )
}

export const DishArt = memo(function DishArt({ lit }: { lit: boolean }) {
  const slab = shift(PANEL, -2.6, 5.4)
  return (
    <svg className="tm-art" viewBox="0 0 300 290" aria-hidden data-lit={lit || undefined}>
      <defs>
        <filter id="tm-soft-l" x="-100%" y="-100%" width="300%" height="300%" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="9" /></filter>
        <filter id="tm-soft-s" x="-100%" y="-100%" width="300%" height="300%" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="3" /></filter>
        <filter id="tm-soft-xs" x="-100%" y="-100%" width="300%" height="300%" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="0.8" /></filter>
        <linearGradient id="tm-b1" gradientUnits="userSpaceOnUse" x1="201" y1="128" x2="262" y2="-30">
          <stop offset="0" stopColor="#fff" /><stop offset="0.7" stopColor="#fff" stopOpacity="0.85" /><stop offset="1" stopColor="#fff" stopOpacity="0.1" />
        </linearGradient>
        <linearGradient id="tm-b2" gradientUnits="userSpaceOnUse" x1="86" y1="256" x2="195" y2="217">
          <stop offset="0" stopColor="#fff" /><stop offset="0.75" stopColor="#fff" stopOpacity="0.8" /><stop offset="1" stopColor="#fff" stopOpacity="0.5" />
        </linearGradient>
        <linearGradient id="tm-face" gradientUnits="userSpaceOnUse" x1="222" y1="82" x2="180" y2="180">
          {lit ? <><stop offset="0" stopColor="#fff" /><stop offset="0.6" stopColor="#f3f4f6" /><stop offset="1" stopColor="#d9dbe0" /></> : <><stop offset="0" stopColor="#6d6f74" /><stop offset="1" stopColor="#3c3e42" /></>}
        </linearGradient>
        <linearGradient id="tm-router" x1="0" y1="0" x2="0.3" y2="1">
          {lit ? <><stop offset="0" stopColor="#fafafa" /><stop offset="1" stopColor="#c6c8cd" /></> : <><stop offset="0" stopColor="#5c5e63" /><stop offset="1" stopColor="#35373a" /></>}
        </linearGradient>
        <linearGradient id="tm-mast" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#14161a" /><stop offset="0.4" stopColor="#4a505a" /><stop offset="1" stopColor="#0e1013" /></linearGradient>
        <linearGradient id="tm-leg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#444a55" /><stop offset="1" stopColor="#252931" /></linearGradient>
        <radialGradient id="tm-floor"><stop offset="0" stopColor="#fff" stopOpacity={lit ? 0.17 : 0.07} /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
        <radialGradient id="tm-hit" gradientUnits="userSpaceOnUse" cx="201" cy="128" r="34"><stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
        <clipPath id="tm-panel-clip"><path d={soft(PANEL, 6)} /></clipPath>
      </defs>
      <ellipse cx="185" cy="224" rx="150" ry="44" fill="url(#tm-floor)" />
      <ellipse cx="198" cy="215" rx="62" ry="17" fill="#000" opacity="0.55" filter="url(#tm-soft-s)" />
      <ellipse cx="66" cy="264" rx="30" ry="6" fill="#000" opacity="0.7" filter="url(#tm-soft-s)" />

      {LEGS.map((l, i) => {
        const g = leg(l)
        return (
          <g key={i}>
            <path d={soft(g.side, 1)} fill="#0c0e11" />
            <path d={soft(g.top, 1)} fill="url(#tm-leg)" />
            <path d={`M${g.top[3]!.join(' ')}L${g.top[2]!.join(' ')}`} stroke="#7d8592" strokeWidth="0.5" opacity="0.7" />
          </g>
        )
      })}
      {lit && <Beam from={[86, 256]} to={[193, 217]} id="tm-b2" />}
      <path d="M190.500 160L201.500 160L203 203Q196.500 207.500 190 203Z" fill="url(#tm-mast)" />
      <ellipse cx="196.500" cy="205" rx="9.500" ry="4.600" fill="#2b3038" />
      <ellipse cx="196.500" cy="203.600" rx="8.200" ry="3.600" fill="#3d434d" />
      <path d={poly([[180, 158], [205, 176], [206, 186], [190, 184]])} fill="#1a1d22" />

      <path d={soft(slab, 6)} fill="#17191d" />
      <path d={soft(shift(PANEL, -1.4, 2.8), 6)} fill={lit ? '#7f838b' : '#26282c'} />
      <path d={soft(PANEL, 6)} fill="url(#tm-face)" />
      <path d={soft(inset(PANEL, 0.965), 5)} fill="none" stroke={lit ? '#b4b8c0' : '#75777c'} strokeWidth="0.5" opacity="0.8" />
      {lit && <g clipPath="url(#tm-panel-clip)"><circle cx="201" cy="128" r="34" fill="url(#tm-hit)" className="tm-art__hit" /></g>}
      {lit && <Beam from={[201, 128]} to={[262, -30]} id="tm-b1" />}

      <path d={soft(shift(ROUTER, -2.4, 0.6), 2)} fill={lit ? '#8d9097' : '#222427'} />
      <path d={soft(FOOT, 2)} fill={lit ? '#aeb1b7' : '#2c2e31'} />
      <path d={soft(ROUTER, 2)} fill="url(#tm-router)" />
      <path d="M48 260.500L78 252.500" stroke={lit ? '#fff' : '#6b6d72'} strokeWidth="0.7" />
      <g fill="none" stroke={lit ? '#a3a7ae' : '#6d7075'} strokeWidth="0.45" transform="matrix(0.92 -0.2 0.02 1 63 231)">
        <circle r="8.500" strokeDasharray="0.8 1.5" /><circle r="5.600" strokeDasharray="0.8 1.5" /><circle r="1" />
      </g>
    </svg>
  )
})

// Red low-poly ground, generated once: a grid in perspective, jittered, each
// triangle lit by its slope
const MARS = (() => {
  let seed = 41
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const COLS = 13, ROWS = 21, W = 300, TOP = 44, H = 610
  const pts = Array.from({ length: ROWS + 1 }, (_, r) => {
    const t = r / ROWS, near = t ** 1.9
    return Array.from({ length: COLS + 1 }, (_, c) => {
      const u = c / COLS - 0.5
      const h = (rnd() * 0.75 + (Math.sin(c * 0.9 + r * 0.55) + Math.sin(r * 0.8 - c * 0.35)) * 0.22) * (r < 2 ? 0.45 : 1)
      return { x: W / 2 + (u + (rnd() - 0.5) * 0.06) * W * (1.25 + near * 1.3), y: TOP + (near + (rnd() - 0.5) * 0.018 * (0.2 + near)) * H - h * (7 + near * 66), h, t }
    })
  })
  const out: { d: string; f: string }[] = []
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      const a = pts[r]![c]!, b = pts[r]![c + 1]!, d = pts[r + 1]![c]!, e = pts[r + 1]![c + 1]!
      for (const tri of (r + c) % 2 ? [[a, b, d], [b, e, d]] : [[a, b, e], [a, e, d]]) {
        const [p, q, s] = tri as [typeof a, typeof a, typeof a]
        const slope = (q.h - p.h) * 0.9 + (p.h - s.h) * 0.75
        const lit = Math.max(0, Math.min(1, 0.42 + slope * 0.55 + (rnd() - 0.5) * 0.08))
        const haze = Math.max(0, 1 - p.t * 3.4)
        const L = lit * (1 - p.t * 0.55)
        out.push({
          d: `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}L${s.x.toFixed(1)} ${s.y.toFixed(1)}Z`,
          f: `rgb(${Math.round(34 + L * 170 - haze * 24)} ${Math.round(7 + L * 34 + haze * 16)} ${Math.round(9 + L * 30 + haze * 30)})`,
        })
      }
    }
  return out
})()

const SLAB: P[] = [[84, 124], [151, 108], [219, 158], [155, 180]]
export const MarsArt = memo(function MarsArt() {
  return (
    <svg className="tm-mars" viewBox="0 0 300 640" preserveAspectRatio="xMidYMin slice" aria-hidden>
      <defs>
        <linearGradient id="tm-sky" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#000" /><stop offset="1" stopColor="#33262f" /></linearGradient>
        <linearGradient id="tm-dusk" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#000" stopOpacity="0.55" /><stop offset="0.16" stopColor="#000" stopOpacity="0" /><stop offset="0.36" stopColor="#000" stopOpacity="0.05" /><stop offset="0.72" stopColor="#000" stopOpacity="0.82" /><stop offset="1" stopColor="#000" stopOpacity="0.94" />
        </linearGradient>
        <filter id="tm-shade" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5" /></filter>
        <linearGradient id="tm-slab" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#5e5e60" /><stop offset="1" stopColor="#3b3b3d" /></linearGradient>
      </defs>
      <rect width="300" height="90" fill="url(#tm-sky)" />
      {MARS.map((m, i) => <path key={i} d={m.d} fill={m.f} stroke={m.f} strokeWidth="0.6" />)}
      <path d={poly(shift(SLAB, 4, 17))} fill="#120202" opacity="0.75" filter="url(#tm-shade)" />
      <path d={poly([[116, 152], [126, 158], [124, 166], [113, 163]])} fill="#8d8d90" />
      <path d={soft(shift(SLAB, 0, 5), 4)} fill="#151516" />
      <path d={soft(SLAB, 4)} fill="url(#tm-slab)" />
      <path d={soft(inset(SLAB, 0.97), 3)} fill="none" stroke="#808083" strokeWidth="0.5" opacity="0.6" />
      <rect width="300" height="640" fill="url(#tm-dusk)" />
    </svg>
  )
})
