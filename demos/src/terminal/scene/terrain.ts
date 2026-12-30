import * as THREE from 'three'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { calm, clamp, runWhileSeen } from './loop'

// Serian as a model: the district cut out of its real terrain, with sides,
// rivers and roads laid over it, turning under the pointer. Map units are
// those of geo.ts (1 unit is about 76 m); heights are raised 3.2 times.
// Village dots, names and the marker are drawn over it as SVG by the caller,
// which gets a callback each time the view moves.

export type Geo = {
  view: { w: number; h: number }
  district: string
  zones: { id: string; path: string }[]
  rivers: { d: string; main: boolean }[]
  major: string[]
  minor: string[]
}
/** Free space around the shape, and an optional tilt and turn of its own */
export type Pads = { t: number; b: number; x: number; tilt?: number; turn?: number }
type Pt = [number, number]
type View = { x: number; z: number; d: number; yaw: number; pitch: number }

const GW = 500, GH = 419, LIFT = 3.2 / 75.7, BASE = -22
const TILT = 0.92, TURN = -0.22
const parse = (d: string): Pt[][] => d.split('M').filter(Boolean).map((s) => s.replace('Z', '').split('L').map((p) => p.trim().split(' ').map(Number) as Pt))

async function loadHeights(url: string) {
  const res = await fetch(url)
  if (!res.ok) throw new Error('heights')
  const buf = await new Response(res.body!.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()
  const d = new Uint16Array(buf), out = new Float32Array(GW * GH)
  for (let y = 0; y < GH; y++) for (let x = 0, v = 0; x < GW; x++) out[y * GW + x] = v = (v + d[y * GW + x]!) & 0xffff
  return out
}

export class TerrainView {
  readonly el = document.createElement('div')
  onFrame: () => void = () => {}
  onSettle: () => void = () => {}
  onMove: () => void = () => {}
  private r: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private cam = new THREE.PerspectiveCamera(26, 1, 5, 9000)
  private hts!: Float32Array
  private ids!: Uint8Array
  private idW = 0
  private idH = 0
  private mat!: THREE.ShaderMaterial
  private outlines: LineSegments2[] = []
  private mats: LineMaterial[] = []
  private at: View = { x: 500, z: 419, d: 2600, yaw: TURN, pitch: TILT }
  private go: View = { ...this.at }
  private rate = 5
  private w = 0
  private h = 0
  private still = false
  private dirty = true
  private stop = () => {}
  private ro: ResizeObserver
  private rings: Pt[][] = []
  private district: Pt[] = []
  private focus: { zone: number; village: Pt | null; pads: Pads } = { zone: -1, village: null, pads: { t: 90, b: 60, x: 50 } }
  private flat = false
  private ray = new THREE.Raycaster()
  private tmp = new THREE.Vector3()

  static async create(geo: Geo, base = '/images') {
    const v = new TerrainView()
    try {
      const [hts, relief] = await Promise.all([loadHeights(`${base}/serian-height.bin`), new THREE.TextureLoader().loadAsync(`${base}/serian-relief.jpg`)])
      v.hts = hts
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
    const u = clamp((x / 1000) * GW - 0.5, 0, GW - 1.001), v = clamp((z / 838) * GH - 0.5, 0, GH - 1.001)
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, H = this.hts, o = j * GW + i
    return ((H[o]! * (1 - a) + H[o + 1]! * a) * (1 - b) + (H[o + GW]! * (1 - a) + H[o + GW + 1]! * a) * b) * LIFT
  }
  /** Zone index at a map position: -1 outside the district */
  zoneAt(x: number, z: number) {
    const i = Math.floor(x * 2), j = Math.floor(z * 2)
    if (i < 0 || j < 0 || i >= this.idW || j >= this.idH) return -1
    const v = this.ids[j * this.idW + i]!
    return v === 0 ? -1 : v === 255 ? -2 : v - 1
  }

  private build(geo: Geo, relief: THREE.Texture) {
    const { w: W, h: H } = geo.view
    this.district = parse(geo.district)[0]!
    this.rings = geo.zones.map((z) => parse(z.path)[0]!)
    // Which zone each half-unit cell belongs to, filled row by row
    const iw = (this.idW = W * 2), ih = (this.idH = H * 2), ids = (this.ids = new Uint8Array(iw * ih))
    const fill = (ring: Pt[], v: number) => {
      for (let j = 0; j < ih; j++) {
        const y = (j + 0.5) / 2, xs: number[] = []
        for (let k = 0; k < ring.length; k++) {
          const [ax, ay] = ring[k]!, [bx, by] = ring[(k + 1) % ring.length]!
          if (ay > y !== by > y) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax))
        }
        xs.sort((a, b) => a - b)
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const from = Math.max(0, Math.round(xs[k]! * 2)), to = Math.min(iw, Math.round(xs[k + 1]! * 2))
          for (let i = from; i < to; i++) if (v === 255 || ids[j * iw + i]) ids[j * iw + i] = v
        }
      }
    }
    fill(this.district, 255)
    this.rings.forEach((r, i) => fill(r, i + 1))
    const idTex = new THREE.DataTexture(ids, iw, ih, THREE.RedFormat)
    idTex.unpackAlignment = 1
    idTex.needsUpdate = true

    // Ground: only the cells that touch the district
    const pos = new Float32Array(GW * GH * 3), uv = new Float32Array(GW * GH * 2), keep = new Uint8Array(GW * GH), idx: number[] = []
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const o = j * GW + i, x = ((i + 0.5) / GW) * W, z = ((j + 0.5) / GH) * H
      pos.set([x, this.hts[o]! * LIFT, z], o * 3)
      uv.set([x / W, z / H], o * 2)
      for (let b = -4; b <= 4 && !keep[o]; b += 4) for (let a = -4; a <= 4; a += 4) if (this.zoneAt(x + a / 1.5, z + b / 1.5) !== -1) keep[o] = 1
    }
    for (let j = 0; j < GH - 1; j++) for (let i = 0; i < GW - 1; i++) {
      const o = j * GW + i
      if (keep[o] || keep[o + 1] || keep[o + GW] || keep[o + GW + 1]) idx.push(o, o + GW, o + 1, o + 1, o + GW, o + GW + 1)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    g.setIndex(idx)
    relief.flipY = false
    relief.needsUpdate = true
    relief.anisotropy = 8
    this.mat = new THREE.ShaderMaterial({
      uniforms: { relief: { value: relief }, ids: { value: idTex }, sel: { value: 0 }, hov: { value: 0 }, dim: { value: 0 }, lift: { value: LIFT } },
      vertexShader: 'varying vec2 u; varying float h; void main(){ u=uv; h=position.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `uniform sampler2D relief, ids; uniform float sel, hov, dim, lift; varying vec2 u; varying float h;
        float line(float m, float w){ float d=abs(fract(m-.5)-.5)/fwidth(m); return 1.-smoothstep(w-.5,w+.5,d); }
        void main(){
          float id=floor(texture2D(ids,u).r*255.+.5); if(id<.5) discard;
          float v=texture2D(relief,u).r*2., m=h/lift;
          float c=.055+.17*pow(v,1.25)+.05*smoothstep(80.,700.,m);
          float k=smoothstep(60.,130.,m);
          c+=k*(line(m/50.,.35)*.028+line(m/250.,.5)*.05);
          float on=1.-step(.5,abs(id-sel)), over=1.-step(.5,abs(id-hov));
          c*=mix(1.,mix(.42,1.16,on),dim); c+=over*.035*(1.-on*dim);
          gl_FragColor=vec4(vec3(c),1.); }`,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4,
    })
    this.scene.add(new THREE.Mesh(g, this.mat))

    // Sides of the cut, lit from the left and fading into the dark
    const edge = this.along([...this.district, this.district[0]!], 2.5), sp: number[] = [], sl: number[] = [], si: number[] = []
    edge.forEach(([x, z], i) => {
      const [px, pz] = edge[Math.max(0, i - 1)]!, [qx, qz] = edge[Math.min(edge.length - 1, i + 1)]!, n = Math.hypot(qx - px, qz - pz) || 1
      const lit = 0.2 + 0.1 * Math.abs((qx - px) / n) + 0.05 * Math.abs((qz - pz) / n)
      sp.push(x, this.height(x, z) + 0.1, z, x, BASE, z)
      sl.push(lit, 0.02)
      if (i) si.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1)
    })
    const sg = new THREE.BufferGeometry()
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3))
    sg.setAttribute('l', new THREE.Float32BufferAttribute(sl, 1))
    sg.setIndex(si)
    this.scene.add(new THREE.Mesh(sg, new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: 'attribute float l; varying float c; void main(){ c=l; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'varying float c; void main(){ gl_FragColor=vec4(vec3(c),1.); }',
    })))
    // The pool of light it stands in, like the dish's floor
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(2300, 2000), new THREE.ShaderMaterial({
      depthWrite: false,
      vertexShader: 'varying vec2 u; void main(){ u=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec2 u; void main(){ float d=1.-smoothstep(.1,1.,length(u)); float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453); gl_FragColor=vec4(vec3(d*d*.085+(n-.5)/255.),1.); }`,
    }))
    glow.rotation.x = -Math.PI / 2
    glow.position.set(500, BASE - 1, 425)
    glow.renderOrder = -1
    this.scene.add(glow)

    const inside = (p: Pt) => this.zoneAt(p[0], p[1]) !== -1
    const lines = (paths: Pt[][], color: number, width: number, up: number, opacity = 1, clip = true) => {
      const seg: number[] = []
      for (const path of paths) {
        const a = this.along(path, 2)
        for (let i = 1; i < a.length; i++) {
          const p = a[i - 1]!, q = a[i]!
          if (clip && !(inside(p) && inside(q))) continue
          seg.push(p[0], this.height(...p) + up, p[1], q[0], this.height(...q) + up, q[1])
        }
      }
      const m = new LineMaterial({ color, linewidth: width, transparent: opacity < 1, opacity })
      this.mats.push(m)
      const l = new LineSegments2(new LineSegmentsGeometry().setPositions(seg), m)
      this.scene.add(l)
      return l
    }
    lines(geo.rivers.filter((r) => !r.main).flatMap((r) => parse(r.d)), 0x0a0a0a, 1.3, 0.3)
    lines(geo.rivers.filter((r) => r.main).flatMap((r) => parse(r.d)), 0x050505, 3, 0.35)
    lines(geo.minor.flatMap(parse), 0x5a5a5a, 1, 0.4)
    lines(geo.major.flatMap(parse), 0x8a8a8a, 1.8, 0.5)
    const closed = (r: Pt[]) => [...r, r[0]!]
    lines(this.rings.map(closed), 0xffffff, 1, 0.5, 0.2, false)
    lines([closed(this.district)], 0xd8d8d8, 1.5, 0.35, 1, false)
    this.outlines = this.rings.map((r) => {
      const l = lines([closed(r)], 0xffffff, 2, 0.8, 1, false)
      l.visible = false
      return l
    })
    this.r.compile(this.scene, this.cam)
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
    c.position.set(v.x + Math.sin(v.yaw) * Math.cos(v.pitch) * v.d, Math.sin(v.pitch) * v.d, v.z + Math.cos(v.yaw) * Math.cos(v.pitch) * v.d)
    c.up.set(-Math.sin(v.yaw), v.pitch > 1.5 ? 0 : 1, v.pitch > 1.5 ? -Math.cos(v.yaw) : 0)
    c.lookAt(v.x, 0, v.z)
    c.updateProjectionMatrix()
    c.updateMatrixWorld()
  }
  /** Where a map position falls in the element, in CSS pixels */
  project(x: number, z: number, up = 0.8): Pt {
    this.tmp.set(x, this.height(x, z) + up, z).project(this.cam)
    return [(this.tmp.x * 0.5 + 0.5) * this.w, (0.5 - this.tmp.y * 0.5) * this.h]
  }
  /** Whether a hill stands between the viewer and a place */
  hidden(x: number, z: number) {
    const p = this.cam.position, y = this.height(x, z) + 1.5, dx = p.x - x, dy = p.y - y, dz = p.z - z
    const reach = Math.min(1, (40 - y) / dy)
    for (let i = 1; i <= 14; i++) {
      const k = (i / 14) * reach, hx = x + dx * k, hz = z + dz * k
      if (this.zoneAt(hx, hz) !== -1 && this.height(hx, hz) > y + dy * k + 0.6) return true
    }
    return false
  }
  /** The map position under a point of the element, or null off the model */
  pick(px: number, py: number): Pt | null {
    this.ray.setFromCamera(new THREE.Vector2((px / this.w) * 2 - 1, 1 - (py / this.h) * 2), this.cam)
    const { origin: o, direction: d } = this.ray.ray
    if (d.y >= 0) return null
    const from = (42 - o.y) / d.y, to = (-1 - o.y) / d.y, n = 90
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
    this.outlines.forEach((l, i) => (l.visible = i === zone))
    if (zone >= 0) this.mat.uniforms.sel!.value = zone + 1
    if (changed) this.refit(false)
    this.dirty = true
  }
  hover(zone: number) {
    if (this.mat.uniforms.hov!.value !== zone + 1) {
      this.mat.uniforms.hov!.value = zone + 1
      this.dirty = true
    }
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
    if (!this.w || !this.district.length) return
    const { zone, village, pads } = this.focus, ring = zone >= 0 ? this.rings[zone]! : this.district
    const pitch = this.flat ? Math.PI / 2 - 0.0001 : (pads.tilt ?? TILT), yaw = this.flat ? 0 : (pads.turn ?? TURN)
    const v: View = { x: 0, z: 0, d: 1000, yaw: this.near(yaw), pitch }
    v.x = ring.reduce((n, p) => n + p[0], 0) / ring.length
    v.z = ring.reduce((n, p) => n + p[1], 0) / ring.length
    const bw = Math.max(80, this.w - pads.x * 2), bh = Math.max(80, this.h - pads.t - pads.b)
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
      v.d *= 0.86
    }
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
    this.go.x = clamp(this.go.x - Math.cos(yaw) * dx * per - Math.sin(yaw) * ey, 0, 1000)
    this.go.z = clamp(this.go.z + Math.sin(yaw) * dx * per - Math.cos(yaw) * ey, 0, 838)
    this.rate = 20
    this.wake()
  }
  zoom(f: number, px = this.w / 2, py = this.h / 2, rate = 14) {
    const d = clamp(this.go.d / f, 170, 3600), k = 1 - d / this.go.d, p = this.pick(px, py)
    if (p) {
      this.go.x += (p[0] - this.go.x) * k
      this.go.z += (p[1] - this.go.z) * k
    }
    this.go.d = d
    this.rate = rate
    this.wake()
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
    const moving = far > a.d * 0.0012
    if (!moving && !this.dirty) return
    this.dirty = moving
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
    this.stop()
    this.ro.disconnect()
    this.r.dispose()
    this.r.forceContextLoss()
    this.el.remove()
  }
}
