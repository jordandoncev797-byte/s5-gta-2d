// Native Xiaomi Vela OS DOM renderer for Vela Vice (replaces the old 2D canvas renderer: the canvas
// component is a non-functional stub on Xiaomi Watch S5 firmware and never yields a 2D context).
//
// Uses ONLY documented Vela JS components & styles: <div>/<text>, position:absolute, left/top,
// width/height, background-color and border-width/border-color/border-radius (Vela requires
// border-width + border-color whenever border-radius is set). No CSS rotation/scaling or shadows,
// no pseudo-classes, no browser globals.
//
// Everything is drawn from FIXED-SIZE object pools bound to Vela `for` loops, so the node count
// (and RAM) stays flat wherever the player goes:
//  - World layer: ONE 4800x4800 container shifted by -camera every frame (2 style updates).
//    Static map tiles live in world coordinates and are only re-culled into the tile pool after the
//    camera moved RECULL_DIST px (chunk-style slot recycling), so most frames touch no tile at all.
//  - Dynamic entities (cars, peds, bullets, pickups, explosions): nearest-N inside the viewport.
//  - Player, HUD, radar and full map in screen space (466x466, centre 233,233).
//
// Slots carry a precomputed inline style string `s` and a visibility flag `v`; values are only
// written when they change, so the Vela MVVM layer only patches nodes that really moved.

import {
  CENTER,
  HUD_BTN_WEAPON,
  HUD_BTN_MAP,
  HUD_BTN_CONTEXT,
  CELL_SIZE,
  RING_MIN_IDX,
  RING_MAX_IDX,
  getRoadWidthAt,
  getRoadCenterAt,
  isBoulevardIndex,
  isPointInWaterChannel
} from './map.js'
import { WEAPONS } from './entities.js'
import { getMissionByIndex } from './missions.js'

export const POOL_SIZES = {
  tiles: 96,
  props: 18,
  pickups: 6,
  peds: 8,
  cars: 6,
  bullets: 8,
  fx: 4,
  stars: 5,
  radarRoads: 12,
  radarBlips: 12
}

const VIEW = 466
const VIEW_MARGIN = 170 // world px kept loaded around the viewport in the tile window
const RECULL_DIST = 90 // re-cull static tiles after the camera moved this far...
const RECULL_FRAMES = 45 // ...or every N frames (props can be knocked down)
const ENTITY_MARGIN = 36
const RADAR_EVERY = 2 // radar refresh cadence (frames)
const LIGHT_EVERY = 15 // day/night tint refresh cadence (frames)

const RADAR = { x: 72, y: 296, size: 84, border: 3, scale: 0.044 }
const RADAR_C = (RADAR.size - RADAR.border * 2) / 2 // 39: centre inside the radar's border box
const RADAR_R = RADAR_C - 2

export const MAP_PANEL = { x: 90, y: 60, size: 286 }

const COL = {
  ocean: '#0A2E4D',
  sand: '#D9BF84',
  land: '#7C8189',
  asphalt: '#3A3F47',
  line: '#E5B93A',
  water: '#0B466E',
  bridge: '#646D78',
  lot: '#4B5058',
  pier: '#8B6B4A',
  shadow: 'rgba(0,0,0,0.32)',
  roof: 'rgba(0,0,0,0.30)'
}

// ---------------------------------------------------------------- helpers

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

function setSlot(slot, s, v) {
  if (v && slot.s !== s) slot.s = s
  if (slot.v !== v) slot.v = v
}

function setKey(obj, key, val) {
  if (obj[key] !== val) obj[key] = val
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
  return {
    carV: false, carS: '', carRs: '', carLs: '', carLv: false,
    footV: true, footS: '', dotS: '', flashV: false, flashS: ''
  }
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
    darkness = 0.46
  } else if (hour < 7.5) {
    const t = (hour - 5.0) / 2.5
    darkness = (1 - t) * 0.46
    const warm = Math.sin(t * Math.PI)
    r = Math.round(8 + warm * 155)
    g = Math.round(16 + warm * 78)
    b = Math.round(42 - warm * 10)
  } else if (hour >= 17.5) {
    const t = (hour - 17.5) / 2.5
    darkness = t * 0.46
    const warm = Math.sin(t * Math.PI)
    r = Math.round(8 + warm * 165)
    g = Math.round(16 + warm * 72)
    b = Math.round(42 - warm * 14)
  }
  const totalMins = Math.floor(hour * 60)
  const hh = Math.floor(totalMins / 60) % 24
  const mm = totalMins % 60
  return {
    tint: darkness > 0.01 ? 'rgba(' + r + ',' + g + ',' + b + ',' + darkness.toFixed(2) + ')' : '',
    night: darkness > 0.15,
    clock: (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm
  }
}

function districtFill(map, wx, wy) {
  if (isPointInWaterChannel(map, wx, wy, 0)) return '#0B466E'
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

// Insertion-sorted nearest-N selection (no allocation, does not mutate engine entities)
function selectNearest(items, outI, outD, max, cx, cy, x0, y0, x1, y1, skipId) {
  let n = 0
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    if (!it.active || it.x < x0 || it.x > x1 || it.y < y0 || it.y > y1) continue
    if (skipId !== null && skipId !== undefined && it.id === skipId) continue
    const dx = it.x - cx
    const dy = it.y - cy
    const d = dx * dx + dy * dy
    let j
    if (n < max) {
      j = n
      n += 1
    } else if (d < outD[max - 1]) {
      j = max - 1
    } else {
      continue
    }
    while (j > 0 && outD[j - 1] > d) {
      outD[j] = outD[j - 1]
      outI[j] = outI[j - 1]
      j -= 1
    }
    outD[j] = d
    outI[j] = it
  }
  return n
}

// ---------------------------------------------------------------- static world tiles

function pushTile(list, x, y, w, h, c, r, detail, bw, bc) {
  list.push({ x: x, y: y, w: w, h: h, c: c, r: r || 0, d: !!detail, bw: bw || 0, bc: bc || '' })
}

function buildStaticWorldTiles(map) {
  const list = []
  const im = map.islandMin
  const iM = map.islandMax
  const bm = map.beachMargin
  const rMin = map.roadMin
  const rMax = map.roadMax

  // Ground: beach band + island pavement + piers
  pushTile(list, im - bm, im - bm, iM - im + bm * 2, iM - im + bm * 2, COL.sand)
  pushTile(list, im, im, iM - im, iM - im, COL.land)
  const piers = map.piers || []
  for (let i = 0; i < piers.length; i++) {
    const p = piers[i]
    pushTile(list, p.x, p.y, p.w, p.h, COL.pier)
  }

  // Road grid (boulevards 112px, streets 72px) + boulevard centre lines
  for (let g = RING_MIN_IDX; g <= RING_MAX_IDX; g++) {
    const rw = getRoadWidthAt(g)
    const pos = g * CELL_SIZE
    pushTile(list, pos, rMin, rw, rMax - rMin, COL.asphalt)
    pushTile(list, rMin, pos, rMax - rMin, rw, COL.asphalt)
  }
  for (let g = RING_MIN_IDX; g <= RING_MAX_IDX; g++) {
    if (!isBoulevardIndex(g)) continue
    const c = getRoadCenterAt(g)
    pushTile(list, c - 1, rMin, 2, rMax - rMin, COL.line, 0, true)
    pushTile(list, rMin, c - 1, rMax - rMin, 2, COL.line, 0, true)
  }

  // Roundabouts (asphalt disc + green island)
  const rbs = map.roundabouts || []
  for (let i = 0; i < rbs.length; i++) {
    const rb = rbs[i]
    pushTile(list, rb.x - rb.outerR, rb.y - rb.outerR, rb.outerR * 2, rb.outerR * 2, COL.asphalt, rb.outerR)
    pushTile(list, rb.x - rb.islandR, rb.y - rb.islandR, rb.islandR * 2, rb.islandR * 2, '#2F6B3F', rb.islandR, false, 2, '#4ADE80')
  }

  // Water channels, then bridges on top
  const chans = map.waterChannels || []
  for (let i = 0; i < chans.length; i++) {
    const ch = chans[i]
    pushTile(list, ch.x, ch.y, ch.w, ch.h, COL.water)
  }
  const bridges = map.bridges || []
  for (let i = 0; i < bridges.length; i++) {
    const br = bridges[i]
    pushTile(list, br.x, br.y, br.w, br.h, COL.bridge)
    if (br.orientation === 'NS') pushTile(list, br.roadX, br.y, br.roadW, br.h, COL.asphalt)
    else pushTile(list, br.x, br.roadY, br.w, br.roadW, COL.asphalt)
  }

  // Parking lots
  const lots = map.parkingLots || []
  for (let i = 0; i < lots.length; i++) {
    const l = lots[i]
    pushTile(list, l.x, l.y, l.w, l.h, COL.lot, 4, false, 1, '#9CA3AF')
  }

  // Walkable ground blocks (parks / yards / plazas) first
  const blds = map.buildings || []
  for (let i = 0; i < blds.length; i++) {
    const b = blds[i]
    if (b.height > 0) continue
    pushTile(list, b.x, b.y, b.w, b.h, b.color, b.isPark ? 8 : 0, false, b.isPark ? 2 : 0, b.isPark ? b.trim : '')
  }
  const fountains = map.fountains || []
  for (let i = 0; i < fountains.length; i++) {
    const f = fountains[i]
    pushTile(list, f.x - f.radius, f.y - f.radius, f.radius * 2, f.radius * 2, '#38BDF8', f.radius, false, 3, '#CBD5E1')
  }

  // Solid buildings with top-down depth: all shadows, then wall bodies, then roofs, then roof details
  const solid = []
  for (let i = 0; i < blds.length; i++) {
    if (blds[i].height > 0) solid.push(blds[i])
  }
  for (let i = 0; i < solid.length; i++) {
    const b = solid[i]
    const depth = 4 + Math.round(b.height * 7)
    pushTile(list, b.x + depth, b.y + depth, b.w, b.h, COL.shadow)
  }
  for (let i = 0; i < solid.length; i++) {
    const b = solid[i]
    pushTile(list, b.x, b.y, b.w, b.h, b.wallDark || b.wall || '#334155')
  }
  for (let i = 0; i < solid.length; i++) {
    const b = solid[i]
    pushTile(list, b.x + 4, b.y + 4, b.w - 8, b.h - 8, b.color)
  }
  for (let i = 0; i < solid.length; i++) {
    const b = solid[i]
    if (b.w < 52 || b.h < 52) continue
    const dw = Math.round(Math.min(b.w, b.h) * 0.28)
    const heli = b.roofType === 'HELIPAD'
    pushTile(list, b.x + b.w * 0.5 - dw * 0.5, b.y + b.h * 0.5 - dw * 0.5, dw, dw, b.trim || '#94A3B8', heli ? dw * 0.5 : 3, true, heli ? 3 : 1, heli ? '#FACC15' : (b.trim || '#94A3B8'))
  }

  // POI ground markers (police, hospital, shops, garages, bank)
  const pois = map.pois || []
  for (let i = 0; i < pois.length; i++) {
    const p = pois[i]
    const tx = typeof p.triggerX === 'number' ? p.triggerX : p.x
    const ty = typeof p.triggerY === 'number' ? p.triggerY : p.y
    pushTile(list, tx - 18, ty - 18, 36, 36, p.color + '55', 18, false, 2, p.color)
  }
  return list
}

function tileStyle(t) {
  return boxStyle(t.x, t.y, t.w, t.h, t.c, t.r, t.bw, t.bc)
}

function propStyle(p) {
  if (p.kind === 'TREE') return boxStyle(p.x - 11, p.y - 11, 22, 22, '#2F7A44', 11, 2, '#1F5C33')
  if (p.kind === 'PALM') return boxStyle(p.x - 9, p.y - 9, 18, 18, '#3FA05E', 9, 2, '#2D7A45')
  if (p.kind === 'TRAFFIC_LIGHT') return boxStyle(p.x - 4, p.y - 4, 8, 8, '#111827', 4, 1, '#FACC15')
  return boxStyle(p.x - 3, p.y - 3, 6, 6, '#CBD5E1', 3, 1, '#64748B')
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
  add(im, im, 2850 - im, 2040 - im, '#64748B') // Downtown
  add(im, 2040, 2850 - im, 3240 - 2040, '#9B7865') // Midtown
  add(2850, im, iM - 2850, 3240 - im, '#678F76') // Suburbs
  add(im, 3240, iM - im, iM - 3240, '#756E68') // Industrial Docks
  const chans = map.waterChannels || []
  for (let i = 0; i < chans.length; i++) add(chans[i].x, chans[i].y, chans[i].w, chans[i].h, COL.water)
  const blds = map.buildings || []
  for (let i = 0; i < blds.length; i++) {
    if (blds[i].isPark) add(blds[i].x, blds[i].y, blds[i].w, blds[i].h, '#16A34A')
  }
  for (let g = RING_MIN_IDX; g <= RING_MAX_IDX; g++) {
    const c = getRoadCenterAt(g)
    const blvd = isBoulevardIndex(g)
    const w = blvd ? 3 / s : 1.6 / s
    const col = blvd ? '#E5B93A' : '#1E293B'
    add(c - w * 0.5, map.roadMin, w, map.roadMax - map.roadMin, col)
    add(map.roadMin, c - w * 0.5, map.roadMax - map.roadMin, w, col)
  }
  const bridges = map.bridges || []
  for (let i = 0; i < bridges.length; i++) add(bridges[i].x, bridges[i].y, bridges[i].w, bridges[i].h, '#94A3B8')
  const pois = map.pois || []
  for (let i = 0; i < pois.length; i++) {
    out.push({ k: k++, s: boxStyle(pois[i].x * s - 5, pois[i].y * s - 5, 10, 10, pois[i].color, 2, 1, '#FFFFFF') })
  }
  return out
}

// ---------------------------------------------------------------- renderer

export function createDomRenderer(map) {
  const staticTiles = buildStaticWorldTiles(map)
  const mapTiles = buildMapTiles(map)
  const props = map.props || []
  const scratchTiles = []
  const nearI = []
  const nearD = []
  const carScratch = { s: '', rs: '', ls: '', lv: false }
  let lastCullX = -99999
  let lastCullY = -99999
  let framesSinceCull = 9999
  let frame = 0
  let lastLighting = null

  function cullWorld(vm, camX, camY) {
    const x0 = camX - VIEW_MARGIN
    const y0 = camY - VIEW_MARGIN
    const x1 = camX + VIEW + VIEW_MARGIN
    const y1 = camY + VIEW + VIEW_MARGIN

    // Static tiles: keep draw order; drop roof details first if the window overflows the pool
    scratchTiles.length = 0
    for (let i = 0; i < staticTiles.length; i++) {
      const t = staticTiles[i]
      if (t.x < x1 && t.x + t.w > x0 && t.y < y1 && t.y + t.h > y0) scratchTiles.push(t)
    }
    const slots = vm.tiles
    const keepDetails = scratchTiles.length <= slots.length
    let n = 0
    for (let i = 0; i < scratchTiles.length && n < slots.length; i++) {
      const t = scratchTiles[i]
      if (t.d && !keepDetails) continue
      setSlot(slots[n], tileStyle(t), true)
      n += 1
    }
    for (; n < slots.length; n++) setSlot(slots[n], '', false)

    // Props (trees, palms, lamps, traffic lights) - knocked-down props disappear
    const pslots = vm.props
    let pn = 0
    for (let i = 0; i < props.length && pn < pslots.length; i++) {
      const p = props[i]
      if (p.broken || p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue
      setSlot(pslots[pn], propStyle(p), true)
      pn += 1
    }
    for (; pn < pslots.length; pn++) setSlot(pslots[pn], '', false)

    lastCullX = camX
    lastCullY = camY
    framesSinceCull = 0
  }

  function carView(v, cx, cy, tick, wanted, isPlayer, out) {
    const ca = Math.cos(v.angle || 0)
    const sa = Math.sin(v.angle || 0)
    const horiz = Math.abs(ca) >= Math.abs(sa)
    const L = Math.round(v.w || 38)
    const W = Math.round(v.h || 20)
    const bw = horiz ? L : W
    const bh = horiz ? W : L
    const dead = v.hp <= 0
    const body = dead ? '#2B1D1D' : (v.color || '#C4523E')
    const target = v.isMissionTarget && !isPlayer
    out.s = boxStyle(cx - bw * 0.5, cy - bh * 0.5, bw, bh, body, 4, target ? 2 : 1, target ? '#FACC15' : (isPlayer ? '#FEF3C7' : body))
    const fwd = horiz ? (ca >= 0 ? 1 : -1) : (sa >= 0 ? 1 : -1)
    const roofLen = Math.round(L * 0.4)
    const rear = Math.round(L * 0.2)
    const roofPos = fwd > 0 ? rear : L - rear - roofLen
    out.rs = horiz
      ? boxStyle(roofPos, 2, roofLen, W - 6, COL.roof, 0)
      : boxStyle(2, roofPos, W - 6, roofLen, COL.roof, 0)
    let lc = ''
    if (dead) {
      lc = Math.sin(tick * 28) > 0 ? '#F97316' : '#FDE047'
    } else if (v.isPolice && (wanted > 0 || v.isRoadblock || isPlayer)) {
      lc = Math.sin(v.sirenPhase || 0) >= 0 ? '#EF4444' : '#3B82F6'
    } else if (v.isAmbulance && (v.targetPedId > 0 || isPlayer)) {
      lc = Math.sin(v.sirenPhase || 0) >= 0 ? '#EF4444' : '#FFFFFF'
    }
    out.lv = lc !== ''
    if (out.lv) {
      const mid = Math.round(L * 0.5) - 4
      out.ls = horiz ? boxStyle(mid, 1, 6, W - 4, lc, 0) : boxStyle(1, mid, W - 4, 6, lc, 0)
    }
  }

  function syncEntities(vm, state, camX, camY) {
    const pools = state.pools
    if (!pools) return
    const x0 = camX - ENTITY_MARGIN
    const y0 = camY - ENTITY_MARGIN
    const x1 = camX + VIEW + ENTITY_MARGIN
    const y1 = camY + VIEW + ENTITY_MARGIN
    const px = state.px
    const py = state.py
    const tick = state.tickTime || 0

    // Pickups
    let n = selectNearest(pools.pickups.items, nearI, nearD, vm.pickups.length, px, py, x0, y0, x1, y1, null)
    for (let i = 0; i < vm.pickups.length; i++) {
      if (i >= n) { setSlot(vm.pickups[i], '', false); continue }
      const pk = nearI[i]
      let s
      if (pk.kind === 'CASH') s = boxStyle(pk.x - 8, pk.y - 5, 16, 10, '#22C55E', 2, 1, '#BBF7D0')
      else if (pk.kind === 'WEAPON') s = boxStyle(pk.x - 8, pk.y - 8, 16, 16, '#0F172A', 8, 2, '#38BDF8')
      else if (pk.kind === 'CRATE') s = boxStyle(pk.x - 9, pk.y - 9, 18, 18, '#F59E0B', 2, 2, '#78350F')
      else s = boxStyle(pk.x - 7, pk.y - 7, 14, 14, '#F8FAFC', 2, 2, '#EF4444')
      setSlot(vm.pickups[i], s, true)
    }

    // Pedestrians (standing + downed)
    n = selectNearest(pools.peds.items, nearI, nearD, vm.peds.length, px, py, x0, y0, x1, y1, null)
    for (let i = 0; i < vm.peds.length; i++) {
      if (i >= n) { setSlot(vm.peds[i], '', false); continue }
      const p = nearI[i]
      const down = p.downTimer > 0 || p.knockdownTimer > 0
      let s
      if (down) {
        const fatal = p.downTimer > 0 && p.downCause === 'FATAL'
        s = fatal
          ? boxStyle(p.x - 8, p.y - 8, 16, 16, 'rgba(153,27,27,0.75)', 8, 1, 'rgba(153,27,27,0.75)')
          : boxStyle(p.x - 7, p.y - 7, 14, 14, p.color, 7, 2, '#FACC15')
      } else {
        const boss = p.role === 'BOSS'
        const d = boss ? 16 : 12
        let ring = ''
        if (p.role === 'ENEMY') ring = '#EF4444'
        else if (boss) ring = '#A855F7'
        else if (p.role === 'PARAMEDIC') ring = '#4ADE80'
        else if (p.fightTargetId) ring = '#FACC15'
        s = boxStyle(p.x - d * 0.5, p.y - d * 0.5, d, d, p.color, d * 0.5, ring ? 2 : 1, ring || (p.hairColor || '#1E293B'))
      }
      setSlot(vm.peds[i], s, true)
    }

    // Traffic / parked / police cars (player's own car is drawn in screen space)
    n = selectNearest(pools.vehicles.items, nearI, nearD, vm.cars.length, px, py, x0 - 20, y0 - 20, x1 + 20, y1 + 20, state.playerCarId)
    for (let i = 0; i < vm.cars.length; i++) {
      const slot = vm.cars[i]
      if (i >= n) { setSlot(slot, '', false); continue }
      carView(nearI[i], nearI[i].x, nearI[i].y, tick, state.wantedStars, false, carScratch)
      setKey(slot, 'rs', carScratch.rs)
      if (carScratch.lv) setKey(slot, 'ls', carScratch.ls)
      setKey(slot, 'lv', carScratch.lv)
      setSlot(slot, carScratch.s, true)
    }

    // Bullets
    n = selectNearest(pools.bullets.items, nearI, nearD, vm.bullets.length, px, py, x0, y0, x1, y1, null)
    for (let i = 0; i < vm.bullets.length; i++) {
      if (i >= n) { setSlot(vm.bullets[i], '', false); continue }
      const b = nearI[i]
      setSlot(vm.bullets[i], boxStyle(b.x - 2, b.y - 2, 4, 4, b.fromPlayer ? '#FDE047' : '#FB7185', 0), true)
    }

    // Explosions
    n = selectNearest(pools.explosions.items, nearI, nearD, vm.fx.length, px, py, x0 - 80, y0 - 80, x1 + 80, y1 + 80, null)
    for (let i = 0; i < vm.fx.length; i++) {
      if (i >= n) { setSlot(vm.fx[i], '', false); continue }
      const ex = nearI[i]
      const r = Math.max(4, Math.round(ex.radius))
      setSlot(vm.fx[i], boxStyle(ex.x - r, ex.y - r, r * 2, r * 2, 'rgba(249,115,22,0.72)', r, 3, 'rgba(254,240,138,0.9)'), true)
    }
  }

  function missionTarget(state) {
    if (state.activeMission) return state.activeMission.targetPos || null
    const nextM = getMissionByIndex(state.currentMissionIndex)
    return nextM ? nextM.startPos : null
  }

  function syncMissionMarker(vm, state, camX, camY) {
    const t = missionTarget(state)
    const mark = vm.missionMark
    if (!t || t.x < camX - 40 || t.x > camX + VIEW + 40 || t.y < camY - 40 || t.y > camY + VIEW + 40) {
      setSlot(mark, '', false)
      return
    }
    const col = state.activeMission ? '#4ADE80' : '#FACC15'
    setSlot(mark, boxStyle(t.x - 22, t.y - 22, 44, 44, col + '44', 22, 3, col), true)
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
    const tick = state.tickTime || 0
    if (car) {
      carView(car, CENTER, CENTER, tick, state.wantedStars, true, carScratch)
      setKey(pl, 'carS', carScratch.s)
      setKey(pl, 'carRs', carScratch.rs)
      if (carScratch.lv) setKey(pl, 'carLs', carScratch.ls)
      setKey(pl, 'carLv', carScratch.lv)
      setKey(pl, 'carV', true)
      setKey(pl, 'footV', false)
    } else {
      setKey(pl, 'carV', false)
      setKey(pl, 'footV', true)
      const stunned = state.playerStunTimer > 0
      setKey(pl, 'footS', boxStyle(CENTER - 9, CENTER - 9, 18, 18, '#F59E0B', 9, 2, stunned ? '#FACC15' : '#78350F'))
      const a = state.pAngle || 0
      setKey(pl, 'dotS', boxStyle(CENTER + Math.cos(a) * 6 - 3.5, CENTER + Math.sin(a) * 6 - 3.5, 7, 7, '#1E293B', 3, 1, '#1E293B'))
    }
    const a = car ? (car.angle || 0) : (state.pAngle || 0)
    const flash = state.muzzleFlash > 0
    const swing = !car && state.meleeSwing > 0.05
    if (flash || swing) {
      const reach = car ? (car.w || 38) * 0.5 + 8 : 16
      setKey(pl, 'flashS', boxStyle(CENTER + Math.cos(a) * reach - 5, CENTER + Math.sin(a) * reach - 5, 10, 10, flash ? '#FDE047' : '#F8FAFC', 5, 2, flash ? '#F97316' : '#CBD5E1'))
    }
    setKey(pl, 'flashV', flash || swing)
  }

  function syncHud(vm, state, car) {
    const hud = vm.hud
    const tick = state.tickTime || 0

    if (!lastLighting || frame % LIGHT_EVERY === 0) {
      lastLighting = computeLighting(state.timeOfDay)
      setKey(hud, 'tintV', lastLighting.tint !== '')
      if (lastLighting.tint) setKey(hud, 'tintS', 'background-color:' + lastLighting.tint + ';')
      setKey(hud, 'clock', lastLighting.clock)
    }

    const dmg = state.damageFlash > 0
    setKey(hud, 'dmgV', dmg)
    if (dmg) setKey(hud, 'dmgS', 'background-color:rgba(239,68,68,' + Math.min(0.42, state.damageFlash * 1.6).toFixed(2) + ');')

    // Wanted stars (flash while the escape cooldown runs)
    const cooling = state.wantedStars > 0 && state.escapeTimer > 2.5
    const flashOff = cooling && Math.sin(tick * 11) > 0
    for (let i = 0; i < vm.stars.length; i++) {
      const on = i < state.wantedStars
      const col = on ? (flashOff ? '#78350F' : '#FACC15') : 'rgba(148,163,184,0.30)'
      setSlot(vm.stars[i], boxStyle(177 + i * 24, 40, 14, 14, col, 7, 1, on ? '#0B0D10' : col), true)
    }

    setKey(hud, 'cash', '$' + state.pCash)
    const hp = Math.max(0, Math.min(100, state.pHealth || 0))
    const ar = Math.max(0, Math.min(100, state.pArmor || 0))
    setKey(hud, 'hpS', boxStyle(163, 92, Math.max(1, 66 * hp / 100), 6, hp > 30 ? '#22C55E' : '#EF4444', 0))
    setKey(hud, 'arS', boxStyle(237, 92, Math.max(1, 66 * ar / 100), 6, ar > 0 ? '#38BDF8' : 'rgba(0,0,0,0)', 0))

    // Status line: burning car > toast > mission objective
    let status = ''
    let statusCol = '#4ADE80'
    if (car && car.hp <= 0 && car.fireTimer > 0) {
      status = 'FIRE! BAIL OUT ' + car.fireTimer.toFixed(1) + 's'
      statusCol = Math.sin(tick * 18) > 0 ? '#FEF08A' : '#F87171'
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

    // Off-screen mission beacon orbiting the player
    const t = missionTarget(state)
    let arrowV = false
    if (t) {
      const dx = t.x - state.px
      const dy = t.y - state.py
      if (dx * dx + dy * dy > 165 * 165) {
        const ang = Math.atan2(dy, dx)
        setKey(hud, 'arrowS', boxStyle(CENTER + Math.cos(ang) * 74 - 6, CENTER + Math.sin(ang) * 74 - 6, 12, 12, state.activeMission ? '#4ADE80' : '#FACC15', 6, 2, '#0B0D10'))
        arrowV = true
      }
    }
    setKey(hud, 'arrowV', arrowV)

    const bust = state.bustProgress > 0.05
    setKey(hud, 'bustV', bust)
    if (bust) setKey(hud, 'bustS', boxStyle(193, 270, Math.max(2, 80 * Math.min(1, state.bustProgress / 1.35)), 6, '#EF4444', 0))

    const joy = !!state.isDragging
    setKey(hud, 'joyV', joy)
    if (joy) {
      const bx = state.touchStartX
      const by = state.touchStartY
      setKey(hud, 'joyRingS', boxStyle(bx - 44, by - 44, 88, 88, 'rgba(255,255,255,0.10)', 44, 2, 'rgba(255,255,255,0.30)'))
      setKey(hud, 'joyKnobS', boxStyle(bx + state.joyX * 42 - 16, by + state.joyY * 42 - 16, 32, 32, 'rgba(245,158,11,0.55)', 16, 2, 'rgba(250,204,21,0.85)'))
    }
  }

  function syncRadar(vm, state) {
    const map = state.map
    const hud = vm.hud
    const sc = RADAR.scale
    const px = state.px
    const py = state.py
    setKey(hud, 'radarS', boxStyle(RADAR.x, RADAR.y, RADAR.size, RADAR.size, districtFill(map, px, py), RADAR.size * 0.5, RADAR.border, '#0B0D10'))

    // Roads clipped to the radar circle with exact chord math (no overflow clipping needed)
    const spanMin = getRoadCenterAt(RING_MIN_IDX)
    const spanMax = getRoadCenterAt(RING_MAX_IDX)
    const roads = vm.radarRoads
    let n = 0
    for (let g = RING_MIN_IDX; g <= RING_MAX_IDX && n < roads.length; g++) {
      const blvd = isBoulevardIndex(g)
      const w = blvd ? 4 : 2
      const col = blvd ? '#CA8A04' : '#1E293B'
      const c = getRoadCenterAt(g)
      const dx = (c - px) * sc
      if (Math.abs(dx) < RADAR_R - 1) {
        const hc = Math.sqrt(RADAR_R * RADAR_R - dx * dx)
        const y1 = Math.max(-hc, (spanMin - py) * sc)
        const y2 = Math.min(hc, (spanMax - py) * sc)
        if (y2 - y1 > 1 && n < roads.length) {
          setSlot(roads[n], boxStyle(RADAR_C + dx - w * 0.5, RADAR_C + y1, w, y2 - y1, col, 0), true)
          n += 1
        }
      }
      const dy = (c - py) * sc
      if (Math.abs(dy) < RADAR_R - 1 && n < roads.length) {
        const hc = Math.sqrt(RADAR_R * RADAR_R - dy * dy)
        const x1 = Math.max(-hc, (spanMin - px) * sc)
        const x2 = Math.min(hc, (spanMax - px) * sc)
        if (x2 - x1 > 1) {
          setSlot(roads[n], boxStyle(RADAR_C + x1, RADAR_C + dy - w * 0.5, x2 - x1, w, col, 0), true)
          n += 1
        }
      }
    }
    for (; n < roads.length; n++) setSlot(roads[n], '', false)

    // Blips: POIs, emergency vehicles, mission star
    const blips = vm.radarBlips
    let b = 0
    const lim = (RADAR_R - 5) * (RADAR_R - 5)
    const pois = map.pois || []
    for (let i = 0; i < pois.length && b < blips.length - 1; i++) {
      const dx = (pois[i].x - px) * sc
      const dy = (pois[i].y - py) * sc
      if (dx * dx + dy * dy > lim) continue
      setSlot(blips[b], boxStyle(RADAR_C + dx - 4, RADAR_C + dy - 4, 8, 8, pois[i].color, 1, 1, '#FFFFFF'), true)
      b += 1
    }
    if (state.pools) {
      const cars = state.pools.vehicles.items
      const flash = Math.sin((state.tickTime || 0) * 14) > 0
      for (let i = 0; i < cars.length && b < blips.length - 1; i++) {
        const v = cars[i]
        if (!v.active || (!v.isPolice && !v.isAmbulance)) continue
        const dx = (v.x - px) * sc
        const dy = (v.y - py) * sc
        if (dx * dx + dy * dy > lim) continue
        const col = v.isPolice ? (flash ? '#EF4444' : '#3B82F6') : (flash ? '#EF4444' : '#FFFFFF')
        setSlot(blips[b], boxStyle(RADAR_C + dx - 3, RADAR_C + dy - 3, 6, 6, col, 3, 1, col), true)
        b += 1
      }
    }
    const t = missionTarget(state)
    if (t && b < blips.length) {
      let mdx = (t.x - px) * sc
      let mdy = (t.y - py) * sc
      const md = Math.sqrt(mdx * mdx + mdy * mdy)
      if (md > RADAR_R - 5 && md > 0) {
        mdx = (mdx / md) * (RADAR_R - 5)
        mdy = (mdy / md) * (RADAR_R - 5)
      }
      const col = state.activeMission ? '#4ADE80' : '#FACC15'
      setSlot(blips[b], boxStyle(RADAR_C + mdx - 5, RADAR_C + mdy - 5, 10, 10, col, 5, 2, '#0B0D10'), true)
      b += 1
    }
    for (; b < blips.length; b++) setSlot(blips[b], '', false)

    const a = state.pAngle || 0
    setKey(hud, 'radarDirS', boxStyle(RADAR_C + Math.cos(a) * 6 - 2, RADAR_C + Math.sin(a) * 6 - 2, 4, 4, '#0B0D10', 2, 1, '#0B0D10'))
  }

  function syncMap(vm, state) {
    const s = MAP_PANEL.size / state.map.worldSize
    const mv = vm.mapv
    setKey(mv, 'playerS', boxStyle(state.px * s - 5, state.py * s - 5, 10, 10, '#FFFFFF', 5, 2, '#0B0D10'))
    const t = missionTarget(state)
    setKey(mv, 'starV', !!t)
    if (t) setKey(mv, 'starS', boxStyle(t.x * s - 6, t.y * s - 6, 12, 12, state.activeMission ? '#4ADE80' : '#FACC15', 6, 2, '#0B0D10'))
  }

  // Main per-frame entry: `vm` is the Vela page view-model (reactive private data).
  function sync(vm, state) {
    if (!state || !state.map) return
    frame += 1
    framesSinceCull += 1
    const camX = Math.round(state.px - CENTER)
    const camY = Math.round(state.py - CENTER)
    setKey(vm, 'worldStyle', 'left:' + (-camX) + 'px;top:' + (-camY) + 'px;')

    const dxc = camX - lastCullX
    const dyc = camY - lastCullY
    if (dxc * dxc + dyc * dyc > RECULL_DIST * RECULL_DIST || framesSinceCull >= RECULL_FRAMES) {
      cullWorld(vm, camX, camY)
    }

    const car = findPlayerCar(state)
    syncEntities(vm, state, camX, camY)
    syncMissionMarker(vm, state, camX, camY)
    syncPlayer(vm, state, car)
    syncHud(vm, state, car)
    if (frame % RADAR_EVERY === 0 || frame < 3) syncRadar(vm, state)
    if (state.mode === 'MAP') syncMap(vm, state)
  }

  return {
    mapTiles: mapTiles,
    sync: sync,
    forceRecull: function () {
      framesSinceCull = 9999
    }
  }
}

// HUD hit-zones are owned by the engine; re-exported so the template layout stays in sync.
export const HUD_LAYOUT = {
  weapon: HUD_BTN_WEAPON,
  map: HUD_BTN_MAP,
  context: HUD_BTN_CONTEXT,
  radar: RADAR,
  mapPanel: MAP_PANEL
}
