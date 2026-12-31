import * as THREE from 'three'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { calm, clamp, runWhileSeen } from './loop'

// Sarawak as a model: the state cut out of its real terrain, with sides, main
// roads laid over it and rivers painted in, turning under the pointer. Opening
// a constituency fetches its own close-up (finer ground, all its roads and
// rivers) and lifts it out of the state. Map units are those of geo.ts (1 unit
// is about 690 m); heights are raised 4 times. Village dots, names and the
// marker are drawn over it by the caller, which gets a callback each time the
// view moves.

export type Geo = {
  view: { w: number; h: number; gw: number; gh: number; unit: number }
  state: string
  seats: { id: string; path: string }[]
  roads: string[]
}
/** Free space around the shape, and an optional tilt and turn of its own */
export type Pads = { t: number; b: number; x: number; tilt?: number; turn?: number }
type Pt = [number, number]
type View = { x: number; z: number; d: number; yaw: number; pitch: number }

const BASE = -16, IDS = 2.4
const TILT = 0.92, TURN = -0.22
const parse = (d: string): Pt[][] => d.split('M').filter(Boolean).map((s) => s.replace('Z', '').split('L').map((p) => p.trim().split(' ').map(Number) as Pt))

const box4 = (ps: Pt[]) => ps.reduce((b, [x, y]) => [Math.min(b[0]!, x), Math.min(b[1]!, y), Math.max(b[2]!, x), Math.max(b[3]!, y)], [1e9, 1e9, -1e9, -1e9])

async function loadHeights(url: string, w: number, h: number) {
  const res = await fetch(url)
  if (!res.ok) throw new Error('heights')
  const buf = await new Response(res.body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()
  const d = new Uint16Array(buf), out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0, v = 0; x < w; x++) out[y * w + x] = v = (v + d[y * w + x]!) & 0xffff
  return out
}
const texture = async (url: string) => {
  const t = await new THREE.TextureLoader().loadAsync(url)
  t.flipY = false
  t.needsUpdate = true
  t.anisotropy = 8
  return t
}
// Heights over a box of the map, read smoothly between samples
type Grid = { d: Float32Array; w: number; h: number; box: number[] }
const read = (g: Grid, x: number, z: number) => {
  const [x0, y0, x1, y1] = g.box as [number, number, number, number], W = g.w
  const u = clamp(((x - x0) / (x1 - x0)) * W - 0.5, 0, W - 1.001), v = clamp(((z - y0) / (y1 - y0)) * g.h - 0.5, 0, g.h - 1.001)
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, H = g.d, o = j * W + i
  return (H[o]! * (1 - a) + H[o + 1]! * a) * (1 - b) + (H[o + W]! * (1 - a) + H[o + W + 1]! * a) * b
}
// Fill rings into a grid of cells, row by row (even-odd, so islands add up)
function fill(out: Uint8Array, w: number, h: number, k: number, ox: number, oy: number, rings: Pt[][], v: number) {
  const [, y0, , y1] = box4(rings.flat()) as [number, number, number, number]
  for (let j = Math.max(0, Math.floor((y0 - oy) * k)); j < Math.min(h, Math.ceil((y1 - oy) * k)); j++) {
    const y = (j + 0.5) / k + oy, xs: number[] = []
    for (const ring of rings) for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i]!, [bx, by] = ring[(i + 1) % ring.length]!
      if (ay > y !== by > y) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax))
    }
    xs.sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2) out.fill(v, j * w + Math.max(0, Math.round((xs[i]! - ox) * k)), j * w + Math.min(w, Math.max(0, Math.round((xs[i + 1]! - ox) * k))))
  }
}
/** The close-up of one constituency */
type Patch = { seat: number; group: THREE.Group; grid: Grid; mask: Uint8Array; mw: number; mh: number; k: number; top: number; raise: number; up: number }

export class TerrainView {
  readonly el = document.createElement('div')
  onFrame: () => void = () => {}
  onSettle: () => void = () => {}
  onMove: () => void = () => {}
  private r: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private cam = new THREE.PerspectiveCamera(26, 1, 5, 9000)
  private W = 1000
  private H = 684
  private lift = 4 / 692
  private base!: Grid
  private top = 20
  private patch: Patch | null = null
  private kept = new Map<number, Promise<Patch>>()
  private root = '/images'
  private fit = 2600
  private geo!: Geo
  private ids!: Uint8Array
  private idW = 0
  private idH = 0
  private mat!: THREE.ShaderMaterial
  private web = new THREE.Group() // the state's own roads and seat borders
  private outline: LineSegments2 | null = null
  private at: View = { x: 500, z: 342, d: 2600, yaw: TURN, pitch: TILT }
  private go: View = { ...this.at }
  private rate = 5
  private w = 0
  private h = 0
  private still = false
  private dirty = true
  private stop = () => {}
  private ro: ResizeObserver
  private rings: Pt[][][] = []
  private state: Pt[][] = []
  private focus: { zone: number; village: Pt | null; pads: Pads } = { zone: -1, village: null, pads: { t: 90, b: 60, x: 50 } }
  private flat = false
  private gone = false
  private ray = new THREE.Raycaster()
  private tmp = new THREE.Vector3()

  static async create(geo: Geo, base = '/images') {
    const v = new TerrainView(), { gw, gh, w, h } = geo.view
    v.root = base
    try {
      const [hts, relief] = await Promise.all([loadHeights(`${base}/sarawak-height.bin`, gw, gh), texture(`${base}/sarawak-relief.jpg`)])
      v.base = { d: hts, w: gw, h: gh, box: [0, 0, w, h] }
      v.build(geo, relief)
    } catch (e) {
      v.dispose()
      throw e
    }
    v.stop = runWhileSeen(v.el, (dt, t) => v.frame(dt, t))
    return v
  }
  private constructor() {
    this.el.className = 'tm-gl'
    this.r = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    this.r.setPixelRatio(Math.min(2, devicePixelRatio || 1))
    this.r.setClearColor(0x000000)
    this.el.appendChild(this.r.domElement)
    this.ro = new ResizeObserver(([e]) => {
      const { width: w, height: h } = e!.contentRect
      if (!w || !h || (w === this.w && h === this.h)) return
      const first = !this.w
      this.w = w
      this.h = h
      this.r.setSize(w, h, false)
      this.refit(first)
      this.dirty = true
    })
    this.ro.observe(this.el)
  }

  /** Height on screen at a map position */
  height(x: number, z: number) {
    const p = this.patch
    return p && this.within(p, x, z) ? read(p.grid, x, z) * this.lift + p.group.position.y : read(this.base, x, z) * this.lift
  }
  private within(p: Patch, x: number, z: number) {
    const i = Math.floor((x - p.grid.box[0]!) * p.k), j = Math.floor((z - p.grid.box[1]!) * p.k)
    return i >= 0 && j >= 0 && i < p.mw && j < p.mh && p.mask[j * p.mw + i]! > 0
  }
  /** Seat index at a map position: -1 outside the state */
  zoneAt(x: number, z: number) {
    const i = Math.floor(x * IDS), j = Math.floor(z * IDS)
    if (this.patch && this.within(this.patch, x, z)) return this.patch.seat
    return i < 0 || j < 0 || i >= this.idW || j >= this.idH ? -1 : this.ids[j * this.idW + i]! - 1
  }

  // The ground's look, shared by the state and the close-ups
  private ground(relief: THREE.Texture, ids: THREE.Texture, close: boolean) {
    return new THREE.ShaderMaterial({
      uniforms: {
        relief: { value: relief }, ids: { value: ids }, px: { value: new THREE.Vector2(1 / this.idW, 1 / this.idH) },
        sel: { value: 0 }, hov: { value: 0 }, dim: { value: 0 }, cut: { value: 0 }, lift: { value: this.lift },
      },
      vertexShader: 'varying vec2 u; varying float h; void main(){ u=uv; h=position.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `uniform sampler2D relief, ids; uniform vec2 px; uniform float sel, hov, dim, cut, lift; varying vec2 u; varying float h;
        float line(float m, float w){ float f=fwidth(m), d=abs(fract(m-.5)-.5)/f; return (1.-smoothstep(w-.5,w+.5,d))*(1.-smoothstep(.12,.3,f)); }
        float at(vec2 o){ return floor(texture2D(ids,u+o*px).r*255.+.5); }
        void main(){
          ${close ? 'if(texture2D(ids,u).r<.5) discard; float on=1., over=0.;' : `float id=at(vec2(0.)); if(id<.5) discard;
          float pick=1.-step(.5,abs(id-sel)), on=pick*(1.-cut), over=1.-step(.5,abs(id-hov));
          if(cut>.5 && pick>.5 && at(vec2(1.,0.))==sel && at(vec2(-1.,0.))==sel && at(vec2(0.,1.))==sel && at(vec2(0.,-1.))==sel) discard;`}
          float v=texture2D(relief,u).r*2., m=h/lift;
          float c=.055+.17*pow(v,1.25)+.045*smoothstep(80.,1400.,m);
          c=mix(.012,c,smoothstep(.1,.42,v));
          float k=smoothstep(60.,130.,m);
          c+=k*(line(m/50.,.35)*.028+line(m/250.,.5)*.05);
          c*=mix(1.,mix(.42,1.16,on),dim); c+=over*.05*(1.-on*dim);
          gl_FragColor=vec4(vec3(c),1.); }`,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4,
    })
  }
  // A sheet of ground over a grid, leaving out cells that touch nothing
  private sheet(g: Grid, touches: (x: number, z: number) => boolean) {
    const { w, h, d } = g, [x0, y0, x1, y1] = g.box as [number, number, number, number]
    const pos = new Float32Array(w * h * 3), uv = new Float32Array(w * h * 2), keep = new Uint8Array(w * h), idx: number[] = []
    const cx = (x1 - x0) / w, cz = (y1 - y0) / h
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const o = j * w + i, x = x0 + (i + 0.5) * cx, z = y0 + (j + 0.5) * cz
      pos[o * 3] = x; pos[o * 3 + 1] = d[o]! * this.lift; pos[o * 3 + 2] = z
      uv[o * 2] = (i + 0.5) / w; uv[o * 2 + 1] = (j + 0.5) / h
      for (let b = -1; b <= 1 && !keep[o]; b++) for (let a = -1; a <= 1; a++) if (touches(x + a * cx * 1.2, z + b * cz * 1.2)) { keep[o] = 1; break }
    }
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
      const o = j * w + i
      if (keep[o] || keep[o + 1] || keep[o + w] || keep[o + w + 1]) idx.push(o, o + w, o + 1, o + 1, o + w, o + w + 1)
    }
    const m = new THREE.BufferGeometry()
    m.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    m.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    m.setIndex(idx)
    return m
  }
  // Sides of a cut, lit from the left and fading into the dark
  private sides(rings: Pt[][], g: Grid, step: number, foot: number, shine: number) {
    const sp: number[] = [], sl: number[] = [], si: number[] = []
    for (const ring of rings) {
      const edge = this.along([...ring, ring[0]!], step), from = sl.length
      edge.forEach(([x, z], i) => {
        const [px, pz] = edge[Math.max(0, i - 1)]!, [qx, qz] = edge[Math.min(edge.length - 1, i + 1)]!, n = Math.hypot(qx - px, qz - pz) || 1
        const lit = shine * (0.2 + 0.1 * Math.abs((qx - px) / n) + 0.05 * Math.abs((qz - pz) / n))
        sp.push(x, read(g, x, z) * this.lift, z, x, foot, z)
        sl.push(lit, 0.02)
        if (i) { const o = from + i * 2; si.push(o - 2, o - 1, o, o, o - 1, o + 1) }
      })
    }
    const sg = new THREE.BufferGeometry()
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3))
    sg.setAttribute('l', new THREE.Float32BufferAttribute(sl, 1))
    sg.setIndex(si)
    return new THREE.Mesh(sg, new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: 'attribute float l; varying float c; void main(){ c=l; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'varying float c; void main(){ gl_FragColor=vec4(vec3(c),1.); }',
    }))
  }
  // Paths laid over the ground, their width in screen pixels
  private lines(paths: Pt[][], g: Grid, step: number, up: number, color: number, width: number, opacity = 1) {
    const seg: number[] = []
    for (const path of paths) {
      const a = this.along(path, step)
      for (let i = 1; i < a.length; i++) {
        const p = a[i - 1]!, q = a[i]!
        seg.push(p[0], read(g, ...p) * this.lift + up, p[1], q[0], read(g, ...q) * this.lift + up, q[1])
      }
    }
    if (!seg.length) return new THREE.Group()
    return new LineSegments2(new LineSegmentsGeometry().setPositions(seg), new LineMaterial({ color, linewidth: width, transparent: opacity < 1, opacity }))
  }

  private build(geo: Geo, relief: THREE.Texture) {
    this.geo = geo
    this.W = geo.view.w
    this.H = geo.view.h
    this.lift = 4 / geo.view.unit
    this.top = this.base.d.reduce((a, b) => Math.max(a, b), 0) * this.lift + 1
    this.state = parse(geo.state)
    this.rings = geo.seats.map((z) => parse(z.path))
    // Which seat each cell belongs to
    const iw = (this.idW = Math.round(this.W * IDS)), ih = (this.idH = Math.round(this.H * IDS)), ids = (this.ids = new Uint8Array(iw * ih))
    this.rings.forEach((r, i) => fill(ids, iw, ih, IDS, 0, 0, r, i + 1))
    const idTex = new THREE.DataTexture(ids, iw, ih, THREE.RedFormat)
    idTex.unpackAlignment = 1
    idTex.needsUpdate = true
    this.mat = this.ground(relief, idTex, false)
    this.scene.add(new THREE.Mesh(this.sheet(this.base, (x, z) => this.zoneAt(x, z) !== -1), this.mat))
    this.scene.add(this.sides(this.state, this.base, 1.5, BASE, 1))
    // The pool of light it stands in, like the dish's floor
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(2300, 2000), new THREE.ShaderMaterial({
      depthWrite: false,
      vertexShader: 'varying vec2 u; void main(){ u=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec2 u; void main(){ float d=1.-smoothstep(.1,1.,length(u)); float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453); gl_FragColor=vec4(vec3(d*d*.085+(n-.5)/255.),1.); }`,
    }))
    glow.rotation.x = -Math.PI / 2
    glow.position.set(this.W / 2, BASE - 1, this.H / 2)
    glow.renderOrder = -1
    this.scene.add(glow)
    const closed = (r: Pt[]) => [...r, r[0]!], put = (...a: [Pt[][], number, number, number, number]) => this.web.add(this.lines(a[0], this.base, 0.8, a[1], a[2], a[3], a[4]))
    put(geo.roads.flatMap(parse), 0.2, 0x8a8a8a, 1.3, 0.75)
    put(this.rings.flat().map(closed), 0.2, 0xffffff, 1, 0.26)
    put(this.state.map(closed), 0.15, 0xd8d8d8, 1.4, 1)
    this.scene.add(this.web)
    this.r.compile(this.scene, this.cam)
  }

  // Fetch and build a seat's close-up; the last few stay ready
  private closeUp(seat: number) {
    const have = this.kept.get(seat)
    if (have) {
      this.kept.delete(seat)
      this.kept.set(seat, have)
      return have
    }
    const make = async (): Promise<Patch> => {
      const url = `${this.root}/seats/${this.geo.seats[seat]!.id}`
      const res = await fetch(`${url}.json`)
      if (!res.ok) throw new Error('seat')
      const j = (await res.json()) as { box: number[]; w: number; h: number; path: string; rivers: string[]; major: string[]; minor: string[] }
      const [d, relief] = await Promise.all([loadHeights(`${url}.bin`, j.w, j.h), texture(`${url}.jpg`)])
      const grid: Grid = { d, w: j.w, h: j.h, box: j.box }, bw = j.box[2]! - j.box[0]!, bh = j.box[3]! - j.box[1]!, size = Math.max(bw, bh)
      const k = 1600 / size, mw = Math.round(bw * k), mh = Math.round(bh * k), mask = new Uint8Array(mw * mh), rings = parse(j.path)
      fill(mask, mw, mh, k, j.box[0]!, j.box[1]!, rings, 255)
      const mt = new THREE.DataTexture(mask, mw, mh, THREE.RedFormat)
      mt.unpackAlignment = 1
      mt.minFilter = mt.magFilter = THREE.LinearFilter
      mt.needsUpdate = true
      const mat = this.ground(relief, mt, true), group = new THREE.Group(), up = size * 0.0012, step = size / 260
      mat.uniforms.dim!.value = 1
      const inside = (x: number, z: number) => {
        const a = Math.floor((x - j.box[0]!) * k), b = Math.floor((z - j.box[1]!) * k)
        return a >= 0 && b >= 0 && a < mw && b < mh && mask[b * mw + a]! > 0
      }
      group.add(
        new THREE.Mesh(this.sheet(grid, inside), mat),
        this.sides(rings, grid, step, -size * 0.06, 1.5),
        this.lines(j.rivers.flatMap(parse), grid, step, up, 0x050505, 1.8),
        this.lines(j.minor.flatMap(parse), grid, step, up, 0x6a6a6a, 1),
        this.lines(j.major.flatMap(parse), grid, step, up * 1.2, 0x9a9a9a, 1.9),
        this.lines(rings.map((r) => [...r, r[0]!]), grid, step, up, 0xffffff, 2),
      )
      return { seat, group, grid, mask, mw, mh, k, top: d.reduce((a, b) => Math.max(a, b), 0) * this.lift, raise: size * 0.022, up }
    }
    const p = make()
    this.kept.set(seat, p)
    p.catch(() => this.kept.delete(seat))
    if (this.kept.size > 5) {
      const old = [...this.kept.keys()].find((n) => n !== seat && n !== this.patch?.seat)!
      this.kept.get(old)!.then((q) => this.free(q), () => {})
      this.kept.delete(old)
    }
    return p
  }
  private free(p: Patch) {
    p.group.traverse((o) => {
      const m = o as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
      m.geometry?.dispose()
      for (const u of ['relief', 'ids']) (m.material?.uniforms?.[u]?.value as THREE.Texture | undefined)?.dispose?.()
      m.material?.dispose?.()
    })
  }
  private show(p: Patch | null) {
    if (this.patch === p) return
    if (this.patch) this.scene.remove(this.patch.group)
    this.patch = p
    this.mat.uniforms.cut!.value = p ? 1 : 0
    // Beside a small town seat the state's borders are too rough to show
    this.web.visible = !p || p.raise > 0.3
    if (p) {
      p.group.position.y = calm() ? p.raise : 0
      this.scene.add(p.group)
      if (this.outline) this.outline.visible = false
    }
    this.wake()
    this.dirty = true
  }
  // Points along a path no further apart than `step`
  private along(path: Pt[], step: number): Pt[] {
    const out: Pt[] = [path[0]!]
    for (let i = 1; i < path.length; i++) {
      const [ax, az] = path[i - 1]!, [bx, bz] = path[i]!, n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step))
      for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n])
    }
    return out
  }

  private place(v: View) {
    const c = this.cam
    c.aspect = this.w / this.h
    c.near = v.d * 0.04
    c.far = v.d * 4 + 3000
    c.position.set(v.x + Math.sin(v.yaw) * Math.cos(v.pitch) * v.d, Math.sin(v.pitch) * v.d, v.z + Math.cos(v.yaw) * Math.cos(v.pitch) * v.d)
    c.up.set(-Math.sin(v.yaw), v.pitch > 1.5 ? 0 : 1, v.pitch > 1.5 ? -Math.cos(v.yaw) : 0)
    c.lookAt(v.x, 0, v.z)
    c.updateProjectionMatrix()
    c.updateMatrixWorld()
  }
  /** Where a map position falls in the element, in CSS pixels */
  project(x: number, z: number, up = this.at.d * 0.0003): Pt {
    this.tmp.set(x, this.height(x, z) + up, z).project(this.cam)
    return [(this.tmp.x * 0.5 + 0.5) * this.w, (0.5 - this.tmp.y * 0.5) * this.h]
  }
  /** Whether a hill stands between the viewer and a place */
  hidden(x: number, z: number) {
    const p = this.cam.position, y = this.height(x, z) + this.at.d * 0.0012, dx = p.x - x, dy = p.y - y, dz = p.z - z
    const g = this.patch, reach = Math.min(1, Math.max(0, ((g ? g.top + g.group.position.y : this.top) - y) / dy))
    for (let i = 1; i <= 16; i++) {
      const k = (i / 16) * reach, hx = x + dx * k, hz = z + dz * k
      if (this.zoneAt(hx, hz) !== -1 && this.height(hx, hz) > y + dy * k + this.at.d * 0.0004) return true
    }
    return false
  }
  /** The map position under a point of the element, or null off the model */
  pick(px: number, py: number): Pt | null {
    this.ray.setFromCamera(new THREE.Vector2((px / this.w) * 2 - 1, 1 - (py / this.h) * 2), this.cam)
    const { origin: o, direction: d } = this.ray.ray
    if (d.y >= 0) return null
    const from = (this.top + 2 - o.y) / d.y, to = (-1 - o.y) / d.y, n = 160
    for (let i = 0; i <= n; i++) {
      const k = from + ((to - from) * i) / n, x = o.x + d.x * k, y = o.y + d.y * k, z = o.z + d.z * k
      if (this.zoneAt(x, z) !== -1 && y <= this.height(x, z)) return [x, z]
    }
    return null
  }

  /** What to look at: a zone (or -1 for the district), and a village in it */
  look(zone: number, village: Pt | null, pads: Pads) {
    const changed = zone !== this.focus.zone || village?.[0] !== this.focus.village?.[0] || pads.x !== this.focus.pads.x
    this.focus = { zone, village, pads }
    if (zone >= 0) this.mat.uniforms.sel!.value = zone + 1
    if (this.patch?.seat !== zone) {
      this.show(null)
      if (this.outline) {
        this.scene.remove(this.outline)
        this.outline.geometry.dispose()
        this.outline = null
      }
      if (zone >= 0) {
        const l = this.lines(this.rings[zone]!.map((r) => [...r, r[0]!]), this.base, 0.5, 0.2, 0xffffff, 2)
        this.scene.add((this.outline = l as LineSegments2))
        this.closeUp(zone).then((p) => this.focus.zone === zone && !this.gone && this.show(p), () => {})
      }
    }
    if (changed) this.refit(false)
    this.dirty = true
  }
  hover(zone: number) {
    if (this.mat.uniforms.hov!.value !== zone + 1) {
      this.mat.uniforms.hov!.value = zone + 1
      this.dirty = true
    }
  }
  redraw() {
    this.dirty = true
  }
  setFlat(on: boolean) {
    this.flat = on
    this.refit(false)
  }
  /** Back to the framing of the current focus */
  reset() {
    this.refit(false)
  }
  private refit(now: boolean) {
    if (!this.w || !this.state.length) return
    const { zone, village, pads } = this.focus, all = (zone >= 0 ? this.rings[zone]! : this.state).flat(), ring = all.length > 700 ? all.filter((_, i) => i % Math.ceil(all.length / 700) === 0) : all
    const pitch = this.flat ? Math.PI / 2 - 0.0001 : (pads.tilt ?? TILT), yaw = this.flat ? 0 : (pads.turn ?? TURN)
    const v: View = { x: 0, z: 0, d: 1000, yaw: this.near(yaw), pitch }
    const bw = Math.max(80, this.w - pads.x * 2), bh = Math.max(80, this.h - pads.t - pads.b)
    const [bx0, bz0, bx1, bz1] = box4(ring) as [number, number, number, number]
    v.x = (bx0 + bx1) / 2
    v.z = (bz0 + bz1) / 2
    v.d = Math.max(bx1 - bx0, bz1 - bz0) * 2.4
    for (let i = 0; i < 9; i++) {
      this.place(v)
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9
      for (const p of ring) {
        const [x, y] = this.project(p[0], p[1], 0)
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
      }
      // Slide so the shape is centred in the free space, then size it
      const per = (2 * Math.tan((this.cam.fov * Math.PI) / 360) * v.d) / this.h
      const ex = ((x0 + x1) / 2 - this.w / 2) * per, ey = (((y0 + y1) / 2 - (pads.t + bh / 2)) * per) / Math.sin(pitch)
      v.x += Math.cos(v.yaw) * ex + Math.sin(v.yaw) * ey
      v.z += -Math.sin(v.yaw) * ex + Math.cos(v.yaw) * ey
      v.d *= Math.max((x1 - x0) / bw, (y1 - y0) / bh)
    }
    if (village) {
      v.x += (village[0] - v.x) * 0.45
      v.z += (village[1] - v.z) * 0.45
      v.d *= 0.8
    }
    this.fit = v.d
    this.go = v
    this.rate = 4.6
    if (now || calm()) this.at = { ...v }
    this.place(this.at)
    this.wake()
  }
  // The same heading, by the shortest way round
  private near(yaw: number) {
    const t = Math.PI * 2
    return yaw + Math.round((this.at.yaw - yaw) / t) * t
  }
  private wake() {
    this.dirty = true
    if (this.still) {
      this.still = false
      this.onMove()
    }
  }

  turn(dx: number, dy: number) {
    const k = 3.4 / Math.max(420, this.w)
    this.go.yaw -= dx * k
    if (!this.flat) this.go.pitch = clamp(this.go.pitch + dy * k, 0.32, 1.45)
    this.rate = 20
    this.wake()
  }
  coast(vx: number) {
    if (!calm()) this.go.yaw -= clamp(vx, -2.5, 2.5) * 0.16
    this.rate = 7
    this.wake()
  }
  pan(dx: number, dy: number) {
    const per = (2 * Math.tan((this.cam.fov * Math.PI) / 360) * this.go.d) / this.h, { yaw } = this.go, ey = (dy * per) / Math.max(0.45, Math.sin(this.go.pitch))
    this.go.x = clamp(this.go.x - Math.cos(yaw) * dx * per - Math.sin(yaw) * ey, 0, this.W)
    this.go.z = clamp(this.go.z + Math.sin(yaw) * dx * per - Math.cos(yaw) * ey, 0, this.H)
    this.rate = 20
    this.wake()
  }
  zoom(f: number, px = this.w / 2, py = this.h / 2, rate = 14) {
    const d = clamp(this.go.d / f, this.fit * 0.14, Math.max(this.fit * 1.5, this.W * 2.6)), k = 1 - d / this.go.d, p = this.pick(px, py)
    if (p) {
      this.go.x += (p[0] - this.go.x) * k
      this.go.z += (p[1] - this.go.z) * k
    }
    this.go.d = d
    this.rate = rate
    this.wake()
  }
  /** Screen pixels to a map unit, and how far a seat has been singled out (0 to 1) */
  get scale() {
    return this.h / (2 * Math.tan((this.cam.fov * Math.PI) / 360) * this.at.d)
  }
  get focused() {
    return (this.mat.uniforms.dim!.value as number)
  }
  get yaw() {
    return this.at.yaw
  }

  private frame(dt: number, t: number) {
    const a = this.at, g = this.go, k = 1 - Math.exp(-dt * this.rate), u = this.mat.uniforms
    let far = 0
    for (const n of ['x', 'z', 'yaw', 'pitch'] as const) {
      const d = g[n] - a[n]
      far += Math.abs(d) * (n === 'yaw' || n === 'pitch' ? a.d : 1)
      a[n] += d * k
    }
    // Distance eases by ratio, so flying in and out feel the same
    far += Math.abs(g.d - a.d)
    a.d *= (g.d / a.d) ** k
    const dim = this.focus.zone >= 0 ? 1 : 0, dd = dim - u.dim!.value
    if (Math.abs(dd) > 0.004) {
      u.dim!.value += dd * Math.min(1, k * 1.6)
      this.dirty = true
    }
    const p = this.patch, rise = p ? p.raise - p.group.position.y : 0
    if (p && rise > p.raise * 0.004) {
      p.group.position.y += rise * (1 - Math.exp(-dt * 7))
      this.dirty = true
    }
    const moving = far > a.d * 0.0012 || rise > (p?.raise ?? 1) * 0.02
    if (!moving && !this.dirty) return
    this.dirty = moving || Math.abs(dd) > 0.004
    this.place(a)
    this.r.render(this.scene, this.cam)
    this.onFrame()
    if (!moving && !this.still) {
      this.still = true
      this.onSettle()
    }
    void t
  }
  dispose() {
    this.gone = true
    this.stop()
    this.ro.disconnect()
    this.r.dispose()
    this.r.forceContextLoss()
    this.el.remove()
  }
}
