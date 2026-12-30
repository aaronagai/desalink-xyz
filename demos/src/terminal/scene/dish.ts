import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { calm, clamp, runWhileSeen } from './loop'

// The dish as a real model you can turn: a flat panel on a mast with four
// splayed legs, and the router beside it, joined by beams. Three moods: lit
// (online), dim (installation on its way), and a bare slab on red low-poly
// ground (nothing installed). One unit is 10 cm. The resting camera, the
// panel's lean and the legs were solved from the pose of the Starlink app's
// own home screen, so it sits the same way until it is turned.

export type Mood = 'lit' | 'dim' | 'red'
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const PANEL = V(0.056, 4.25, 0)
const NORMAL = V(0.302, 0.771, 0.56).normalize()
const REST = { yaw: 0, pitch: 0.205 }

function roundRect(w: number, h: number, r: number) {
  const s = new THREE.Shape(), x = w / 2, y = h / 2
  s.moveTo(-x + r, -y).lineTo(x - r, -y).absarc(x - r, -y + r, r, -Math.PI / 2, 0, false)
  s.lineTo(x, y - r).absarc(x - r, y - r, r, 0, Math.PI / 2, false)
  s.lineTo(-x + r, y).absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false)
  s.lineTo(-x, -y + r).absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false)
  return s
}
const slab = (w: number, h: number, r: number, depth: number, bevel: number) =>
  new THREE.ExtrudeGeometry(roundRect(w - bevel * 2, h - bevel * 2, r), { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 10 })

// A leg: rounded sections swept from the hub down to a narrow foot
function legGeometry(fx: number, fz: number) {
  const N = 18, M = 16, pos: number[] = [], idx: number[] = []
  const len = Math.hypot(fx, fz), dx = fx / len, dz = fz / len
  for (let i = 0; i <= N; i++) {
    const t = i / N, along = 0.1 + t * (len - 0.1)
    const w = 0.25 - 0.17 * t, h = 0.3 - 0.235 * t ** 0.9
    const cy = 0.98 * (1 - t) ** 1.12 + 0.07
    for (let j = 0; j < M; j++) {
      const a = (j / M) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a)
      const px = Math.sign(c) * Math.abs(c) ** 0.55 * w, py = Math.sign(s) * Math.abs(s) ** 0.55 * h
      pos.push(dx * along - dz * px, Math.max(0, cy + py), dz * along + dx * px)
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
    const a = i * M + j, b = i * M + ((j + 1) % M), c = a + M, d = b + M
    idx.push(a, b, c, b, d, c)
  }
  const tip = pos.length / 3
  pos.push(fx, 0.05, fz)
  for (let j = 0; j < M; j++) idx.push(N * M + j, N * M + ((j + 1) % M), tip)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

function canvasTexture(size: number, draw: (c: CanvasRenderingContext2D, s: number) => void) {
  const el = document.createElement('canvas')
  el.width = el.height = size
  draw(el.getContext('2d')!, size)
  const t = new THREE.CanvasTexture(el)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

// A beam: a strip that always faces the camera, white-hot core and soft glow,
// with a pulse running along it
function beam(a: THREE.Vector3, b: THREE.Vector3, width: number, fadeEnd: number) {
  const g = new THREE.BufferGeometry()
  const pos: number[] = [], uv: number[] = [], idx: number[] = []
  for (let i = 0; i <= 24; i++) {
    const p = a.clone().lerp(b, i / 24)
    pos.push(p.x, p.y, p.z, p.x, p.y, p.z)
    uv.push(i / 24, -1, i / 24, 1)
    if (i < 24) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { dir: { value: b.clone().sub(a).normalize() }, w: { value: width }, t: { value: 0 }, fade: { value: fadeEnd } },
    vertexShader: `uniform vec3 dir; uniform float w; varying vec2 u;
      void main(){ u=uv; vec3 p=(modelMatrix*vec4(position,1.)).xyz; vec3 s=normalize(cross(dir,cameraPosition-p)); gl_Position=projectionMatrix*viewMatrix*vec4(p+s*uv.y*w,1.); }`,
    fragmentShader: `uniform float t, fade; varying vec2 u;
      void main(){ float d=abs(u.y); float core=smoothstep(.052,.03,d); float glow=exp(-d*11.)*.6+exp(-d*3.4)*.13; glow*=smoothstep(1.,.7,d);
        float along=smoothstep(0.,.03,u.x)*mix(1.,1.-smoothstep(.45,1.,u.x),fade);
        float q=u.x-fract(t)*1.5+.2; float pulse=exp(-q*q*160.);
        gl_FragColor=vec4(vec3(1.),1.)*(core*(.92+pulse*.3)+glow*(1.+pulse*1.3))*along; }`,
  })
  const mesh = new THREE.Mesh(g, m)
  mesh.frustumCulled = false
  return mesh
}

function redGround() {
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const N = 46, S = 92, pts: THREE.Vector3[] = []
  for (let r = 0; r <= N; r++) for (let c = 0; c <= N; c++) {
    // Finer facets near the slab, broad ones towards the hills
    const k = (v: number) => Math.sign(v) * Math.abs(v) ** 1.55
    const x = k((c / N) * 2 - 1) * S, z = k((r / N) * 2 - 1) * S, d = Math.hypot(x, z)
    const j = 0.35 + d * 0.035
    const hills = Math.max(0, d - 12) * 0.14 * (0.55 + 0.45 * Math.sin(Math.atan2(z, x) * 3 + 1.2)) + Math.max(0, d - 12) * 0.05 * rnd()
    pts.push(V(x + (rnd() - 0.5) * j * 2, (rnd() - 0.5) * (d < 3.4 ? 0.12 : 0.62 + d * 0.02) + Math.min(hills, 7.5) + Math.sin(x * 0.5) * 0.12, z + (rnd() - 0.5) * j * 2))
  }
  const pos: number[] = [], col: number[] = [], a = new THREE.Color()
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const p = pts[r * (N + 1) + c]!, q = pts[r * (N + 1) + c + 1]!, s = pts[(r + 1) * (N + 1) + c]!, t = pts[(r + 1) * (N + 1) + c + 1]!
    for (const tri of (r + c) % 2 ? [[p, s, q], [q, s, t]] : [[p, s, t], [p, t, q]]) {
      a.setHSL(0.004 + rnd() * 0.012, 0.66 + rnd() * 0.08, 0.235 + rnd() * 0.035)
      for (const v of tri) { pos.push(v!.x, v!.y, v!.z); col.push(a.r, a.g, a.b) }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.computeVertexNormals()
  return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }))
}

export class DishView {
  readonly el = document.createElement('div')
  private r: THREE.WebGLRenderer
  private cam = new THREE.PerspectiveCamera(30, 1, 0.5, 260)
  private kit = new THREE.Scene()
  private red = new THREE.Scene()
  private mood: Mood = 'lit'
  private w = 0
  private h = 0
  private yaw = 0
  private pitch = REST.pitch
  private goYaw = 0
  private goPitch = REST.pitch
  private spin = 0
  private touched = false
  private held = false
  private ringOn = 0
  private born = 0
  private beams: ReturnType<typeof beam>[] = []
  private lit: THREE.Object3D[] = []
  private white: THREE.MeshStandardMaterial[] = []
  private ring!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
  private floor!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
  private stop: () => void
  private ro: ResizeObserver

  constructor() {
    this.el.className = 'tm-gl'
    this.r = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    this.r.setPixelRatio(Math.min(2, devicePixelRatio || 1))
    this.r.toneMapping = THREE.NeutralToneMapping
    this.r.shadowMap.enabled = true
    this.r.shadowMap.type = THREE.PCFShadowMap
    this.el.appendChild(this.r.domElement)
    const pm = new THREE.PMREMGenerator(this.r)
    const env = pm.fromScene(new RoomEnvironment(), 0.03).texture
    pm.dispose()
    this.build(env)
    this.buildRed(env)
    this.r.compile(this.kit, this.cam)
    this.r.compile(this.red, this.cam)
    this.ro = new ResizeObserver(([e]) => this.resize(e!.contentRect.width, e!.contentRect.height))
    this.ro.observe(this.el)
    this.listen()
    this.stop = runWhileSeen(this.el, (dt, t) => this.frame(dt, t))
  }

  private build(env: THREE.Texture) {
    const s = this.kit
    s.background = new THREE.Color(0x000000)
    s.environment = env
    s.environmentIntensity = 0.42
    const key = new THREE.DirectionalLight(0xffffff, 1.7)
    key.position.set(-3, 11, 7)
    key.castShadow = true
    key.shadow.mapSize.set(1024, 1024)
    key.shadow.radius = 5
    key.shadow.bias = -0.0006
    key.shadow.normalBias = 0.03
    Object.assign(key.shadow.camera, { left: -8, right: 6, top: 7, bottom: -7, near: 1, far: 26 })
    const rim = new THREE.DirectionalLight(0xdfe6f5, 1.1)
    rim.position.set(6, 5, -9)
    s.add(key, rim)

    const dark = new THREE.MeshStandardMaterial({ color: 0x25272c, roughness: 0.55, metalness: 0.1 })
    const edge = new THREE.MeshStandardMaterial({ color: 0x191c21, roughness: 0.45, metalness: 0.4 })
    const face = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, emissive: 0xffffff })
    const shell = new THREE.MeshStandardMaterial({ color: 0xf1f2f4, roughness: 0.55, emissive: 0xffffff })
    this.white = [face, shell]
    const add = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = s) => {
      const o = new THREE.Mesh(g, m)
      o.castShadow = o.receiveShadow = true
      parent.add(o)
      return o
    }
    // Panel: white face, thin dark tray, a shallow back and the motor housing
    const panel = new THREE.Group()
    panel.position.copy(PANEL)
    panel.rotation.set(-0.881, 0.495, 0.273, 'YXZ')
    s.add(panel)
    add(slab(3.03, 5.13, 0.2, 0.05, 0.03), face, panel).position.z = -0.08
    add(slab(3.07, 5.17, 0.22, 0.03, 0.03), edge, panel).position.z = -0.16
    add(slab(2.94, 5.04, 0.2, 0.05, 0.05), shell, panel).position.z = -0.27
    add(new RoundedBoxGeometry(1.25, 1.55, 0.5, 5, 0.16), shell, panel).position.z = -0.46
    add(new THREE.CylinderGeometry(0.33, 0.33, 0.9, 28), dark, panel).position.set(0, 0, -0.78)
    panel.children[panel.children.length - 1]!.rotation.z = Math.PI / 2
    // Mast and legs
    const mast = add(new RoundedBoxGeometry(0.46, 2.75, 0.4, 5, 0.14), dark)
    mast.position.set(-0.1, 2.25, -0.3)
    mast.rotation.set(-0.06, 0.3, -0.03)
    add(new THREE.CylinderGeometry(0.33, 0.42, 0.5, 32), dark).position.set(-0.05, 1.02, -0.05)
    for (const [x, z] of [[3.05, 1.3], [-3.2, -1.45], [0.5, 3.6], [-0.5, -3.6]] as const) add(legGeometry(x, z), dark)

    // Router: a slim upright on a flat foot, its mark etched in dots
    const router = new THREE.Group()
    router.position.set(-4.555, 0, 4.724)
    router.rotation.y = 1.016
    s.add(router)
    const up = add(new RoundedBoxGeometry(1.2, 2.05, 0.15, 4, 0.035), shell, router)
    up.position.set(0, 1.03, -0.02)
    up.rotation.x = 0.05
    add(new RoundedBoxGeometry(1.2, 0.07, 0.62, 3, 0.03), shell, router).position.set(0, 0.04, 0.22)
    const mark = canvasTexture(512, (c, n) => {
      c.strokeStyle = '#8d929b'
      c.lineWidth = 3
      c.lineCap = 'round'
      for (const [q, dash] of [[0.42, [1, 11]], [0.3, [1, 11]]] as const) {
        c.setLineDash([...dash])
        c.beginPath()
        c.arc(n / 2, n / 2, n * q, 0, 7)
        c.stroke()
      }
      c.fillStyle = '#8d929b'
      c.beginPath()
      c.arc(n / 2, n / 2, 6, 0, 7)
      c.fill()
    })
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.74, 0.74), new THREE.MeshBasicMaterial({ map: mark, transparent: true, depthWrite: false }))
    decal.position.set(0, 1.28, 0.072)
    decal.rotation.x = 0.05
    router.add(decal)

    // Floor: a pool of light, shadows, and a compass that shows while turning
    const pool = canvasTexture(512, (c, n) => {
      const g = c.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2)
      for (let i = 0; i <= 12; i++) {
        const k = i / 12, v = Math.round(255 * (1 - k * k * (3 - 2 * k)))
        g.addColorStop(k, `rgb(${v} ${v} ${v})`)
      }
      c.fillStyle = g
      c.fillRect(0, 0, n, n)
    })
    const flat = (o: THREE.Object3D, y: number) => {
      o.rotation.x = -Math.PI / 2
      o.position.y = y
      s.add(o)
    }
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(25, 25), new THREE.MeshBasicMaterial({ map: pool, color: 0x262627, toneMapped: false }))
    flat(this.floor, -0.02)
    const shade = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), new THREE.ShadowMaterial({ opacity: 0.72 }))
    shade.receiveShadow = true
    flat(shade, -0.01)
    const compass = canvasTexture(1024, (c, n) => {
      c.translate(n / 2, n / 2)
      c.fillStyle = c.strokeStyle = '#fff'
      for (let a = 0; a < 360; a += 3) {
        const near = Math.min(a % 90, 90 - (a % 90))
        if (near < 7) continue
        c.save()
        c.rotate((a * Math.PI) / 180)
        c.fillRect(-1.6, -n * 0.47, 3.2, 20)
        c.restore()
      }
      c.font = '600 62px Barlow, sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      ;['N', 'E', 'S', 'W'].forEach((l, i) => {
        c.save()
        c.rotate((i * Math.PI) / 2)
        c.fillText(l, 0, -n * 0.455)
        c.restore()
      })
    })
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(10.6, 10.6), new THREE.MeshBasicMaterial({ map: compass, transparent: true, opacity: 0, depthWrite: false }))
    flat(this.ring, 0.01)

    // Beams: out of the panel's face, and along the floor from the router
    const up1 = beam(PANEL.clone(), PANEL.clone().addScaledVector(NORMAL, 15), 1.7, 1)
    const across = beam(V(-3.95, 0.12, 4.4), V(-0.2, 0.17, 0.25), 1.25, 0)
    const spill = new THREE.PointLight(0xffffff, 5, 7, 1.6)
    spill.position.set(-2.4, 0.5, 2.6)
    s.add(up1, across, spill)
    this.beams = [up1, across]
    this.lit = [up1, across, spill]
  }

  private buildRed(env: THREE.Texture) {
    const s = this.red
    s.fog = new THREE.Fog(0x3a2732, 16, 78)
    s.environment = env
    s.environmentIntensity = 0.12
    const sky = new THREE.Mesh(new THREE.SphereGeometry(180, 24, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      vertexShader: 'varying float y; void main(){ y=normalize(position).y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'varying float y; void main(){ float k=smoothstep(-.02,.3,y); gl_FragColor=vec4(mix(vec3(.19,.145,.2),vec3(0.),k),1.); }',
    }))
    const sun = new THREE.DirectionalLight(0xffe3da, 2.5)
    sun.position.set(-9, 8, 3)
    sun.castShadow = true
    sun.shadow.mapSize.set(1024, 1024)
    sun.shadow.radius = 4
    sun.shadow.bias = -0.001
    sun.shadow.normalBias = 0.04
    Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 })
    s.add(sky, sun, new THREE.HemisphereLight(0x9a8a9c, 0x301010, 0.7))
    const ground = redGround()
    ground.receiveShadow = true
    s.add(ground)
    const body = new THREE.Group()
    body.position.set(0, 0.95, 0)
    body.rotation.set(-1.34, 0.62, 0, 'YXZ')
    const m = (c: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75 })
    const top = new THREE.Mesh(slab(3.83, 5.94, 0.12, 0.05, 0.03), m(0x6b6c6e))
    const rim = new THREE.Mesh(slab(3.85, 5.96, 0.12, 0.16, 0.03), m(0x1c1c1d))
    rim.position.z = -0.24
    const plug = new THREE.Mesh(new RoundedBoxGeometry(0.4, 0.5, 0.2, 3, 0.04), m(0xb9b9bb))
    plug.position.set(-2.0, -0.7, -0.4)
    for (const o of [top, rim, plug]) {
      o.castShadow = true
      body.add(o)
    }
    s.add(body)
  }

  setMood(m: Mood) {
    this.mood = m
    const on = m === 'lit'
    this.lit.forEach((o) => (o.visible = on))
    this.white[0]!.color.set(on ? 0xffffff : 0x5a5c61)
    this.white[1]!.color.set(on ? 0xf1f2f4 : 0x55575c)
    this.white[0]!.emissiveIntensity = on ? 0.32 : 0
    this.white[1]!.emissiveIntensity = on ? 0.12 : 0
    this.floor.material.color.set(on ? 0x262627 : 0x1a1a1b)
    this.goYaw = this.yaw = 0
    this.goPitch = this.pitch = m === 'red' ? 0.36 : REST.pitch
    this.spin = this.ringOn = 0
    this.touched = this.held = false
    this.draw(0)
  }
  /** Turn into place on first sight */
  arrive() {
    if (calm()) return
    this.yaw = -0.85
    this.pitch = 0.5
    this.born = 1
  }
  nudge(yaw: number, pitch: number) {
    this.touched = true
    this.goYaw += yaw
    this.goPitch = this.limit(this.goPitch + pitch)
    this.ringOn = 1.6
  }
  private limit(p: number) {
    return clamp(p, this.mood === 'red' ? 0.17 : 0.05, 1.25)
  }

  private listen() {
    const el = this.el
    let id = -1, x = 0, y = 0, lx = 0, ly = 0, on = false, lt = 0
    el.addEventListener('pointerdown', (e) => {
      if (id !== -1 || e.button) return
      id = e.pointerId
      x = lx = e.clientX
      y = ly = e.clientY
      on = false
      this.spin = 0
    })
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return
      if (!on) {
        const dx = Math.abs(e.clientX - x), dy = Math.abs(e.clientY - y)
        if (Math.hypot(dx, dy) < 5) return
        // A mostly vertical swipe belongs to the page
        if (e.pointerType !== 'mouse' && dy > dx) return void (id = -1)
        on = this.held = this.touched = true
        el.setPointerCapture(id)
        el.dataset.held = ''
      }
      const k = 2.6 / Math.max(280, this.w), dx = e.clientX - lx
      this.goYaw -= dx * k * 1.25
      this.goPitch = this.limit(this.goPitch + (e.clientY - ly) * k)
      const dt = Math.max(8, e.timeStamp - lt)
      this.spin = this.spin * 0.6 + ((-dx * k * 1.25) / dt) * 1000 * 0.4
      lt = e.timeStamp
      lx = e.clientX
      ly = e.clientY
      this.ringOn = 1.6
    })
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      id = -1
      if (e.timeStamp - lt > 80 || calm()) this.spin = 0
      this.held = false
      delete el.dataset.held
    }
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
    el.addEventListener('dblclick', () => {
      this.goYaw = Math.round(this.goYaw / (Math.PI * 2)) * Math.PI * 2
      this.goPitch = this.mood === 'red' ? 0.36 : REST.pitch
      this.spin = 0
    })
  }

  private resize(w: number, h: number) {
    if (!w || !h || (w === this.w && h === this.h)) return
    this.w = w
    this.h = h
    this.r.setSize(w, h, false)
    this.draw(performance.now() / 1000)
  }
  private frame(dt: number, t: number) {
    if (!this.held) {
      this.goYaw += this.spin * dt
      this.spin *= Math.exp(-dt * 3.2)
    }
    const k = 1 - Math.exp(-dt * (this.held ? 22 : this.touched ? 9 : 3.4))
    // Until it is touched it turns a little, back and forth, to show it can
    this.born = Math.max(0, this.born - dt / 1.6)
    const sway = this.touched || calm() ? 0 : Math.sin(t * 0.45) * 0.07 * (1 - this.born)
    this.yaw += (this.goYaw + sway - this.yaw) * k
    this.pitch += (this.goPitch - this.pitch) * k
    if (!this.held) this.ringOn = Math.max(0, this.ringOn - dt)
    this.draw(t)
  }
  private draw(t: number) {
    const { w, h, cam } = this
    if (!w) return
    const red = this.mood === 'red'
    // Off the resting angle, ease back and centre so nothing swings out of shot
    const off = Math.abs(Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw))), e = clamp((off - 0.12) / 1.1, 0, 1), away = e * e * (3 - 2 * e)
    const u = Math.min(w / 299, 1.45), f = 385 * u * (red ? 0.96 : 1)
    const cx = red ? w / 2 : w / 2 + (50.5 - 50 * away) * u, cy = (red ? 176 : 170 + 6 * away) * u
    const dist = (red ? 15.5 : 17.13) * (red ? 1 : 1 + 0.17 * away), ty = red ? 0.9 : 2
    cam.position.set(Math.sin(this.yaw) * Math.cos(this.pitch) * dist, ty + Math.sin(this.pitch) * dist, Math.cos(this.yaw) * Math.cos(this.pitch) * dist)
    cam.lookAt(0, ty, 0)
    cam.fov = (2 * Math.atan(h / 2 / f) * 180) / Math.PI
    cam.aspect = w / h
    cam.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h)
    this.beams.forEach((b, i) => (b.material.uniforms.t!.value = calm() ? 0.9 : t * 0.3 + i * 0.45))
    const m = this.ring.material, want = Math.min(1, this.ringOn) * 0.62
    m.opacity += (want - m.opacity) * 0.14
    this.ring.visible = m.opacity > 0.01
    this.r.render(red ? this.red : this.kit, cam)
  }
  dispose() {
    this.stop()
    this.ro.disconnect()
    this.r.dispose()
    this.r.forceContextLoss()
    this.el.remove()
  }
}
