export type Point = { x: number; y: number }
export type Grid = {
  moveSpeed?: number
  type: 'none' | 'square' | 'hexVertical' | 'hexHorizontal'
  size: number
  x: number
  y: number
  opacity: number
  color: string
  snap: boolean
  distance: number
  unit: string
  metric: 'chebyshev' | 'alternating' | 'manhattan' | 'euclidean'
}
// `source` names the built-in picture a copy reuses, since copies get a new id and no upload URL.
export type Asset = {
  id: string; name: string; url: string; owner: string; folder: string; source?: string
  folderId?: string; preset?: TokenPreset
  importKey?: string; portrait?: string; category?: string
}
export type TokenFolder = { id: string; parentId: string; name: string; owner: string; preset?: TokenPreset }
export const builtinOf = (a: Asset) => a.url ? '' : a.source || a.id
export type Board = Asset & { width: number; height: number; grid: Grid; thumbUrl?: string }
export type Catalog = {
  mapFolders?: TokenFolder[]
  maps: Board[]; assets: Asset[]; folders?: { maps: string[]; assets: string[] }; tokenFolders?: TokenFolder[]
}
export const effects = {
  'heart-crack': ['受伤', '#ff9587'],
  droplets: ['流血', '#ff7985'],
  flame: ['燃烧', '#ffad55'],
  snowflake: ['冻结', '#86d6ff'],
  zap: ['震慑', '#ffdc62'],
  moon: ['睡眠', '#c2afff'],
  ban: ['禁锢', '#ffa2c0'],
  'eye-off': ['隐形', '#c1d5e6'],
  shield: ['防护', '#8bcaff'],
  heart: ['再生', '#7ce5aa'],
  sparkles: ['祝福', '#ffe48e'],
  skull: ['死亡', '#ffffff'],
} as const
export type Effect = keyof typeof effects
export const ringStyles = { none: '无环', solid: '实线', double: '双环', dashed: '分段', dotted: '点阵' }
export type RingStyle = keyof typeof ringStyles
export type Bar = { name: string; value: number; max: number; color: string; private?: boolean }
export const maxTokenTilt = 180
export type Piece = Point & {
  identityId?: string
  aspect?: number
  // Empty: framed badge. "token": uncropped token. Otherwise an attachment URL.
  standee?: string
  // Signed grid cells above the ground. Does not change the rules for movement or sight.
  elevation?: number
  id: string
  asset: string
  name: string
  size: number
  rotation: number
  tilt?: number
  layer: number
  color: string
  ring?: RingStyle
  label: string
  mark: string
  effects?: Effect[]
  bars: Bar[]
  locked: boolean
  hidden: boolean
  sight: number
  shareVision: boolean
  light: number
  modifier: number
  score: number
  version: number
  angle: number
  dim: number
  lightColor: string
  lit: boolean
}
export type Mark = {
  beam?: { bright: number; angle: number; direction: number }
  id: string
  kind: string
  points: Point[]
  color: string
  width: number
  fill: boolean
  dash: string
  text: string
  open: boolean
  version: number
  opacity?: number
  blend?: boolean
  rotation?: number
  fontSize?: number
  template?: boolean
  volume?: boolean
  elevation?: number
  thickness?: number
}
export const isText = (m: Mark) => m.kind === 'text' || m.kind === 'note'
export function rotate(p: Point, pivot: Point, degrees: number): Point {
  const angle = degrees * Math.PI / 180
  const x = p.x - pivot.x, y = p.y - pivot.y
  return {
    x: pivot.x + x * Math.cos(angle) - y * Math.sin(angle),
    y: pivot.y + x * Math.sin(angle) + y * Math.cos(angle),
  }
}
export function pivotOf(m: Mark) {
  if (isText(m) || ['circle', 'ring'].includes(m.kind)) return m.points[0]
  const xs = m.points.map(p => p.x), ys = m.points.map(p => p.y)
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }
}
export function visibleMark(m: Mark, visible: (p: Point) => boolean) {
  if (!m.points.every(visible)) return false
  if (!m.rotation) return true
  const pivot = pivotOf(m)
  return m.points.every(p => visible(rotate(p, pivot, m.rotation!)))
}
export type Battle = {
  ids: string[]
  current: string
  round: number
  dice: string
  known: Record<string, { name: string; asset: string }>
  lastPublic?: { current: string; round: number }
}
export const weatherKinds = ['rain', 'snow', 'fog', 'lightning', 'dust', 'leaves', 'embers', 'clouds'] as const
export type WeatherKind = (typeof weatherKinds)[number]
// `detail` and `variant` are the per-kind knobs; their labels live here so the panel stays generic.
export const weatherInfo: Record<WeatherKind, { name: string; icon: string; color: string; detail: string; variant?: string }> = {
  rain: { name: '雨', icon: 'cloud-rain', color: '#b4cdea', detail: '雨丝长度', variant: '落地溅射' },
  snow: { name: '雪', icon: 'cloud-snow', color: '#f4f8ff', detail: '摇摆幅度' },
  fog: { name: '雾', icon: 'cloud-fog', color: '#d9e0e4', detail: '雾团尺度' },
  lightning: { name: '雷暴', icon: 'cloud-lightning', color: '#e4ecff', detail: '闪电频率', variant: '闪电分叉' },
  dust: { name: '风沙', icon: 'wind', color: '#d8b98a', detail: '涡旋' },
  leaves: { name: '落叶', icon: 'leaf', color: '#d98a3c', detail: '翻转速度' },
  embers: { name: '余烬', icon: 'flame', color: '#ff9a4a', detail: '闪烁', variant: '改为下落的灰烬' },
  clouds: { name: '云影', icon: 'cloud-sun', color: '#1b232c', detail: '覆盖率' },
}
export type WeatherLayer = {
  kind: WeatherKind
  intensity: number
  density: number
  size: number
  speed: number
  opacity: number
  color: string
  detail: number
  variant: boolean
}
export type Weather = {
  on: boolean
  layers: WeatherLayer[]
  // Compass degrees the wind blows toward: 0 up, 90 right, 180 down.
  wind: { angle: number; speed: number }
  tint: { color: string; alpha: number }
  transition: number
  hideUnexplored: boolean
  seed: number
}
export const weatherLimit = 4
export const weatherSeed = () => 1 + Math.floor(Math.random() * 0x7ffffffe)
export const weatherLayer = (kind: WeatherKind, patch: Partial<WeatherLayer> = {}): WeatherLayer => ({
  kind,
  intensity: 0.5,
  density: 1,
  size: 1,
  speed: 1,
  opacity: 1,
  color: weatherInfo[kind].color,
  detail: 0.5,
  variant: kind === 'rain' || kind === 'lightning',
  ...patch,
})
export const defaultWeather = (): Weather => ({
  on: true,
  layers: [],
  wind: { angle: 160, speed: 0.3 },
  tint: { color: '#56657a', alpha: 0 },
  transition: 3,
  hideUnexplored: true,
  seed: weatherSeed(),
})
export type WeatherPreset = { group: string; name: string; layers: WeatherLayer[]; wind: Weather['wind']; tint: Weather['tint'] }
const L = weatherLayer
const preset = (group: string, name: string, layers: WeatherLayer[], [angle, speed]: [number, number],
  [color, alpha]: [string, number]): WeatherPreset => ({ group, name, layers, wind: { angle, speed }, tint: { color, alpha } })
// Presets only fill the GM's draft; every value stays editable before it is applied.
export const weatherPresets: WeatherPreset[] = [
  preset('晴好与时段', '晴', [], [160, 0.2], ['#56657a', 0]),
  preset('晴好与时段', '多云', [L('clouds', { intensity: 0.45 })], [120, 0.3], ['#56657a', 0.06]),
  preset('晴好与时段', '黎明', [L('fog', { intensity: 0.2, color: '#f3d6c4' })], [90, 0.1], ['#ffb48a', 0.14]),
  preset('晴好与时段', '黄昏', [L('clouds', { intensity: 0.2, detail: 0.35 })], [100, 0.15], ['#d9773f', 0.2]),
  preset('晴好与时段', '夜晚', [], [160, 0.1], ['#1a2a55', 0.4]),
  preset('晴好与时段', '月夜薄雾', [L('fog', { intensity: 0.3, color: '#9fb3d6' })], [90, 0.1], ['#1f2d5a', 0.38]),

  preset('降雨', '毛毛雨', [L('rain', { intensity: 0.2, size: 0.8, speed: 0.8, detail: 0.25, variant: false })],
    [170, 0.1], ['#7d8ca3', 0.08]),
  preset('降雨', '小雨', [L('rain', { intensity: 0.35, variant: false })], [165, 0.2], ['#6d7f99', 0.12]),
  preset('降雨', '中雨', [L('rain', { intensity: 0.6 }), L('clouds', { intensity: 0.3 })], [160, 0.3], ['#5f6f88', 0.18]),
  preset('降雨', '暴雨', [L('rain', { intensity: 1, density: 1.4, detail: 0.8 }), L('fog', { intensity: 0.25, color: '#9aa8b8' }),
    L('clouds', { intensity: 0.45 })], [145, 0.6], ['#44506a', 0.28]),
  preset('降雨', '暴雨雷暴', [L('rain', { intensity: 0.9, detail: 0.7 }), L('lightning', { intensity: 0.7 }),
    L('clouds', { intensity: 0.5, detail: 0.6 })], [150, 0.55], ['#3a4660', 0.32]),
  preset('降雨', '雨夹雪', [L('rain', { intensity: 0.45, variant: false }), L('snow', { intensity: 0.4, size: 0.8 })],
    [150, 0.35], ['#8a9bb0', 0.15]),

  preset('冰雪', '小雪', [L('snow', { intensity: 0.4, detail: 0.4 })], [170, 0.15], ['#cfe0ff', 0.1]),
  preset('冰雪', '大雪', [L('snow', { intensity: 0.8, size: 1.3 }), L('clouds', { intensity: 0.3, color: '#2a3340' })],
    [165, 0.2], ['#dfe9f7', 0.14]),
  preset('冰雪', '暴风雪', [L('snow', { intensity: 1, size: 1.2, speed: 1.6, detail: 0.7 }), L('fog', { intensity: 0.45, color: '#eef3fa' })],
    [120, 0.8], ['#c9d8ee', 0.2]),
  preset('冰雪', '冰雾', [L('fog', { intensity: 0.6, color: '#dceaf5' }), L('snow', { intensity: 0.15, size: 0.6, speed: 0.5 })],
    [90, 0.05], ['#bcd3ea', 0.2]),

  preset('雾与烟', '晨雾', [L('fog', { intensity: 0.7, detail: 0.6 })], [90, 0.1], ['#e8eef0', 0.12]),
  preset('雾与烟', '浓雾', [L('fog', { intensity: 1, detail: 0.7, speed: 0.6 })], [90, 0.08], ['#c6cfd4', 0.22]),
  preset('雾与烟', '沼泽瘴气', [L('fog', { intensity: 0.65, color: '#8fa66a', detail: 0.4 }),
    L('embers', { intensity: 0.15, color: '#c8ff7a', speed: 0.4 })], [90, 0.05], ['#3f5a2e', 0.25]),
  preset('雾与烟', '战场硝烟', [L('fog', { intensity: 0.55, color: '#6d6a66' }), L('embers', { intensity: 0.3 }),
    L('dust', { intensity: 0.2, color: '#7a6f62' })], [60, 0.35], ['#5a4a3a', 0.2]),

  preset('风与沙', '微风扬尘', [L('dust', { intensity: 0.3, detail: 0.3 })], [90, 0.4], ['#c9a46e', 0.06]),
  preset('风与沙', '沙尘暴', [L('dust', { intensity: 0.85, detail: 0.6 }), L('fog', { intensity: 0.4, color: '#c9a46e' })],
    [80, 0.9], ['#b8894a', 0.28]),
  preset('风与沙', '戈壁热风', [L('dust', { intensity: 0.5, color: '#e0b070' }), L('fog', { intensity: 0.2, color: '#e6c48c' })],
    [70, 0.7], ['#ffb060', 0.15]),

  preset('季节与自然', '春日花瓣', [L('leaves', { intensity: 0.45, color: '#f5b7c8', size: 0.8 })], [110, 0.35], ['#ffd6e2', 0.06]),
  preset('季节与自然', '秋日落叶', [L('leaves', { intensity: 0.5 }), L('clouds', { intensity: 0.25, detail: 0.35 })],
    [110, 0.45], ['#e0a35a', 0.1]),
  preset('季节与自然', '林间光影', [L('clouds', { intensity: 0.35, detail: 0.55, size: 1.4, color: '#10160f' }),
    L('leaves', { intensity: 0.15, color: '#7fa04a' })], [100, 0.15], ['#2f4a2a', 0.1]),
  preset('季节与自然', '萤火之夜', [L('embers', { intensity: 0.35, color: '#c8ff7a', speed: 0.5, detail: 0.8 })],
    [90, 0.05], ['#1a2a55', 0.35]),

  preset('奇幻与灾变', '火山灰', [L('embers', { intensity: 0.6, variant: true, color: '#8f8a86' }), L('fog', { intensity: 0.35, color: '#5a5450' })],
    [140, 0.3], ['#5d3b2a', 0.26]),
  preset('奇幻与灾变', '燃烧之城', [L('embers', { intensity: 0.8, color: '#ffb05a', detail: 0.9 }), L('fog', { intensity: 0.35, color: '#4a3a33' })],
    [20, 0.3], ['#7a2a10', 0.3]),
  preset('奇幻与灾变', '血雨', [L('rain', { intensity: 0.6, color: '#b3262e' }), L('clouds', { intensity: 0.4 })],
    [160, 0.3], ['#5a1010', 0.3]),
  preset('奇幻与灾变', '灵界迷雾', [L('fog', { intensity: 0.6, color: '#b9a3ff' }), L('embers', { intensity: 0.25, color: '#d9c8ff', speed: 0.5 })],
    [90, 0.1], ['#3a2a6a', 0.3]),
  preset('奇幻与灾变', '星尘飘落', [L('snow', { intensity: 0.35, color: '#ffe9a8', size: 0.7, speed: 0.6 })],
    [170, 0.1], ['#2a2350', 0.3]),
  preset('奇幻与灾变', '干雷风暴', [L('lightning', { intensity: 0.9 }), L('clouds', { intensity: 0.6 }), L('dust', { intensity: 0.35 })],
    [120, 0.7], ['#2e3550', 0.3]),
]
export const weatherPresetGroups = Array.from(new Set(weatherPresets.map((p) => p.group)))
export type DoorView = { id: string; version: number; center: Point; open: boolean }
export type Collider = [number, number, number, number]
export const backdropMaterials = { Wood: '木桌', Stone: '岩石', Grass: '草原', Water: '水面', Sand: '沙地' }
export type Backdrop = { far: string; near: string; nearOpacity: number; dim: number; parallax: number; version: number }
export const defaultBackdrop = (): Backdrop => ({
  far: 'Wood', near: '', nearOpacity: 0.6, dim: 0.55, parallax: 0.45, version: 0,
})
export type Scene = {
  terrain?: import('./terrain.ts').Terrain
  backdrop?: Backdrop
  glows?: (Point & { radius: number; color: string; opacity: number; beam?: Mark['beam'] })[]
  doors?: DoorView[]
  colliders?: Collider[]
  // Player-only surface codes parallel to clipped colliders: wall, door, glass, shutter.
  surfaces?: string
  openDoors?: Collider[]
  grid: Grid
  pieces: Piece[]
  marks: Mark[]
  battle: Battle
  memory: string
  fogEnabled?: boolean
  dynamic: boolean
  dark: boolean
  allowPlayerDoors?: boolean
  timer?: number
  weather?: Weather
}
export type State = {
  uid: string
  gm: boolean
  libraryManager: boolean
  canEdit: boolean
  preview: boolean
  board: Board
  scene: Scene
  catalog: Catalog
  favorites: string[]
  revision: number
  mask: string
  edges?: string
  undo: boolean
  redo: boolean
  catalogRevision: number
}
export const defaultMoveSpeed = 4
export const defaultChaseSpeed = 10
export const maxChaseSpeed = 20
export const defaultGrid: Grid = {
  moveSpeed: defaultMoveSpeed,
  type: 'square',
  size: 64,
  x: 0,
  y: 0,
  opacity: 0.24,
  color: '#ebe9da',
  snap: true,
  distance: 5,
  unit: 'ft',
  metric: 'chebyshev',
}
const names = {
  Fighter: '战士',
  Wizard: '法师',
  Cleric: '牧师',
  Rogue: '游荡者',
  Goblinoid: '地精',
  Undead: '亡灵',
  Artificer: '奇械师',
  Barbarian: '野蛮人',
  Bard: '吟游诗人',
  'Blood Hunter': '血猎者',
  Druid: '德鲁伊',
  Monk: '武僧',
  Paladin: '圣武士',
  Ranger: '游侠',
  Sorcerer: '术士',
  Warlock: '邪术师',
  Aberration: '异怪',
  Beast: '野兽',
  Celestial: '天界生物',
  Construct: '构装体',
  Dragon: '龙',
  Elemental: '元素',
  Fey: '精类',
  Fiend: '邪魔',
  Giant: '巨人',
  Humanoid: '类人',
  Monstrosity: '怪物',
  Ooze: '泥怪',
  Plant: '植物',
  Shapechanger: '变形者',
  Titan: '泰坦',
  Unknown: '未知',
}
export function initialCatalog(): Catalog {
  const maps = Object.entries({
    Grass: '草原',
    Dungeon: '星陨地宫',
    Stone: '岩石',
    Water: '水面',
    Sand: '沙地',
    Wood: '木板',
    Blank: '空白',
  }).map(([id, name]) => ({
    id,
    name,
    url: '',
    owner: '',
    folder: '内置',
    width: 1600,
    height: 1024,
    grid: { ...defaultGrid },
  }))
  const assets = Object.entries(names).map(([id, name], i) => ({
    id,
    name,
    owner: '',
    url: '',
    folder: i < 16 && i !== 4 && i !== 5 ? '职业' : '生物',
  }))
  return { maps, assets }
}
export const battle = (): Battle => ({ ids: [], current: '', round: 1, dice: '1d20', known: {} })
export type TokenDefaults = Omit<Piece, 'id' | 'asset' | 'name' | 'x' | 'y' | 'score' | 'version' | 'effects' | 'identityId'>
export type TokenPreset = Partial<TokenDefaults>
export const tokenDefaults = (): TokenDefaults => ({
  standee: '',
  elevation: 0,
  size: 1,
  rotation: 0,
  layer: 0,
  color: '#66e2c1',
  ring: 'none',
  label: '',
  mark: '',
  bars: [],
  locked: false,
  hidden: false,
  sight: 6,
  shareVision: false,
  light: 0,
  modifier: 0,
  angle: 360,
  dim: 0,
  lightColor: '#ffca6b',
  lit: false,
})
export const managerFields: (keyof TokenDefaults)[] = ['hidden', 'locked', 'shareVision', 'sight', 'angle', 'modifier']
export function ancestors(tree: TokenFolder[], id?: string) {
  const path: TokenFolder[] = []
  while (id && path.length <= 5) {
    const node = tree.find(f => f.id === id)
    if (!node) break
    path.unshift(node)
    id = node.parentId
  }
  return path
}
export function resolvePreset(tree: TokenFolder[], folderId?: string, preset?: TokenPreset): TokenDefaults {
  const result = Object.assign(tokenDefaults(), ...ancestors(tree, folderId).map(f => f.preset), preset)
  result.bars = result.bars.map((b: Bar) => ({ ...b }))
  return result
}
export function piece(id: string, asset: Asset, p: Point, tree: TokenFolder[] = []): Piece {
  return {
    id, asset: asset.id, name: asset.name, x: p.x, y: p.y, score: 0, version: 1,
    ...resolvePreset(tree, asset.folderId, asset.preset),
  }
}
export function initialScene(map: Board): Scene {
  const scene: Scene = {
    grid: { ...map.grid },
    pieces: [],
    marks: [],
    battle: battle(),
    memory: '',
    fogEnabled: false,
    dynamic: true,
    dark: false,
  }
  if (map.id === 'Dungeon') {
    scene.fogEnabled = scene.dark = true
    // Match art/Dungeon.svg in logical board pixels (25 x 16 squares).
    function segment(kind: string, x: number, y: number, u: number, v: number, color = '#da695b') {
      scene.marks.push({
        id: `d${scene.marks.length}`, kind, points: [{ x, y }, { x: u, y: v }],
        color, width: 3, fill: false, dash: 'solid', text: '', open: false, version: 1,
        ...(kind === 'light' ? { beam: { bright: 0.68, angle: 360, direction: 0 } } : {}),
      })
    }
    const outline = [
      [7,7],[7,5],[9,3],[11,3],[11,1],[14,1],[14,3],[16,3],[18,5],[18,7],
      [19,7],[19,3],[24,3],[24,13],[19,13],[19,9],[18,9],[18,11],[16,13],
      [14,13],[14,15],[11,15],[11,13],[9,13],[7,11],[7,9],[6,9],[6,13],
      [1,13],[1,3],[6,3],[6,7],[7,7],
    ]
    for (let i = 1; i < outline.length; i++) {
      const [x,y] = outline[i-1], [u,v] = outline[i]
      segment('wall', x*64, y*64, u*64, v*64)
    }
    segment('wall', 64,448,320,448)
    segment('wall', 128,576,384,576)
    segment('wall', 1216,448,1472,448)
    segment('wall', 1280,576,1536,576)
    segment('door', 1216,448,1216,576)
    for (const x of [672, 928]) for (const y of [288, 736])
      segment('light', x, y, x+330, y, '#ffad43')
    segment('light', 224,480,504,480,'#70c9ff')
    segment('light', 1376,544,1096,544,'#70c9ff')
    const { assets } = initialCatalog()
    scene.pieces = [
      [9, 7],
      [8, 9],
      [11, 10],
      [14, 6],
      [15, 8],
      [20, 7],
    ].map(([x, y], i) => ({
      ...piece(`p${i}`, assets[[0, 1, 2, 4, 4, 5][i]], { x: x * 64 + 32, y: y * 64 + 32 }),
      name: ['战士', '法师', '牧师', '地精 1', '地精 2', '亡灵'][i],
      sight: i < 3 ? 13 : 0,
      shareVision: i < 3,
      color: i < 3 ? '#65e1bd' : '#ff886e',
    }))
  }
  return scene
}
export const walls = ['wall', 'door', 'window']
export const fogs = ['fog', 'reveal', 'fogPoly', 'revealPoly', 'fogBrush', 'revealBrush']
export const drawings = [
  'brush',
  'line',
  'rect',
  'circle',
  'triangle',
  'polygon',
  'text',
  'note',
  'cone',
  'ring',
  'beam',
  'paint',
  'arrow',
]
export const privileged = (m: Mark) => walls.includes(m.kind) || fogs.includes(m.kind) || m.kind === 'light'
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
export function segmentDistance(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1)
  return distance(p, { x: a.x + t * dx, y: a.y + t * dy })
}
export function contains(p: Point, points: Point[]) {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i],
      b = points[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}
export function hits(m: Mark, p: Point, pad = 0) {
  const [a, b = a] = m.points
  if (['fog', 'reveal', 'rect'].includes(m.kind))
    return (
      p.x >= Math.min(a.x, b.x) - pad &&
      p.x <= Math.max(a.x, b.x) + pad &&
      p.y >= Math.min(a.y, b.y) - pad &&
      p.y <= Math.max(a.y, b.y) + pad
    )
  if (['circle', 'ring', 'light'].includes(m.kind)) return distance(a, p) <= distance(a, b) + pad
  if (['polygon', 'fogPoly', 'revealPoly'].includes(m.kind)) return contains(p, m.points)
  return (
    distance(a, p) <= pad + m.width / 2 ||
    m.points.some((q, i) => i > 0 && segmentDistance(p, q, m.points[i - 1]) <= pad + m.width / 2)
  )
}
export const maskSize = (map: Board) => {
  const step = Math.max(map.width, map.height) / 144
  return { step, cols: Math.ceil(map.width / step), rows: Math.ceil(map.height / step) }
}

// Three 2-bit cells per printable character. A full 144x144 frame stays under 7 KiB.
const cells = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
export function packMask(mask: string) {
  let packed = ''
  for (let i = 0; i < mask.length; i += 3)
    packed += cells[(Number(mask[i]) << 4) | (Number(mask[i + 1]) << 2) | Number(mask[i + 2])]
  return packed
}
export function unpackMask(packed: string, length: number) {
  let mask = ''
  for (const char of packed) {
    const n = cells.indexOf(char)
    mask += `${n >> 4}${(n >> 2) & 3}${n & 3}`
  }
  return mask.slice(0, length)
}

// Every preview is independently decodable from the reliable scene revision.
export function lightPatch(base: string, next: string, edges: string, detail: string) {
  const runs: [number, string][] = []
  for (let i = 0; i < next.length; i += 48) {
    const block = next.slice(i, i + 48)
    if (base.slice(i, i + 48) !== block) runs.push([i, packMask(block)])
  }
  let start = 0, tail = 0
  const n = Math.min(edges.length, detail.length)
  while (start < n && edges[start] === detail[start]) start++
  while (tail < n - start && edges[edges.length - tail - 1] === detail[detail.length - tail - 1]) tail++
  const patch = { runs, start, tail, insert: detail.slice(start, detail.length - tail) }
  return runs.length * 26 + patch.insert.length + 64 < next.length / 3 + detail.length
    ? patch : { mask: packMask(next), edges: detail }
}

export function applyLightPatch(base: string, edges: string, patch: ReturnType<typeof lightPatch>) {
  if ('mask' in patch) return { mask: unpackMask(patch.mask, base.length), edges: patch.edges }
  let cursor = 0, mask = ''
  for (const [i, value] of patch.runs) {
    mask += base.slice(cursor, i) + unpackMask(value, Math.min(48, base.length - i))
    cursor = i + 48
  }
  return { mask: mask + base.slice(cursor),
    edges: edges.slice(0, patch.start) + patch.insert + edges.slice(edges.length - patch.tail) }
}
