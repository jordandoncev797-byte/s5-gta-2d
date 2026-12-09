// Native Xiaomi Vela OS sprite renderer for Vela Vice (v2.2, tuned for the Xiaomi Watch S5 MCU).
//
// No canvas: the world is drawn with documented Vela components only -
//   <image> sprites (cars, characters, palms/trees, roof details, lane markings, pickups) and
//   <div> blocks (ground, asphalt, building roofs, bullets, explosions) using only position:absolute,
//   left/top/width/height, background-color and border-width/border-color/border-radius.
//
// MCU / LVGL budget rules applied here:
//  * Every PNG is authored at its exact on-screen size (src/common/sprites, tools/generate-sprites.ps1)
//    so LVGL only blits - it never has to scale an image.
//  * Tiny fixed pools: 24 map tiles total (ground 5, roads 4, lanes 3, buildings 6, roof sprites 3,
//    props 3) + 4 cars, 5 NPCs, 4 bullets, 3 pickups, 2 explosions, 6 radar blips.
//  * Map tiles are culled against the round 466px screen (circle test) and only re-culled after the
//    camera moved RECULL_DIST px. Entities keep "sticky" pool slots so a slot only changes when its
//    entity changes.
//  * All left/top values are integers; an element's style is not rewritten unless it moved >= 2px
//    (MOVE_EPS) or its sprite changed.
//  * HUD / radar / clock / cash / health / armour / stars refresh every HUD_MS (300ms, ~3 Hz).

import {
  CENTER,
  CELL_SIZE,
  RING_MIN_IDX,
  RING_MAX_IDX,
  CANAL_Y1,
  CANAL_Y2,
  INLET_X1,
  INLET_X2,
  getRoadWidthAt,
  getRoadCenterAt,
  isBoulevardIndex,
  isPointInWaterChannel
} from './map.js'
import { WEAPONS } from './entities.js'
import { getMissionByIndex } from './missions.js'

export const POOL_SIZES = {
  ground: 5,
  roads: 4,
  lanes: 3,
  buildings: 6,
  roofs: 3,
  props: 3,
  pickups: 3,
  peds: 5,
  cars: 4,
  bullets: 4,
  fx: 2,
  stars: 5,
  radarBlips: 6
}

const SPR = '/common/sprites/'
const VIEW = 466
const CULL_R = 268 // 233px visible radius + margin
const ENTITY_R = 262
const RECULL_DIST = 48
const RECULL_FRAMES = 40
const MOVE_EPS = 2
const HUD_MS = 300

const RADAR = { x: 72, y: 296, size: 84, border: 3, scale: 0.044 }
const RADAR_C = (RADAR.size - RADAR.border * 2) / 2
const RADAR_R = RADAR_C - 2

export const MAP_PANEL = { x: 90, y: 60, size: 286 }

const COL = {
  ocean: '#0A2E4D',
  sand: '#D9BF84',
  land: '#7C8189',
  asphalt: '#3A3F47',
  water: '#0B466E',
  bridge: '#646D78',
  lot: '#4B5058',
  pier: '#8B6B4A'
}

// ---------------------------------------------------------------- sprite tables (native sizes)

const CAR_SPRITES = {
  COMPACT: { names: ['car_compact_a', 'car_compact_b'], w: 32, h: 18 },
  SEDAN: { names: ['car_sedan_a', 'car_sedan_b', 'car_sedan_c'], w: 38, h: 20 },
  TAXI: { names: ['car_taxi'], w: 38, h: 20 },
  MUSCLE: { names: ['car_muscle_a', 'car_muscle_b'], w: 41, h: 21 },
  SUPERCAR: { names: ['car_super_a', 'car_super_b', 'car_super_c'], w: 43, h: 20 },
  PICKUP: { names: ['car_pickup_a', 'car_pickup_b'], w: 44, h: 22 },
  ARMORED: { names: ['car_armored'], w: 46, h: 24 },
  POLICE: { flash: 'car_police', w: 40, h: 21 },
  SWAT: { flash: 'car_swat', w: 45, h: 23 },
  AMBULANCE: { flash: 'car_ambulance', w: 44, h: 22 }
}
const WRECK = { names: ['car_wreck'], w: 40, h: 21 }
const CIV_COLORS = ['#E2E8F0', '#F59E0B', '#10B981', '#EC4899', '#38BDF8', '#FB7185']
const GANG_COLORS = ['#B45309', '#9333EA', '#0F766E', '#BE123C']
const PICKUP_SPRITES = {
  CASH: { src: SPR + 'pk_cash.png', w: 16, h: 10 },
  WEAPON: { src: SPR + 'pk_weapon.png', w: 18, h: 18 },
  CRATE: { src: SPR + 'pk_crate.png', w: 18, h: 18 },
  MEDKIT: { src: SPR + 'pk_medkit.png', w: 16, h: 16 }
}
const ROOF_SPRITES = {
  ac: { w: 22, h: 22 },
  vents: { w: 40, h: 18 },
  neon_pink: { w: 52, h: 14 },
  neon_cyan: { w: 52, h: 14 },
  helipad: { w: 44, h: 44 },
  hospital: { w: 30, h: 30 },
  police: { w: 30, h: 30 },
  solar: { w: 40, h: 24 },
  skylight: { w: 28, h: 28 },
  containers: { w: 44, h: 26 },
  chimney: { w: 12, h: 12 }
}
const LANE_LEN = 800

// ---------------------------------------------------------------- small helpers

function boxStyle(x, y, w, h, color, radius, borderW, borderC) {
  let s =
    'left:' + Math.round(x) + 'px;top:' + Math.round(y) + 'px;width:' + Math.max(1, Math.round(w)) +
    'px;height:' + Math.max(1, Math.round(h)) + 'px;background-color:' + color + ';'
  if (radius > 0 || borderW > 0) {
    s += 'border-width:' + (borderW > 0 ? borderW : 1) + 'px;border-color:' + (borderC || color) + ';'
    if (radius > 0) s += 'border-radius:' + Math.round(radius) + 'px;'
  }
  return s
}

function imgStyle(x, y, w, h) {
  return 'left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px;'
}

function setKey(obj, key, val) {
  if (obj[key] !== val) obj[key] = val
}

function hideSlot(slot) {
  if (slot.v) slot.v = false
}

function colorHash(str) {
  let h = 0
  const s = String(str || '')
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) & 1023
  return h
}

function rectInCircle(x, y, w, h, cx, cy, r) {
  const nx = cx < x ? x : cx > x + w ? x + w : cx
  const ny = cy < y ? y : cy > y + h ? y + h : cy
  const dx = cx - nx
  const dy = cy - ny
  return dx * dx + dy * dy <= r * r
}

export function makeSlots(n, extra) {
  const out = []
  for (let i = 0; i < n; i++) {
    const slot = { k: i, s: '', v: false }
    if (extra) {
      for (const key in extra) slot[key] = extra[key]
    }
    out.push(slot)
  }
  return out
}

export function createPlayerView() {
  return { carV: false, carS: '', carSrc: '', footV: true, footS: '', footSrc: SPR + 'ped_player_e.png', flashV: false, flashS: '' }
}

export function createHudView() {
  return {
    tintV: false, tintS: '', dmgV: false, dmgS: '',
    cash: '$250', clock: '', hpS: '', arS: '',
    statusV: false, status: '', statusS: '',
    weapon: 'FISTS', ammo: 'INF',
    ctxV: false, ctxLabel: '',
    radarS: '', radarDirS: '',
    arrowV: false, arrowS: '',
    bustV: false, bustS: '',
    joyV: false, joyRingS: '', joyKnobS: ''
  }
}

export function createMapView() {
  return { playerS: '', starV: false, starS: '' }
}

function computeLighting(timeOfDay) {
  const sec = (((typeof timeOfDay === 'number' ? timeOfDay : 280) % 900) + 900) % 900
  const hour = (sec / 900) * 24
  let darkness = 0
  let r = 8
  let g = 16
  let b = 42
  if (hour < 5.0 || hour >= 20.0) {
    darkness = 0.42
  } else if (hour < 7.5) {
    const t = (hour - 5.0) / 2.5
    darkness = (1 - t) * 0.42
    const warm = Math.sin(t * Math.PI)
    r = Math.round(8 + warm * 155)
    g = Math.round(16 + warm * 78)
    b = Math.round(42 - warm * 10)
  } else if (hour >= 17.5) {
    const t = (hour - 17.5) / 2.5
    darkness = t * 0.42
    const warm = Math.sin(t * Math.PI)
    r = Math.round(8 + warm * 165)
    g = Math.round(16 + warm * 72)
    b = Math.round(42 - warm * 14)
  }
  const totalMins = Math.floor(hour * 60)
  const hh = Math.floor(totalMins / 60) % 24
  const mm = totalMins % 60
  return {
    tint: darkness > 0.02 ? 'rgba(' + r + ',' + g + ',' + b + ',' + darkness.toFixed(2) + ')' : '',
    clock: (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm
  }
}

function districtFill(map, wx, wy) {
  if (isPointInWaterChannel(map, wx, wy, 0)) return COL.water
  const im = map.islandMin
  const iM = map.islandMax
  const bm = map.beachMargin
  if (wx < im - bm || wx > iM + bm || wy < im - bm || wy > iM + bm) return COL.ocean
  if (wx < im || wx > iM || wy < im || wy > iM) return COL.sand
  if (wy >= 3240) return '#756E68'
  if (wx >= 2850) return '#678F76'
  if (wy >= 2040) return '#9B7865'
  return '#64748B'
}

function dirOf(angle) {
  const ca = Math.cos(angle || 0)
  const sa = Math.sin(angle || 0)
  if (Math.abs(ca) >= Math.abs(sa)) return ca >= 0 ? 'e' : 'w'
  return sa >= 0 ? 's' : 'n'
}

// Car sprite (single <image>): class + colour variant + 4-way orientation (+ siren frame)
function carSprite(v, wanted, isPlayer, out) {
  const dir = dirOf(v.angle)
  const vertical = dir === 'n' || dir === 's'
  let spec = CAR_SPRITES[v.kind] || CAR_SPRITES.SEDAN
  let name
  if (v.hp <= 0) {
    spec = WRECK
    name = WRECK.names[0]
  } else if (spec.flash) {
    const sirenOn =
      (v.kind === 'AMBULANCE' && (v.targetPedId > 0 || isPlayer)) ||
      (v.kind !== 'AMBULANCE' && (wanted > 0 || v.isRoadblock || isPlayer))
    name = spec.flash + '_' + (sirenOn && Math.sin(v.sirenPhase || 0) < 0 ? 1 : 0)
  } else {
    name = spec.names[colorHash(v.color) % spec.names.length]
  }
  out.src = SPR + name + '_' + dir + '.png'
  out.w = vertical ? spec.h : spec.w
  out.h = vertical ? spec.w : spec.h
}

function pedSprite(p) {
  if (p.downTimer > 0 || p.knockdownTimer > 0) {
    return SPR + (p.downTimer > 0 && p.downCause === 'FATAL' ? 'ped_down' : 'ped_ko') + '.png'
  }
  if (p.role === 'COP') return SPR + 'ped_cop.png'
  if (p.role === 'PARAMEDIC') return SPR + 'ped_medic.png'
  if (p.role === 'ENEMY') return SPR + 'ped_enemy.png'
  if (p.role === 'BOSS') return SPR + 'ped_boss.png'
  if (p.role === 'GANG') {
    const gi = GANG_COLORS.indexOf(p.color)
    return SPR + 'ped_gang_' + (gi >= 0 ? gi : colorHash(p.color) % GANG_COLORS.length) + '.png'
  }
  const ci = CIV_COLORS.indexOf(p.color)
  return SPR + 'ped_civ_' + (ci >= 0 ? ci : colorHash(p.color) % CIV_COLORS.length) + '.png'
}

function roofKindFor(b) {
  const seed = b.seed || 0
  switch (b.roofType) {
    case 'POLICE': return 'police'
    case 'HOSPITAL': return 'hospital'
    case 'HELIPAD': return 'helipad'
    case 'DINER': return 'neon_pink'
    case 'SHOP': return 'neon_cyan'
    case 'SHOP_BLOCK': return seed % 2 === 0 ? 'neon_pink' : 'neon_cyan'
    case 'BANK': return 'solar'
    case 'CONTAINERS': return 'containers'
    case 'WAREHOUSE': return seed % 2 === 0 ? 'vents' : 'ac'
    case 'GARAGE': return 'vents'
    case 'HOUSE': return 'chimney'
    default: return seed % 3 === 0 ? 'ac' : seed % 3 === 1 ? 'skylight' : 'vents'
  }
}

// ---------------------------------------------------------------- static world layers

function buildStaticLayers(map) {
  const L = { ground: [], roads: [], lanes: [], buildings: [], roofs: [], props: [] }
  const im = map.islandMin
  const iM = map.islandMax
  const bm = map.beachMargin
  const W = map.worldSize
  const rMin = map.roadMin
  const rMax = map.roadMax
  function g(x, y, w, h, c, r, bw, bc) {
    L.ground.push({ x: x, y: y, w: w, h: h, s: boxStyle(x, y, w, h, c, r || 0, bw || 0, bc || '') })
  }

  // Ground: ocean + beach only near the coast (the world container itself is pavement-coloured)
  const o0 = im - bm
  const o1 = iM + bm
  g(0, 0, W, o0, COL.ocean)
  g(0, o1, W, W - o1, COL.ocean)
  g(0, o0, o0, o1 - o0, COL.ocean)
  g(o1, o0, W - o1, o1 - o0, COL.ocean)
  g(o0, o0, o1 - o0, bm, COL.sand)
  g(o0, iM, o1 - o0, bm, COL.sand)
  g(o0, im, bm, iM - im, COL.sand)
  g(iM, im, bm, iM - im, COL.sand)
  const piers = map.piers || []
  for (let i = 0; i < piers.length; i++) g(piers[i].x, piers[i].y, piers[i].w, piers[i].h, COL.pier, 2, 2, '#5C4630')
  const chans = map.waterChannels || []
  for (let i = 0; i < chans.length; i++) g(chans[i].x, chans[i].y, chans[i].w, chans[i].h, COL.water)
  const bridges = map.bridges || []
  for (let i = 0; i < bridges.length; i++) g(bridges[i].x, bridges[i].y, bridges[i].w, bridges[i].h, COL.bridge, 2, 2, '#94A3B8')
  const rbs = map.roundabouts || []
  for (let i = 0; i < rbs.length; i++) g(rbs[i].x - rbs[i].outerR, rbs[i].y - rbs[i].outerR, rbs[i].outerR * 2, rbs[i].outerR * 2, COL.asphalt, rbs[i].outerR)
  const lots = map.parkingLots || []
  for (let i = 0; i < lots.length; i++) g(lots[i].x, lots[i].y, lots[i].w, lots[i].h, COL.lot, 4, 1, '#9CA3AF')
  const blds = map.buildings || []
  for (let i = 0; i < blds.length; i++) {
    const b = blds[i]
    if (b.height > 0) continue
    g(b.x, b.y, b.w, b.h, b.color, b.isPark ? 8 : 2, b.isPark ? 2 : 1, b.isPark ? b.trim : (b.wallDark || b.color))
  }
  const fountains = map.fountains || []
  for (let i = 0; i < fountains.length; i++) {
    const f = fountains[i]
    g(f.x - f.radius, f.y - f.radius, f.radius * 2, f.radius * 2, '#38BDF8', f.radius, 3, '#CBD5E1')
  }

  // Roads: one asphalt strip per grid line; non-boulevard streets stop at the unbridged canals
  function road(x, y, w, h) {
    if (w <= 0 || h <= 0) return
    L.roads.push({ x: x, y: y, w: w, h: h, s: boxStyle(x, y, w, h, COL.asphalt, 0) })
  }
  for (let gi = RING_MIN_IDX; gi <= RING_MAX_IDX; gi++) {
    const rw = getRoadWidthAt(gi)
    const pos = gi * CELL_SIZE
    const blvd = isBoulevardIndex(gi)
    if (blvd) {
      road(pos, rMin, rw, rMax - rMin)
      road(rMin, pos, rMax - rMin, rw)
    } else {
      road(pos, rMin, rw, CANAL_Y1 - rMin)
      road(pos, CANAL_Y2, rw, rMax - CANAL_Y2)
      if (pos + rw < CANAL_Y1) {
        road(rMin, pos, INLET_X1 - rMin, rw)
        road(INLET_X2, pos, rMax - INLET_X2, rw)
      } else {
        road(rMin, pos, rMax - rMin, rw)
      }
    }
  }

  // Lane markings: native 4x800 / 800x4 dash sprites along every boulevard centre line
  for (let gi = RING_MIN_IDX; gi <= RING_MAX_IDX; gi++) {
    if (!isBoulevardIndex(gi)) continue
    const c = Math.round(getRoadCenterAt(gi)) - 2
    const span = rMax - rMin
    const count = Math.ceil(span / LANE_LEN)
    for (let k = 0; k < count; k++) {
      const start = Math.min(rMin + k * LANE_LEN, rMax - LANE_LEN)
      L.lanes.push({ x: c, y: start, w: 4, h: LANE_LEN, src: SPR + 'lane_v.png', s: imgStyle(c, start, 4, LANE_LEN) })
      L.lanes.push({ x: start, y: c, w: LANE_LEN, h: 4, src: SPR + 'lane_h.png', s: imgStyle(start, c, LANE_LEN, 4) })
    }
  }

  // Buildings: ONE roof block each (roof colour + darker wall edge for top-down depth) ...
  for (let i = 0; i < blds.length; i++) {
    const b = blds[i]
    if (b.height <= 0) continue
    const edge = b.height >= 1.1 ? 4 : 3
    L.buildings.push({ x: b.x, y: b.y, w: b.w, h: b.h, s: boxStyle(b.x, b.y, b.w, b.h, b.color, 3, edge, b.wallDark || b.wall || '#1E293B') })
    // ... plus one native-size rooftop detail sprite (AC unit, neon sign, helipad, hospital cross...)
    const kind = roofKindFor(b)
    const spec = ROOF_SPRITES[kind]
    if (!spec || b.w < spec.w + 12 || b.h < spec.h + 12) continue
    let rx = Math.round(b.x + (b.w - spec.w) * 0.5)
    let ry = Math.round(b.y + (b.h - spec.h) * 0.5)
    if (kind === 'chimney') {
      rx = Math.round(b.x + b.w - spec.w - 10)
      ry = Math.round(b.y + 8)
    }
    L.roofs.push({ x: rx, y: ry, w: spec.w, h: spec.h, src: SPR + 'roof_' + kind + '.png', s: imgStyle(rx, ry, spec.w, spec.h) })
  }

  // Props: palms + trees as single sprites (lamps / traffic lights are not drawn on the watch)
  const props = map.props || []
  for (let i = 0; i < props.length; i++) {
    const p = props[i]
    if (p.kind !== 'PALM' && p.kind !== 'TREE') continue
    const sz = p.kind === 'PALM' ? 30 : 26
    const x = Math.round(p.x - sz * 0.5)
    const y = Math.round(p.y - sz * 0.5)
    L.props.push({ x: x, y: y, w: sz, h: sz, ref: p, src: SPR + (p.kind === 'PALM' ? 'prop_palm' : 'prop_tree') + '.png', s: imgStyle(x, y, sz, sz) })
  }
  return L
}

// ---------------------------------------------------------------- full-screen city map (static)

function buildMapTiles(map) {
  const s = MAP_PANEL.size / map.worldSize
  const out = []
  let k = 0
  function add(x, y, w, h, c, r, bw, bc) {
    out.push({ k: k++, s: boxStyle(x * s, y * s, Math.max(1.5, w * s), Math.max(1.5, h * s), c, r || 0, bw || 0, bc || '') })
  }
  const im = map.islandMin
  const iM = map.islandMax
  const bm = map.beachMargin
  add(im - bm, im - bm, iM - im + bm * 2, iM - im + bm * 2, COL.sand)
  add(im, im, 2850 - im, 2040 - im, '#64748B')
  add(im, 2040, 2850 - im, 3240 - 2040, '#9B7865')
  add(2850, im, iM - 2850, 3240 - im, '#678F76')
  add(im, 3240, iM - im, iM - 3240, '#756E68')
  const chans = map.waterChannels || []
  for (let i = 0; i < chans.length; i++) add(chans[i].x, chans[i].y, chans[i].w, chans[i].h, COL.water)
  for (let g = RING_MIN_IDX; g <= RING_MAX_IDX; g++) {
    const c = getRoadCenterAt(g)
    const blvd = isBoulevardIndex(g)
    const w = blvd ? 3 / s : 1.6 / s
    const col = blvd ? '#E5B93A' : '#1E293B'
    add(c - w * 0.5, map.roadMin, w, map.roadMax - map.roadMin, col)
    add(map.roadMin, c - w * 0.5, map.roadMax - map.roadMin, w, col)
  }
  const pois = map.pois || []
  for (let i = 0; i < pois.length; i++) {
    out.push({ k: k++, s: boxStyle(pois[i].x * s - 5, pois[i].y * s - 5, 10, 10, pois[i].color, 2, 1, '#FFFFFF') })
  }
  return out
}

// ---------------------------------------------------------------- renderer

export function createDomRenderer(map) {
  const layers = buildStaticLayers(map)
  const mapTiles = buildMapTiles(map)
  const scratchA = []
  const scratchD = []
  const nearI = []
  const nearD = []
  const spr = { src: '', w: 0, h: 0 }

  // Per-pool position caches (plain arrays, never reactive) for the 2px move threshold
  function makeCache(n) {
    return { x: new Array(n).fill(-99999), y: new Array(n).fill(-99999), key: new Array(n).fill(''), ref: new Array(n).fill(null) }
  }
  const caches = {
    pickups: makeCache(POOL_SIZES.pickups),
    peds: makeCache(POOL_SIZES.peds),
    cars: makeCache(POOL_SIZES.cars),
    bullets: makeCache(POOL_SIZES.bullets),
    fx: makeCache(POOL_SIZES.fx)
  }
  let worldX = -99999
  let worldY = -99999
  let lastCullX = -99999
  let lastCullY = -99999
  let framesSinceCull = 9999
  let lastHudAt = 0
  let frame = 0

  // Image slot: integer position, skip if moved < MOVE_EPS and sprite unchanged
  function placeImage(slot, cache, i, x, y, w, h, src) {
    x = Math.round(x)
    y = Math.round(y)
    if (slot.v && cache.key[i] === src && Math.abs(x - cache.x[i]) < MOVE_EPS && Math.abs(y - cache.y[i]) < MOVE_EPS) return
    cache.x[i] = x
    cache.y[i] = y
    cache.key[i] = src
    setKey(slot, 'src', src)
    setKey(slot, 's', imgStyle(x, y, w, h))
    if (!slot.v) slot.v = true
  }

  // Box slot: same threshold; `look` is the non-positional part of the style
  function placeBox(slot, cache, i, x, y, w, h, look) {
    x = Math.round(x)
    y = Math.round(y)
    if (slot.v && cache.key[i] === look && Math.abs(x - cache.x[i]) < MOVE_EPS && Math.abs(y - cache.y[i]) < MOVE_EPS) return
    cache.x[i] = x
    cache.y[i] = y
    cache.key[i] = look
    setKey(slot, 's', 'left:' + x + 'px;top:' + y + 'px;width:' + Math.round(w) + 'px;height:' + Math.round(h) + 'px;' + look)
    if (!slot.v) slot.v = true
  }

  // ---- static layers: circle-culled, order-preserving, nearest-first when a pool overflows
  function cullLayer(list, slots, cx, cy, isImage) {
    let n = 0
    for (let i = 0; i < list.length; i++) {
      const t = list[i]
      if (t.ref && t.ref.broken) continue
      if (!rectInCircle(t.x, t.y, t.w, t.h, cx, cy, CULL_R)) continue
      scratchA[n] = i
      const ncx = cx < t.x ? t.x : cx > t.x + t.w ? t.x + t.w : cx
      const ncy = cy < t.y ? t.y : cy > t.y + t.h ? t.y + t.h : cy
      scratchD[n] = (ncx - cx) * (ncx - cx) + (ncy - cy) * (ncy - cy)
      n += 1
    }
    if (n > slots.length) {
      // keep the nearest `slots.length` candidates, then restore draw order
      const idx = []
      for (let i = 0; i < n; i++) idx.push(i)
      idx.sort(function (a, b) { return scratchD[a] - scratchD[b] })
      const keep = idx.slice(0, slots.length).sort(function (a, b) { return a - b })
      for (let i = 0; i < keep.length; i++) scratchA[i] = scratchA[keep[i]]
      n = keep.length
    }
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]
      if (i >= n) {
        hideSlot(slot)
        continue
      }
      const t = list[scratchA[i]]
      if (isImage) setKey(slot, 'src', t.src)
      setKey(slot, 's', t.s)
      if (!slot.v) slot.v = true
    }
  }

  function cullWorld(vm, px, py) {
    cullLayer(layers.ground, vm.ground, px, py, false)
    cullLayer(layers.roads, vm.roads, px, py, false)
    cullLayer(layers.lanes, vm.lanes, px, py, true)
    cullLayer(layers.buildings, vm.buildings, px, py, false)
    cullLayer(layers.roofs, vm.roofs, px, py, true)
    cullLayer(layers.props, vm.props, px, py, true)
    lastCullX = px
    lastCullY = py
    framesSinceCull = 0
  }

  // ---- dynamic entities: nearest-N inside the round viewport, sticky slot assignment
  function selectNearest(items, max, cx, cy, skipId) {
    let n = 0
    const r2 = ENTITY_R * ENTITY_R
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      if (!it.active || it.frozen) continue
      if (skipId !== null && skipId !== undefined && it.id === skipId) continue
      const dx = it.x - cx
      const dy = it.y - cy
      const d = dx * dx + dy * dy
      if (d > r2) continue
      let j
      if (n < max) {
        j = n
        n += 1
      } else if (d < nearD[max - 1]) {
        j = max - 1
      } else {
        continue
      }
      while (j > 0 && nearD[j - 1] > d) {
        nearD[j] = nearD[j - 1]
        nearI[j] = nearI[j - 1]
        j -= 1
      }
      nearD[j] = d
      nearI[j] = it
    }
    return n
  }

  // Keep an entity in the same slot while it stays selected; new entities fill freed slots.
  function stickyAssign(cache, n) {
    const refs = cache.ref
    for (let s = 0; s < refs.length; s++) {
      const r = refs[s]
      if (!r) continue
      let still = false
      for (let i = 0; i < n; i++) {
        if (nearI[i] === r) {
          still = true
          nearI[i] = null
          break
        }
      }
      if (!still) refs[s] = null
    }
    for (let i = 0; i < n; i++) {
      const e = nearI[i]
      if (!e) continue
      for (let s = 0; s < refs.length; s++) {
        if (!refs[s]) {
          refs[s] = e
          break
        }
      }
    }
  }

  function syncEntities(vm, state) {
    const pools = state.pools
    if (!pools) return
    const px = state.px
    const py = state.py

    // Pickups
    let c = caches.pickups
    stickyAssign(c, selectNearest(pools.pickups.items, vm.pickups.length, px, py, null))
    for (let i = 0; i < vm.pickups.length; i++) {
      const pk = c.ref[i]
      if (!pk) { hideSlot(vm.pickups[i]); continue }
      const sp = PICKUP_SPRITES[pk.kind] || PICKUP_SPRITES.MEDKIT
      placeImage(vm.pickups[i], c, i, pk.x - sp.w * 0.5, pk.y - sp.h * 0.5, sp.w, sp.h, sp.src)
    }

    // Pedestrians (one sprite each)
    c = caches.peds
    stickyAssign(c, selectNearest(pools.peds.items, vm.peds.length, px, py, null))
    for (let i = 0; i < vm.peds.length; i++) {
      const p = c.ref[i]
      if (!p) { hideSlot(vm.peds[i]); continue }
      placeImage(vm.peds[i], c, i, p.x - 9, p.y - 9, 18, 18, pedSprite(p))
    }

    // Cars (one sprite each; the player's own car is drawn in screen space)
    c = caches.cars
    stickyAssign(c, selectNearest(pools.vehicles.items, vm.cars.length, px, py, state.playerCarId))
    for (let i = 0; i < vm.cars.length; i++) {
      const v = c.ref[i]
      if (!v) { hideSlot(vm.cars[i]); continue }
      carSprite(v, state.wantedStars, false, spr)
      placeImage(vm.cars[i], c, i, v.x - spr.w * 0.5, v.y - spr.h * 0.5, spr.w, spr.h, spr.src)
    }

    // Bullets (tiny boxes)
    c = caches.bullets
    stickyAssign(c, selectNearest(pools.bullets.items, vm.bullets.length, px, py, null))
    for (let i = 0; i < vm.bullets.length; i++) {
      const b = c.ref[i]
      if (!b) { hideSlot(vm.bullets[i]); continue }
      placeBox(vm.bullets[i], c, i, b.x - 2, b.y - 2, 4, 4, b.fromPlayer ? 'background-color:#FDE047;' : 'background-color:#FB7185;')
    }

    // Explosions (round boxes, radius bucketed to 6px so they do not restyle every frame)
    c = caches.fx
    stickyAssign(c, selectNearest(pools.explosions.items, vm.fx.length, px, py, null))
    for (let i = 0; i < vm.fx.length; i++) {
      const ex = c.ref[i]
      if (!ex) { hideSlot(vm.fx[i]); continue }
      const r = Math.max(6, Math.round(ex.radius / 6) * 6)
      placeBox(vm.fx[i], c, i, ex.x - r, ex.y - r, r * 2, r * 2,
        'background-color:rgba(249,115,22,0.75);border-width:3px;border-color:rgba(254,240,138,0.9);border-radius:' + r + 'px;')
    }
  }

  function missionTarget(state) {
    if (state.activeMission) return state.activeMission.targetPos || null
    const nextM = getMissionByIndex(state.currentMissionIndex)
    return nextM ? nextM.startPos : null
  }

  function syncMissionMarker(vm, state) {
    const t = missionTarget(state)
    const mark = vm.missionMark
    if (!t || !rectInCircle(t.x - 22, t.y - 22, 44, 44, state.px, state.py, CULL_R)) {
      hideSlot(mark)
      return
    }
    const col = state.activeMission ? '#4ADE80' : '#FACC15'
    setKey(mark, 's', boxStyle(t.x - 22, t.y - 22, 44, 44, col + '44', 22, 3, col))
    if (!mark.v) mark.v = true
  }

  function findPlayerCar(state) {
    if (state.playerCarId === null || state.playerCarId === undefined || !state.pools) return null
    const cars = state.pools.vehicles.items
    for (let i = 0; i < cars.length; i++) {
      if (cars[i].active && cars[i].id === state.playerCarId) return cars[i]
    }
    return null
  }

  function syncPlayer(vm, state, car) {
    const pl = vm.player
    if (car) {
      carSprite(car, state.wantedStars, true, spr)
      setKey(pl, 'carSrc', spr.src)
      setKey(pl, 'carS', imgStyle(Math.round(CENTER - spr.w * 0.5), Math.round(CENTER - spr.h * 0.5), spr.w, spr.h))
      setKey(pl, 'carV', true)
      setKey(pl, 'footV', false)
    } else {
      setKey(pl, 'carV', false)
      setKey(pl, 'footSrc', SPR + 'ped_player_' + dirOf(state.pAngle) + '.png')
      setKey(pl, 'footS', imgStyle(CENTER - 9, CENTER - 9, 18, 18))
      setKey(pl, 'footV', true)
    }
    const flash = state.muzzleFlash > 0
    const swing = !car && state.meleeSwing > 0.05
    if (flash || swing) {
      const a = car ? (car.angle || 0) : (state.pAngle || 0)
      const reach = car ? (car.w || 38) * 0.5 + 8 : 15
      setKey(pl, 'flashS', boxStyle(CENTER + Math.cos(a) * reach - 5, CENTER + Math.sin(a) * reach - 5, 10, 10, flash ? '#FDE047' : '#F8FAFC', 5, 2, flash ? '#F97316' : '#CBD5E1'))
    }
    setKey(pl, 'flashV', flash || swing)
  }

  // Joystick + damage flash: per frame (direct input feedback, toggles only)
  function syncFastHud(vm, state) {
    const hud = vm.hud
    const dmg = state.damageFlash > 0
    setKey(hud, 'dmgV', dmg)
    if (dmg) setKey(hud, 'dmgS', 'background-color:rgba(239,68,68,0.32);')
    const joy = !!state.isDragging
    setKey(hud, 'joyV', joy)
    if (joy) {
      const bx = Math.round(state.touchStartX)
      const by = Math.round(state.touchStartY)
      setKey(hud, 'joyRingS', boxStyle(bx - 44, by - 44, 88, 88, 'rgba(255,255,255,0.10)', 44, 2, 'rgba(255,255,255,0.30)'))
      setKey(hud, 'joyKnobS', boxStyle(bx + Math.round(state.joyX * 42) - 16, by + Math.round(state.joyY * 42) - 16, 32, 32, 'rgba(245,158,11,0.55)', 16, 2, 'rgba(250,204,21,0.85)'))
    }
  }

  // Everything else on the HUD: ~3 Hz
  function syncSlowHud(vm, state, car) {
    const hud = vm.hud
    const tick = state.tickTime || 0

    const lighting = computeLighting(state.timeOfDay)
    setKey(hud, 'tintV', lighting.tint !== '')
    if (lighting.tint) setKey(hud, 'tintS', 'background-color:' + lighting.tint + ';')
    setKey(hud, 'clock', lighting.clock)

    const cooling = state.wantedStars > 0 && state.escapeTimer > 2.5
    const flashOff = cooling && Math.sin(tick * 11) > 0
    for (let i = 0; i < vm.stars.length; i++) {
      const on = i < state.wantedStars
      const col = on ? (flashOff ? '#78350F' : '#FACC15') : 'rgba(148,163,184,0.30)'
      setKey(vm.stars[i], 's', boxStyle(177 + i * 24, 40, 14, 14, col, 7, 1, on ? '#0B0D10' : col))
      if (!vm.stars[i].v) vm.stars[i].v = true
    }

    setKey(hud, 'cash', '$' + state.pCash)
    const hp = Math.max(0, Math.min(100, state.pHealth || 0))
    const ar = Math.max(0, Math.min(100, state.pArmor || 0))
    setKey(hud, 'hpS', boxStyle(163, 92, Math.max(1, Math.round(66 * hp / 100)), 6, hp > 30 ? '#22C55E' : '#EF4444', 0))
    setKey(hud, 'arS', boxStyle(237, 92, Math.max(1, Math.round(66 * ar / 100)), 6, ar > 0 ? '#38BDF8' : 'rgba(0,0,0,0)', 0))

    let status = ''
    let statusCol = '#4ADE80'
    if (car && car.hp <= 0 && car.fireTimer > 0) {
      status = 'FIRE! BAIL OUT ' + car.fireTimer.toFixed(1) + 's'
      statusCol = '#FEF08A'
    } else if (state.toast) {
      status = state.toast.text
      statusCol = state.toast.color || '#FACC15'
    } else if (state.activeMission) {
      const m = state.activeMission
      status = m.def.objectiveText
      if (m.timer > 0) status = Math.ceil(m.timer) + 's · ' + status
      else if (m.surviveTimer > 0 && m.stage === 1) status = Math.ceil(m.surviveTimer) + 's LEFT'
    }
    setKey(hud, 'statusV', status !== '')
    if (status) {
      setKey(hud, 'status', status)
      setKey(hud, 'statusS', 'color:' + statusCol + ';')
    }

    const w = WEAPONS[state.equippedWeapon] || WEAPONS.FISTS
    setKey(hud, 'weapon', w.shortName)
    setKey(hud, 'ammo', w.ammoKey ? String((state.ammo && state.ammo[w.ammoKey]) || 0) : 'INF')

    const prompt = state.poiPrompt
    setKey(hud, 'ctxV', !!prompt)
    if (prompt) setKey(hud, 'ctxLabel', prompt.label)

    const t = missionTarget(state)
    let arrowV = false
    if (t) {
      const dx = t.x - state.px
      const dy = t.y - state.py
      if (dx * dx + dy * dy > 165 * 165) {
        const ang = Math.atan2(dy, dx)
        setKey(hud, 'arrowS', boxStyle(CENTER + Math.round(Math.cos(ang) * 74) - 6, CENTER + Math.round(Math.sin(ang) * 74) - 6, 12, 12, state.activeMission ? '#4ADE80' : '#FACC15', 6, 2, '#0B0D10'))
        arrowV = true
      }
    }
    setKey(hud, 'arrowV', arrowV)

    const bust = state.bustProgress > 0.05
    setKey(hud, 'bustV', bust)
    if (bust) setKey(hud, 'bustS', boxStyle(193, 270, Math.max(2, Math.round(80 * Math.min(1, state.bustProgress / 1.35))), 6, '#EF4444', 0))

    syncRadar(vm, state)
  }

  // Radar: district background + max 6 blips (mission star first, then POIs, then police/EMS)
  function syncRadar(vm, state) {
    const hud = vm.hud
    const sc = RADAR.scale
    const px = state.px
    const py = state.py
    setKey(hud, 'radarS', boxStyle(RADAR.x, RADAR.y, RADAR.size, RADAR.size, districtFill(state.map, px, py), RADAR.size * 0.5, RADAR.border, '#0B0D10'))

    const blips = vm.radarBlips
    let b = 0
    const lim = (RADAR_R - 5) * (RADAR_R - 5)
    const t = missionTarget(state)
    if (t) {
      let mdx = (t.x - px) * sc
      let mdy = (t.y - py) * sc
      const md = Math.sqrt(mdx * mdx + mdy * mdy)
      if (md > RADAR_R - 5 && md > 0) {
        mdx = (mdx / md) * (RADAR_R - 5)
        mdy = (mdy / md) * (RADAR_R - 5)
      }
      setKey(blips[b], 's', boxStyle(Math.round(RADAR_C + mdx - 5), Math.round(RADAR_C + mdy - 5), 10, 10, state.activeMission ? '#4ADE80' : '#FACC15', 5, 2, '#0B0D10'))
      if (!blips[b].v) blips[b].v = true
      b += 1
    }
    const pois = state.map.pois || []
    for (let i = 0; i < pois.length && b < blips.length; i++) {
      const dx = (pois[i].x - px) * sc
      const dy = (pois[i].y - py) * sc
      if (dx * dx + dy * dy > lim) continue
      setKey(blips[b], 's', boxStyle(Math.round(RADAR_C + dx - 4), Math.round(RADAR_C + dy - 4), 8, 8, pois[i].color, 1, 1, '#FFFFFF'))
      if (!blips[b].v) blips[b].v = true
      b += 1
    }
    if (state.pools) {
      const cars = state.pools.vehicles.items
      for (let i = 0; i < cars.length && b < blips.length; i++) {
        const v = cars[i]
        if (!v.active || (!v.isPolice && !v.isAmbulance)) continue
        const dx = (v.x - px) * sc
        const dy = (v.y - py) * sc
        if (dx * dx + dy * dy > lim) continue
        const col = v.isPolice ? '#3B82F6' : '#FFFFFF'
        setKey(blips[b], 's', boxStyle(Math.round(RADAR_C + dx - 3), Math.round(RADAR_C + dy - 3), 6, 6, col, 3, 1, '#EF4444'))
        if (!blips[b].v) blips[b].v = true
        b += 1
      }
    }
    for (; b < blips.length; b++) hideSlot(blips[b])

    const a = state.pAngle || 0
    setKey(hud, 'radarDirS', boxStyle(Math.round(RADAR_C + Math.cos(a) * 6 - 2), Math.round(RADAR_C + Math.sin(a) * 6 - 2), 4, 4, '#0B0D10', 2, 1, '#0B0D10'))
  }

  function syncMap(vm, state) {
    const s = MAP_PANEL.size / state.map.worldSize
    const mv = vm.mapv
    setKey(mv, 'playerS', boxStyle(Math.round(state.px * s) - 5, Math.round(state.py * s) - 5, 10, 10, '#FFFFFF', 5, 2, '#0B0D10'))
    const t = missionTarget(state)
    setKey(mv, 'starV', !!t)
    if (t) setKey(mv, 'starS', boxStyle(Math.round(t.x * s) - 6, Math.round(t.y * s) - 6, 12, 12, state.activeMission ? '#4ADE80' : '#FACC15', 6, 2, '#0B0D10'))
  }

  // Main per-frame entry: `vm` is the Vela page view-model, `now` = Date.now()
  function sync(vm, state, now) {
    if (!state || !state.map) return
    frame += 1
    framesSinceCull += 1
    const px = state.px
    const py = state.py

    // World container: integer offset, skip sub-2px moves
    const camX = Math.round(px - CENTER)
    const camY = Math.round(py - CENTER)
    if (Math.abs(camX - worldX) >= MOVE_EPS || Math.abs(camY - worldY) >= MOVE_EPS) {
      worldX = camX
      worldY = camY
      setKey(vm, 'worldStyle', 'left:' + (-camX) + 'px;top:' + (-camY) + 'px;')
    }

    const dxc = px - lastCullX
    const dyc = py - lastCullY
    if (dxc * dxc + dyc * dyc > RECULL_DIST * RECULL_DIST || framesSinceCull >= RECULL_FRAMES) {
      cullWorld(vm, px, py)
    }

    const car = findPlayerCar(state)
    syncEntities(vm, state)
    syncPlayer(vm, state, car)
    syncFastHud(vm, state)
    const t = now || 0
    if (t - lastHudAt >= HUD_MS || frame < 3) {
      lastHudAt = t
      syncMissionMarker(vm, state)
      syncSlowHud(vm, state, car)
      if (state.mode === 'MAP') syncMap(vm, state)
    }
  }

  return {
    mapTiles: mapTiles,
    sync: sync,
    forceRecull: function () {
      framesSinceCull = 9999
    }
  }
}

export const VIEWPORT = VIEW
