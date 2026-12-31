import { PLACES, SEATS, VIEW } from './geo'

// Data, copy and live readings for the Terminal. Constituencies, places and
// coordinates are real; village statuses, household counts and every reading
// are illustrative.

export type Status = 'connected' | 'none' | 'scheduled'
/** `zone` is the constituency's code, such as N.23. `mbps` is null without coverage. */
export type Village = { id: string; name: string; x: number; y: number; zone: string; homes: number; status: Status; mbps: number | null; km: number }
export type Seat = (typeof SEATS)[number]
export type Filter = 'all' | 'none' | 'scheduled'
export type Metric = 'ping' | 'latency' | 'power' | 'throughput'
/** One page of the column. `v` is a village id; without it the page is about the whole state. */
export type Screen =
  | { k: 'home' }
  | { k: 'zones' }
  | { k: 'zone'; id: string }
  | { k: 'villages'; filter?: Filter }
  | { k: 'village'; id: string }
  | { k: 'stats'; v?: string }
  | { k: 'metric'; m: Metric; v?: string }
  | { k: 'speed'; v: string }
  | { k: 'plan' }

export const VILLAGES: Village[] = PLACES.map(([name, x, y, z, homes, mbps, km], i) => ({ id: `v${i}`, name, x, y, zone: SEATS[z]!.id, homes, status: mbps ? 'connected' : 'none', mbps: mbps || null, km }))
const byId = new Map(VILLAGES.map((v) => [v.id, v]))
const bySeat = new Map<string, Village[]>(SEATS.map((z) => [z.id, []]))
VILLAGES.forEach((v) => bySeat.get(v.zone)!.push(v))
export const villageOf = (id?: string | null) => (id && byId.get(id)) || null
export const zoneOf = (id?: string | null) => SEATS.find((z) => z.id === id) ?? null
export const villagesIn = (id: string) => bySeat.get(id)!
export const shortName = (n: string) => n.replace(/^Kampung /, 'Kg ').replace(/^Rumah /, 'Rh ')
const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
export const coords = (v: { x: number; y: number }) => {
  const [a, b] = [merc(VIEW.lat[1]!), merc(VIEW.lat[0]!)], m = a - (v.y / VIEW.h) * (a - b)
  return `${(((2 * Math.atan(Math.exp(m)) - Math.PI / 2) * 180) / Math.PI).toFixed(4)}°N ${(VIEW.lon[0]! + (v.x / VIEW.w) * (VIEW.lon[1]! - VIEW.lon[0]!)).toFixed(4)}°E`
}
export const fmt = (n: number) => Math.round(n).toLocaleString('en-US')

const EN = {
  app: 'Desalink Terminal', state: 'Sarawak', close: 'Close', back: 'Back',
  online: 'Online', offline: 'Not installed', scheduled: 'Scheduled',
  villages: 'Villages', village: 'villages', homes: 'homes', households: 'Households', coverage: 'Coverage', zones: 'Constituencies', seats: 'seats', toConnect: 'to connect', searchSeats: 'Search constituencies', noSeat: 'No constituencies found', emptyTitle: 'No villages mapped yet', emptyBody: 'Send us a list of villages in this constituency to see them here.', sample: 'Sample data',
  statistics: 'Statistics', speedTest: 'Speed test', plan: 'Rollout plan', planEmpty: 'No villages added', unavailable: 'No Starlink installed',
  ping: 'Ping success', latency: 'Latency', power: 'Power draw', throughput: 'Throughput', outages: 'Outages',
  noOutages: 'No outages >2s in the last 2 minutes',
  subPing: 'last 2 minutes', subLatency: 'median, last 2 min', subPower: 'average per site', subPowerOne: 'average, last 2 minutes', subThroughput: 'download',
  median: 'Median', latest: 'Latest', average: 'Average', current: 'Current', ago2: '2 min ago', ago1: '1 min ago', now: 'Now',
  distribution: 'Latency distribution', last: 'Last 10 minutes',
  whatPing: 'What is ping success?', whatLatency: 'What is latency?', whatPower: 'What is power draw?', whatThroughput: 'What is throughput?',
  aboutPing: 'Each Starlink sends small test messages to the internet many times a minute. Ping success is the share that get a reply.',
  aboutLatency: 'Latency is how long, in milliseconds, a request takes to go to the internet and back. High latency shows up first in video calls.',
  aboutPower: 'The power a Starlink uses. It matters most in villages running on solar or a generator.',
  aboutThroughput: 'The data being downloaded right now. It rises when people are online, so a low number is not a slow connection.',
  gapTitle: (n: number) => `${fmt(n)} villages without coverage`, gapBody: (h: string) => `${h} homes across Sarawak have no Starlink yet.`, gapBtn: 'See villages',
  all: 'All', none: 'No coverage', search: 'Search villages', noMatch: 'No villages found', clear: 'Clear search',
  offTitle: 'No Starlink here yet', offBody: (h: number, km: number) => `${h} homes have no coverage. The nearest road is ${km}\u00a0km away.`,
  add: 'Add to rollout plan', viewPlan: 'View rollout plan', remove: 'Remove from plan', inPlan: 'In plan',
  soonTitle: 'Installation scheduled', onSite: 'Technicians on site within 24–48 hours.',
  details: 'Details', road: 'To nearest road', zone: 'Constituency', location: 'Location',
  send: 'Send request', sent: 'Request sent', done: 'Done', browse: 'See villages without coverage', planHint: 'Add a village to start the plan.',
  start: 'Start speed test', again: 'Test again', testing: 'Testing', toSky: 'Village to Starlink', toNet: 'Starlink to internet', download: 'Download', upload: 'Upload',
  reset: 'Show all of Sarawak', zoomIn: 'Zoom in', see2d: 'View from above', see3d: 'View in 3D', turnDish: 'Starlink dish and router. Use the arrow keys to turn it.', zoomOut: 'Zoom out', without: 'without coverage', covered: 'Fully covered', filter: 'Filter villages',
}
const MS: typeof EN = {
  app: 'Desalink Terminal', state: 'Sarawak', close: 'Tutup', back: 'Kembali',
  online: 'Dalam talian', offline: 'Belum dipasang', scheduled: 'Dijadualkan',
  villages: 'Kampung', village: 'kampung', homes: 'rumah', households: 'Isi rumah', coverage: 'Liputan', zones: 'Kawasan DUN', seats: 'kerusi', toConnect: 'belum dipasang', searchSeats: 'Cari kawasan', noSeat: 'Tiada kawasan ditemui', emptyTitle: 'Belum ada kampung dipetakan', emptyBody: 'Hantar senarai kampung di kawasan ini kepada kami untuk melihatnya di sini.', sample: 'Data contoh',
  statistics: 'Statistik', speedTest: 'Ujian kelajuan', plan: 'Pelan pelaksanaan', planEmpty: 'Belum ada kampung', unavailable: 'Starlink belum dipasang',
  ping: 'Kejayaan ping', latency: 'Kependaman', power: 'Guna kuasa', throughput: 'Trafik', outages: 'Gangguan',
  noOutages: 'Tiada gangguan >2s dalam 2 minit lalu',
  subPing: '2 minit lalu', subLatency: 'median, 2 min lalu', subPower: 'purata setiap tapak', subPowerOne: 'purata, 2 minit lalu', subThroughput: 'muat turun',
  median: 'Median', latest: 'Terkini', average: 'Purata', current: 'Semasa', ago2: '2 min lalu', ago1: '1 min lalu', now: 'Kini',
  distribution: 'Taburan kependaman', last: '10 minit lalu',
  whatPing: 'Apa itu kejayaan ping?', whatLatency: 'Apa itu kependaman?', whatPower: 'Apa itu guna kuasa?', whatThroughput: 'Apa itu trafik?',
  aboutPing: 'Setiap Starlink menghantar mesej ujian kecil ke internet berkali-kali seminit. Kejayaan ping ialah bahagian yang dibalas.',
  aboutLatency: 'Kependaman ialah masa, dalam milisaat, untuk satu permintaan pergi ke internet dan kembali. Kesannya paling terasa dalam panggilan video.',
  aboutPower: 'Kuasa yang digunakan oleh Starlink. Ini paling penting di kampung yang bergantung pada solar atau generator.',
  aboutThroughput: 'Data yang sedang dimuat turun. Ia naik apabila orang ramai dalam talian, jadi angka rendah bukan bermakna sambungan perlahan.',
  gapTitle: (n) => `${fmt(n)} kampung tanpa liputan`, gapBody: (h) => `${h} rumah di seluruh Sarawak belum ada Starlink.`, gapBtn: 'Lihat kampung',
  all: 'Semua', none: 'Tiada liputan', search: 'Cari kampung', noMatch: 'Tiada kampung ditemui', clear: 'Kosongkan carian',
  offTitle: 'Belum ada Starlink di sini', offBody: (h, km) => `${h} rumah tiada liputan. Jalan terdekat ${km}\u00a0km jauhnya.`,
  add: 'Tambah ke pelan', viewPlan: 'Lihat pelan', remove: 'Buang daripada pelan', inPlan: 'Dalam pelan',
  soonTitle: 'Pemasangan dijadualkan', onSite: 'Juruteknik tiba dalam 24–48 jam.',
  details: 'Butiran', road: 'Ke jalan terdekat', zone: 'Kawasan DUN', location: 'Lokasi',
  send: 'Hantar permohonan', sent: 'Permohonan dihantar', done: 'Selesai', browse: 'Lihat kampung tanpa liputan', planHint: 'Tambah kampung untuk memulakan pelan.',
  start: 'Mula ujian', again: 'Uji semula', testing: 'Menguji', toSky: 'Kampung ke Starlink', toNet: 'Starlink ke internet', download: 'Muat turun', upload: 'Muat naik',
  reset: 'Lihat seluruh Sarawak', zoomIn: 'Zum masuk', see2d: 'Lihat dari atas', see3d: 'Lihat dalam 3D', turnDish: 'Piring dan penghala Starlink. Guna kekunci anak panah untuk memusingkannya.', zoomOut: 'Zum keluar', without: 'tanpa liputan', covered: 'Liputan penuh', filter: 'Tapis kampung',
}
export const T = typeof document !== 'undefined' && document.documentElement.lang.toLowerCase().startsWith('ms') ? MS : EN

// Live readings: a pure function of place and time, one sample every two
// seconds, so every page that shows the same reading agrees.
export const STEP = 2000
export const WINDOW = 60
const hash = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  h ^= h >>> 15
  h = Math.imul(h, 2246822519)
  h ^= h >>> 13
  return (h >>> 0) / 4294967296
}
const smooth = (key: string, i: number, every: number) => {
  const a = Math.floor(i / every), f = i / every - a, e = f * f * (3 - 2 * f)
  return hash(`${key}:${a}`) * (1 - e) + hash(`${key}:${a + 1}`) * e
}
export function sample(m: Metric, v: Village | null, i: number): number {
  const k = `${m}${v?.id ?? 'all'}`
  const n = hash(`${k}#${i}`), slow = smooth(k, i, 7)
  if (m === 'ping') return v ? (n > 0.965 ? 97.2 : 99.9 + n * 0.1) : 99.7 + n * 0.25 - (n > 0.97 ? 0.5 : 0)
  if (m === 'latency') {
    const spike = hash(`${k}s${Math.floor(i / 3)}`) > 0.93 ? 14 * Math.sin((((i % 3) + 1) / 4) * Math.PI) : 0
    return (v ? 27 + hash(v.id) * 9 : 31) + slow * 5 + n * 2.5 + spike * (v ? 1 : 0.5)
  }
  if (m === 'power') return (v ? 58 + hash(v.id) * 10 : 63) + slow * (v ? 14 : 6) + n * (v ? 6 : 2)
  if (v) return (v.mbps ?? 0) * (0.12 + slow * 0.55 + n * 0.12)
  return 12.6 + slow * 3.2 + n * 0.5
}
export const series = (m: Metric, v: Village | null, now: number, n = WINDOW) => Array.from({ length: n }, (_, j) => sample(m, v, now - n + 1 + j))
export const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
export const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]!
export const unitOf = (m: Metric, v: Village | null) => (m === 'ping' ? '%' : m === 'latency' ? 'ms' : m === 'power' ? 'W' : v ? 'Mbps' : 'Gbps')
export const showVal = (m: Metric, v: Village | null, n: number) => (m === 'ping' ? n.toFixed(2) : m === 'throughput' && !v ? n.toFixed(1) : String(Math.round(n)))
export const rangeOf = (m: Metric, v: Village | null): [number, number] =>
  m === 'ping' ? [0, 100] : m === 'latency' ? [0, 80] : m === 'power' ? [0, 100] : v ? [0, 250] : [0, 20]
