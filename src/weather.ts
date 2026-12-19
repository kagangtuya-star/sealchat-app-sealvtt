import { clamp, defaultWeather, maskSize, type Board, type Point, type Weather, type WeatherKind, type WeatherLayer } from './model'
import { projection, type Camera, type Projection } from './projection'

// Animated weather lives on its own canvas so the scene canvas keeps redrawing only on change.
// Particles are screen-space (their density follows the viewport, not the zoom); fog, cloud
// shadows and lightning bolts are anchored to the map.

export type WeatherQuality = 0 | 1 | 2
export type WeatherPrefs = { enabled: boolean; quality: WeatherQuality; reduceFlash: boolean }
export type WeatherSource = {
  weather?: Weather
  cam: Camera
  board: Board
  // Exploration mask to hide weather in unexplored cells; undefined draws over the whole map.
  mask?: string
  prefs: WeatherPrefs
  // Global opacity factor, lowered while precision tools are in use.
  dim: number
}

const STRIDE = 6 // x, y, depth, rand, phase, spare
const BASE: Partial<Record<WeatherKind, number>> = { rain: 900, snow: 450, dust: 600, leaves: 60, embers: 140 }
const QUALITY = [0.4, 0.7, 1]
const MIN_STRIKE_GAP = 1.5 // seconds; keeps flashes well below three per second
const MARGIN = 40

type Live = {
  cur: WeatherLayer
  goal: WeatherLayer
  removing: boolean
  p: Float32Array
  n: number
}
type Bolt = { main: Point[]; branches: Point[][]; born: number; strength: number; color: string }

function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const smooth = (t: number) => t * t * (3 - 2 * t)
const step = (a: number, b: number, v: number) => smooth(clamp((v - a) / (b - a), 0, 1))
function rgb(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function canvas(w: number, h: number) {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  return el
}

// Tileable fractal value noise in [0, 1].
const noiseCache = new Map<number, Float32Array>()
function noise(seed: number, size = 128) {
  const hit = noiseCache.get(seed)
  if (hit) return hit
  const out = new Float32Array(size * size)
  const r = rng(seed)
  let amp = 1,
    total = 0
  for (const cells of [4, 8, 16, 32]) {
    const lattice = Float32Array.from({ length: cells * cells }, r)
    const span = size / cells
    for (let y = 0; y < size; y++) {
      const gy = y / span,
        y0 = Math.floor(gy),
        y1 = (y0 + 1) % cells,
        fy = smooth(gy - y0)
      for (let x = 0; x < size; x++) {
        const gx = x / span,
          x0 = Math.floor(gx),
          x1 = (x0 + 1) % cells,
          fx = smooth(gx - x0)
        const top = lattice[y0 * cells + x0] + (lattice[y0 * cells + x1] - lattice[y0 * cells + x0]) * fx
        const bottom = lattice[y1 * cells + x0] + (lattice[y1 * cells + x1] - lattice[y1 * cells + x0]) * fx
        out[y * size + x] += (top + (bottom - top) * fy) * amp
      }
    }
    total += amp
    amp *= 0.5
  }
  for (let i = 0; i < out.length; i++) out[i] /= total
  if (noiseCache.size > 4) noiseCache.clear()
  noiseCache.set(seed, out)
  return out
}
const textures = new Map<string, HTMLCanvasElement>()
function texture(kind: 'fog' | 'clouds', seed: number, color: string, coverage: number) {
  const key = `${kind}:${seed}:${color}:${coverage.toFixed(2)}`
  let tex = textures.get(key)
  if (tex) return tex
  const size = 128,
    values = noise(kind === 'fog' ? seed : seed ^ 0x5bd1e995, size)
  tex = canvas(size, size)
  const ctx = tex.getContext('2d')!
  const img = ctx.createImageData(size, size)
  const [r, g, b] = rgb(color)
  const edge = 1 - coverage
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    const a = kind === 'fog' ? step(0.22, 0.82, v) : step(edge - 0.07, edge + 0.07, v)
    img.data.set([r, g, b, Math.round(a * 255)], i * 4)
  }
  ctx.putImageData(img, 0, 0)
  if (textures.size > 12) textures.clear()
  textures.set(key, tex)
  return tex
}
const sprites = new Map<string, HTMLCanvasElement>()
function sprite(kind: 'dot' | 'glow' | 'leaf', color: string) {
  const key = `${kind}:${color}`
  let s = sprites.get(key)
  if (s) return s
  if (kind === 'leaf') {
    s = canvas(32, 16)
    const c = s.getContext('2d')!
    c.fillStyle = color
    c.beginPath()
    c.moveTo(2, 8)
    c.quadraticCurveTo(16, -3, 30, 8)
    c.quadraticCurveTo(16, 19, 2, 8)
    c.fill()
    c.strokeStyle = '#00000040'
    c.lineWidth = 1.2
    c.beginPath()
    c.moveTo(3, 8)
    c.lineTo(29, 8)
    c.stroke()
  } else {
    s = canvas(32, 32)
    const c = s.getContext('2d')!
    const [r, g, b] = rgb(color)
    const grad = c.createRadialGradient(16, 16, 0, 16, 16, 16)
    grad.addColorStop(0, `rgba(${r},${g},${b},1)`)
    grad.addColorStop(kind === 'dot' ? 0.45 : 0.25, `rgba(${r},${g},${b},${kind === 'dot' ? 0.85 : 0.45})`)
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`)
    c.fillStyle = grad
    c.fillRect(0, 0, 32, 32)
  }
  if (sprites.size > 24) sprites.clear()
  sprites.set(key, s)
  return s
}
function shade(hex: string, k: number) {
  return '#' + rgb(hex).map((v) => clamp(Math.round(v * k), 0, 255).toString(16).padStart(2, '0')).join('')
}

function jagged(a: Point, b: Point, r: () => number, depth: number, spread: number): Point[] {
  if (depth === 0) return [a, b]
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  const off = (r() - 0.5) * len * spread
  const mid = { x: (a.x + b.x) / 2 - ((b.y - a.y) / (len || 1)) * off, y: (a.y + b.y) / 2 + ((b.x - a.x) / (len || 1)) * off }
  return [...jagged(a, mid, r, depth - 1, spread), ...jagged(mid, b, r, depth - 1, spread).slice(1)]
}
// The bolt depends only on the seed and the map size, so a broadcast seed shows the same strike everywhere.
function bolt(seed: number, board: Board, branched: boolean): Pick<Bolt, 'main' | 'branches'> {
  const r = rng(seed)
  const { width: w, height: h } = board
  const start = { x: (0.1 + 0.8 * r()) * w, y: r() * h * 0.25 }
  const end = {
    x: clamp(start.x + (r() - 0.5) * w * 0.35, 0, w),
    y: clamp(start.y + (0.3 + 0.4 * r()) * h, 0, h),
  }
  const main = jagged(start, end, r, 6, 0.28)
  const branches: Point[][] = []
  if (branched)
    for (let i = 0, n = 2 + Math.floor(r() * 2); i < n; i++) {
      const from = main[Math.floor((0.2 + r() * 0.5) * main.length)]
      const dir = Math.atan2(end.y - start.y, end.x - start.x) + (r() - 0.5) * 1.6
      const len = Math.hypot(end.x - start.x, end.y - start.y) * (0.15 + r() * 0.25)
      branches.push(jagged(from, { x: from.x + Math.cos(dir) * len, y: from.y + Math.sin(dir) * len }, r, 4, 0.3))
    }
  return { main, branches }
}

export function weatherEngine(el: HTMLCanvasElement, source: () => WeatherSource | undefined) {
  const c = el.getContext('2d')!
  const lives = new Map<WeatherKind, Live>()
  const splashes: { point: Point; age: number }[] = []
  const bolts: Bolt[] = []
  const strikes: number[] = []
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let raf = 0,
    last = 0,
    time = 0,
    lastStrike = -Infinity,
    nextAuto = 0,
    flash = 0,
    budget = 1,
    slow = 0,
    fast = 0,
    prevCam: Camera | undefined,
    maskKey = '', maskWidth = 0, maskHeight = 0,
    maskPath: Path2D | undefined,
    blank = true
  function clipFor(mask: string, board: Board) {
    if (mask !== maskKey || board.width !== maskWidth || board.height !== maskHeight) {
      maskKey = mask
      maskWidth = board.width
      maskHeight = board.height
      maskPath = new Path2D()
      const { step: size, cols } = maskSize(board)
      for (let i = 0; i < mask.length; ) {
        const v = mask[i],
          x = i % cols,
          y = Math.floor(i / cols)
        let n = 1
        while (x + n < cols && mask[i + n] === v) n++
        if (v !== '0') maskPath.rect(x * size, y * size, n * size + 0.5, size + 0.5)
        i += n
      }
    }
    return maskPath!
  }
  function sync(w: Weather | undefined) {
    const goals = w?.on ? w.layers : []
    for (const goal of goals) {
      const live = lives.get(goal.kind)
      if (live) {
        live.goal = goal
        live.removing = false
      } else
        lives.set(goal.kind, {
          goal,
          cur: { ...goal, intensity: w!.transition > 0 ? 0 : goal.intensity },
          removing: false,
          p: new Float32Array(0),
          n: 0,
        })
    }
    for (const [kind, live] of lives)
      if (!goals.some((g) => g.kind === kind)) {
        live.removing = true
        live.goal = { ...live.goal, intensity: 0 }
      }
  }
  function ease(dt: number, transition: number) {
    const k = transition <= 0 ? 1 : 1 - Math.exp((-dt * 4) / transition)
    for (const [kind, live] of lives) {
      const { cur, goal } = live
      for (const f of ['intensity', 'density', 'size', 'speed', 'opacity', 'detail'] as const)
        cur[f] += (goal[f] - cur[f]) * k
      cur.color = goal.color
      cur.variant = goal.variant
      if (live.removing && cur.intensity < 0.004) lives.delete(kind)
    }
  }
  function populate(live: Live, target: number, w: number, h: number) {
    if (live.p.length < target * STRIDE) {
      const grown = new Float32Array(Math.max(target, live.n * 2, 64) * STRIDE)
      grown.set(live.p.subarray(0, live.n * STRIDE))
      live.p = grown
    }
    for (let i = live.n; i < target; i++) {
      const o = i * STRIDE
      live.p[o] = Math.random() * (w + 2 * MARGIN) - MARGIN
      live.p[o + 1] = Math.random() * (h + 2 * MARGIN) - MARGIN
      live.p[o + 2] = 0.25 + Math.random() * 0.75
      live.p[o + 3] = Math.random()
      live.p[o + 4] = Math.random() * Math.PI * 2
    }
    live.n = target
  }
  // Moves particles with the camera, nearer ones (higher depth) a little more.
  function follow(cam: Camera, next: Projection) {
    const from = prevCam
    if (from && from.x === cam.x && from.y === cam.y && from.z === cam.z &&
        from.yaw === cam.yaw && from.pitch === cam.pitch) return
    prevCam = { ...cam }
    if (!from) return
    // Compose the camera delta once per frame, not two point allocations per particle.
    const old = projection(from)
    const translate = (x: number, y: number) => next.project(old.unproject({ x, y }))
    const origin = translate(0, 0), u = translate(1, 0), v = translate(0, 1)
    const a = u.x - origin.x - 1, b = u.y - origin.y, c = v.x - origin.x, d = v.y - origin.y - 1
    for (const live of lives.values())
      for (let i = 0; i < live.n; i++) {
        const o = i * STRIDE,
          x = live.p[o],
          y = live.p[o + 1],
          k = 0.5 + 0.5 * live.p[o + 2]
        live.p[o] += (origin.x + x * a + y * c) * k
        live.p[o + 1] += (origin.y + x * b + y * d) * k
      }
  }
  function wrap(p: Float32Array, o: number, w: number, h: number) {
    const W = w + 2 * MARGIN,
      H = h + 2 * MARGIN
    if (p[o] < -MARGIN || p[o] > w + MARGIN) p[o] = ((((p[o] + MARGIN) % W) + W) % W) - MARGIN
    if (p[o + 1] < -MARGIN || p[o + 1] > h + MARGIN) p[o + 1] = ((((p[o + 1] + MARGIN) % H) + H) % H) - MARGIN
  }
  function strike(seed: number, strength: number, color: string, board: Board, branched: boolean) {
    if (time - lastStrike < MIN_STRIKE_GAP) return
    lastStrike = time
    bolts.push({ ...bolt(seed, board, branched), born: time, strength, color })
    if (bolts.length > 3) bolts.shift()
  }
  function frame(now: number) {
    raf = 0
    const src = source()
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60
    last = now
    time += dt
    if (!src || !src.prefs.enabled) {
      lives.clear()
      bolts.length = splashes.length = strikes.length = 0
      clear()
      last = 0
      return
    }
    sync(src.weather)
    ease(dt, src.weather?.transition ?? 0)
    if (!lives.size && !bolts.length && !strikes.length && flash < 0.01) {
      splashes.length = 0
      clear()
      last = 0
      prevCam = undefined
      return
    }
    adapt(dt)
    draw(src, dt)
    raf = requestAnimationFrame(frame)
  }
  function adapt(dt: number) {
    if (dt > 0.03) {
      fast = 0
      if (++slow > 30) {
        budget = Math.max(0.25, budget * 0.75)
        slow = 0
      }
    } else if (dt < 0.02) {
      slow = Math.max(0, slow - 1)
      if (++fast > 180 && budget < 1) {
        budget = Math.min(1, budget * 1.15)
        fast = 0
      }
    }
  }
  function clear() {
    if (blank) return
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, el.width, el.height)
    blank = true
  }
  function draw(src: WeatherSource, dt: number) {
    const { cam, board, prefs } = src
    // A GM thunder still plays when the scene has no weather of its own.
    const weather = src.weather || defaultWeather()
    const reduce = prefs.reduceFlash || motion.matches
    const pace = motion.matches ? 0.3 : 1
    const dpr = [1, Math.min(1.25, devicePixelRatio || 1), Math.min(2, devicePixelRatio || 1)][prefs.quality]
    const w = el.clientWidth,
      h = el.clientHeight
    if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
      el.width = Math.round(w * dpr)
      el.height = Math.round(h * dpr)
    }
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, el.width, el.height)
    blank = false
    const t = time * pace
    const sim = dt * pace
    const sf = clamp(Math.sqrt(cam.z), 0.6, 1.6)
    const area = clamp((w * h) / 1e6, 0.15, 2.5)
    const view = projection(cam)
    const a = ((weather.wind.angle + cam.yaw) * Math.PI) / 180
    const wind = { x: Math.sin(a) * weather.wind.speed, y: -Math.cos(a) * weather.wind.speed * view.squash }
    follow(cam, view)
    for (const seed of strikes.splice(0)) {
      const l = lives.get('lightning')?.cur
      strike(seed, l ? Math.max(0.5, l.intensity) : 0.8, l?.color || '#e4ecff', board, prefs.quality > 0 && (!l || l.variant))
    }
    const storm = lives.get('lightning')?.cur
    if (storm && storm.intensity > 0.05) {
      if (time >= nextAuto) {
        if (nextAuto) strike(Math.floor(Math.random() * 0x7ffffffe) + 1, storm.intensity, storm.color, board,
          storm.variant && prefs.quality > 0)
        nextAuto = time + ((14 - 11.5 * storm.detail) * (0.6 + Math.random() * 0.8)) / (0.4 + storm.intensity * 0.6)
      }
    } else nextAuto = 0
    const { x: bx, y: by, w: bw, h: bh } = view.bounds(board)
    if (bx > w || by > h || bx + bw < 0 || by + bh < 0) {
      flash = 0
      while (bolts.length && time - bolts[0].born > .9) bolts.shift()
      return
    }
    c.save()
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.transform(...view.matrix)
    c.beginPath()
    c.rect(0, 0, board.width, board.height)
    c.clip()
    if (src.mask) c.clip(clipFor(src.mask, board))
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    const order: WeatherKind[] = ['clouds', 'rain', 'snow', 'dust', 'leaves', 'embers', 'fog']
    for (const kind of order) {
      const live = lives.get(kind)
      if (!live) continue
      const l = live.cur
      const alpha = l.opacity * src.dim * Math.min(1, l.intensity * 2.5)
      if (alpha <= 0.003) continue
      if (kind === 'fog' || kind === 'clouds') {
        layerTexture(kind, l, weather, view, alpha, prefs.quality, bx, by, bw, bh)
        continue
      }
      const target = Math.round((BASE[kind] || 0) * l.intensity * l.density * QUALITY[prefs.quality] * budget * area)
      populate(live, target, w, h)
      particles(kind, live, l, wind, alpha, t, sim, sf, w, h, dpr, prefs.quality, view)
    }
    lightning(src, view, reduce, bx, by, bw, bh)
    c.restore()
  }
  function layerTexture(kind: 'fog' | 'clouds', l: WeatherLayer, weather: Weather, view: Projection, alpha: number,
    quality: WeatherQuality, bx: number, by: number, bw: number, bh: number) {
    const fog = kind === 'fog'
    const tex = texture(kind, weather.seed || 1, l.color, fog ? 0 : Math.round((0.15 + l.detail * 0.7) * 20) / 20)
    const pattern = c.createPattern(tex, 'repeat')
    if (!pattern) return
    const a = (weather.wind.angle * Math.PI) / 180
    const drift = (fog ? 18 : 30) * (0.15 + weather.wind.speed) * l.speed * time * (motion.matches ? 0.3 : 1)
    const texel = fog ? 3 + l.detail * 7 : 10 + l.size * 8
    const passes = fog && quality > 0 ? 2 : 1
    for (let i = 0; i < passes; i++) {
      const scale = texel * (i ? 1.7 : 1)
      const dir = i ? -0.6 : 1
      const ox = Math.sin(a) * drift * dir + i * 311,
        oy = -Math.cos(a) * drift * dir + i * 173
      const matrix = new DOMMatrix(view.matrix)
      if (i) matrix.f -= 36 * view.lift
      pattern.setTransform(matrix.translate(ox, oy).scale(scale))
      c.globalAlpha = alpha * (fog ? 0.55 + 0.35 * l.intensity : 0.35 + 0.45 * l.intensity) * (i ? 0.6 : 1)
      c.fillStyle = pattern
      c.fillRect(bx, by, bw, bh)
    }
    c.globalAlpha = 1
  }
  function particles(kind: WeatherKind, live: Live, l: WeatherLayer, wind: Point, alpha: number, t: number,
    sim: number, sf: number, w: number, h: number, dpr: number, quality: WeatherQuality, view: Projection) {
    const p = live.p,
      n = live.n
    if (kind === 'rain') {
      let vx = wind.x * 1.5,
        vy = 1 + wind.y * 1.5
      const len = Math.hypot(vx, vy)
      if (len < 0.2) (vx = 0), (vy = 1)
      else (vx /= len), (vy /= len)
      const streak = (8 + 30 * l.detail) * l.size * sf
      c.strokeStyle = l.color
      c.lineCap = 'round'
      for (const near of [false, true]) {
        c.beginPath()
        for (let i = 0; i < n; i++) {
          const o = i * STRIDE,
            d = p[o + 2]
          if (d >= 0.7 !== near) continue
          const fall = (700 + 900 * d) * l.speed * sim
          p[o] += vx * fall
          p[o + 1] += vy * fall
          wrap(p, o, w, h)
          const s = streak * (0.5 + 0.5 * d)
          c.moveTo(p[o], p[o + 1])
          c.lineTo(p[o] - vx * s, p[o + 1] - vy * s)
        }
        c.lineWidth = (near ? 1.3 : 0.8) * l.size * Math.min(1.3, sf)
        c.globalAlpha = alpha * (near ? 0.7 : 0.38)
        c.stroke()
      }
      if (l.variant && quality > 0) {
        for (let k = n * 0.5 * sim; k > 0 && splashes.length < 160; k--)
          if (k >= 1 || Math.random() < k)
            splashes.push({ point: view.unproject({ x: Math.random() * w, y: Math.random() * h }), age: 0 })
        c.lineWidth = 0.8 * sf
        c.globalAlpha = alpha * 0.45
        c.beginPath()
        for (let i = splashes.length - 1; i >= 0; i--) {
          const s = splashes[i]
          s.age += sim
          if (s.age > 0.3) {
            splashes.splice(i, 1)
            continue
          }
          const r = (2 + 7 * (s.age / 0.3)) * sf * l.size
          const { x, y } = view.project(s.point)
          c.moveTo(x + r, y)
          c.ellipse(x, y, r, r * view.squash, 0, 0, Math.PI * 2)
        }
        c.stroke()
      }
    } else if (kind === 'snow') {
      const img = sprite('dot', l.color)
      for (let i = 0; i < n; i++) {
        const o = i * STRIDE,
          d = p[o + 2]
        const fall = (35 + 75 * d) * l.speed
        p[o] += (wind.x * fall * 2.2 + Math.sin(t * 1.2 + p[o + 4]) * l.detail * 40 * d) * sim
        p[o + 1] += (fall + wind.y * fall * 2.2) * sim
        wrap(p, o, w, h)
        const r = (0.8 + 2.4 * d * (0.5 + p[o + 3])) * l.size * sf
        c.globalAlpha = alpha * (0.45 + 0.55 * d)
        c.drawImage(img, p[o] - r * 2, p[o + 1] - r * 2, r * 4, r * 4)
      }
    } else if (kind === 'dust') {
      let dx = wind.x,
        dy = wind.y
      const len = Math.hypot(dx, dy)
      if (len < 0.05) (dx = 1), (dy = 0.1)
      else (dx /= len), (dy /= len)
      c.strokeStyle = l.color
      c.lineCap = 'round'
      for (const near of [false, true]) {
        c.beginPath()
        for (let i = 0; i < n; i++) {
          const o = i * STRIDE,
            d = p[o + 2]
          if (d >= 0.65 !== near) continue
          const swirl = Math.sin(t * 1.7 + p[o + 1] * 0.013 + p[o + 4] * 6) * l.detail * 0.9
          const cs = Math.cos(swirl),
            sn = Math.sin(swirl)
          const ux = dx * cs - dy * sn,
            uy = dx * sn + dy * cs
          const v = (250 + 500 * d) * l.speed * (0.5 + len) * sim
          p[o] += ux * v
          p[o + 1] += uy * v
          wrap(p, o, w, h)
          const s = (3 + 7 * d) * sf * l.size
          c.moveTo(p[o], p[o + 1])
          c.lineTo(p[o] - ux * s, p[o + 1] - uy * s)
        }
        c.lineWidth = (near ? 1.8 : 1) * l.size * Math.min(1.3, sf)
        c.globalAlpha = alpha * (near ? 0.55 : 0.3)
        c.stroke()
      }
    } else if (kind === 'leaves') {
      const imgs = [sprite('leaf', l.color), sprite('leaf', shade(l.color, 0.75)), sprite('leaf', shade(l.color, 1.2))]
      for (let i = 0; i < n; i++) {
        const o = i * STRIDE,
          d = p[o + 2],
          r = p[o + 3]
        const base = (45 + 80 * d) * l.speed
        p[o] += (wind.x * base * 1.8 + Math.sin(t * 2 + p[o + 4]) * 20) * sim
        p[o + 1] += (base * 0.4 + wind.y * base * 1.8) * sim
        wrap(p, o, w, h)
        const spin = p[o + 4] + t * (0.8 + 2.5 * l.detail) * (r > 0.5 ? 1 : -1)
        const flip = Math.cos(t * (1.5 + 3 * l.detail) + p[o + 4] * 3)
        const s = (0.6 + 0.6 * d) * l.size * sf * 0.6
        const cs = Math.cos(spin) * s,
          sn = Math.sin(spin) * s
        c.setTransform(dpr * cs, dpr * sn, -dpr * sn * flip, dpr * cs * flip, dpr * p[o], dpr * p[o + 1])
        c.globalAlpha = alpha * (0.6 + 0.4 * d)
        c.drawImage(imgs[Math.floor(r * 3)], -16, -8, 32, 16)
      }
      c.setTransform(dpr, 0, 0, dpr, 0, 0)
    } else if (kind === 'embers') {
      const ash = l.variant
      const img = sprite(ash ? 'dot' : 'glow', l.color)
      if (!ash) c.globalCompositeOperation = 'lighter'
      for (let i = 0; i < n; i++) {
        const o = i * STRIDE,
          d = p[o + 2]
        const v = (ash ? 20 + 40 * d : 25 + 45 * d) * l.speed
        p[o] += (wind.x * (ash ? 60 : 40) + Math.sin(t * 2.3 + p[o + 4] * 5) * 15) * sim
        p[o + 1] += ((ash ? v : -v) + wind.y * (ash ? 60 : 40)) * sim
        wrap(p, o, w, h)
        const flicker = ash ? 1 : 0.55 + 0.45 * Math.sin(t * (2 + 8 * l.detail) + p[o + 4] * 7)
        const r = (0.8 + 1.8 * d * p[o + 3]) * l.size * sf * (ash ? 1.5 : 1)
        c.globalAlpha = alpha * flicker * (0.5 + 0.5 * d)
        const g = ash ? 2 : 4
        c.drawImage(img, p[o] - r * g, p[o + 1] - r * g, r * g * 2, r * g * 2)
      }
      c.globalCompositeOperation = 'source-over'
    }
    c.globalAlpha = 1
  }
  function lightning(src: WeatherSource, view: Projection, reduce: boolean,
    bx: number, by: number, bw: number, bh: number) {
    flash = 0
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i]
      const age = time - b.born
      if (age > 0.9) {
        bolts.splice(i, 1)
        continue
      }
      const envelope = Math.max(Math.exp(-age * 9), age > 0.16 ? 0.7 * Math.exp(-(age - 0.16) * 10) : 0)
      flash = Math.max(flash, envelope * b.strength)
      if (age > (reduce ? 0.2 : 0.35)) continue
      const fade = 1 - age / (reduce ? 0.2 : 0.35)
      // Keep the seeded impact on the board and lift the source towards the sky.
      // Branches use the same mapping as the main bolt to stay connected.
      const end = b.main[b.main.length - 1]
      const strike = view.project(end)
      const path = new Path2D()
      for (const line of [b.main, ...b.branches]) {
        for (const q of line) {
          const p = view.project(q)
          const height = (end.y - q.y) * src.cam.z * view.lift
          const k = 1 - view.lift * .76
          const x = p.x, y = strike.y + (p.y - strike.y) * k - height
          if (q === line[0]) path.moveTo(x, y)
          else path.lineTo(x, y)
        }
      }
      c.lineJoin = 'round'
      for (const [width, color, glow] of [[9, b.color, 0.25], [2.4, '#ffffff', 0.95]] as const) {
        c.strokeStyle = color
        c.globalAlpha = glow * fade * src.dim * (reduce ? 0.5 : 1)
        c.lineWidth = width
        c.stroke(path)
      }
    }
    if (flash > 0.01) {
      c.globalAlpha = flash * 0.35 * src.dim * (reduce ? 0.25 : 1)
      c.fillStyle = '#e8efff'
      c.fillRect(bx, by, bw, bh)
    }
    c.globalAlpha = 1
  }
  function wake() {
    if (!raf && !document.hidden) raf = requestAnimationFrame(frame)
  }
  function visibility() {
    if (document.hidden) {
      cancelAnimationFrame(raf)
      raf = 0
      last = 0
    } else wake()
  }
  document.addEventListener('visibilitychange', visibility)
  return {
    wake,
    // Queues a strike from a seed, either local or received from the GM.
    thunder(seed: number) {
      strikes.push(seed)
      wake()
    },
    destroy() {
      cancelAnimationFrame(raf)
      raf = 0
      document.removeEventListener('visibilitychange', visibility)
    },
  }
}
