import { createPortal } from 'react-dom'
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDownUp, ChartNoAxesColumnIncreasing, Check, ChevronLeft, ChevronRight, ClipboardList, Gauge, Globe, House, Landmark, Search, Wifi, WifiOff, X } from 'lucide-react'
import { SEATS } from './geo'
import {
  STEP, T, VILLAGES, coords, fmt, mean, median, rangeOf, sample, series, showVal, unitOf, villageOf, villagesIn, zoneOf,
  type Filter, type Metric, type Screen, type Status, type Village,
} from './model'
import { Dish, warmDish } from './kit'
import { Map3D } from './Map3D'
import './app.css'

// The Desalink Terminal, laid out like the Starlink app: a black column of
// pages that push and pop (home with the lit dish, statistics, villages, one
// village, speed test, rollout plan) beside a map of Sarawak's 82 state
// constituencies and the villages in each.
// On a phone the column is the whole app and the map takes the dish's place
// at the top of the home and zone pages.

type Ctx = {
  now: number
  narrow: boolean
  statuses: Record<string, Status>
  plan: string[]
  sent: string[] | null
  filter: Filter
  setFilter: (f: Filter) => void
  go: (s: Screen) => void
  back: () => void
  home: () => void
  toggle: (id: string) => void
  send: () => void
  finish: () => void
  close?: () => void
}
const C = createContext<Ctx>(null as unknown as Ctx)
const use = () => useContext(C)
const icon = { size: 20, strokeWidth: 1.4 } as const

const coverageOf = (vs: Village[], st: Record<string, Status>) => {
  const homes = vs.reduce((n, v) => n + v.homes, 0)
  const on = vs.filter((v) => st[v.id] === 'connected').reduce((n, v) => n + v.homes, 0)
  return { homes, off: homes - on, pct: homes ? Math.round((on / homes) * 100) : null, none: vs.filter((v) => st[v.id] === 'none').length }
}
const statusText = (s: Status) => (s === 'connected' ? T.online : s === 'scheduled' ? T.scheduled : T.offline)

/* ---------- Pieces ---------- */

// A white line over a soft fill, fading out to the left, the newest reading on the right
function Line({ data, range, fade = true }: { data: number[]; range: [number, number]; fade?: boolean }) {
  const id = useId().replace(/:/g, '')
  const [lo, hi] = range
  const d = data.map((v, i) => `${i ? 'L' : 'M'}${((i / (data.length - 1)) * 300).toFixed(1)} ${(98 - (Math.max(0, Math.min(1, (v - lo) / (hi - lo)))) * 96).toFixed(1)}`).join('')
  return (
    <svg className="tm-line" data-fade={fade || undefined} viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.26" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient></defs>
      <path d={`${d}L300 100L0 100Z`} fill={`url(#${id})`} />
      <path d={d} className="tm-line__l" />
    </svg>
  )
}

const TITLE: Record<Metric, string> = { ping: T.ping, latency: T.latency, power: T.power, throughput: T.throughput }
function MetricCard({ m, v }: { m: Metric; v: Village | null }) {
  const { now, go } = use()
  const data = series(m, v, now)
  const val = m === 'latency' ? median(data) : m === 'throughput' ? data[data.length - 1]! : mean(data)
  // Cards zoom in on the readings so the line shows its shape; the full page keeps the honest zero-based scale
  const card: [number, number] = m === 'ping' ? [96, 100.1] : m === 'latency' ? [0, 62] : m === 'power' ? (v ? [40, 96] : [56, 78]) : v ? [0, 200] : [8, 18]
  const sub = m === 'ping' ? T.subPing : m === 'latency' ? T.subLatency : m === 'power' ? (v ? T.subPowerOne : T.subPower) : T.subThroughput
  return (
    <button type="button" className="tm-metric" onClick={() => go({ k: 'metric', m, v: v?.id })}>
      <span className="tm-metric__head">{TITLE[m]}<ChevronRight {...icon} /></span>
      <Line data={data} range={card} />
      <span className="tm-metric__val">{showVal(m, v, val)}<small>{unitOf(m, v)}</small></span>
      <span className="tm-sub">{sub}</span>
    </button>
  )
}

// Rows share one highlight that glides to the row under the pointer
function Rows({ children }: { children: ReactNode }) {
  const [hl, setHl] = useState({ y: 0, h: 0, on: false })
  return (
    <div
      className="tm-rows"
      onPointerMove={(e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>('button.tm-row:not(:disabled)')
        setHl((h) => (row ? { y: row.offsetTop, h: row.offsetHeight, on: true } : { ...h, on: false }))
      }}
      onPointerLeave={() => setHl((h) => ({ ...h, on: false }))}
    >
      <span className="tm-rows__hl" data-on={hl.on || undefined} style={{ transform: `translateY(${hl.y}px)`, height: hl.h }} aria-hidden />
      {children}
    </div>
  )
}
function Row({ i, label, sub, onClick, dot, off }: { i: ReactNode; label: string; sub?: string; onClick?: () => void; dot?: boolean; off?: boolean }) {
  return (
    <button type="button" className="tm-row" onClick={onClick} disabled={off}>
      <span className="tm-row__i">{i}{dot && <i />}</span>
      <span className="tm-row__t"><b>{label}</b>{sub && <span className="tm-sub">{sub}</span>}</span>
      <ChevronRight {...icon} />
    </button>
  )
}

function Segmented<V extends string>({ value, options, onChange, label }: { value: V; options: { v: V; t: string; n?: string }[]; onChange: (v: V) => void; label: string }) {
  const at = options.findIndex((o) => o.v === value)
  return (
    <div className="tm-seg" role="group" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      <span className="tm-seg__on" style={{ width: `calc((100% - 6px) / ${options.length})`, transform: `translateX(${at * 100}%)` }} aria-hidden />
      {options.map((o) => (
        <button key={o.v} type="button" aria-pressed={o.v === value} onClick={() => onChange(o.v)}>{o.t}{o.n !== undefined && <span>{o.n}</span>}</button>
      ))}
    </div>
  )
}
function FilterBar() {
  const { filter, setFilter, statuses } = use()
  const n = (s: Status) => VILLAGES.filter((v) => statuses[v.id] === s).length
  return (
    <Segmented<Filter> label={T.filter} value={filter} onChange={setFilter} options={[
      { v: 'all', t: T.all, n: fmt(VILLAGES.length) }, { v: 'none', t: T.none, n: fmt(n('none')) }, { v: 'scheduled', t: T.scheduled, n: fmt(n('scheduled')) },
    ]} />
  )
}

function VillageCard({ v, zone }: { v: Village; zone?: boolean }) {
  const { go, statuses, plan } = use()
  const st = statuses[v.id]!
  const Icon = st === 'none' ? WifiOff : Wifi
  // The struck-out red icon already says there is no coverage
  const tag = st === 'connected' ? `${v.mbps} Mbps` : st === 'scheduled' ? T.scheduled : plan.includes(v.id) ? T.inPlan : null
  return (
    <button type="button" className="tm-item" data-status={st} onClick={() => go({ k: 'village', id: v.id })}>
      <Icon {...icon} {...(st === 'none' ? { role: 'img', 'aria-label': T.none, 'aria-hidden': false } : {})} />
      <span className="tm-row__t"><b>{v.name}</b><span className="tm-sub">{zone ? `${zoneOf(v.zone)!.name} · ` : ''}{v.homes} {T.homes}</span></span>
      {tag && <span className="tm-tag">{tag}</span>}
      <ChevronRight {...icon} />
    </button>
  )
}

/* ---------- Page shells ---------- */

function CloseBtn() {
  const { close, narrow } = use()
  if (!close || !narrow) return null
  return <button type="button" className="tm-icon" onClick={close} aria-label={T.close}><X {...icon} /></button>
}
// A page with a back button and a centred title, a reference line under it
function Page({ title, id, children }: { title: string; id: string; children: ReactNode }) {
  const { back } = use()
  return (
    <div className="tm-scroll">
      <header className="tm-bar">
        <button type="button" className="tm-icon" data-focus onClick={back} aria-label={T.back}><ChevronLeft {...icon} size={22} /></button>
        <h2>{title}<small>{id}</small></h2>
        <CloseBtn />
      </header>
      <div className="tm-body tm-long">{children}</div>
    </div>
  )
}
// A page with a picture behind it that dims as the content scrolls over. The
// picture sits inside the scroller, so a swipe that starts on it still scrolls
// the page natively; sideways drags turn it.
function HeroPage({ kicker, title, status, art, tall, onKicker, isBack, children }: {
  kicker: string; title: string; status?: Status; art: ReactNode; tall?: boolean; onKicker?: () => void; isBack?: boolean; children: ReactNode
}) {
  const { back } = use()
  const root = useRef<HTMLDivElement>(null)
  return (
    <div className="tm-heropage" ref={root} data-tall={tall || undefined}>
      <div className="tm-scroll" onScroll={(e) => root.current!.style.setProperty('--p', String(Math.max(0, Math.min(1, e.currentTarget.scrollTop / 200))))}>
        <div className="tm-long">
          <div className="tm-hero">{art}</div>
          <header className="tm-status">
            {isBack && <button type="button" className="tm-icon" data-focus onClick={back} aria-label={T.back}><ChevronLeft {...icon} size={22} /></button>}
            <div className="tm-status__t">
              {onKicker ? <button type="button" className="tm-kicker" onClick={onKicker}>{kicker}<ChevronRight size={16} strokeWidth={1.6} /></button> : <span className="tm-kicker">{kicker}</span>}
              <h2>{title}{status && <i data-status={status} />}</h2>
            </div>
            <CloseBtn />
          </header>
          <div className="tm-hero__gap" aria-hidden />
          <div className="tm-body tm-body--hero">{children}</div>
        </div>
      </div>
    </div>
  )
}
// Where the one map sits on a phone; the app moves it to the page showing
const MapSlot = () => <div className="tm-slot" data-map-slot />

/* ---------- Pages ---------- */

function HomePage() {
  const { go, statuses, plan, narrow, setFilter } = use()
  const c = coverageOf(VILLAGES, statuses)
  const planHomes = VILLAGES.filter((v) => plan.includes(v.id)).reduce((n, v) => n + v.homes, 0)
  return (
    <HeroPage kicker={T.state} title={T.online} status="connected" art={narrow ? <MapSlot /> : <Dish mood="lit" arrive label={T.turnDish} />} tall={narrow} onKicker={() => go({ k: 'zones' })}>
      <div className="tm-two"><MetricCard m="ping" v={null} /><MetricCard m="latency" v={null} /></div>
      <Rows>
        <Row i={<ChartNoAxesColumnIncreasing {...icon} />} label={T.statistics} onClick={() => go({ k: 'stats' })} />
        <Row i={<Landmark {...icon} />} label={T.zones} sub={`${SEATS.length} ${T.seats} · ${c.pct}% ${T.coverage.toLowerCase()}`} onClick={() => go({ k: 'zones' })} />
        <Row i={<Wifi {...icon} />} label={T.villages} sub={`${fmt(VILLAGES.length)} ${T.village}`} onClick={() => (setFilter('all'), go({ k: 'villages' }))} />
        <Row i={<ClipboardList {...icon} />} label={T.plan} dot={plan.length > 0} sub={plan.length ? `${plan.length} ${T.village} · ${fmt(planHomes)} ${T.homes}` : T.planEmpty} onClick={() => go({ k: 'plan' })} />
      </Rows>
      <hr />
      {c.none > 0 && (
        <div className="tm-box">
          <h3>{T.gapTitle(c.none)}</h3>
          <p>{T.gapBody(fmt(c.off))}</p>
          <button type="button" className="tm-btn" onClick={() => (setFilter('none'), go({ k: 'villages' }))}>{T.gapBtn}</button>
        </div>
      )}
      <footer className="tm-foot"><b>DESALINK</b><span>Terminal · {T.sample}</span></footer>
      {narrow && <p className="tm-source">© OpenStreetMap contributors · SRTM · MECo</p>}
    </HeroPage>
  )
}

function ZonesPage() {
  const { go, statuses } = use()
  const [q, setQ] = useState('')
  const c = coverageOf(VILLAGES, statuses)
  const all = useMemo(() => SEATS.map((z) => ({ z, n: villagesIn(z.id).length, k: coverageOf(villagesIn(z.id), statuses) })), [statuses])
  // "N23", "n.23" and "23" all find N.23; so does its parliament
  const key = (t: string) => t.toLowerCase().replace(/[\s.]/g, '')
  const hits = all.filter(({ z }) => key(`${z.id} ${z.name} ${z.par}`).includes(key(q)))
  return (
    <Page title={T.zones} id={T.state}>
      <SearchBox q={q} set={setQ} label={T.searchSeats} />
      {!q && <Pair a={[`${c.pct}`, '%', T.coverage]} b={[fmt(c.homes), '', T.households]} />}
      <div className="tm-items">
        {hits.map(({ z, n, k }) => (
          <button key={z.id} type="button" className="tm-item tm-item--seat" onClick={() => go({ k: 'zone', id: z.id })}>
            <span className="tm-code">{z.id}</span>
            <span className="tm-row__t"><b>{z.name}</b><span className="tm-sub">{n ? `${n} ${T.village} · ${k.none ? `${k.none} ${T.toConnect}` : T.covered}` : T.emptyTitle}</span></span>
            {k.pct !== null && <span className="tm-tag">{k.pct}%</span>}
            <ChevronRight {...icon} />
          </button>
        ))}
        {!hits.length && <p className="tm-none">{T.noSeat}</p>}
      </div>
    </Page>
  )
}
function SearchBox({ q, set, label }: { q: string; set: (q: string) => void; label: string }) {
  return (
    <label className="tm-search">
      <Search size={18} strokeWidth={1.5} />
      <input value={q} onChange={(e) => set(e.target.value)} placeholder={label} aria-label={label} autoComplete="off" spellCheck={false} />
      {q && <button type="button" onClick={() => set('')} aria-label={T.clear}><X size={16} strokeWidth={1.5} /></button>}
    </label>
  )
}
// A long list of villages, drawn a screenful or two at a time as it is scrolled
function VillageList({ vs, zone }: { vs: Village[]; zone?: boolean }) {
  const [n, setN] = useState(60)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (n >= vs.length) return
    const io = new IntersectionObserver(([e]) => e!.isIntersecting && setN((k) => k + 80), { root: end.current!.closest('.tm-scroll'), rootMargin: '1200px' })
    io.observe(end.current!)
    return () => io.disconnect()
  }, [n, vs])
  return <div className="tm-items">{vs.slice(0, n).map((v) => <VillageCard key={v.id} v={v} zone={zone} />)}<div ref={end} /></div>
}

function Pair({ a, b }: { a: [string, string, string]; b: [string, string, string] }) {
  return (
    <div className="tm-pair">
      {[a, b].map(([n, u, l]) => <div key={l}><span className="tm-big">{n}{u && <small>{u}</small>}</span><b>{l}</b></div>)}
    </div>
  )
}

function ZonePage({ id }: { id: string }) {
  const { statuses, narrow } = use()
  const z = zoneOf(id)!
  const vs = useMemo(() => [...villagesIn(id)].sort((a, b) => (a.status === 'none' ? 0 : 1) - (b.status === 'none' ? 0 : 1) || a.name.localeCompare(b.name)), [id])
  const c = coverageOf(vs, statuses)
  const ref = `${z.id} · ${z.par}`
  const body = vs.length ? (
    <>
      <Pair a={[`${c.pct}`, '%', T.coverage]} b={[fmt(c.homes), '', T.households]} />
      <VillageList vs={vs} />
    </>
  ) : <div className="tm-box tm-box--solid"><h3>{T.emptyTitle}</h3><p>{T.emptyBody}</p></div>
  if (narrow) return <HeroPage kicker={ref} title={z.name} status={!vs.length ? undefined : c.none ? 'none' : 'connected'} art={<MapSlot />} tall isBack>{body}</HeroPage>
  return <Page title={z.name} id={ref}>{body}</Page>
}

function VillagesPage() {
  const { filter, statuses } = use()
  const [q, setQ] = useState('')
  const vs = useMemo(() => VILLAGES
    .filter((v) => (filter === 'all' || statuses[v.id] === filter) && `${v.name} ${v.zone} ${zoneOf(v.zone)!.name}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name)), [filter, statuses, q])
  return (
    <Page title={T.villages} id={T.state}>
      <SearchBox q={q} set={setQ} label={T.search} />
      <FilterBar />
      {vs.length ? <VillageList key={filter + q} vs={vs} zone /> : <p className="tm-none">{T.noMatch}</p>}
    </Page>
  )
}

function VillagePage({ id }: { id: string }) {
  const { go, statuses, plan, toggle } = use()
  const v = villageOf(id)!
  const st = statuses[id]!
  const inPlan = plan.includes(id)
  const on = st === 'connected'
  return (
    <HeroPage kicker={v.name} title={statusText(st)} status={st} art={<Dish mood={on ? 'lit' : st === 'none' ? 'red' : 'dim'} label={T.turnDish} />} isBack>
      {on && <div className="tm-two"><MetricCard m="ping" v={v} /><MetricCard m="latency" v={v} /></div>}
      {st === 'none' && (
        <div className="tm-box tm-box--solid">
          <h3>{T.offTitle}</h3>
          <p>{T.offBody(v.homes, v.km)}</p>
          <button type="button" className="tm-btn" data-target="add" onClick={() => (inPlan ? go({ k: 'plan' }) : toggle(id))}>{inPlan ? T.viewPlan : T.add}</button>
          {inPlan && <button type="button" className="tm-btn tm-btn--2" onClick={() => toggle(id)}>{T.remove}</button>}
        </div>
      )}
      {st === 'scheduled' && <div className="tm-box tm-box--solid"><h3>{T.soonTitle}</h3><p>{T.onSite}</p></div>}
      <Rows>
        <Row i={<ChartNoAxesColumnIncreasing {...icon} />} label={T.statistics} sub={on ? undefined : T.unavailable} off={!on} onClick={() => go({ k: 'stats', v: id })} />
        <Row i={<Gauge {...icon} />} label={T.speedTest} sub={on ? `${v.mbps} Mbps` : T.unavailable} off={!on} onClick={() => go({ k: 'speed', v: id })} />
      </Rows>
      <hr />
      <dl className="tm-facts">
        <div><dt>{T.households}</dt><dd>{v.homes}</dd></div>
        <div><dt>{T.road}</dt><dd>{v.km} km</dd></div>
        <div><dt>{T.zone}</dt><dd>{v.zone} {zoneOf(v.zone)!.name}</dd></div>
        <div><dt>{T.location}</dt><dd className="tm-mono">{coords(v)}</dd></div>
      </dl>
    </HeroPage>
  )
}

function StatsPage({ v }: { v: Village | null }) {
  return (
    <Page title={T.statistics} id={v ? v.name : T.state}>
      <div className="tm-items">
        {(['ping', 'latency', 'power', 'throughput'] as Metric[]).map((m) => <MetricCard key={m} m={m} v={v} />)}
        <div className="tm-metric tm-metric--flat"><span className="tm-metric__head">{T.outages}</span><span className="tm-sub">{T.noOutages}</span></div>
      </div>
    </Page>
  )
}

function MetricPage({ m, v }: { m: Metric; v: Village | null }) {
  const { now } = use()
  const data = series(m, v, now)
  const [lo, hi] = rangeOf(m, v)
  const u = unitOf(m, v)
  const about = { ping: [T.whatPing, T.aboutPing], latency: [T.whatLatency, T.aboutLatency], power: [T.whatPower, T.aboutPower], throughput: [T.whatThroughput, T.aboutThroughput] }[m] as [string, string]
  const bins = useMemo(() => {
    if (m !== 'latency') return null
    const b = Array<number>(40).fill(0)
    for (const x of series(m, v, now, 300)) b[Math.max(0, Math.min(39, Math.floor((x - 20) / 1)))]!++
    return b
  }, [m, v, now])
  return (
    <Page title={TITLE[m]} id={v ? coords(v) : T.state}>
      <Pair
        a={[showVal(m, v, m === 'latency' ? median(data) : mean(data)), u, m === 'latency' ? T.median : T.average]}
        b={[showVal(m, v, data[data.length - 1]!), u, m === 'latency' ? T.latest : T.current]}
      />
      <div className="tm-chart">
        <span>{hi} {u}</span><span>{lo} {u}</span>
        <Line data={data} range={[lo, hi]} fade={false} />
        <div><span>{T.ago2}</span><span>{T.ago1}</span><span>{T.now}</span></div>
      </div>
      {bins && (
        <>
          <h3 className="tm-h3">{T.distribution}<span className="tm-sub">{T.last}</span></h3>
          <div className="tm-bins" aria-hidden>{bins.map((b, i) => <i key={i} style={{ transform: `scaleY(${b / Math.max(...bins)})` }} />)}</div>
          <div className="tm-axis"><span>20 ms</span><span>40 ms</span><span>60 ms</span></div>
        </>
      )}
      <div className="tm-box"><h3>{about[0]}</h3><p>{about[1]}</p></div>
    </Page>
  )
}

// A simulated run: the two links climb to the village's speed over five seconds
function SpeedPage({ v }: { v: Village }) {
  const [way, setWay] = useState<'down' | 'up'>('down')
  const [p, setP] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!busy) return
    let id = 0
    const t0 = performance.now()
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 5000)
      setP(k)
      if (k < 1) id = requestAnimationFrame(step)
      else setBusy(false)
    }
    id = requestAnimationFrame(step)
    return () => cancelAnimationFrame(id)
  }, [busy])
  const top = (v.mbps ?? 0) * (way === 'down' ? 1 : 0.14)
  const curve = (peak: number, rate: number, key: string) => Array.from({ length: 61 }, (_, i) => peak * (1 - Math.exp((-i / 60) * rate)) * (0.95 + sample('ping', { ...v, id: `${v.id}${key}${way}` }, Math.floor(i / 2)) % 1 * 0.05))
  const sky = useMemo(() => curve(top * 1.08, 9, 'a'), [v, way]) // eslint-disable-line react-hooks/exhaustive-deps
  const net = useMemo(() => curve(top, 5, 'b'), [v, way]) // eslint-disable-line react-hooks/exhaustive-deps
  const max = way === 'down' ? 280 : 40
  const upto = Math.round(p * 60)
  const path = (a: number[]) => a.slice(0, upto + 1).map((y, i) => `${i ? 'L' : 'M'}${i * 5} ${(100 - (y / max) * 100).toFixed(1)}`).join('')
  const read = (a: number[]) => (p ? Math.round(a[upto]!) : '–')
  return (
    <Page title={T.speedTest} id={v.name}>
      <div className="tm-hops" data-busy={busy || undefined} aria-hidden>
        <span><House {...icon} /></span><i data-c="g" /><span><Wifi {...icon} /></span><i data-c="b" /><span><Globe {...icon} /></span>
      </div>
      <div className="tm-reads" aria-live={busy ? 'off' : 'polite'}>
        <div data-c="g"><em>{T.toSky}</em><b>{read(sky)} <small>Mbps</small></b></div>
        <div data-c="b"><em>{T.toNet}</em><b>{read(net)} <small>Mbps</small></b></div>
      </div>
      <Segmented label={T.speedTest} value={way} onChange={setWay} options={[{ v: 'down', t: T.download }, { v: 'up', t: T.upload }]} />
      <div className="tm-grid">
        {[1, 0.75, 0.5, 0.25, 0].map((k) => <span key={k}>{max * k} Mbps</span>)}
        <svg viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden><path d={path(sky)} data-c="g" /><path d={path(net)} data-c="b" /></svg>
      </div>
      <button type="button" className="tm-btn" disabled={busy} onClick={() => (setP(0), setBusy(true))}>{busy ? <><ArrowDownUp {...icon} size={18} />{T.testing}</> : p ? T.again : T.start}</button>
    </Page>
  )
}

function PlanPage() {
  const { plan, sent, toggle, send, finish, go, setFilter } = use()
  const vs = VILLAGES.filter((v) => (sent ?? plan).includes(v.id))
  const homes = vs.reduce((n, v) => n + v.homes, 0)
  return (
    <Page title={T.plan} id={T.state}>
      {vs.length > 0 && <Pair a={[String(vs.length), '', T.villages]} b={[fmt(homes), '', T.households]} />}
      {sent ? (
        <div className="tm-box tm-box--solid" role="status">
          <h3><span className="tm-tick"><Check size={14} strokeWidth={3} /></span>{T.sent}</h3>
          <p>{T.onSite}</p>
          <button type="button" className="tm-btn tm-btn--2" onClick={finish}>{T.done}</button>
        </div>
      ) : vs.length ? (
        <button type="button" className="tm-btn" data-target="send" onClick={send}>{T.send}</button>
      ) : (
        <div className="tm-box"><h3>{T.planEmpty}</h3><p>{T.planHint}</p><button type="button" className="tm-btn" onClick={() => (setFilter('none'), go({ k: 'villages' }))}>{T.browse}</button></div>
      )}
      <div className="tm-items">
        {vs.map((v) => (
          <div key={v.id} className="tm-item" data-status={sent ? 'scheduled' : 'none'}>
            {sent ? <Wifi {...icon} /> : <WifiOff {...icon} />}
            <span className="tm-row__t"><b>{v.name}</b><span className="tm-sub">{zoneOf(v.zone)!.name} · {v.homes} {T.homes}</span></span>
            {sent ? <span className="tm-tag">{T.scheduled}</span> : <button type="button" className="tm-icon" onClick={() => toggle(v.id)} aria-label={`${T.remove}: ${v.name}`}><X size={18} strokeWidth={1.5} /></button>}
          </div>
        ))}
      </div>
    </Page>
  )
}

function render(s: Screen) {
  switch (s.k) {
    case 'home': return <HomePage />
    case 'zones': return <ZonesPage />
    case 'zone': return <ZonePage id={s.id} />
    case 'villages': return <VillagesPage />
    case 'village': return <VillagePage id={s.id} />
    case 'stats': return <StatsPage v={villageOf(s.v)} />
    case 'metric': return <MetricPage m={s.m} v={villageOf(s.v)} />
    case 'speed': return <SpeedPage v={villageOf(s.v)!} />
    case 'plan': return <PlanPage />
  }
}
const keyOf = (s: Screen, i: number) => `${i}:${Object.values(s).join(':')}`

/* ---------- The app ---------- */

/** Scripted state for the homepage preview: pages, plan and what has been sent, all from outside */
export type Preview = { stack: Screen[]; plan: string[]; sent: string[] | null; target: string }

export function Console({ onClose, preview }: { onClose?: () => void; preview?: Preview }) {
  const root = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(() => !preview && typeof window !== 'undefined' && window.innerWidth < 900)
  const [now, setNow] = useState(() => Math.floor(Date.now() / STEP))
  const [ownStack, setStack] = useState<Screen[]>([{ k: 'home' }])
  const [ownPlan, setPlan] = useState<string[]>([])
  const [ownSent, setSent] = useState<string[] | null>(null)
  const [scheduled, setScheduled] = useState<string[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const stack = preview?.stack ?? ownStack
  const plan = preview?.plan ?? ownPlan
  const sent = preview ? preview.sent : ownSent

  // One switch point: the column beside the map, or the phone app
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setNarrow(e!.contentRect.width < 900))
    ro.observe(root.current!)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const id = setInterval(() => !document.hidden && setNow(Math.floor(Date.now() / STEP)), STEP)
    return () => clearInterval(id)
  }, [])

  const booked = preview ? preview.sent ?? [] : scheduled
  const bookedKey = booked.join()
  const statuses = useMemo(() => Object.fromEntries(VILLAGES.map((v) => [v.id, booked.includes(v.id) ? 'scheduled' : v.status])) as Record<string, Status>, [bookedKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // The page being left stays for its way out: sliding off on back, or held
  // under the page arriving over it
  const prev = useRef(stack)
  const [swap, setSwap] = useState(false)
  const [gone, setGone] = useState<{ s: Screen; key: string; out: boolean } | null>(null)
  useLayoutEffect(() => {
    const was = prev.current
    prev.current = stack
    if (was === stack) return
    const i = was.length - 1, key = keyOf(was[i]!, i)
    // On a phone home and zone share the map: the page changes around it, nothing slides
    const mapPage = (s: Screen) => s.k === 'home' || s.k === 'zone'
    const same = narrow && mapPage(was[i]!) && mapPage(stack[stack.length - 1]!)
    setSwap(same)
    if (same || stack.some((s, j) => keyOf(s, j) === key)) return
    setGone({ s: was[i]!, key, out: stack.length < was.length })
    const id = setTimeout(() => setGone(null), 300)
    return () => clearTimeout(id)
  }, [stack]) // eslint-disable-line react-hooks/exhaustive-deps

  // Focus follows the pages: in to the back button, back out to what opened it
  const openers = useRef<(Element | null)[]>([])
  const depth = useRef(1)
  useLayoutEffect(() => {
    if (preview || stack.length === depth.current) return
    const fwd = stack.length > depth.current
    depth.current = stack.length
    const page = root.current?.querySelector<HTMLElement>('.tm-page[data-top]')
    const from = fwd ? null : (openers.current[stack.length] as HTMLElement | null)
    const el = from?.isConnected ? from : page?.querySelector<HTMLElement>('[data-focus], button')
    el?.focus({ preventScroll: true })
  }, [stack, preview])

  const go = useCallback((s: Screen) => setStack((st) => {
    openers.current[st.length] = document.activeElement
    return [...st, s]
  }), [])
  const back = useCallback(() => setStack((st) => (st.length > 1 ? st.slice(0, -1) : st)), [])
  const home = useCallback(() => setStack((st) => (st.length > 1 ? [{ k: 'home' }] : st)), [])
  const onZone = useCallback((id: string | null) => setStack((st) => (id ? [{ k: 'home' }, { k: 'zone', id }] : st.length > 1 ? [{ k: 'home' }] : st)), [])
  const onVillage = useCallback((v: Village) => setStack([{ k: 'home' }, { k: 'zone', id: v.zone }, { k: 'village', id: v.id }]), [])
  const toggle = useCallback((id: string) => setPlan((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])), [])
  const send = () => {
    setSent(plan)
    setScheduled((s) => [...s, ...plan])
    setPlan([])
  }
  const finish = () => {
    home()
    setFilter('all')
    setTimeout(() => setSent(null), 300)
  }

  // Esc steps back a page, then closes
  useEffect(() => {
    if (preview) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      if (stack.length > 1) back()
      else onClose?.()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [stack.length, back, onClose, preview])

  // The phone's back gesture steps back a page too, instead of leaving the site.
  // One spare history entry stands guard and is put back while pages remain.
  const depthNow = useRef(stack.length)
  depthNow.current = stack.length
  useEffect(() => {
    if (preview) return
    history.pushState({ terminal: true }, '')
    let left = false
    const pop = () => {
      if (depthNow.current > 1) {
        history.pushState({ terminal: true }, '')
        back()
      } else {
        left = true
        onClose?.()
      }
    }
    window.addEventListener('popstate', pop)
    return () => {
      window.removeEventListener('popstate', pop)
      if (!left && history.state?.terminal) history.back()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // The map follows the deepest village or zone in the stack
  let villageId: string | null = null, zoneId: string | null = null
  for (const s of stack) {
    if (s.k === 'zone') zoneId = s.id
    if (s.k === 'village') zoneId = villageOf((villageId = s.id))!.zone
  }
  // One map for the whole app. It lives in its own element and is moved to the
  // page showing (or beside the column), so it flies to a zone instead of starting over
  const [mapHost] = useState(() => {
    const el = document.createElement('div')
    el.className = 'tm-slot__in'
    return el
  })
  useLayoutEffect(() => {
    const slots = root.current!.querySelectorAll(narrow ? '.tm-page:not([data-state="out"]) [data-map-slot]' : '.tm-side > [data-map-slot]')
    const slot = slots[slots.length - 1]
    if (slot && mapHost.parentElement !== slot) slot.appendChild(mapHost)
  })
  useEffect(warmDish, [])

  const ctx: Ctx = { now, narrow, statuses, plan, sent, filter, setFilter, go, back, home, toggle, send, finish, close: onClose }
  const pages = stack.map((s, i) => ({ s, key: keyOf(s, i), state: i === stack.length - 1 ? 'top' : 'under' }))
  if (gone && !pages.some((p) => p.key === gone.key)) pages.splice(gone.out ? pages.length : pages.length - 1, 0, { s: gone.s, key: gone.key, state: gone.out ? 'out' : 'hold' })
  return (
    <C.Provider value={ctx}>
      <div className="tm-app" ref={root} data-narrow={narrow || undefined}>
        <div className="tm-col">
          {pages.map((p) => (
            <section key={p.key} className="tm-page" data-state={p.state} data-top={p.state === 'top' ? '' : undefined} data-swap={(swap && p.state === 'top') || undefined} data-root={p.s.k === 'home' || undefined} {...(p.state === 'top' ? {} : { inert: '' })}>
              {render(p.s)}
            </section>
          ))}
        </div>
        {!narrow && (
          <div className="tm-side">
            <div className="tm-slot" data-map-slot />
            <div className="tm-side__top">
              <FilterBar />
              {onClose && <button type="button" className="tm-icon tm-icon--solid" onClick={onClose} aria-label={T.close}><X {...icon} /></button>}
            </div>
          </div>
        )}
        {createPortal(
          <Map3D hero={narrow} zoneId={zoneId} villageId={narrow ? null : villageId} filter={narrow ? 'all' : filter} statuses={statuses} target={preview?.target} onZone={onZone} onVillage={onVillage} />,
          mapHost,
        )}
      </div>
    </C.Provider>
  )
}

export function TerminalApp({ onClose }: { onClose: () => void }) {
  const [shown, setShown] = useState(false)
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true))
    el.current?.focus({ preventScroll: true })
    return () => cancelAnimationFrame(id)
  }, [])
  const close = useCallback(() => {
    setShown(false)
    setTimeout(onClose, 200)
  }, [onClose])
  // Tab stays inside the dialog
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return
    const all = [...el.current!.querySelectorAll<HTMLElement | SVGElement>('button:not(:disabled), input, [tabindex="0"]')].filter((n) => !n.closest('[inert]') && n.getClientRects().length)
    const first = all[0], last = all[all.length - 1], at = document.activeElement
    if (e.shiftKey ? at === first || at === el.current : at === last) {
      e.preventDefault()
      ;(e.shiftKey ? last : first)?.focus()
    }
  }
  return (
    <div className="tm" ref={el} tabIndex={-1} data-shown={shown || undefined} role="dialog" aria-modal="true" aria-label={T.app} onKeyDown={trap}>
      <Console onClose={close} />
    </div>
  )
}
