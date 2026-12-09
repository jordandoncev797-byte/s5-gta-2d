// Core 2D Top-Down Embedded Game Engine for Xiaomi Watch S5 (Vela OS, 466x466)
// Includes: Center-locked camera, analog drag joystick, Smart 35° Aim Assist,
// Fair non-cheating Police AI (>= 420px off-screen / Precinct spawns, no rubber-banding),
// 15-Mission Story Campaign, Pay & Spray, Ammu-Shop, and @system.storage Save/Load.

import {
  BOULEVARD_W,
  CELL_SIZE,
  CENTER,
  HUD_BTN_CONTEXT,
  HUD_BTN_MAP,
  HUD_BTN_WEAPON,
  ROAD_W,
  SCREEN_SIZE,
  SIDEWALK_W,
  STREET_W,
  collidesWorldSolid,
  generateCityMap,
  getBridgeAt,
  getDistrictName,
  getRoadCenterAt,
  getRoadWidthAt,
  getSidewalkWidthAt,
  getTrafficLightState,
  hasIntactTrafficLight,
  hasLineOfSight,
  isBoulevardIndex,
  isSegmentBlockedByChannel,
  nearestRoadPoint,
  resolveWorldCollision
} from './map.js'
import {
  SHOP_ITEMS,
  VEHICLE_CLASSES,
  WEAPONS,
  WEAPON_ORDER,
  createEntityPools,
  getPayAndSprayCost,
  getRespawnFee,
  getScaledShopItems,
  getScaledShopPrice
} from './entities.js'
import { MISSIONS, getMissionByIndex } from './missions.js'
import {
  clearGameProfile,
  createDefaultProfile,
  loadSavedState as loadProfileFromStorage,
  saveGameProfile
} from './save.js'
// NOTE: no canvas renderer import here. On Xiaomi Watch S5 the page renders natively with
// <div>/<text> pools (src/game/domView.js); the browser preview injects its canvas renderer
// through the optional `renderFrame(ctx, state)` hook passed to createVelaGameEngine().

export { SCREEN_SIZE, CENTER, HUD_BTN_WEAPON, HUD_BTN_MAP, HUD_BTN_CONTEXT }

const DOUBLE_TAP_MS = 300
const TAP_MAX_MS = 220
const DRAG_THRESHOLD = 12
const JOY_MAX_RADIUS = 64
const AIM_ASSIST_CONE_RAD = (35 * Math.PI) / 180
const ESCAPE_SECONDS = 14.0 // 12-15s fair cooldown
const POLICE_SIGHT_RADIUS = 300
const MIN_POLICE_SPAWN_DIST = 260 // Strictly off-screen: the round 466px display only shows a 233px radius

// ---- ACTIVE-BUBBLE SIMULATION (Xiaomi Watch S5 MCU budget) ----
// Physics, AI, traffic and collisions only run inside a tight bubble around the player. Anything
// beyond DESPAWN_R is discarded immediately (mission entities are frozen instead), and parked cars
// are regenerated deterministically per parking stall (seeded) when the player comes back.
const BUBBLE_R = 320
const DESPAWN_R = 380
const SPAWN_MIN_R = 250
const SPAWN_MAX_R = 330
const MAX_TRAFFIC = 5
const MAX_STREET_PEDS = 6
const MAX_POLICE_CARS = 4
const STALL_LIVE_R = 330
const STALL_RESET_R = 440
const CHUNK_TICK = 0.25
const PARK_KINDS = ['COMPACT', 'SEDAN', 'MUSCLE', 'TAXI', 'PICKUP', 'SUPERCAR']
const VEHICLE_FIRE_DURATION = 2.6 // Clear engine-fire countdown so player can double-tap to bail out
const MAX_ACTIVE_AMBULANCES = 2 // Strict island-wide cap on active EMS ambulances

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v
}

function hypot2(dx, dy) {
  return Math.sqrt(dx * dx + dy * dy)
}

function repeatStars(n) {
  let out = ''
  for (let i = 0; i < n; i++) out += '★'
  return out
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2
  while (a < -Math.PI) a += Math.PI * 2
  return a
}

function lerpAngle(current, target, t) {
  const diff = normalizeAngle(target - current)
  return current + diff * clamp(t, 0, 1)
}

function distSq(x1, y1, x2, y2) {
  const dx = x1 - x2
  const dy = y1 - y2
  return dx * dx + dy * dy
}

export function createVelaGameEngine(hooks) {
  const cb = hooks || {}
  const map = generateCityMap()
  const pools = createEntityPools()

  const state = {
    mode: 'TITLE', // 'TITLE' | 'PLAYING' | 'PAUSED' | 'MAP' | 'SHOP' | 'BRIEFING' | 'GAME_OVER'
    endReason: null, // 'WASTED' | 'BUSTED'
    map: map,
    pools: pools,

    // Player state (starts on open Midtown/Downtown Boulevard intersection)
    px: 1656,
    py: 2036,
    pAngle: -Math.PI / 2,
    pHealth: 100,
    pArmor: 25,
    pCash: 250,
    boughtWeapons: ['FISTS'], // Permanent shop-bought arsenal (survives WASTED death)
    lootedWeapons: [], // Temporary ground/NPC pickup weapons (lost on WASTED death)
    ownedWeapons: ['FISTS'], // Active union of boughtWeapons + lootedWeapons
    equippedWeapon: 'FISTS',
    ammo: { PISTOL: 36, SMG: 0, SHOTGUN: 0, RIFLE: 0 },
    pFireCooldown: 0,
    pWalkPhase: 0,
    pMoveSpeed: 0,
    pRecoilTimer: 0,
    pAnimState: 'IDLE',
    muzzleFlash: 0,
    meleeSwing: 0,
    aimLockTarget: null, // { x, y, timer }
    playerCarId: null,
    playerStunTimer: 0,
    pKnockVx: 0,
    pKnockVy: 0,
    bustProgress: 0,
    damageFlash: 0,
    hornFlash: 0,
    brawlSpawnTimer: 5.5,
    ambulanceQueue: [],
    ambulanceQueueTimer: 0,

    // Campaign & Mission state
    currentMissionIndex: 0,
    completedMissions: [],
    activeMission: null, // { def, stage, progress, goal, timer, surviveTimer, checkpointIdx, targetPos }
    pendingBriefingMission: null,
    poiPrompt: null, // { kind: 'SHOP'|'MISSION'|'GARAGE', label, id }
    poiCooldown: 0,

    // Wanted & Fair Police Awareness state (no omniscient tracking)
    wantedStars: 0,
    heatScore: 0,
    escapeTimer: 0,
    crimeCooldown: 0,
    policeSpawnTimer: 0,
    roadblockTimer: 0,
    copSeenThisFrame: false,
    lastKnownX: 1656,
    lastKnownY: 2036,
    hasLastKnownPos: false,

    // 15-Minute Smooth Day / Dusk / Night / Dawn Cycle (0..900s; 280s = ~07:28 AM morning)
    timeOfDay: 280,

    // Runtime
    nextId: 1,
    tickTime: 0,
    toast: null,
    skids: [],

    // Input (Virtual Joystick + Tap/Double-Tap)
    pointerActive: false,
    touchStartX: CENTER,
    touchStartY: CENTER,
    touchDownTime: 0,
    isDragging: false,
    lastTapTime: 0,
    joyX: 0,
    joyY: 0,
    keyX: 0,
    keyY: 0,
    hasSavedGame: false
  }

  function rebuildOwnedWeapons() {
    const merged = []
    for (let i = 0; i < state.boughtWeapons.length; i++) {
      const id = state.boughtWeapons[i]
      if (merged.indexOf(id) < 0) merged.push(id)
    }
    for (let i = 0; i < state.lootedWeapons.length; i++) {
      const id = state.lootedWeapons[i]
      if (merged.indexOf(id) < 0) merged.push(id)
    }
    if (merged.indexOf('FISTS') < 0) merged.unshift('FISTS')
    state.ownedWeapons = merged
  }

  function formatTimeOfDay(sec) {
    const norm = (((sec || 0) % 900) + 900) % 900
    const totalMins = Math.floor((norm / 900) * 1440)
    const hh = Math.floor(totalMins / 60) % 24
    const mm = totalMins % 60
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm
  }

  function notifyUi() {
    if (cb.onStateChange) cb.onStateChange(getUiSnapshot())
  }

  function showToast(text, color) {
    state.toast = { text: text, color: color || '#FACC15', timer: 2.3 }
    notifyUi()
  }

  function buildProfileFromState() {
    const perm = state.boughtWeapons.slice()
    if (perm.indexOf('FISTS') < 0) perm.unshift('FISTS')
    const safeEquip = perm.indexOf(state.equippedWeapon) >= 0 ? state.equippedWeapon : perm[perm.length - 1]
    return {
      currentMissionIndex: state.currentMissionIndex,
      completedMissions: state.completedMissions.slice(),
      cash: state.pCash,
      boughtWeapons: perm,
      ownedWeapons: perm.slice(),
      equippedWeapon: safeEquip,
      armor: Math.round(state.pArmor),
      ammo: Object.assign({}, state.ammo),
      timeOfDay: Math.round(state.timeOfDay),
      playerPosition: { x: Math.round(state.px), y: Math.round(state.py) }
    }
  }

  function persistProgress(showBanner) {
    saveGameProfile(buildProfileFromState(), function () {
      state.hasSavedGame = true
      if (showBanner) showToast('SAVED!', '#4ADE80')
      notifyUi()
    })
  }

  function applyLoadedProfile(prof) {
    if (!prof) return
    state.hasSavedGame = true
    state.currentMissionIndex = clamp(prof.currentMissionIndex || 0, 0, MISSIONS.length)
    state.completedMissions = Array.isArray(prof.completedMissions) ? prof.completedMissions.slice() : []
    state.pCash = typeof prof.cash === 'number' ? prof.cash : 250
    const loadedBought =
      Array.isArray(prof.boughtWeapons) && prof.boughtWeapons.length > 0
        ? prof.boughtWeapons.slice()
        : Array.isArray(prof.ownedWeapons) && prof.ownedWeapons.length > 0
          ? prof.ownedWeapons.slice()
          : ['FISTS']
    if (loadedBought.indexOf('FISTS') < 0) loadedBought.unshift('FISTS')
    state.boughtWeapons = loadedBought
    state.lootedWeapons = []
    rebuildOwnedWeapons()
    state.equippedWeapon = state.ownedWeapons.indexOf(prof.equippedWeapon) >= 0 ? prof.equippedWeapon : state.ownedWeapons[0]
    state.pArmor = clamp(typeof prof.armor === 'number' ? prof.armor : 25, 0, 100)
    state.ammo = Object.assign({ PISTOL: 36, SMG: 0, SHOTGUN: 0, RIFLE: 0 }, prof.ammo || {})
    if (typeof prof.timeOfDay === 'number' && !isNaN(prof.timeOfDay)) {
      state.timeOfDay = ((prof.timeOfDay % 900) + 900) % 900
    }
    if (prof.playerPosition && !collidesWorldSolid(map, prof.playerPosition.x, prof.playerPosition.y, 10)) {
      state.px = prof.playerPosition.x
      state.py = prof.playerPosition.y
      state.chunkForceFill = true
    }
  }

  // ---- SOLID COLLISION & ANTI-STUCK HELPERS ----
  function moveWithSlide(x, y, dx, dy, r) {
    let nx = x + dx
    let ny = y
    let hit = false
    let hitNx = 0
    let hitNy = 0

    if (collidesWorldSolid(map, nx, ny, r)) {
      nx = x
      hit = true
      hitNx = dx > 0 ? -1 : dx < 0 ? 1 : 0
    }
    ny = y + dy
    if (collidesWorldSolid(map, nx, ny, r)) {
      ny = y
      hit = true
      hitNy = dy > 0 ? -1 : dy < 0 ? 1 : 0
    }

    // Strict anti-stuck safety pass: push cleanly out if overlapping any building/wall/island
    const resolved = resolveWorldCollision(map, nx, ny, r)
    if (resolved.hit) {
      hit = true
      if (resolved.nx !== 0 || resolved.ny !== 0) {
        hitNx = resolved.nx
        hitNy = resolved.ny
      }
    }
    return { x: resolved.x, y: resolved.y, hit: hit, nx: hitNx, ny: hitNy }
  }

  // Accurate 3-circle oriented vehicle-vs-building/wall push-out (prevents long bumpers clipping walls!)
  function resolveVehicleWorldCollision(v) {
    const r = Math.max(8, v.h * 0.48)
    const offset = Math.max(4, v.w * 0.5 - r)
    const ca = Math.cos(v.angle)
    const sa = Math.sin(v.angle)
    let hit = false
    let hitNx = 0
    let hitNy = 0

    for (let pass = 0; pass < 2; pass++) {
      // Check rear, center, and front circles along vehicle body
      const offsets = [0, offset, -offset]
      for (let k = 0; k < 3; k++) {
        const ox = ca * offsets[k]
        const oy = sa * offsets[k]
        const res = resolveWorldCollision(map, v.x + ox, v.y + oy, r)
        if (res.hit) {
          v.x = res.x - ox
          v.y = res.y - oy
          hit = true
          if (res.nx !== 0 || res.ny !== 0) {
            hitNx = res.nx
            hitNy = res.ny
          }
        }
      }
    }
    return { hit: hit, nx: hitNx, ny: hitNy }
  }

  // Breakable 2D Traffic Lights, Streetlamps & Trees on vehicle impact!
  // - Poles (TRAFFIC_LIGHT, LAMP): bend/topple easily at moderate impact speed (>= 32 px/s) and slow the car.
  // - Trees (TREE, PALM): stay 100% solid for slow cars & foot characters, but topple on hard vehicle impact!
  function handleVehicleBreakableProps(v) {
    const props = map.props
    if (!props || v.speed < 28) return
    const reach = Math.max(v.w, v.h) * 0.45 + 6

    for (let i = 0; i < props.length; i++) {
      const pr = props[i]
      if (pr.broken) continue
      const dx = pr.x - v.x
      const dy = pr.y - v.y
      const hitDist = pr.radius + reach
      if (dx * dx + dy * dy > hitDist * hitDist) continue

      if (pr.kind === 'TRAFFIC_LIGHT' || pr.kind === 'LAMP') {
        if (v.speed >= 32) {
          pr.broken = true
          pr.fallProgress = 0.02
          pr.fallAngle = Math.atan2(dy, dx)
          v.speed *= 0.82
          v.vx *= 0.82
          v.vy *= 0.82
          spawnParticleBurst(pr.x, pr.y, '#FDE047', 6, 85)
          if (v.id === state.playerCarId && cb.sound) cb.sound('hit')
        }
      } else if (pr.kind === 'TREE' || pr.kind === 'PALM') {
        const breakThreshold = (v.mass || 1) >= 1.5 ? 74 : 96
        if (v.speed >= breakThreshold) {
          pr.broken = true
          pr.fallProgress = 0.02
          pr.fallAngle = Math.atan2(dy, dx)
          const preSpd = v.speed
          v.speed *= 0.56
          v.vx *= 0.56
          v.vy *= 0.56
          if (preSpd > 155 && v.crashCooldown <= 0) {
            v.crashCooldown = 0.28
            const dmg = Math.min(v.maxHp * 0.06, ((preSpd - 135) * 0.06) / (v.ramPower || 1))
            v.hp = Math.max(0, v.hp - dmg)
            if (v.hp <= 0 && v.fireTimer <= 0) {
              v.fireTimer = VEHICLE_FIRE_DURATION
              if (v.id === state.playerCarId) showToast('ENGINE ON FIRE! 2x TAP BAIL!', '#EF4444')
            }
          }
          spawnParticleBurst(pr.x, pr.y, '#22C55E', 6, 78)
          spawnParticleBurst(pr.x, pr.y, '#92400E', 4, 60)
          if (v.id === state.playerCarId && cb.sound) cb.sound('hit')
        }
      }
    }
  }

  // Fast 2D SAT Oriented Bounding Box overlap test for solid vehicle-to-vehicle collisions
  function testVehicleObbOverlap(a, b) {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const maxReach = (a.w + b.w) * 0.5 + 10
    if (dx * dx + dy * dy > maxReach * maxReach) return null

    const ca = Math.cos(a.angle)
    const sa = Math.sin(a.angle)
    const cb2 = Math.cos(b.angle)
    const sb2 = Math.sin(b.angle)
    const margin = 1.4
    const ahw = a.w * 0.5 + margin
    const ahh = a.h * 0.5 + margin
    const bhw = b.w * 0.5 + margin
    const bhh = b.h * 0.5 + margin

    // 4 separating axes: a's forward/right, b's forward/right
    const axesX0 = ca, axesY0 = sa
    const axesX1 = -sa, axesY1 = ca
    const axesX2 = cb2, axesY2 = sb2
    const axesX3 = -sb2, axesY3 = cb2

    let minOverlap = 1e9
    let bestNx = 1
    let bestNy = 0

    for (let k = 0; k < 4; k++) {
      const ax = k === 0 ? axesX0 : k === 1 ? axesX1 : k === 2 ? axesX2 : axesX3
      const ay = k === 0 ? axesY0 : k === 1 ? axesY1 : k === 2 ? axesY2 : axesY3

      const projA =
        ahw * Math.abs(ca * ax + sa * ay) +
        ahh * Math.abs(-sa * ax + ca * ay)
      const projB =
        bhw * Math.abs(cb2 * ax + sb2 * ay) +
        bhh * Math.abs(-sb2 * ax + cb2 * ay)
      const centerDist = dx * ax + dy * ay
      const overlap = projA + projB - Math.abs(centerDist)
      if (overlap <= 0) return null
      if (overlap < minOverlap) {
        minOverlap = overlap
        const sign = centerDist < 0 ? -1 : 1
        bestNx = ax * sign
        bestNy = ay * sign
      }
    }
    return { nx: bestNx, ny: bestNy, depth: minOverlap }
  }

  // Strict Circle-vs-OBB MTV solid separation so on-foot player & peds NEVER pass through any car
  function resolveCircleVsVehicle(cx, cy, cr, v) {
    const dx = cx - v.x
    const dy = cy - v.y
    const maxR = v.w * 0.5 + cr + 8
    if (dx * dx + dy * dy > maxR * maxR) return null

    const c = Math.cos(v.angle)
    const s = Math.sin(v.angle)
    const lx = dx * c + dy * s
    const ly = -dx * s + dy * c
    const hw = v.w * 0.5 + 1.4
    const hh = v.h * 0.5 + 1.4

    const clx = clamp(lx, -hw, hw)
    const cly = clamp(ly, -hh, hh)
    const ddx = lx - clx
    const ddy = ly - cly
    const d2 = ddx * ddx + ddy * ddy
    if (d2 >= cr * cr) return null

    let pushLx = 0
    let pushLy = 0
    let nLx = 0
    let nLy = 0
    if (d2 > 0.0001) {
      const d = Math.sqrt(d2)
      nLx = ddx / d
      nLy = ddy / d
      const pen = cr - d + 0.6
      pushLx = nLx * pen
      pushLy = nLy * pen
    } else {
      const penX = hw - Math.abs(lx)
      const penY = hh - Math.abs(ly)
      if (penX < penY) {
        nLx = lx >= 0 ? 1 : -1
        pushLx = nLx * (penX + cr + 0.8)
      } else {
        nLy = ly >= 0 ? 1 : -1
        pushLy = nLy * (penY + cr + 0.8)
      }
    }

    const wx = pushLx * c - pushLy * s
    const wy = pushLx * s + pushLy * c
    const wnx = nLx * c - nLy * s
    const wny = nLx * s + nLy * c
    return { x: cx + wx, y: cy + wy, nx: wnx, ny: wny }
  }

  // Test if a point is strictly outside buildings AND all active vehicle OBBs (for safe car exit / ejection)
  function isSpotClearOfWorldAndCars(x, y, r, ignoreCarId) {
    if (collidesWorldSolid(map, x, y, r)) return false
    const cars = pools.vehicles.items
    for (let i = 0; i < cars.length; i++) {
      const v = cars[i]
      if (!v.active || v.id === ignoreCarId) continue
      if (resolveCircleVsVehicle(x, y, r, v)) return false
    }
    return true
  }

  // Emit authentic dual rear-wheel tire skid marks during hard turns or drifts
  function emitDualSkidMarks(car, alpha) {
    if (cb.lowFx) return
    const ca = Math.cos(car.angle)
    const sa = Math.sin(car.angle)
    const rx = -sa * (car.h * 0.36)
    const ry = ca * (car.h * 0.36)
    const bx1 = car.x - ca * (car.w * 0.34)
    const by1 = car.y - sa * (car.w * 0.34)
    const bx2 = car.x - ca * (car.w * 0.48)
    const by2 = car.y - sa * (car.w * 0.48)

    state.skids.push({ x1: bx1 + rx, y1: by1 + ry, x2: bx2 + rx, y2: by2 + ry, alpha: alpha })
    state.skids.push({ x1: bx1 - rx, y1: by1 - ry, x2: bx2 - rx, y2: by2 - ry, alpha: alpha })
    while (state.skids.length > 64) state.skids.shift()
  }

  // Smooth steering/turn lean frame updater (-2..+2) for authentic GTA 1 banking sprites
  function updateVehicleLeanState(v, angleDelta, step) {
    const rawSteer = step > 0.001 ? clamp((angleDelta / step) * 0.28, -1, 1) : 0
    v.steerInput = v.steerInput * 0.62 + rawSteer * 0.38
    const speedFactor = clamp(v.speed / 120, 0.25, 1.15)
    const leanScore = v.steerInput * speedFactor + (v.driftAmount > 0.2 ? (v.steerInput > 0 ? 0.35 : -0.35) : 0)
    if (leanScore > 0.68) v.tiltFrame = 2
    else if (leanScore > 0.22) v.tiltFrame = 1
    else if (leanScore < -0.68) v.tiltFrame = -2
    else if (leanScore < -0.22) v.tiltFrame = -1
    else v.tiltFrame = 0
  }

  function alertNearbyPeds(originX, originY, radius) {
    const peds = pools.peds.items
    const r2 = radius * radius
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i]
      if (!p.active || p.downTimer > 0 || p.role !== 'CIV') continue
      if (distSq(p.x, p.y, originX, originY) < r2) {
        p.panicTimer = 4.5 + Math.random() * 2.0
        p.panicFromX = originX
        p.panicFromY = originY
        p.fightTargetId = 0
      }
    }
  }

  // Eject player cleanly out of car on high-speed crash with brief stun/knockback
  function ejectPlayerFromCar(car, throwDirX, throwDirY, impactSpeed) {
    if (!car || state.playerCarId !== car.id) return
    state.playerCarId = null
    car.occupied = false
    car.speed *= 0.25
    car.vx *= 0.25
    car.vy *= 0.25

    const mag = hypot2(throwDirX, throwDirY) || 1
    const nx = throwDirX / mag
    const ny = throwDirY / mag

    // Try forward-side ejection first, then fallback directions to stay strictly outside buildings & cars
    const candidates = [
      { x: car.x + nx * 30, y: car.y + ny * 30 },
      { x: car.x - ny * 30, y: car.y + nx * 30 },
      { x: car.x + ny * 30, y: car.y - nx * 30 },
      { x: car.x - nx * 30, y: car.y - ny * 30 }
    ]
    let ex = car.x + nx * 30
    let ey = car.y + ny * 30
    for (let i = 0; i < candidates.length; i++) {
      if (isSpotClearOfWorldAndCars(candidates[i].x, candidates[i].y, 10, -1)) {
        ex = candidates[i].x
        ey = candidates[i].y
        break
      }
    }
    const safe = resolveWorldCollision(map, ex, ey, 10)
    state.px = safe.x
    state.py = safe.y
    state.playerStunTimer = 0.72
    state.pKnockVx = nx * 135
    state.pKnockVy = ny * 135

    const dmg = clamp(Math.round((impactSpeed - 190) * 0.14), 12, 24)
    hurtPlayer(dmg)
    spawnParticleBurst(car.x, car.y, '#F97316', 7, 110)
    spawnParticleBurst(state.px, state.py, '#E2E8F0', 5, 75)
    alertNearbyPeds(car.x, car.y, 210)
    if (state.mode === 'PLAYING') {
      showToast('EJECTED! HARD CRASH', '#FB7185')
    }
    notifyUi()
  }

  // ---- POOLED ENTITY SPAWNERS ----
  function spawnVehicleAt(kind, x, y, angle, occupied, isRoadblock, missionTag) {
    const v = pools.vehicles.acquire()
    if (!v) return null
    const spec = VEHICLE_CLASSES[kind] || VEHICLE_CLASSES.SEDAN
    const safe = resolveWorldCollision(map, x, y, 15)
    v.id = state.nextId++
    v.kind = spec.kind
    v.name = spec.name
    v.x = safe.x
    v.y = safe.y
    v.vx = 0
    v.vy = 0
    v.angle = angle
    v.speed = occupied ? (spec.cruiseSpeed || spec.maxSpeed * 0.56) : 0
    v.maxSpeed = spec.maxSpeed
    v.cruiseSpeed = spec.cruiseSpeed || spec.maxSpeed * 0.56
    v.accel = spec.accel
    v.turnRate = spec.turnRate
    v.drift = spec.drift
    v.w = spec.w
    v.h = spec.h
    v.color = spec.colors[Math.floor(Math.random() * spec.colors.length)]
    v.hp = spec.hp
    v.maxHp = spec.hp
    v.mass = spec.mass || 1.0
    v.ramPower = spec.ramPower
    v.isPolice = !!spec.isPolice
    v.isAmbulance = !!spec.isAmbulance
    v.isRoadblock = !!isRoadblock
    v.isMissionTarget = !!missionTag
    v.missionTag = missionTag || ''
    v.occupied = !!occupied
    v.aiDir = Math.round(((angle / (Math.PI / 2)) % 4 + 4) % 4)
    v.aiTimer = 1.2 + Math.random() * 1.8
    v.stuckTimer = 0
    v.waitTimer = 0
    v.swerveDir = 0
    v.swerveTimer = 0
    v.searchAngle = Math.random() * 6.28
    v.smokeTimer = 0
    v.waitingAtLight = false
    v.stoppedForRedLight = false
    v.deadlockBlockerId = 0
    v.reverseTimer = 0
    v.reverseSteer = (v.id & 1) ? 1 : -1
    v.brakeLight = false
    v.steerInput = 0
    v.tiltFrame = 0
    v.driftAmount = 0
    v.crashCooldown = 0
    v.sirenPhase = Math.random() * 6.28
    v.fireTimer = 0
    v.copSpawned = false
    v.targetPedId = 0
    v.medSpawned = false
    v.departTimer = 0
    return v
  }

  // Local road spawn inside the active bubble ring (picks roads crossing the ring, not the whole map)
  function pickRoadSpawn(minDist, maxDist) {
    const gMin = map.ringMinIdx
    const gMax = map.ringMaxIdx
    for (let attempt = 0; attempt < 24; attempt++) {
      const horiz = Math.random() < 0.5
      const lane = Math.random() < 0.5 ? 0 : 1
      let x = 0
      let y = 0
      let angle = 0
      // Road grid lines whose centre lies within maxDist of the player on the cross axis
      const near = horiz ? state.py : state.px
      const lo = clamp(Math.floor((near - maxDist) / CELL_SIZE), gMin, gMax)
      const hi = clamp(Math.ceil((near + maxDist) / CELL_SIZE), gMin, gMax)
      const g = lo + Math.floor(Math.random() * (hi - lo + 1))
      const rw = getRoadWidthAt(g)
      const laneOff = rw >= BOULEVARD_W ? 26 : 16
      const rc = getRoadCenterAt(g)
      const along = (horiz ? state.px : state.py) + (Math.random() * 2 - 1) * maxDist
      const alongC = clamp(along, map.roadMin + 40, map.roadMax - 40)
      if (horiz) {
        // Right-hand lanes: lane=0 -> Westbound (top), lane=1 -> Eastbound (bottom)
        y = rc + (lane === 0 ? -laneOff : laneOff)
        x = alongC
        angle = lane === 0 ? Math.PI : 0
      } else {
        // Right-hand lanes: lane=0 -> Southbound (left), lane=1 -> Northbound (right)
        x = rc + (lane === 0 ? -laneOff : laneOff)
        y = alongC
        angle = lane === 0 ? Math.PI / 2 : -Math.PI / 2
      }
      const d = hypot2(x - state.px, y - state.py)
      if (d < minDist || d > maxDist) continue
      if (collidesWorldSolid(map, x, y, 16)) continue

      // Avoid stacking onto another active car
      let clear = true
      const arr = pools.vehicles.items
      for (let i = 0; i < arr.length; i++) {
        if (arr[i].active && distSq(x, y, arr[i].x, arr[i].y) < 68 * 68) {
          clear = false
          break
        }
      }
      if (clear) return { x: x, y: y, angle: angle }
    }
    return null
  }

  function spawnCivilianTraffic(offScreenOnly) {
    const pt = pickRoadSpawn(offScreenOnly ? SPAWN_MIN_R : 90, SPAWN_MAX_R)
    if (!pt) return
    const roll = Math.random()
    const kind =
      roll < 0.18 ? 'COMPACT' :
      roll < 0.39 ? 'SEDAN' :
      roll < 0.56 ? 'TAXI' :
      roll < 0.72 ? 'MUSCLE' :
      roll < 0.84 ? 'PICKUP' :
      roll < 0.94 ? 'SUPERCAR' : 'ARMORED'
    spawnVehicleAt(kind, pt.x, pt.y, pt.angle, Math.random() < 0.8, false, '')
  }

  // FAIR POLICE SPAWN: Strictly >= 420px off-screen OR emerging from Police Station,
  // heading toward the last known crime scene rather than omnisciently knowing player position!
  function spawnPoliceUnitFair() {
    const kind = state.wantedStars >= 4 || (state.wantedStars === 3 && Math.random() < 0.45) ? 'SWAT' : 'POLICE'
    const goalX = state.hasLastKnownPos ? state.lastKnownX : state.px
    const goalY = state.hasLastKnownPos ? state.lastKnownY : state.py
    const precinctD = hypot2(map.precinct.spawnX - state.px, map.precinct.spawnY - state.py)

    // Dispatch from the Police Station only if it lies inside the active bubble but off-screen
    if (precinctD >= MIN_POLICE_SPAWN_DIST && precinctD <= BUBBLE_R && Math.random() < 0.45) {
      spawnVehicleAt(kind, map.precinct.spawnX, map.precinct.spawnY, Math.PI / 2, true, false, '')
      return
    }

    // Otherwise spawn on an off-screen road in the bubble ring (NEVER on screen!)
    const pt = pickRoadSpawn(MIN_POLICE_SPAWN_DIST, SPAWN_MAX_R)
    if (!pt) return
    spawnVehicleAt(kind, pt.x, pt.y, Math.atan2(goalY - pt.y, goalX - pt.x), true, false, '')
  }

  // Fair Roadblock: Placed >= 450px ahead along a road, never popping in on-screen
  function spawnRoadblockFair() {
    const dirX = Math.cos(state.pAngle)
    const dirY = Math.sin(state.pAngle)
    const originX = state.hasLastKnownPos ? state.lastKnownX : state.px
    const originY = state.hasLastKnownPos ? state.lastKnownY : state.py
    const targetX = clamp(originX + dirX * 290, map.roadMin + 80, map.roadMax - 80)
    const targetY = clamp(originY + dirY * 290, map.roadMin + 80, map.roadMax - 80)
    const gx = clamp(Math.round((targetX - STREET_W * 0.5) / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
    const gy = clamp(Math.round((targetY - STREET_W * 0.5) / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
    const sx = getRoadCenterAt(gx)
    const sy = getRoadCenterAt(gy)

    const rbD = hypot2(sx - state.px, sy - state.py)
    if (rbD < MIN_POLICE_SPAWN_DIST || rbD > BUBBLE_R) return
    if (collidesWorldSolid(map, sx, sy, 28)) return

    const kind = state.wantedStars >= 4 ? 'SWAT' : 'POLICE'
    if (Math.abs(dirX) > Math.abs(dirY)) {
      spawnVehicleAt(kind, sx, sy - 24, Math.PI / 2 + 0.18, false, true, '')
      spawnVehicleAt(kind, sx, sy + 24, Math.PI / 2 - 0.18, false, true, '')
      spawnPed('COP', sx + 24, sy - 18, false, '')
      spawnPed('COP', sx + 24, sy + 18, false, '')
    } else {
      spawnVehicleAt(kind, sx - 24, sy, 0.18, false, true, '')
      spawnVehicleAt(kind, sx + 24, sy, -0.18, false, true, '')
      spawnPed('COP', sx - 18, sy + 24, false, '')
      spawnPed('COP', sx + 18, sy + 24, false, '')
    }
    showToast('ROADBLOCK AHEAD', '#60A5FA')
  }

  // Controlled EMS Ambulance Dispatch: strict island-wide cap (MAX 2 active) + clean dispatch queue!
  function enqueueAmbulanceCall(pedId) {
    if (!pedId) return
    for (let i = 0; i < state.ambulanceQueue.length; i++) {
      if (state.ambulanceQueue[i] === pedId) return
    }
    if (state.ambulanceQueue.length >= 8) {
      state.ambulanceQueue.shift()
    }
    state.ambulanceQueue.push(pedId)
  }

  function dispatchAmbulanceForPed(targetPed) {
    if (!targetPed || !targetPed.active || targetPed.downTimer <= 0) return null
    if (targetPed.role === 'PARAMEDIC' || targetPed.role === 'BOSS') return null

    // 1. Prefer assigning an already-active idle ambulance (including hospital standby) before spawning a new one
    const cars = pools.vehicles.items
    let idleAmb = null
    let bestDist = 1e9
    let totalAmbs = 0
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i]
      if (!c.active || !c.isAmbulance) continue
      totalAmbs++
      if (c.id !== state.playerCarId && c.targetPedId === 0 && !c.medSpawned && c.hp > c.maxHp * 0.35) {
        const dd = hypot2(c.x - targetPed.x, c.y - targetPed.y)
        if (dd < bestDist) {
          bestDist = dd
          idleAmb = c
        }
      }
    }

    if (idleAmb) {
      idleAmb.occupied = true
      idleAmb.targetPedId = targetPed.id
      idleAmb.medSpawned = false
      idleAmb.departTimer = 0
      idleAmb.stuckTimer = 0
      if (hypot2(targetPed.x - state.px, targetPed.y - state.py) < 280) {
        showToast('AMBULANCE DISPATCHED', '#F87171')
      }
      return idleAmb
    }

    // 2. Enforce strict cap: NEVER exceed MAX_ACTIVE_AMBULANCES (2) on the entire island!
    if (totalAmbs >= MAX_ACTIVE_AMBULANCES) {
      enqueueAmbulanceCall(targetPed.id)
      return null
    }

    let sx = map.hospital.spawnX
    let sy = map.hospital.spawnY
    const hospDist = hypot2(sx - targetPed.x, sy - targetPed.y)
    const hospPlayerDist = hypot2(sx - state.px, sy - state.py)
    // Ambulances spawn in the off-screen bubble ring unless the hospital itself is inside the bubble
    if (hospPlayerDist < SPAWN_MIN_R || hospPlayerDist > BUBBLE_R) {
      const pt = pickRoadSpawn(SPAWN_MIN_R, SPAWN_MAX_R)
      if (!pt) {
        enqueueAmbulanceCall(targetPed.id)
        return null
      }
      sx = pt.x
      sy = pt.y
    }
    const ang = Math.atan2(targetPed.y - sy, targetPed.x - sx)
    const amb = spawnVehicleAt('AMBULANCE', sx, sy, ang, true, false, '')
    if (amb) {
      amb.targetPedId = targetPed.id
      amb.medSpawned = false
      amb.departTimer = 0
      amb.speed = Math.min(amb.speed, 85)
      if (hypot2(targetPed.x - state.px, targetPed.y - state.py) < 280) {
        showToast('AMBULANCE DISPATCHED', '#F87171')
      }
    }
    return amb
  }

  function maybeDispatchAmbulance(targetPed) {
    if (!targetPed || !targetPed.active || targetPed.ambulanceCalled) return null
    if (targetPed.role === 'PARAMEDIC' || targetPed.role === 'BOSS') return null
    targetPed.ambulanceCalled = true
    return dispatchAmbulanceForPed(targetPed)
  }

  function processAmbulanceQueue() {
    while (state.ambulanceQueue.length > 0) {
      const nextId = state.ambulanceQueue[0]
      const targetPed = findPedById(nextId)
      if (!targetPed || !targetPed.active || targetPed.downTimer <= 0) {
        state.ambulanceQueue.shift()
        continue
      }
      // Check if an ambulance slot is free or idle
      const cars = pools.vehicles.items
      let totalAmbs = 0
      let hasIdle = false
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i]
        if (!c.active || !c.isAmbulance) continue
        totalAmbs++
        if (c.id !== state.playerCarId && c.targetPedId === 0 && !c.medSpawned && c.hp > c.maxHp * 0.35) {
          hasIdle = true
        }
      }
      if (!hasIdle && totalAmbs >= MAX_ACTIVE_AMBULANCES) return
      state.ambulanceQueue.shift()
      dispatchAmbulanceForPed(targetPed)
    }
  }

  function provokeNpc(p) {
    if (!p || !p.active || p.downTimer > 0 || p.role === 'PARAMEDIC') return
    if (p.concealedWeapon && !p.weaponId) {
      p.weaponId = p.concealedWeapon
      p.meleeOnly = p.weaponId === 'BAT'
      p.fightTargetId = -1
      p.panicTimer = 0
      if (hypot2(p.x - state.px, p.y - state.py) < 240) {
        showToast('NPC DREW ' + (p.weaponId === 'BAT' ? 'BAT!' : '9MM!'), '#FB7185')
      }
    } else if (p.weaponId || p.role === 'GANG') {
      p.fightTargetId = -1
      p.panicTimer = 0
    }
  }

  function spawnPed(role, x, y, meleeOnly, missionTag) {
    const p = pools.peds.acquire()
    if (!p) return null
    const civColors = ['#E2E8F0', '#F59E0B', '#10B981', '#EC4899', '#38BDF8', '#FB7185']
    const gangColors = ['#B45309', '#9333EA', '#0F766E', '#BE123C']
    const safe = resolveWorldCollision(map, x, y, 8)
    p.id = state.nextId++
    p.x = safe.x
    p.y = safe.y
    p.vx = 0
    p.vy = 0
    p.angle = Math.atan2(state.py - safe.y, state.px - safe.x)
    p.role = role
    p.meleeOnly = !!meleeOnly
    p.missionTag = missionTag || ''
    p.aiTimer = 0.6 + Math.random() * 1.8
    p.shootCooldown = 0.75 + Math.random() * 0.55
    p.panicTimer = 0
    p.panicFromX = safe.x
    p.panicFromY = safe.y
    p.dodgeTimer = 0
    p.dodgeVx = 0
    p.dodgeVy = 0
    p.fightTargetId = 0
    p.brawlCooldown = 0
    p.walkPhase = Math.random() * 6.28
    p.moveSpeed = 0
    p.animState = 'IDLE'
    p.meleeTimer = 0
    p.recoilTimer = 0
    p.downTimer = 0
    p.downCause = ''
    p.knockdownTimer = 0
    p.shoveCooldown = 0
    p.reviveTimer = 0
    p.reviveTargetId = 0
    p.ambulanceId = 0
    p.ambulanceCalled = false
    p.weaponId = ''
    p.concealedWeapon = ''

    if (role === 'COP') {
      p.speed = 66 + state.wantedStars * 4
      p.hp = 55 + state.wantedStars * 5
      p.maxHp = p.hp
      p.color = '#1D4ED8'
      p.hairColor = '#0F172A'
      p.weaponId = state.wantedStars >= 4 ? 'SHOTGUN' : state.wantedStars >= 3 ? 'SMG' : 'PISTOL'
    } else if (role === 'PARAMEDIC') {
      p.speed = 76
      p.hp = 50
      p.maxHp = 50
      p.color = '#F8FAFC'
      p.hairColor = '#0F172A'
      p.meleeOnly = true
      p.weaponId = ''
    } else if (role === 'ENEMY') {
      p.speed = meleeOnly ? 76 : 68
      p.hp = meleeOnly ? 55 : 65
      p.maxHp = p.hp
      p.color = '#DC2626'
      p.hairColor = '#1E293B'
      p.weaponId = meleeOnly ? 'BAT' : (Math.random() < 0.45 ? 'SMG' : 'PISTOL')
    } else if (role === 'BOSS') {
      p.speed = 78
      p.hp = 210
      p.maxHp = 210
      p.color = '#7C3AED'
      p.hairColor = '#FACC15'
      p.weaponId = 'RIFLE'
    } else if (role === 'GANG') {
      const armedGun = Math.random() < 0.38
      p.meleeOnly = !armedGun
      p.speed = 54 + Math.random() * 12
      p.hp = 48
      p.maxHp = 48
      p.color = gangColors[Math.floor(Math.random() * gangColors.length)]
      p.hairColor = '#0F172A'
      p.concealedWeapon = armedGun ? 'PISTOL' : 'BAT'
      p.weaponId = Math.random() < 0.5 ? p.concealedWeapon : ''
    } else {
      p.speed = 32 + Math.random() * 14
      p.hp = 35
      p.maxHp = 35
      p.color = civColors[Math.floor(Math.random() * civColors.length)]
      p.hairColor = '#1E293B'
      p.weaponId = ''
      // ~32% of street civilians carry a concealed Baseball Bat or 9mm Pistol drawn when provoked!
      if (Math.random() < 0.32) {
        p.concealedWeapon = Math.random() < 0.6 ? 'BAT' : 'PISTOL'
      }
    }
    return p
  }

  function spawnCivilianPed(offScreenOnly) {
    // Local cells only: the 3x3 city blocks around the player (active bubble)
    const cgx = Math.floor(state.px / CELL_SIZE)
    const cgy = Math.floor(state.py / CELL_SIZE)
    for (let a = 0; a < 18; a++) {
      const gx = clamp(cgx - 1 + Math.floor(Math.random() * 3), map.ringMinIdx, map.ringMaxIdx - 1)
      const gy = clamp(cgy - 1 + Math.floor(Math.random() * 3), map.ringMinIdx, map.ringMaxIdx - 1)
      // Never spawn peds inside water channel cells
      if (gy === 7 || (gx === 7 && gy < 7)) continue
      const rwX = getRoadWidthAt(gx)
      const rwY = getRoadWidthAt(gy)
      const curbOff = 16
      const swLeft = gx * CELL_SIZE + rwX + curbOff
      const swRight = (gx + 1) * CELL_SIZE - curbOff
      const swTop = gy * CELL_SIZE + rwY + curbOff
      const swBot = (gy + 1) * CELL_SIZE - curbOff
      const side = Math.floor(Math.random() * 4)
      let x = swLeft
      let y = swTop
      let walkDir = 0
      if (side === 0) {
        // North sidewalk strip: walk East or West
        x = swLeft + Math.random() * (swRight - swLeft)
        y = swTop
        walkDir = Math.random() < 0.5 ? 0 : 2
      } else if (side === 1) {
        // South sidewalk strip: walk East or West
        x = swLeft + Math.random() * (swRight - swLeft)
        y = swBot
        walkDir = Math.random() < 0.5 ? 0 : 2
      } else if (side === 2) {
        // West sidewalk strip: walk South or North
        x = swLeft
        y = swTop + Math.random() * (swBot - swTop)
        walkDir = Math.random() < 0.5 ? 1 : 3
      } else {
        // East sidewalk strip: walk South or North
        x = swRight
        y = swTop + Math.random() * (swBot - swTop)
        walkDir = Math.random() < 0.5 ? 1 : 3
      }

      const d = hypot2(x - state.px, y - state.py)
      if (offScreenOnly && (d < SPAWN_MIN_R || d > SPAWN_MAX_R)) continue
      if (!offScreenOnly && (d < 70 || d > SPAWN_MAX_R)) continue
      if (collidesWorldSolid(map, x, y, 8)) continue
      const role = Math.random() < 0.24 ? 'GANG' : 'CIV'
      const ped = spawnPed(role, x, y, role === 'CIV', '')
      if (ped) {
        ped.walkDir = walkDir
        ped.angle = walkDir * (Math.PI / 2)
      }
      return
    }
  }

  function spawnPickup(kind, x, y, value, missionTag, weaponId, ammoAmount) {
    const pk = pools.pickups.acquire()
    if (!pk) return null
    const safe = resolveWorldCollision(map, x, y, 8)
    pk.x = safe.x
    pk.y = safe.y
    pk.kind = kind
    pk.value = value || 0
    pk.weaponId = weaponId || ''
    pk.ammoAmount = ammoAmount || 0
    pk.life = missionTag ? 9999 : 34
    pk.missionTag = missionTag || ''
    return pk
  }

  function spawnParticleBurst(x, y, color, count, speed) {
    if (cb.lowFx) return // native watch renderer draws no particles: skip the simulation cost entirely
    for (let i = 0; i < count; i++) {
      const pt = pools.particles.acquire()
      if (!pt) break
      const a = Math.random() * Math.PI * 2
      const sp = speed * (0.4 + Math.random() * 0.8)
      pt.x = x
      pt.y = y
      pt.vx = Math.cos(a) * sp
      pt.vy = Math.sin(a) * sp
      pt.size = 2.4 + Math.random() * 2.6
      pt.color = color
      pt.life = 0.25 + Math.random() * 0.25
      pt.maxLife = pt.life
    }
  }

  function explodeVehicle(v) {
    if (!v.active) return
    const vx = v.x
    const vy = v.y
    const wasPolice = v.isPolice
    const mTag = v.missionTag
    v.active = false

    const ex = pools.explosions.acquire()
    if (ex) {
      ex.x = vx
      ex.y = vy
      ex.radius = 12
      ex.maxRadius = 76
      ex.life = 0.48
      ex.maxLife = 0.48
    }
    spawnParticleBurst(vx, vy, '#F97316', 10, 140)
    spawnParticleBurst(vx, vy, '#FEF08A', 6, 95)
    alertNearbyPeds(vx, vy, 280)
    if (cb.sound) cb.sound('explosion')

    if (state.playerCarId === v.id) {
      // Fatal explosion when seated inside an exploding car -> immediate WASTED!
      state.playerCarId = null
      state.pHealth = 0
      state.pArmor = 0
      state.damageFlash = 0.5
      triggerGameOver('WASTED')
    } else if (hypot2(state.px - vx, state.py - vy) < 80) {
      hurtPlayer(38)
    }

    const peds = pools.peds.items
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i]
      if (p.active && hypot2(p.x - vx, p.y - vy) < 82) {
        killPed(p, false, 'FATAL')
      }
    }

    if (mTag === 'DESTROY_TARGET' && state.activeMission && state.activeMission.def.type === 'DESTROY_VEHICLES') {
      state.activeMission.progress++
      showToast('CAR DESTROYED ' + state.activeMission.progress + '/' + state.activeMission.goal, '#FACC15')
      if (state.activeMission.progress >= state.activeMission.goal) {
        completeActiveMission()
      }
    }

    state.pCash += wasPolice ? 45 : 20
    commitCrime(wasPolice ? 60 : 40, wasPolice ? 2 : 1, { loud: true, forceAlert: wasPolice })
  }

  function killPed(p, byPlayer, cause) {
    if (!p.active || p.downTimer > 0) return
    const killedByPlayer = byPlayer !== false
    const downCause = cause === 'KNOCKED_OUT' ? 'KNOCKED_OUT' : 'FATAL'

    p.hp = 0
    p.downCause = downCause
    p.downTimer = downCause === 'KNOCKED_OUT' ? 24.0 : 14.0
    p.knockdownTimer = 0
    p.animState = 'DOWN'
    p.fightTargetId = 0
    p.meleeTimer = 0
    p.recoilTimer = 0
    p.moveSpeed = 0
    p.ambulanceCalled = false
    spawnParticleBurst(p.x, p.y, downCause === 'KNOCKED_OUT' ? '#FACC15' : '#DC2626', 6, 65)
    alertNearbyPeds(p.x, p.y, 180)

    // Mission-first economy: modest street cash drops ($6-$24) so story missions ($450-$6000) pay far more!
    let cashDrop = 6 + Math.floor(Math.random() * 9) // Regular CIV: $6-$14
    if (p.role === 'BOSS') cashDrop = 160
    else if (p.role === 'ENEMY') cashDrop = 20 + Math.floor(Math.random() * 13)
    else if (p.role === 'COP') cashDrop = 16 + Math.floor(Math.random() * 9)
    else if (p.role === 'GANG') cashDrop = 12 + Math.floor(Math.random() * 9)
    else if (p.role === 'PARAMEDIC') cashDrop = 8
    spawnPickup('CASH', p.x, p.y, cashDrop, '')

    // Drop collectible weapon pickup if NPC carried an active or revealed weapon
    const dropWeapon = p.weaponId || p.concealedWeapon
    if (dropWeapon && WEAPONS[dropWeapon]) {
      const wSpec = WEAPONS[dropWeapon]
      const ammoDrop = wSpec.ammoKey ? Math.max(8, Math.round(wSpec.ammoPack * 0.45)) : 0
      spawnPickup('WEAPON', p.x + 11, p.y - 8, 0, '', dropWeapon, ammoDrop)
    }

    // Dispatch an EMS Ambulance to respond to the downed NPC (Paramedics revive KNOCKED_OUT, cannot revive FATAL)
    maybeDispatchAmbulance(p)

    if (killedByPlayer) {
      if (p.role === 'COP') {
        commitCrime(55, 2, { loud: true, forceAlert: true })
      } else if (p.role === 'CIV' || p.role === 'PARAMEDIC') {
        commitCrime(downCause === 'FATAL' ? 32 : 20, 1, { loud: false })
      } else if (p.role === 'GANG') {
        commitCrime(14, 1, { loud: false })
      }
    }

    if (p.role === 'ENEMY' || p.role === 'BOSS') {
      if (state.activeMission) {
        const mType = state.activeMission.def.type
        if (mType === 'KILL_ENEMIES' && p.missionTag === 'MISSION_ENEMY') {
          state.activeMission.progress++
          showToast('TARGET ' + state.activeMission.progress + '/' + state.activeMission.goal, '#FACC15')
          if (state.activeMission.progress >= state.activeMission.goal) {
            completeActiveMission()
          }
        } else if (mType === 'BOSS_FIGHT' && p.role === 'BOSS') {
          completeActiveMission()
        }
      }
    }
  }

  // ---- FAIR POLICE AWARENESS: WITNESSES, HEARING & LINE-OF-SIGHT (NO OMNISCIENT TRACKING) ----
  function canPoliceOrWitnessDetectCrime(originX, originY, isLoud) {
    // 1. Precinct proximity (committing chaos right outside the Police Station!)
    const pd = hypot2(originX - map.precinct.x, originY - map.precinct.y)
    if (pd <= (isLoud ? 340 : 240)) return true

    // 2. Active Police Cruisers within sight (LOS) or hearing range (if loud)
    const cars = pools.vehicles.items
    for (let i = 0; i < cars.length; i++) {
      const v = cars[i]
      if (!v.active || !v.isPolice) continue
      const d = hypot2(v.x - originX, v.y - originY)
      if (isLoud && d <= 360) return true
      if (d <= POLICE_SIGHT_RADIUS && hasLineOfSight(map, v.x, v.y, originX, originY)) return true
    }

    // 3. Active Police Officers or Civilian Witnesses within sight/hearing range
    const peds = pools.peds.items
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i]
      if (!p.active || p.frozen || p.downTimer > 0) continue
      const d = hypot2(p.x - originX, p.y - originY)
      if (p.role === 'COP') {
        if (isLoud && d <= 350) return true
        if (d <= 290 && hasLineOfSight(map, p.x, p.y, originX, originY)) return true
      } else if (p.role === 'CIV') {
        if (d <= (isLoud ? 255 : 210) && hasLineOfSight(map, p.x, p.y, originX, originY)) return true
      }
    }

    return false
  }

  function alertNearbyPoliceSound(originX, originY, radius) {
    let heard = false
    const cars = pools.vehicles.items
    for (let i = 0; i < cars.length; i++) {
      const v = cars[i]
      if (v.active && v.isPolice && hypot2(v.x - originX, v.y - originY) <= radius) {
        heard = true
        break
      }
    }
    if (!heard) {
      const peds = pools.peds.items
      for (let i = 0; i < peds.length; i++) {
        const p = peds[i]
        if (p.active && p.downTimer <= 0 && p.role === 'COP' && hypot2(p.x - originX, p.y - originY) <= radius) {
          heard = true
          break
        }
      }
    }
    if (heard) {
      state.lastKnownX = originX
      state.lastKnownY = originY
      state.hasLastKnownPos = true
      state.copSeenThisFrame = true
      state.escapeTimer = 0
    }
    return heard
  }

  // ---- FAIR CRIME & WANTED ESCALATION ----
  function commitCrime(heatGain, minStar, opts) {
    const o = opts || {}
    const forceAlert = !!o.forceAlert
    const isLoud = !!o.loud

    // Fair detection check: an unwitnessed crime with no police/witnesses nearby does NOT magically alert cops!
    if (!forceAlert && !state.copSeenThisFrame) {
      if (!canPoliceOrWitnessDetectCrime(state.px, state.py, isLoud)) {
        return false
      }
    }

    state.lastKnownX = state.px
    state.lastKnownY = state.py
    state.hasLastKnownPos = true
    state.heatScore += heatGain
    state.escapeTimer = 0
    state.crimeCooldown = 2.5

    const starByHeat =
      state.heatScore >= 360 ? 5 :
      state.heatScore >= 240 ? 4 :
      state.heatScore >= 140 ? 3 :
      state.heatScore >= 65 ? 2 : 1

    const prev = state.wantedStars
    state.wantedStars = clamp(Math.max(state.wantedStars, minStar, starByHeat), 0, 5)
    if (state.wantedStars > prev) {
      showToast('WANTED ' + repeatStars(state.wantedStars), '#FACC15')
    }
    return true
  }

  function hurtPlayer(amount) {
    if (state.mode !== 'PLAYING') return
    state.damageFlash = 0.22
    if (cb.sound) cb.sound('hit')
    if (state.pArmor > 0) {
      const absorb = Math.min(state.pArmor, amount * 0.72)
      state.pArmor = Math.max(0, state.pArmor - absorb)
      amount -= absorb
    }
    state.pHealth = Math.max(0, state.pHealth - amount)
    if (state.pHealth <= 0) {
      triggerGameOver('WASTED')
    }
  }

  function triggerGameOver(reason) {
    state.mode = 'GAME_OVER'
    state.endReason = reason
    state.joyX = 0
    state.joyY = 0
    state.pointerActive = false
    if (state.activeMission) {
      clearMissionEntities()
      state.activeMission = null
    }
    if (cb.sound) cb.sound(reason === 'BUSTED' ? 'busted' : 'wasted')
    notifyUi()
  }

  // ---- SMART AIM ASSIST (35-DEGREE FRONTAL CONE) ----
  function findAimAssistTarget(maxRange) {
    let best = null
    let bestScore = 1e9
    const peds = pools.peds.items
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i]
      if (!p.active || p.frozen || p.downTimer > 0) continue
      const dx = p.x - state.px
      const dy = p.y - state.py
      const d = hypot2(dx, dy)
      if (d > maxRange || d < 4) continue
      const ang = Math.atan2(dy, dx)
      const diff = Math.abs(normalizeAngle(ang - state.pAngle))
      if (diff > AIM_ASSIST_CONE_RAD) continue

      // Prioritize mission enemies/bosses and active cops over random civilians
      const rolePriority = p.role === 'BOSS' ? 0.35 : p.role === 'ENEMY' ? 0.45 : p.role === 'COP' ? 0.55 : 1.15
      const score = (d + diff * 120) * rolePriority
      if (score < bestScore) {
        bestScore = score
        best = { x: p.x, y: p.y, angle: ang }
      }
    }
    return best
  }

  // ---- WEAPON ATTACK / MELEE / DRIVE-BY ----
  function performAttack() {
    if (state.pFireCooldown > 0) return

    const inCar = state.playerCarId !== null
    let w = WEAPONS[state.equippedWeapon] || WEAPONS.FISTS

    // Drive-by handling inside vehicle
    if (inCar) {
      state.hornFlash = 0.2
      if (!w.driveBy) {
        // Auto-select Uzi or Pistol for drive-by if owned with ammo; otherwise honk
        if (state.ownedWeapons.indexOf('SMG') >= 0 && state.ammo.SMG > 0) {
          w = WEAPONS.SMG
        } else if (state.ownedWeapons.indexOf('PISTOL') >= 0 && state.ammo.PISTOL > 0) {
          w = WEAPONS.PISTOL
        } else {
          if (cb.sound) cb.sound('horn')
          state.pFireCooldown = 0.28
          return
        }
      }
    }

    // Check firearm ammo
    if (!w.melee && w.ammoKey) {
      if ((state.ammo[w.ammoKey] || 0) <= 0) {
        showToast(w.shortName + ' EMPTY!', '#FB7185')
        state.equippedWeapon = 'FISTS'
        w = WEAPONS.FISTS
        if (inCar) return
      }
    }

    // Apply Smart 35° Frontal Cone Aim Assist!
    const locked = findAimAssistTarget(w.range + 22)
    if (locked) {
      state.pAngle = locked.angle
      state.aimLockTarget = { x: locked.x, y: locked.y, timer: 0.2 }
    }

    state.pFireCooldown = w.cooldown

    if (w.melee) {
      state.meleeSwing = 0.24
      if (cb.sound) cb.sound('melee')
      const hitDist = w.range
      const peds = pools.peds.items
      for (let i = 0; i < peds.length; i++) {
        const p = peds[i]
        if (!p.active || p.frozen || p.downTimer > 0) continue
        const dx = p.x - state.px
        const dy = p.y - state.py
        const d = hypot2(dx, dy)
        if (d <= hitDist) {
          const ang = Math.atan2(dy, dx)
          if (Math.abs(normalizeAngle(ang - state.pAngle)) <= 1.15) {
            p.hp -= w.damage
            p.x += Math.cos(ang) * (w.knockback * 0.22)
            p.y += Math.sin(ang) * (w.knockback * 0.22)
            spawnParticleBurst(p.x, p.y, '#FDE047', 4, 70)
            if (cb.sound) cb.sound('hit')
            if (p.hp <= 0) {
              // Fists & Baseball Bat knock NPCs out (revivable by Paramedics!)
              killPed(p, true, 'KNOCKED_OUT')
            } else {
              if (p.role === 'GANG' || p.concealedWeapon || p.weaponId) {
                provokeNpc(p)
              } else {
                p.panicTimer = 4.8
                p.panicFromX = state.px
                p.panicFromY = state.py
              }
              if (p.role === 'COP') commitCrime(25, 1, { forceAlert: true })
            }
          }
        }
      }

      // Baseball Bat (and Fists) smashing nearby vehicles until engine fire & explosion!
      const cars = pools.vehicles.items
      const carReach = hitDist + 24
      const carDmg = w.id === 'BAT' ? 46 : 8
      for (let i = 0; i < cars.length; i++) {
        const v = cars[i]
        if (!v.active || v.id === state.playerCarId) continue
        const dx = v.x - state.px
        const dy = v.y - state.py
        const d = hypot2(dx, dy)
        if (d <= carReach) {
          const ang = Math.atan2(dy, dx)
          if (Math.abs(normalizeAngle(ang - state.pAngle)) <= 1.28) {
            v.hp = Math.max(0, v.hp - carDmg)
            spawnParticleBurst(v.x - Math.cos(ang) * 10, v.y - Math.sin(ang) * 10, '#FDE047', w.id === 'BAT' ? 6 : 2, 85)
            if (cb.sound) cb.sound('hit')
            if (w.id === 'BAT') {
              alertNearbyPeds(v.x, v.y, 160)
              if (v.isPolice) commitCrime(22, 1, { forceAlert: true })
            }
            if (v.hp <= 0 && v.fireTimer <= 0) {
              v.fireTimer = VEHICLE_FIRE_DURATION
              showToast('ENGINE ON FIRE!', '#F97316')
            }
            break
          }
        }
      }
      return
    }

    // Firearm shot (supports multi-pellet shotgun & rapid Uzi)
    if (w.ammoKey) {
      state.ammo[w.ammoKey] = Math.max(0, (state.ammo[w.ammoKey] || 0) - 1)
    }
    state.muzzleFlash = 0.09
    state.pRecoilTimer = 0.16
    if (cb.sound) cb.sound(w.id === 'SMG' ? 'smg' : w.id === 'SHOTGUN' ? 'shotgun' : 'shoot')

    const muzzleOff = inCar ? 22 : 14
    for (let k = 0; k < w.pellets; k++) {
      const b = pools.bullets.acquire()
      if (!b) break
      const spreadOff = (Math.random() - 0.5) * w.spread
      const ba = state.pAngle + spreadOff
      b.x = state.px + Math.cos(ba) * muzzleOff
      b.y = state.py + Math.sin(ba) * muzzleOff
      b.vx = Math.cos(ba) * w.bulletSpeed
      b.vy = Math.sin(ba) * w.bulletSpeed
      b.life = w.range / w.bulletSpeed
      b.fromPlayer = true
      b.shooterId = -1
      b.damage = w.damage
      b.knockback = w.knockback
    }

    // Alert nearby civilians to flee gunfire + let nearby police hear shots within hearing radius!
    alertNearbyPeds(state.px, state.py, 240)
    if (alertNearbyPoliceSound(state.px, state.py, 340) && state.wantedStars === 0 && state.crimeCooldown <= 0) {
      commitCrime(18, 1, { loud: true })
    }
  }

  // ---- HIJACK / ENTER / EXIT VEHICLE ----
  function toggleVehicle() {
    if (state.playerCarId !== null) {
      const car = findVehicleById(state.playerCarId)
      state.playerCarId = null
      if (car) {
        car.occupied = false
        car.steerInput = 0
        car.tiltFrame = 0
        const sa = car.angle - Math.PI / 2
        const candidates = [
          { x: car.x + Math.cos(sa) * 26, y: car.y + Math.sin(sa) * 26 },
          { x: car.x - Math.cos(sa) * 26, y: car.y - Math.sin(sa) * 26 },
          { x: car.x - Math.cos(car.angle) * 30, y: car.y - Math.sin(car.angle) * 30 },
          { x: car.x + Math.cos(car.angle) * 30, y: car.y + Math.sin(car.angle) * 30 }
        ]
        for (let i = 0; i < candidates.length; i++) {
          if (isSpotClearOfWorldAndCars(candidates[i].x, candidates[i].y, 9, -1)) {
            state.px = candidates[i].x
            state.py = candidates[i].y
            break
          }
        }
      }
      if (cb.sound) cb.sound('hijack')
      showToast('ON FOOT', '#E2E8F0')
      notifyUi()
      return
    }

    let best = null
    let bestD = 78
    const cars = pools.vehicles.items
    for (let i = 0; i < cars.length; i++) {
      const v = cars[i]
      if (!v.active) continue
      const d = hypot2(v.x - state.px, v.y - state.py)
      if (d < bestD) {
        bestD = d
        best = v
      }
    }
    if (!best) {
      showToast('NO CAR NEARBY', '#94A3B8')
      return
    }

    const wasOccupied = best.occupied || best.isPolice
    state.playerCarId = best.id
    best.occupied = true
    best.isRoadblock = false
    state.px = best.x
    state.py = best.y
    state.pAngle = best.angle
    if (cb.sound) cb.sound('hijack')

    if (wasOccupied) {
      const ea = best.angle + Math.PI / 2
      if (best.isPolice) {
        spawnPed('COP', best.x + Math.cos(ea) * 24, best.y + Math.sin(ea) * 24, false, '')
        commitCrime(50, 2, { forceAlert: true })
      } else {
        const civ = spawnPed('CIV', best.x + Math.cos(ea) * 24, best.y + Math.sin(ea) * 24, true, '')
        if (civ) civ.panicTimer = 5
        commitCrime(28, 1, { loud: false })
      }
      showToast('HIJACKED ' + best.name, '#FACC15')
    } else {
      showToast(best.name, '#FACC15')
    }

    // Check STEAL_DELIVER mission trigger
    if (
      state.activeMission &&
      state.activeMission.def.type === 'STEAL_DELIVER' &&
      best.kind === state.activeMission.def.vehicleKind
    ) {
      state.activeMission.stage = 1
      state.activeMission.targetPos = state.activeMission.def.targetPos
      if (state.activeMission.def.wantedOnHit) {
        commitCrime(70, state.activeMission.def.wantedOnHit, { forceAlert: true })
      }
      showToast('DELIVER TO DOCKS!', '#4ADE80')
    }

    notifyUi()
  }

  function findVehicleById(id) {
    const cars = pools.vehicles.items
    for (let i = 0; i < cars.length; i++) {
      if (cars[i].active && cars[i].id === id) return cars[i]
    }
    return null
  }

  function cycleEquippedWeapon() {
    if (state.ownedWeapons.length <= 1) {
      showToast('VISIT AMMU-SHOP FOR GUNS', '#F59E0B')
      return
    }
    const orderedOwned = WEAPON_ORDER.filter(function (id) {
      return state.ownedWeapons.indexOf(id) >= 0
    })
    const idx = orderedOwned.indexOf(state.equippedWeapon)
    state.equippedWeapon = orderedOwned[(idx + 1) % orderedOwned.length]
    const w = WEAPONS[state.equippedWeapon]
    showToast(w.name.toUpperCase(), '#FACC15')
    notifyUi()
  }

  // ---- 15-MISSION CAMPAIGN LOGIC ----
  function clearMissionEntities() {
    const peds = pools.peds.items
    for (let i = 0; i < peds.length; i++) {
      if (peds[i].active && peds[i].missionTag) peds[i].active = false
    }
    const pks = pools.pickups.items
    for (let i = 0; i < pks.length; i++) {
      if (pks[i].active && pks[i].missionTag) pks[i].active = false
    }
    const cars = pools.vehicles.items
    for (let i = 0; i < cars.length; i++) {
      if (cars[i].active && cars[i].missionTag && cars[i].id !== state.playerCarId) {
        cars[i].active = false
      }
    }
  }

  function openMissionBriefing() {
    const def = getMissionByIndex(state.currentMissionIndex)
    if (!def) {
      showToast('ALL 15 MISSIONS COMPLETE!', '#4ADE80')
      return
    }
    state.pendingBriefingMission = def
    state.mode = 'BRIEFING'
    state.joyX = 0
    state.joyY = 0
    state.pointerActive = false
    notifyUi()
  }

  function acceptMissionBriefing() {
    const def = state.pendingBriefingMission
    state.pendingBriefingMission = null
    if (!def) {
      state.mode = 'PLAYING'
      notifyUi()
      return
    }
    startMission(def)
    state.mode = 'PLAYING'
    notifyUi()
  }

  function dismissOverlay() {
    state.pendingBriefingMission = null
    state.poiCooldown = 2.4
    if (state.mode !== 'GAME_OVER' && state.mode !== 'TITLE') {
      state.mode = 'PLAYING'
    }
    notifyUi()
  }

  function startMission(def) {
    clearMissionEntities()
    const m = {
      def: def,
      stage: 0,
      progress: 0,
      goal: 1,
      timer: def.timeLimit || 0,
      surviveTimer: def.surviveSeconds || 0,
      checkpointIdx: 0,
      targetPos: def.targetPos || def.startPos
    }

    if (def.type === 'STEAL_DELIVER') {
      const car = spawnVehicleAt(def.vehicleKind, def.spawnPos.x, def.spawnPos.y, 0, def.vehicleKind === 'ARMORED', false, 'STEAL_CAR')
      m.targetPos = car ? { x: car.x, y: car.y } : def.spawnPos
    } else if (def.type === 'KILL_ENEMIES') {
      m.goal = def.enemyCount
      m.targetPos = def.enemyPos
      for (let i = 0; i < def.enemyCount; i++) {
        const ang = (i / def.enemyCount) * Math.PI * 2
        spawnPed('ENEMY', def.enemyPos.x + Math.cos(ang) * 44, def.enemyPos.y + Math.sin(ang) * 44, def.meleeEnemies, 'MISSION_ENEMY')
      }
    } else if (def.type === 'COLLECT_CRATES') {
      m.goal = def.crates.length
      m.targetPos = def.crates[0]
      for (let i = 0; i < def.crates.length; i++) {
        spawnPickup('CRATE', def.crates[i].x, def.crates[i].y, 1, 'MISSION_CRATE')
      }
    } else if (def.type === 'RACE_CHECKPOINTS') {
      m.goal = def.checkpoints.length
      m.targetPos = def.checkpoints[0]
      // Spawn a fresh Supercar right beside player for the street race
      spawnVehicleAt('SUPERCAR', state.px + 42, state.py, 0, false, false, 'RACE_CAR')
    } else if (def.type === 'DESTROY_VEHICLES') {
      m.goal = def.vehicleSpots.length
      m.targetPos = def.vehicleSpots[0]
      for (let i = 0; i < def.vehicleSpots.length; i++) {
        spawnVehicleAt('SEDAN', def.vehicleSpots[i].x, def.vehicleSpots[i].y, i * 1.1, false, false, 'DESTROY_TARGET')
      }
    } else if (def.type === 'BOSS_FIGHT') {
      m.goal = 1
      m.targetPos = def.enemyPos
      spawnPed('BOSS', def.enemyPos.x, def.enemyPos.y, false, 'MISSION_BOSS')
      for (let i = 0; i < (def.enemyCount || 3); i++) {
        const ang = (i / 3) * Math.PI * 2
        spawnPed('ENEMY', def.enemyPos.x + Math.cos(ang) * 52, def.enemyPos.y + Math.sin(ang) * 52, false, 'MISSION_ENEMY')
      }
    } else if (def.type === 'SURVIVE_TIME') {
      m.targetPos = def.targetPos
      if (def.wantedOnHit) {
        m.stage = 1 // Immediate survival start (e.g., Mission 15 King of the City)
        commitCrime(400, def.wantedOnHit, { forceAlert: true })
      }
    }

    state.activeMission = m
    showToast('M' + def.id + ': ' + def.title.toUpperCase(), '#FACC15')
  }

  function completeActiveMission() {
    if (!state.activeMission) return
    const def = state.activeMission.def
    clearMissionEntities()
    state.activeMission = null

    state.pCash += def.reward
    if (state.completedMissions.indexOf(def.id) < 0) {
      state.completedMissions.push(def.id)
    }
    if (state.currentMissionIndex < MISSIONS.length) {
      state.currentMissionIndex = Math.max(state.currentMissionIndex, def.id)
    }
    if (cb.sound) cb.sound('mission')
    showToast('PASSED! +$' + def.reward, '#4ADE80')
    // AUTO-SAVE on mission completion
    persistProgress(false)
  }

  function failActiveMission(reason) {
    if (!state.activeMission) return
    clearMissionEntities()
    state.activeMission = null
    showToast('FAILED: ' + reason, '#EF4444')
    notifyUi()
  }

  // ---- SHOP PURCHASE WITH WEALTH-SCALED PRICING (PERMANENT BOUGHT ARSENAL, AUTO-SAVES) ----
  function buyShopItem(itemId) {
    const item = SHOP_ITEMS.find(function (s) {
      return s.id === itemId
    })
    if (!item) return { ok: false, msg: 'Item not found' }

    // Already permanently bought -> just equip it! (Looted-only weapons can still be bought permanently!)
    if (item.type === 'WEAPON' && state.boughtWeapons.indexOf(item.id) >= 0) {
      state.equippedWeapon = item.id
      showToast('EQUIPPED ' + item.name.toUpperCase(), '#FACC15')
      persistProgress(false)
      return { ok: true, msg: 'Equipped ' + item.name }
    }

    const dynamicPrice = getScaledShopPrice(item, state.pCash)
    if (state.pCash < dynamicPrice) {
      showToast('NEED $' + dynamicPrice, '#EF4444')
      return { ok: false, msg: 'Not enough cash' }
    }

    state.pCash -= dynamicPrice
    if (item.type === 'WEAPON') {
      if (state.boughtWeapons.indexOf(item.id) < 0) {
        state.boughtWeapons.push(item.id)
      }
      const lootIdx = state.lootedWeapons.indexOf(item.id)
      if (lootIdx >= 0) state.lootedWeapons.splice(lootIdx, 1)
      rebuildOwnedWeapons()
      state.equippedWeapon = item.id
      const w = WEAPONS[item.id]
      if (w && w.ammoKey) {
        state.ammo[w.ammoKey] = (state.ammo[w.ammoKey] || 0) + w.ammoPack
      }
      showToast('BOUGHT ' + item.name.toUpperCase() + ' (PERM)', '#4ADE80')
    } else if (item.type === 'ARMOR') {
      state.pArmor = 100
      showToast('ARMOR 100% -$' + dynamicPrice, '#38BDF8')
    } else if (item.type === 'AMMO') {
      for (let i = 0; i < state.ownedWeapons.length; i++) {
        const w = WEAPONS[state.ownedWeapons[i]]
        if (w && w.ammoKey) {
          state.ammo[w.ammoKey] = (state.ammo[w.ammoKey] || 0) + w.ammoPack
        }
      }
      showToast('AMMO RESTOCKED -$' + dynamicPrice, '#FACC15')
    }
    if (cb.sound) cb.sound('pickup')
    persistProgress(false)
    return { ok: true, msg: 'Purchased ' + item.name }
  }

  // ---- HOSPITAL / PRECINCT RESPAWN: BOUGHT WEAPONS STAY, LOOTED PICKUPS LOST ON DEATH ----
  function respawnAfterGameOver() {
    const wasBusted = state.endReason === 'BUSTED'
    const fee = getRespawnFee(state.pCash, wasBusted)
    state.pCash -= fee
    state.pHealth = 100
    state.wantedStars = 0
    state.heatScore = 0
    state.escapeTimer = 0
    state.hasLastKnownPos = false
    state.bustProgress = 0
    state.playerCarId = null
    state.playerStunTimer = 0
    state.pKnockVx = 0
    state.pKnockVy = 0
    state.endReason = null

    if (wasBusted) {
      state.px = map.precinct.spawnX
      state.py = map.precinct.spawnY
      showToast('RELEASED (-$' + fee + ' BAIL)', '#60A5FA')
    } else {
      // On WASTED (death): permanent shop-bought weapons stay; temporary ground/NPC looted weapons are lost!
      const lostLoot = state.lootedWeapons.length > 0
      state.lootedWeapons = []
      rebuildOwnedWeapons()
      if (state.ownedWeapons.indexOf(state.equippedWeapon) < 0) {
        state.equippedWeapon = state.boughtWeapons[state.boughtWeapons.length - 1] || 'FISTS'
      }
      state.px = map.hospital.spawnX
      state.py = map.hospital.spawnY
      showToast(
        lostLoot ? 'HOSPITAL (-$' + fee + ') · LOOT LOST' : 'HOSPITAL (-$' + fee + ' FEE)',
        '#4ADE80'
      )
    }

    // Clear pursuing police
    const cars = pools.vehicles.items
    for (let i = 0; i < cars.length; i++) {
      if (cars[i].active && cars[i].isPolice) cars[i].active = false
    }
    const peds = pools.peds.items
    for (let i = 0; i < peds.length; i++) {
      if (peds[i].active && peds[i].role === 'COP') peds[i].active = false
    }

    state.mode = 'PLAYING'
    state.chunkForceFill = true
    persistProgress(false)
  }

  // ---- CHUNKED PARKED-CAR POPULATION (deterministic per-stall seed) ----
  // A stall spawns its parked car when it enters the active bubble (off-screen ring) and is reset
  // once the player is far away; coming back regenerates the same kind/colour from the seed.
  const stallList = []
  ;(function buildStallList() {
    const lots = map.parkingLots || []
    for (let i = 0; i < lots.length; i++) {
      const sts = lots[i].stalls || []
      for (let j = 0; j < sts.length; j++) {
        stallList.push({
          x: sts[j].x,
          y: sts[j].y,
          angle: sts[j].angle,
          prefer: sts[j].preferKind || '',
          seed: (i * 31 + j * 17 + 7) & 1023,
          live: false
        })
      }
    }
  })()

  function resetStallChunks() {
    for (let i = 0; i < stallList.length; i++) stallList[i].live = false
    state.chunkForceFill = true
    state.chunkTimer = 0
  }

  function updateStallChunks(force) {
    for (let i = 0; i < stallList.length; i++) {
      const st = stallList[i]
      const d = hypot2(st.x - state.px, st.y - state.py)
      if (st.live) {
        if (d > STALL_RESET_R) st.live = false
        continue
      }
      if (d > STALL_LIVE_R) continue
      if (!force && d < SPAWN_MIN_R - 15) continue // never pop a parked car in on-screen
      if (st.seed % 5 >= 3) {
        st.live = true // deterministic empty bay
        continue
      }
      if (!isSpotClearOfWorldAndCars(st.x, st.y, 14, 0)) continue // retry next chunk tick
      st.live = true
      const kind = st.prefer || PARK_KINDS[st.seed % PARK_KINDS.length]
      const v = spawnVehicleAt(kind, st.x, st.y, st.angle, false, false, '')
      if (v) {
        const spec = VEHICLE_CLASSES[kind]
        if (spec && spec.colors && spec.colors.length) v.color = spec.colors[st.seed % spec.colors.length]
      }
    }
  }

  function isPersistentVehicle(v) {
    return !!(v.isMissionTarget || v.missionTag)
  }

  function resetWorldFresh(stayOnTitle) {
    pools.vehicles.clear()
    pools.peds.clear()
    pools.bullets.clear()
    pools.explosions.clear()
    pools.particles.clear()
    pools.pickups.clear()
    state.skids = []
    state.ambulanceQueue = []
    state.ambulanceQueueTimer = 0
    state.activeMission = null
    state.pendingBriefingMission = null
    state.wantedStars = 0
    state.heatScore = 0
    state.escapeTimer = 0
    state.hasLastKnownPos = false
    state.playerCarId = null
    state.playerStunTimer = 0
    state.pKnockVx = 0
    state.pKnockVy = 0
    state.pHealth = 100
    state.endReason = null

    // Varied parked starter vehicles right near Midtown/Downtown spawn
    spawnVehicleAt('SUPERCAR', state.px + 66, state.py + 12, 0, false, false, '')
    spawnVehicleAt('MUSCLE', state.px - 68, state.py - 18, Math.PI, false, false, '')
    spawnVehicleAt('TAXI', state.px - 64, state.py + 52, Math.PI, false, false, '')

    // Parked cars are populated per stall by the chunk system (updateStallChunks), not island-wide
    resetStallChunks()

    // Tucked-away exploration rewards inside subtle hidden/secret paths!
    const secrets = map.secretPaths || []
    for (let i = 0; i < secrets.length; i++) {
      const sp = secrets[i]
      spawnPickup(sp.stashKind || 'CASH', sp.stashX, sp.stashY, sp.stashValue || 250, 'SECRET_' + i)
      if (typeof sp.bonusAmmoX === 'number' && typeof sp.bonusAmmoY === 'number') {
        spawnPickup('WEAPON', sp.bonusAmmoX, sp.bonusAmmoY, 0, 'SECRET_W_' + i, i === 0 ? 'SMG' : 'PISTOL', i === 0 ? 35 : 24)
      }
    }

    for (let i = 0; i < MAX_TRAFFIC - 1; i++) spawnCivilianTraffic(false)
    for (let i = 0; i < MAX_STREET_PEDS - 1; i++) spawnCivilianPed(false)

    state.mode = stayOnTitle ? 'TITLE' : 'PLAYING'
    notifyUi()
  }

  function resetSaveData() {
    clearGameProfile(function () {
      const def = createDefaultProfile()
      state.hasSavedGame = false
      state.currentMissionIndex = def.currentMissionIndex
      state.completedMissions = []
      state.pCash = def.cash
      state.boughtWeapons = def.boughtWeapons.slice()
      state.lootedWeapons = []
      rebuildOwnedWeapons()
      state.equippedWeapon = def.equippedWeapon
      state.pArmor = def.armor
      state.ammo = Object.assign({}, def.ammo)
      state.timeOfDay = def.timeOfDay || 280
      state.px = def.playerPosition.x
      state.py = def.playerPosition.y
      resetWorldFresh(false)
      showToast('SAVE RESET', '#FACC15')
    })
  }

  // ---- TOUCH / POINTER INPUT ----
  function handleTouchStart(x, y) {
    if (state.mode === 'TITLE') {
      if (hypot2(x - CENTER, y - CENTER) <= 115) {
        state.mode = 'PLAYING'
        showToast('DRAG: MOVE · TAP: FIRE · 2×: CAR', '#FACC15')
        notifyUi()
      }
      return
    }

    if (state.mode !== 'PLAYING') return

    // Check safe-zone HUD buttons first (no accidental shots when tapping HUD!)
    if (hypot2(x - HUD_BTN_MAP.x, y - HUD_BTN_MAP.y) <= HUD_BTN_MAP.r) {
      openMapOverlay()
      return
    }
    if (hypot2(x - HUD_BTN_WEAPON.x, y - HUD_BTN_WEAPON.y) <= HUD_BTN_WEAPON.r) {
      cycleEquippedWeapon()
      return
    }
    if (
      state.poiPrompt &&
      x >= HUD_BTN_CONTEXT.x - HUD_BTN_CONTEXT.w * 0.5 &&
      x <= HUD_BTN_CONTEXT.x + HUD_BTN_CONTEXT.w * 0.5 &&
      y >= HUD_BTN_CONTEXT.y - HUD_BTN_CONTEXT.h * 0.5 &&
      y <= HUD_BTN_CONTEXT.y + HUD_BTN_CONTEXT.h * 0.5
    ) {
      triggerPoiPrompt()
      return
    }

    state.pointerActive = true
    state.touchStartX = x
    state.touchStartY = y
    state.touchDownTime = Date.now()
    state.isDragging = false
  }

  function handleTouchMove(x, y) {
    if (!state.pointerActive || state.mode !== 'PLAYING') return
    const dx = x - state.touchStartX
    const dy = y - state.touchStartY
    const d = hypot2(dx, dy)
    if (d > DRAG_THRESHOLD) state.isDragging = true
    if (state.isDragging) {
      const mag = Math.min(1, d / JOY_MAX_RADIUS)
      state.joyX = (dx / (d || 1)) * mag
      state.joyY = (dy / (d || 1)) * mag
    }
  }

  function handleTouchEnd() {
    if (!state.pointerActive) return
    const holdMs = Date.now() - state.touchDownTime
    const wasDragging = state.isDragging
    state.pointerActive = false
    state.isDragging = false
    state.joyX = 0
    state.joyY = 0

    if (state.mode !== 'PLAYING') return
    if (!wasDragging && holdMs < TAP_MAX_MS) {
      const now = Date.now()
      if (now - state.lastTapTime <= DOUBLE_TAP_MS) {
        state.lastTapTime = 0
        toggleVehicle()
      } else {
        state.lastTapTime = now
        performAttack()
      }
    }
  }

  function openMapOverlay() {
    state.joyX = 0
    state.joyY = 0
    state.pointerActive = false
    state.mode = 'MAP'
    notifyUi()
  }

  function openShopOverlay() {
    state.joyX = 0
    state.joyY = 0
    state.pointerActive = false
    state.mode = 'SHOP'
    notifyUi()
  }

  function triggerPoiPrompt() {
    if (!state.poiPrompt) return
    if (state.poiPrompt.kind === 'SHOP') {
      openShopOverlay()
    } else if (state.poiPrompt.kind === 'MISSION') {
      openMissionBriefing()
    } else if (state.poiPrompt.kind === 'GARAGE') {
      usePayAndSpray()
    }
  }

  function usePayAndSpray() {
    const car = state.playerCarId !== null ? findVehicleById(state.playerCarId) : null
    if (!car) {
      showToast('DRIVE A CAR IN HERE!', '#10B981')
      return
    }
    const cost = getPayAndSprayCost(state.pCash, state.wantedStars)
    state.pCash -= cost
    car.hp = car.maxHp
    car.fireTimer = 0
    state.wantedStars = 0
    state.heatScore = 0
    state.escapeTimer = 0
    state.poiCooldown = 3.0
    if (cb.sound) cb.sound('pickup')
    showToast('REPAIRED & CLEAR! -$' + cost, '#10B981')
    persistProgress(false)
  }

  // ---- MAIN UPDATE STEP (~30 FPS) ----
  function update(dt) {
    try {
      updateInternal(dt)
    } catch (err) {
      if (cb.onError) cb.onError('engine.update', err)
      throw err
    }
  }

  function updateInternal(dt) {
    const step = Math.min(dt, 0.05)
    state.tickTime += step

    if (state.mode !== 'PLAYING') return

    // Smooth 15-minute (900-second) Day / Dusk / Night / Dawn gameplay clock
    state.timeOfDay = (state.timeOfDay + step) % 900

    if (state.pFireCooldown > 0) state.pFireCooldown -= step
    if (state.pRecoilTimer > 0) state.pRecoilTimer = Math.max(0, state.pRecoilTimer - step)
    if (state.muzzleFlash > 0) state.muzzleFlash -= step
    if (state.meleeSwing > 0) state.meleeSwing -= step
    if (state.damageFlash > 0) state.damageFlash -= step
    if (state.hornFlash > 0) state.hornFlash -= step
    if (state.crimeCooldown > 0) state.crimeCooldown -= step
    if (state.poiCooldown > 0) state.poiCooldown -= step
    if (state.playerStunTimer > 0) state.playerStunTimer = Math.max(0, state.playerStunTimer - step)
    if (state.aimLockTarget) {
      state.aimLockTarget.timer -= step
      if (state.aimLockTarget.timer <= 0) state.aimLockTarget = null
    }
    if (state.toast) {
      state.toast.timer -= step
      if (state.toast.timer <= 0) state.toast = null
    }

    // Input vector (virtual joystick or optional desktop keyboard)
    let ix = state.joyX
    let iy = state.joyY
    if (Math.abs(ix) < 0.01 && Math.abs(iy) < 0.01) {
      ix = state.keyX
      iy = state.keyY
    }
    const mag = Math.min(1, hypot2(ix, iy))

    // Update Player
    if (state.playerCarId === null) {
      state.pMoveSpeed = 0
      // Apply crash ejection / knockback slide first
      if (Math.abs(state.pKnockVx) > 2 || Math.abs(state.pKnockVy) > 2) {
        const kr = moveWithSlide(state.px, state.py, state.pKnockVx * step, state.pKnockVy * step, 9)
        state.px = kr.x
        state.py = kr.y
        state.pKnockVx *= 0.84
        state.pKnockVy *= 0.84
      } else {
        state.pKnockVx = 0
        state.pKnockVy = 0
      }

      // Balanced on-foot speed (98 px/s): noticeably slower than cruising vehicles (128-170 px/s)
      if (state.playerStunTimer <= 0 && mag > 0.08) {
        const ta = Math.atan2(iy, ix)
        state.pAngle = lerpAngle(state.pAngle, ta, step * 14)
        const spd = 98 * mag
        state.pMoveSpeed = spd
        const res = moveWithSlide(state.px, state.py, Math.cos(ta) * spd * step, Math.sin(ta) * spd * step, 9)
        state.px = res.x
        state.py = res.y
        state.pWalkPhase += step * (5.5 + mag * 7.5)
      }

      // Update player multi-frame character animation state
      if (state.playerStunTimer > 0) {
        state.pAnimState = 'DOWN'
      } else if (state.meleeSwing > 0) {
        state.pAnimState = 'MELEE'
      } else if (state.pRecoilTimer > 0) {
        state.pAnimState = 'SHOOT'
      } else if (state.pMoveSpeed > 58) {
        state.pAnimState = 'RUN'
      } else if (state.pMoveSpeed > 8) {
        state.pAnimState = 'WALK'
      } else {
        state.pAnimState = 'IDLE'
      }
    } else {
      const car = findVehicleById(state.playerCarId)
      if (!car) {
        state.playerCarId = null
      } else {
        const prevAngle = car.angle
        car.brakeLight = false
        if (mag > 0.08) {
          const ta = Math.atan2(iy, ix)
          const diff = Math.abs(normalizeAngle(ta - car.angle))
          car.angle = lerpAngle(car.angle, ta, step * car.turnRate)
          const targetSpd = car.maxSpeed * (0.4 + 0.6 * mag)
          car.speed = Math.min(targetSpd, car.speed + car.accel * step)
          if (diff > 1.7 && car.speed > 90) car.brakeLight = true

          // Drift velocity blending & banking lean state
          const driftRatio = clamp(diff / 1.45, 0, 1)
          car.driftAmount = car.drift * driftRatio
          const grip = 1 - car.driftAmount
          const wishVx = Math.cos(car.angle) * car.speed
          const wishVy = Math.sin(car.angle) * car.speed
          car.vx = car.vx * (1 - grip) + wishVx * grip
          car.vy = car.vy * (1 - grip) + wishVy * grip

          if (diff > 0.42 && car.speed > 110) {
            emitDualSkidMarks(car, clamp(0.24 + driftRatio * 0.28, 0.2, 0.5))
          }
        } else {
          if (car.speed > 12) car.brakeLight = true
          car.driftAmount = 0
          car.speed = Math.max(0, car.speed - car.accel * 1.45 * step)
          car.vx = Math.cos(car.angle) * car.speed
          car.vy = Math.sin(car.angle) * car.speed
        }

        const angleDelta = normalizeAngle(car.angle - prevAngle)
        updateVehicleLeanState(car, angleDelta, step)

        // Sub-step high-speed player car movement so fast supercars NEVER tunnel through walls or cars
        const preSpeed = hypot2(car.vx, car.vy)
        const subSteps = preSpeed * step > 9 ? 2 : 1
        const subDt = step / subSteps
        let wallHit = false
        let wallNx = 0
        let wallNy = 0

        for (let sIdx = 0; sIdx < subSteps; sIdx++) {
          car.x += car.vx * subDt
          car.y += car.vy * subDt
          // Breakable lamps, traffic lights & high-speed trees BEFORE solid wall/intact-tree push-out!
          handleVehicleBreakableProps(car)
          const wRes = resolveVehicleWorldCollision(car)
          if (wRes.hit) {
            wallHit = true
            if (wRes.nx !== 0 || wRes.ny !== 0) {
              wallNx = wRes.nx
              wallNy = wRes.ny
            }
          }
        }
        state.px = car.x
        state.py = car.y
        state.pAngle = car.angle

        // Progressive structural wall crash damage (high durability) + high-speed ejection
        if (wallHit && car.crashCooldown <= 0) {
          if (preSpeed >= 145) {
            car.crashCooldown = 0.34
            const rawDmg = ((preSpeed - 125) * 0.11) / car.ramPower
            const cappedDmg = Math.min(car.maxHp * 0.14, rawDmg)
            car.hp = Math.max(0, car.hp - cappedDmg)
            if (car.hp <= 0 && car.fireTimer <= 0) {
              car.fireTimer = VEHICLE_FIRE_DURATION
              showToast('ENGINE ON FIRE! 2x TAP BAIL!', '#EF4444')
            }

            car.speed *= 0.38
            car.vx *= 0.38
            car.vy *= 0.38
            spawnParticleBurst(car.x, car.y, '#FDE047', 5, 85)
            if (cb.sound) cb.sound('hit')
            if (preSpeed >= 185) alertNearbyPeds(car.x, car.y, 190)

            // High-speed hard impact ejects the player out of the car!
            if (preSpeed >= 230) {
              const throwX = wallNx !== 0 ? wallNx : -Math.cos(car.angle)
              const throwY = wallNy !== 0 ? wallNy : -Math.sin(car.angle)
              ejectPlayerFromCar(car, throwX, throwY, preSpeed)
            }
          } else {
            // Minor scrape: gently dampen speed without damage or explosion
            car.speed *= 0.72
            car.vx *= 0.72
            car.vy *= 0.72
          }
        }
      }
    }

    // Active-bubble chunk streaming (parked cars) at a low fixed cadence
    state.chunkTimer = (state.chunkTimer || 0) - step
    if (state.chunkTimer <= 0 || state.chunkForceFill) {
      state.chunkTimer = CHUNK_TICK
      updateStallChunks(!!state.chunkForceFill)
      state.chunkForceFill = false
    }

    updateVehicles(step)
    updatePeds(step)
    // STRICT PRE-RENDER COLLISION ENFORCEMENT PASS: guarantees ZERO walking or driving through cars!
    enforceAllSolidCollisions()
    updateBullets(step)
    updatePickups(step)
    updateEffects(step)
    updatePoisAndMissions(step)
    updateFairPoliceSystem(step)
  }

  // Check if civilian traffic car is approaching an INTACT RED or YELLOW signal stop line
  // (Works at all Boulevard intersections, key junctions, AND bridge approaches!)
  function shouldStopAtTrafficLight(v) {
    const dir = v.aiDir
    const lx = ((v.x % CELL_SIZE) + CELL_SIZE) % CELL_SIZE
    const ly = ((v.y % CELL_SIZE) + CELL_SIZE) % CELL_SIZE
    const gxBase = Math.floor(v.x / CELL_SIZE)
    const gyBase = Math.floor(v.y / CELL_SIZE)
    const rwX = getRoadWidthAt(gxBase)
    const rwY = getRoadWidthAt(gyBase)

    // Snap perpendicular road coordinate so slight lane shifts never miss the upcoming signal!
    const snapGx = clamp(Math.round((v.x - STREET_W * 0.5) / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
    const snapGy = clamp(Math.round((v.y - STREET_W * 0.5) / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)

    let targetGx = snapGx
    let targetGy = snapGy
    let distToLine = 999

    if (dir === 0) {
      if (lx >= rwX) {
        distToLine = CELL_SIZE - lx
        targetGx = gxBase + 1
      }
    } else if (dir === 2) {
      if (lx > rwX) {
        distToLine = lx - rwX
        targetGx = gxBase
      }
    } else if (dir === 1) {
      if (ly >= rwY) {
        distToLine = CELL_SIZE - ly
        targetGy = gyBase + 1
      }
    } else {
      if (ly > rwY) {
        distToLine = ly - rwY
        targetGy = gyBase
      }
    }

    if (distToLine < 10 || distToLine > 72) return false
    const light = getTrafficLightState(targetGx, targetGy, state.tickTime)
    if (!light) return false
    const axis = (dir === 0 || dir === 2) ? 'EW' : 'NS'
    // If all traffic light poles for this axis were knocked down, cars no longer stop at it!
    if (!hasIntactTrafficLight(map, targetGx, targetGy, axis)) return false
    const sig = axis === 'EW' ? light.ew : light.ns
    if (sig === 'RED') return true
    if (sig === 'YELLOW' && distToLine > 24) return true
    return false
  }

  // Exact right-hand lane centerline coordinate for a road grid index & direction (0=E, 1=S, 2=W, 3=N)
  function getRightHandLaneCoord(gridIdx, dir) {
    const rw = getRoadWidthAt(gridIdx)
    const laneOff = rw >= BOULEVARD_W ? 26 : 16
    const rc = getRoadCenterAt(gridIdx)
    if (dir === 0) return rc + laneOff // Eastbound -> bottom/south half (right-hand)
    if (dir === 2) return rc - laneOff // Westbound -> top/north half (right-hand)
    if (dir === 1) return rc - laneOff // Southbound -> left/west half (right-hand)
    return rc + laneOff // Northbound -> right/east half (right-hand)
  }

  // Check if leaving intersection (gx, gy) in direction dir stays on valid roads (no outer cliff or unbridged canal!)
  function isValidTrafficExit(gx, gy, dir) {
    if (dir === 2 && gx <= map.ringMinIdx) return false
    if (dir === 0 && gx >= map.ringMaxIdx) return false
    if (dir === 3 && gy <= map.ringMinIdx) return false
    if (dir === 1 && gy >= map.ringMaxIdx) return false
    if (isSegmentBlockedByChannel(gx, gy, dir)) return false
    return true
  }

  // Pick a clean non-blocked direction at intersection (gx, gy), respecting canal banks & island perimeter
  function pickOpenTrafficDir(gx, gy, curDir, allowTurnChance) {
    const straightOk = isValidTrafficExit(gx, gy, curDir)
    const rightDir = (curDir + 1) % 4
    const leftDir = (curDir + 3) % 4
    const backDir = (curDir + 2) % 4
    const rightOk = isValidTrafficExit(gx, gy, rightDir)
    const leftOk = isValidTrafficExit(gx, gy, leftDir)

    if (!straightOk) {
      if (rightOk && leftOk) return Math.random() < 0.5 ? rightDir : leftDir
      if (rightOk) return rightDir
      if (leftOk) return leftDir
      return backDir
    }
    if (allowTurnChance > 0 && Math.random() < allowTurnChance) {
      if (rightOk && leftOk) return Math.random() < 0.5 ? rightDir : leftDir
      if (rightOk) return rightDir
      if (leftOk) return leftDir
    }
    return curDir
  }

  // Check if shifting laterally to side (-1 left or +1 right) around an obstacle is clear of walls, trees & cars
  function isSwerveSideClear(v, side, cars) {
    const fx = Math.cos(v.angle)
    const fy = Math.sin(v.angle)
    const rx = -fy * side
    const ry = fx * side
    const testX = v.x + fx * 30 + rx * 28
    const testY = v.y + fy * 30 + ry * 28
    if (collidesWorldSolid(map, testX, testY, 15)) return false
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i]
      if (!o.active || o.id === v.id) continue
      if (distSq(testX, testY, o.x, o.y) < 34 * 34) return false
    }
    return true
  }

  // Check whether world point (x, y) lies inside a road intersection box (with optional margin pad)
  function getIntersectionBoxAt(x, y, pad) {
    const gx = clamp(Math.floor(x / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
    const gy = clamp(Math.floor(y / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
    const ix = gx * CELL_SIZE
    const iy = gy * CELL_SIZE
    const rwX = getRoadWidthAt(gx)
    const rwY = getRoadWidthAt(gy)
    const p = pad || 0
    const inBox = x >= ix - p && x <= ix + rwX + p && y >= iy - p && y <= iy + rwY + p
    return { inBox: inBox, gx: gx, gy: gy, ix: ix, iy: iy, rwX: rwX, rwY: rwY }
  }

  // Intersection Entry Check (applies to ALL AI vehicles: civilian, police, ambulance):
  // Before entering an intersection box, verify no other vehicle currently occupies or blocks it.
  // If occupied, the approaching car MUST stop cleanly behind the stop line and wait until it clears!
  function isUpcomingIntersectionBlocked(v, cars, ignoreVehicleId) {
    // If vehicle is already inside an intersection box, let it finish exiting cleanly
    const curBox = getIntersectionBoxAt(v.x, v.y, 4)
    if (curBox.inBox) return { blocked: false, blockerId: 0 }

    const fx = Math.cos(v.angle)
    const fy = Math.sin(v.angle)
    const halfLen = v.w * 0.5
    const probes = [halfLen + 14, halfLen + 36, halfLen + 58]
    let targetBox = null

    for (let k = 0; k < probes.length; k++) {
      const px = v.x + fx * probes[k]
      const py = v.y + fy * probes[k]
      const box = getIntersectionBoxAt(px, py, 2)
      if (box.inBox) {
        targetBox = box
        break
      }
    }
    if (!targetBox) return { blocked: false, blockerId: 0 }

    const pad = 10
    const x1 = targetBox.ix - pad
    const x2 = targetBox.ix + targetBox.rwX + pad
    const y1 = targetBox.iy - pad
    const y2 = targetBox.iy + targetBox.rwY + pad

    for (let i = 0; i < cars.length; i++) {
      const o = cars[i]
      if (!o.active || o.id === v.id || o.id === ignoreVehicleId) continue
      const oRad = o.w * 0.36
      if (o.x + oRad >= x1 && o.x - oRad <= x2 && o.y + oRad >= y1 && o.y - oRad <= y2) {
        return { blocked: true, blockerId: o.id, gx: targetBox.gx, gy: targetBox.gy }
      }
    }
    return { blocked: false, blockerId: 0 }
  }

  // Find closest blocking/nearby vehicle for priority-based deadlock resolution
  function findNearestDeadlockBlocker(v, cars) {
    let best = null
    let bestD2 = 96 * 96
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i]
      if (!o.active || o.id === v.id) continue
      const dx = o.x - v.x
      const dy = o.y - v.y
      const d2 = dx * dx + dy * dy
      if (d2 < bestD2) {
        bestD2 = d2
        best = o
      }
    }
    return best
  }

  // Hard 6-second deadlock safety escape: cleanly relocate or phase out an irreconcilably stuck AI car
  // out of any intersection so traffic NEVER freezes permanently!
  function relocateDeadlockedVehicle(v, cars) {
    v.stuckTimer = 0
    v.reverseTimer = 0
    v.deadlockBlockerId = 0
    v.speed = 0
    v.vx = 0
    v.vy = 0

    const span = map.ringMaxIdx - map.ringMinIdx
    const mustKeep = !!(v.isMissionTarget || v.isPolice || v.isAmbulance)
    for (let attempt = 0; attempt < 24; attempt++) {
      const horiz = (attempt & 1) === 0
      const lane = (attempt >> 1) & 1
      let nx = 0
      let ny = 0
      let ang = 0
      let dir = 0
      if (horiz) {
        const gy = map.ringMinIdx + Math.floor(Math.random() * (span + 1))
        const gx = map.ringMinIdx + Math.floor(Math.random() * span)
        const rwX = getRoadWidthAt(gx)
        if (isSegmentBlockedByChannel(gx, gy, 0)) continue
        dir = lane === 0 ? 2 : 0
        ny = getRightHandLaneCoord(gy, dir)
        nx = gx * CELL_SIZE + rwX + 90 + Math.random() * Math.max(40, CELL_SIZE - rwX - 180)
        ang = dir === 0 ? 0 : Math.PI
      } else {
        const gx = map.ringMinIdx + Math.floor(Math.random() * (span + 1))
        const gy = map.ringMinIdx + Math.floor(Math.random() * span)
        const rwY = getRoadWidthAt(gy)
        if (isSegmentBlockedByChannel(gx, gy, 1)) continue
        dir = lane === 0 ? 1 : 3
        nx = getRightHandLaneCoord(gx, dir)
        ny = gy * CELL_SIZE + rwY + 90 + Math.random() * Math.max(40, CELL_SIZE - rwY - 180)
        ang = dir === 1 ? Math.PI / 2 : -Math.PI / 2
      }
      if (getIntersectionBoxAt(nx, ny, 36).inBox) continue
      if (collidesWorldSolid(map, nx, ny, 18)) continue
      const dPl = hypot2(nx - state.px, ny - state.py)
      if (!mustKeep && dPl < 250) continue
      if (mustKeep && dPl < 120) continue
      let clear = true
      for (let i = 0; i < cars.length; i++) {
        const o = cars[i]
        if (!o.active || o.id === v.id) continue
        if (distSq(nx, ny, o.x, o.y) < 76 * 76) {
          clear = false
          break
        }
      }
      if (clear) {
        v.x = nx
        v.y = ny
        v.angle = ang
        v.aiDir = dir
        return
      }
    }
    // Fallback for non-essential civilian traffic: cleanly phase out to recycle pool slot
    if (!mustKeep) {
      v.active = false
    }
  }

  // Forward Braking Sensor (>= 1.5x car length ahead of front bumper):
  // Detects any vehicle, pedestrian, player, prop, or solid wall in the forward corridor
  // so AI vehicles smoothly brake to a full stop (speed = 0) instead of creeping into collisions!
  function scanForwardObstacle(v, cars, peds, ignoreVehicleId) {
    const fx = Math.cos(v.angle)
    const fy = Math.sin(v.angle)
    const halfLen = v.w * 0.5
    const halfWid = v.h * 0.5
    const cautious = !!v.isAmbulance
    // Strict >= 1.5x car length clear look-ahead BEYOND the front bumper!
    const forwardBoxLen = Math.max(v.w * 1.6, cautious ? 78 : 68)
    const pLook = halfLen + Math.max(v.w * 1.55, cautious ? 82 : 66)
    const pLat = halfWid + (cautious ? 14 : 10)
    const pedLook = halfLen + Math.max(v.w * 1.5, cautious ? 74 : 62)
    const pedLat = halfWid + (cautious ? 12 : 8)

    // 1. Clean full stop for on-foot player directly ahead
    if (state.playerCarId === null) {
      const pdx = state.px - v.x
      const pdy = state.py - v.y
      if (pdx * pdx + pdy * pdy < (pLook + 12) * (pLook + 12)) {
        const ahead = pdx * fx + pdy * fy
        if (ahead > halfLen - 4 && ahead < pLook) {
          const latSigned = -pdx * fy + pdy * fx
          if (Math.abs(latSigned) < pLat) {
            return { blocked: true, kind: 'PLAYER', blockerId: 0, steerSign: 0, swerveDir: 0, gap: ahead - halfLen }
          }
        }
      }
    }

    // 2. Clean full stop for pedestrians crossing in front of the car
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i]
      if (!p.active || p.frozen || p.downTimer > 0) continue
      const dx = p.x - v.x
      const dy = p.y - v.y
      if (dx * dx + dy * dy > (pedLook + 12) * (pedLook + 12)) continue
      const ahead = dx * fx + dy * fy
      if (ahead > halfLen - 4 && ahead < pedLook) {
        const latSigned = -dx * fy + dy * fx
        if (Math.abs(latSigned) < pedLat) {
          return { blocked: true, kind: 'PED', blockerId: 0, steerSign: 0, swerveDir: 0, gap: ahead - halfLen }
        }
      }
    }

    // 3. Forward Braking Sensor for ALL vehicles ahead (>= 1.5x car length bumper-to-bumper look-ahead!)
    let bestCarHit = null
    let bestGap = 1e9
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i]
      if (!o.active || o.id === v.id || o.id === ignoreVehicleId) continue
      const dx = o.x - v.x
      const dy = o.y - v.y
      const maxScan = halfLen + forwardBoxLen + o.w * 0.55 + 14
      const d2 = dx * dx + dy * dy
      if (d2 > maxScan * maxScan || d2 < 0.01) continue

      const ahead = dx * fx + dy * fy
      const latSigned = -dx * fy + dy * fx
      const absLat = Math.abs(latSigned)

      // Project other vehicle's oriented half-extents onto v's forward & lateral axes
      const oc = Math.cos(o.angle)
      const os = Math.sin(o.angle)
      const oFwdExt = (o.w * 0.5) * Math.abs(oc * fx + os * fy) + (o.h * 0.5) * Math.abs(-os * fx + oc * fy)
      const oLatExt = (o.w * 0.5) * Math.abs(-oc * fy + os * fx) + (o.h * 0.5) * Math.abs(os * fy + oc * fx)

      const bumperGap = ahead - (halfLen + oFwdExt)
      if (bumperGap < -8 || bumperGap > forwardBoxLen) continue

      const dirDot = fx * oc + fy * os
      // Ignore oncoming vehicles strictly separated in the opposite right-hand lane
      if (!cautious && dirDot < -0.65 && absLat > halfWid + oLatExt + 4) continue

      if (absLat < halfWid + oLatExt + 5 && bumperGap < bestGap) {
        bestGap = bumperGap
        const pref = latSigned >= 0 ? -1 : 1
        bestCarHit = {
          blocked: true,
          kind: 'CAR',
          blockerId: o.id,
          steerSign: pref,
          swerveDir: 0,
          stoppedCar: o.speed < 28,
          dist: ahead,
          gap: bumperGap
        }
      }
    }
    if (bestCarHit) return bestCarHit

    // 4. Intact street poles / solid trees directly ahead
    const props = map.props || []
    for (let i = 0; i < props.length; i++) {
      const pr = props[i]
      if (pr.broken) continue
      const dx = pr.x - v.x
      const dy = pr.y - v.y
      if (dx * dx + dy * dy > (halfLen + 48) * (halfLen + 48)) continue
      const ahead = dx * fx + dy * fy
      if (ahead > halfLen - 2 && ahead < halfLen + (cautious ? 42 : 34)) {
        const latSigned = -dx * fy + dy * fx
        if (Math.abs(latSigned) < pr.radius + halfWid + 3) {
          const pref = latSigned >= 0 ? -1 : 1
          const swerve = isSwerveSideClear(v, pref, cars) ? pref : (isSwerveSideClear(v, -pref, cars) ? -pref : 0)
          return { blocked: true, kind: 'PROP', blockerId: 0, steerSign: pref, swerveDir: swerve, gap: ahead - halfLen }
        }
      }
    }

    // 5. Building corner / solid fountain / canal wall directly ahead
    const probeDist = halfLen + (cautious ? 34 : 28)
    const probeX = v.x + fx * probeDist
    const probeY = v.y + fy * probeDist
    if (collidesWorldSolid(map, probeX, probeY, halfWid + 2, true)) {
      const swerve = isSwerveSideClear(v, 1, cars) ? 1 : (isSwerveSideClear(v, -1, cars) ? -1 : 0)
      return { blocked: true, kind: 'WALL', blockerId: 0, steerSign: swerve || 1, swerveDir: swerve, gap: probeDist - halfLen }
    }

    return { blocked: false, kind: null, blockerId: 0, steerSign: 0, swerveDir: 0, gap: 999 }
  }

  function updateVehicles(step) {
    state.copSeenThisFrame = false
    const cars = pools.vehicles.items
    const peds = pools.peds.items

    state.ambulanceQueueTimer -= step
    if (state.ambulanceQueueTimer <= 0) {
      state.ambulanceQueueTimer = 0.8
      if (state.ambulanceQueue.length > 0) processAmbulanceQueue()
    }

    for (let i = 0; i < cars.length; i++) {
      const v = cars[i]
      if (!v.active) continue

      // ACTIVE BUBBLE: no physics/AI outside BUBBLE_R; discard non-persistent cars beyond DESPAWN_R
      if (v.id !== state.playerCarId) {
        const dBubble = hypot2(state.px - v.x, state.py - v.y)
        if (dBubble > BUBBLE_R) {
          v.frozen = true
          if (dBubble > DESPAWN_R && !isPersistentVehicle(v)) v.active = false
          continue
        }
      }
      v.frozen = false

      if (v.crashCooldown > 0) v.crashCooldown = Math.max(0, v.crashCooldown - step)
      if (v.swerveTimer > 0) v.swerveTimer = Math.max(0, v.swerveTimer - step)
      if (v.isPolice && (state.wantedStars > 0 || v.isRoadblock)) {
        v.sirenPhase += step * 11
      } else if (v.isAmbulance && (v.targetPedId > 0 || v.id === state.playerCarId)) {
        v.sirenPhase += step * 12
      }

      // Progressive structural damage visuals: hood smoke (<52% HP), heavy smoke & sparks (<26% HP), burning engine fire at 0 HP (2.6s countdown!)
      if (v.hp <= 0) {
        if (v.fireTimer <= 0) {
          v.fireTimer = VEHICLE_FIRE_DURATION
          if (v.id === state.playerCarId) {
            showToast('ENGINE ON FIRE! 2x TAP BAIL!', '#EF4444')
          }
        }
        v.fireTimer -= step
        v.smokeTimer -= step
        if (v.smokeTimer <= 0) {
          v.smokeTimer = 0.08
          const hx = v.x + Math.cos(v.angle) * (v.w * 0.32)
          const hy = v.y + Math.sin(v.angle) * (v.w * 0.32)
          spawnParticleBurst(hx, hy, '#F97316', 2, 46)
          spawnParticleBurst(hx, hy, '#334155', 1, 26)
        }
        if (v.fireTimer <= 0) {
          explodeVehicle(v)
          continue
        }
      } else if (v.hp < v.maxHp * 0.52) {
        v.smokeTimer -= step
        if (v.smokeTimer <= 0) {
          const critical = v.hp < v.maxHp * 0.26
          v.smokeTimer = critical ? 0.11 : 0.24
          const hx = v.x + Math.cos(v.angle) * (v.w * 0.32)
          const hy = v.y + Math.sin(v.angle) * (v.w * 0.32)
          spawnParticleBurst(hx, hy, critical ? '#475569' : '#94A3B8', 1, 20)
          if (critical && Math.random() < 0.55) {
            spawnParticleBurst(hx, hy, '#F97316', 1, 48)
          }
        }
      }

      if (v.id === state.playerCarId) continue

      const dPlayer = hypot2(state.px - v.x, state.py - v.y)
      const prevX = v.x
      const prevY = v.y
      const prevAngle = v.angle
      v.waitingAtLight = false
      v.stoppedForRedLight = false
      v.brakeLight = false
      v.driftAmount = 0

      // ---- AUTOMATIC DEADLOCK RESOLVER (2.5s Priority Reverse/Steer, 6.0s Hard Unblock) ----
      const isActiveAiDriver = v.occupied && !v.isRoadblock && !(v.isAmbulance && v.medSpawned)
      if (isActiveAiDriver && v.stuckTimer >= 6.0) {
        relocateDeadlockedVehicle(v, cars)
        continue
      }

      let deadlockIgnoreId = 0
      if (isActiveAiDriver && v.reverseTimer <= 0 && v.stuckTimer >= 2.5) {
        const blocker =
          (v.deadlockBlockerId > 0 ? findVehicleById(v.deadlockBlockerId) : null) ||
          findNearestDeadlockBlocker(v, cars)
        // Assign priority by Vehicle ID: higher ID proceeds cleanly; lower ID (or any AI blocked by player/parked car/wall) reverses & steers away!
        const isLowerPriority =
          !blocker ||
          !blocker.active ||
          blocker.id === state.playerCarId ||
          !blocker.occupied ||
          v.id < blocker.id
        if (isLowerPriority) {
          v.reverseTimer = 1.15
          v.reverseSteer = (v.id & 1) ? 1 : -1
        } else {
          // Higher-priority vehicle gets brief right-of-way while lower-priority car reverses away
          deadlockIgnoreId = blocker.id
        }
      }

      if (isActiveAiDriver && v.reverseTimer > 0) {
        v.reverseTimer = Math.max(0, v.reverseTimer - step)
        v.brakeLight = true
        const bfx = Math.cos(v.angle)
        const bfy = Math.sin(v.angle)
        const rearX = v.x - bfx * (v.w * 0.5 + 16)
        const rearY = v.y - bfy * (v.w * 0.5 + 16)
        let rearBlocked = collidesWorldSolid(map, rearX, rearY, v.h * 0.5 + 2, true)
        if (!rearBlocked) {
          for (let k = 0; k < cars.length; k++) {
            const o = cars[k]
            if (!o.active || o.id === v.id) continue
            if (distSq(rearX, rearY, o.x, o.y) < (o.w * 0.5 + 14) * (o.w * 0.5 + 14)) {
              rearBlocked = true
              break
            }
          }
        }
        v.angle = normalizeAngle(v.angle + v.reverseSteer * 1.48 * step)
        if (!rearBlocked) {
          const revSpd = -54
          v.speed = 54
          v.vx = Math.cos(v.angle) * revSpd
          v.vy = Math.sin(v.angle) * revSpd
          v.x += v.vx * step
          v.y += v.vy * step
          resolveVehicleWorldCollision(v)
        } else {
          v.speed = 0
          v.vx = 0
          v.vy = 0
        }
        if (v.reverseTimer <= 0) {
          const gxR = clamp(Math.floor(v.x / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
          const gyR = clamp(Math.floor(v.y / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
          const newDir = ((Math.round(v.angle / (Math.PI / 2)) % 4) + 4) % 4
          v.aiDir = pickOpenTrafficDir(gxR, gyR, newDir, 0)
        }
        updateVehicleLeanState(v, normalizeAngle(v.angle - prevAngle), step)
        // Keep tracking stuckTimer if reverse failed to free the vehicle so the 6.0s escape still triggers!
        const revMoved = hypot2(v.x - prevX, v.y - prevY)
        if (revMoved < 10 * step) v.stuckTimer += step
        continue
      }

      if (v.isAmbulance && v.occupied && v.targetPedId > 0) {
        // Cautious EMS Ambulance AI: checks occupied intersections & forward braking sensor before proceeding!
        const targetPed = findPedById(v.targetPedId)
        if (!targetPed || !targetPed.active || targetPed.downTimer <= 0) {
          if (!v.medSpawned) {
            v.targetPedId = 0
            processAmbulanceQueue()
          }
        }
        if (v.medSpawned) {
          // Wait parked while Paramedic treats patient; depart cleanly once Paramedic boards!
          v.brakeLight = true
          v.waitingAtLight = true
          v.stoppedForRedLight = true
          v.speed = Math.max(0, v.speed - 360 * step)
          let medActive = false
          for (let k = 0; k < peds.length; k++) {
            if (peds[k].active && peds[k].role === 'PARAMEDIC' && peds[k].ambulanceId === v.id) {
              medActive = true
              break
            }
          }
          if (!medActive) {
            v.targetPedId = 0
            v.medSpawned = false
            v.departTimer = 2.0
            processAmbulanceQueue()
          }
        } else if (targetPed && targetPed.active && targetPed.downTimer > 0) {
          const distTarget = hypot2(targetPed.x - v.x, targetPed.y - v.y)
          if (distTarget < 96) {
            v.brakeLight = true
            v.waitingAtLight = true
            v.stoppedForRedLight = true
            v.speed = Math.max(0, v.speed - 380 * step)
            if (v.speed < 18) {
              v.medSpawned = true
              const sa = v.angle + Math.PI / 2
              const med = spawnPed('PARAMEDIC', v.x + Math.cos(sa) * 24, v.y + Math.sin(sa) * 24, true, '')
              if (med) {
                med.reviveTargetId = targetPed.id
                med.ambulanceId = v.id
                med.reviveTimer = 0
              }
            }
          } else {
            let gx = targetPed.x
            let gy = targetPed.y
            const interBlocked = isUpcomingIntersectionBlocked(v, cars, deadlockIgnoreId)
            const obs = scanForwardObstacle(v, cars, peds, deadlockIgnoreId)
            let ta = Math.atan2(gy - v.y, gx - v.x)
            const cruiseCap = distTarget < 185 ? 74 : Math.min(126, v.cruiseSpeed)
            if (interBlocked.blocked) {
              v.brakeLight = true
              v.deadlockBlockerId = interBlocked.blockerId
              v.speed = Math.max(0, v.speed - 440 * step)
              if (v.speed < 6) v.speed = 0
            } else if (obs.blocked && (obs.kind === 'PLAYER' || obs.kind === 'PED' || obs.kind === 'CAR')) {
              // Strict forward braking to full stop (speed = 0) instead of creeping into a pile-up!
              v.brakeLight = true
              v.deadlockBlockerId = obs.blockerId || 0
              v.speed = Math.max(0, v.speed - 440 * step)
              if (v.speed < 6) v.speed = 0
            } else {
              v.deadlockBlockerId = 0
              let targetSpd = deadlockIgnoreId ? Math.min(cruiseCap, 72) : cruiseCap
              if (obs.blocked && obs.swerveDir !== 0) {
                ta = v.angle + obs.swerveDir * 0.56
                targetSpd = Math.min(targetSpd, 62)
                v.brakeLight = v.speed > targetSpd + 10
              } else if (obs.blocked) {
                targetSpd = 0
                v.brakeLight = true
              }
              v.angle = lerpAngle(v.angle, ta, step * (v.turnRate * 0.78))
              if (v.speed > targetSpd) {
                v.speed = Math.max(targetSpd, v.speed - 360 * step)
              } else {
                v.speed = Math.min(targetSpd, v.speed + v.accel * 0.75 * step)
              }
            }
            v.vx = Math.cos(v.angle) * v.speed
            v.vy = Math.sin(v.angle) * v.speed
            v.x += v.vx * step
            v.y += v.vy * step
            const wRes = resolveVehicleWorldCollision(v)
            if (wRes.hit) {
              v.angle += 0.65
              v.speed *= 0.35
            }
          }
        }
      } else if (v.isAmbulance && v.occupied && v.targetPedId === 0 && !v.medSpawned && dPlayer > 560) {
        // Off-screen finished ambulance despawns cleanly if another ambulance already exists
        if (pools.vehicles.countActive(function (c) { return c.isAmbulance }) > 1 && state.ambulanceQueue.length === 0) {
          v.active = false
          continue
        }
      } else if (v.isPolice && !v.isRoadblock && state.wantedStars > 0) {
        // Fair Police Line-of-Sight + Intersection Occupancy & Forward Braking Sensor!
        const seesPlayer = dPlayer < POLICE_SIGHT_RADIUS && hasLineOfSight(map, v.x, v.y, state.px, state.py)
        if (seesPlayer) {
          state.copSeenThisFrame = true
          state.lastKnownX = state.px
          state.lastKnownY = state.py
          state.hasLastKnownPos = true
        }

        // Exit cruiser to pursue on foot when close and visible
        if (seesPlayer && !v.copSpawned && dPlayer < 120 && (state.playerCarId === null || dPlayer < 72)) {
          v.copSpawned = true
          v.occupied = false
          v.speed *= 0.25
          v.brakeLight = true
          const sa = v.angle + Math.PI / 2
          spawnPed('COP', v.x + Math.cos(sa) * 22, v.y + Math.sin(sa) * 22, false, '')
          continue
        }

        if (v.occupied) {
          let targetX = state.hasLastKnownPos ? state.lastKnownX : state.px
          let targetY = state.hasLastKnownPos ? state.lastKnownY : state.py

          if (!seesPlayer && state.hasLastKnownPos) {
            const distLast = hypot2(targetX - v.x, targetY - v.y)
            if (distLast < 95) {
              v.searchAngle = (v.searchAngle || 0) + step * 1.15
              targetX = state.lastKnownX + Math.cos(v.searchAngle) * 78
              targetY = state.lastKnownY + Math.sin(v.searchAngle) * 78
            }
          }

          const interBlocked = isUpcomingIntersectionBlocked(v, cars, deadlockIgnoreId)
          const obs = scanForwardObstacle(v, cars, peds, deadlockIgnoreId)
          let ta = Math.atan2(targetY - v.y, targetX - v.x)

          // Police do NOT enter blocked intersections or pile into stopped cars ahead!
          const blockedByTrafficCar = obs.blocked && obs.kind === 'CAR' && obs.blockerId !== state.playerCarId
          if (interBlocked.blocked && interBlocked.blockerId !== state.playerCarId) {
            v.brakeLight = true
            v.deadlockBlockerId = interBlocked.blockerId
            v.speed = Math.max(0, v.speed - 440 * step)
            if (v.speed < 6) v.speed = 0
          } else if (blockedByTrafficCar) {
            v.brakeLight = true
            v.deadlockBlockerId = obs.blockerId
            v.speed = Math.max(0, v.speed - 440 * step)
            if (v.speed < 6) v.speed = 0
          } else {
            v.deadlockBlockerId = 0
            if (obs.blocked && (obs.kind === 'PROP' || obs.kind === 'WALL') && obs.swerveDir !== 0) {
              ta = v.angle + obs.swerveDir * 0.6
            }
            v.angle = lerpAngle(v.angle, ta, step * (v.turnRate * 0.78))
            const turnDiff = Math.abs(normalizeAngle(ta - v.angle))
            const turnPenalty = turnDiff > 0.7 ? 0.65 : 1.0
            const patrolFactor = seesPlayer ? 1.0 : 0.78
            const spdCap = deadlockIgnoreId ? Math.min(v.maxSpeed * 0.65, 110) : v.maxSpeed * turnPenalty * patrolFactor
            v.speed = Math.min(spdCap, v.speed + v.accel * step)
            if (turnDiff > 0.55 && v.speed > 130) {
              v.driftAmount = 0.25
              emitDualSkidMarks(v, 0.28)
            }
          }
          v.vx = Math.cos(v.angle) * v.speed
          v.vy = Math.sin(v.angle) * v.speed
          v.x += v.vx * step
          v.y += v.vy * step
          handleVehicleBreakableProps(v)
          const wRes = resolveVehicleWorldCollision(v)
          if (wRes.hit) {
            v.angle += 0.9
            v.speed *= 0.42
          }
        } else {
          v.speed = Math.max(0, v.speed - 240 * step)
          v.vx = Math.cos(v.angle) * v.speed
          v.vy = Math.sin(v.angle) * v.speed
        }
      } else if (v.occupied && !v.isRoadblock) {
        // Smart Directional Traffic AI: Right-Hand Lanes, Intersection Entry Check, 1.5x Braking Sensor & Bridge Routing
        v.aiTimer -= step
        const gxCurr = clamp(Math.floor(v.x / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
        const gyCurr = clamp(Math.floor(v.y / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
        const rwX = getRoadWidthAt(gxCurr)
        const rwY = getRoadWidthAt(gyCurr)
        const lx = ((v.x % CELL_SIZE) + CELL_SIZE) % CELL_SIZE
        const ly = ((v.y % CELL_SIZE) + CELL_SIZE) % CELL_SIZE
        const inInter = lx < rwX && ly < rwY

        if (inInter) {
          // Immediately redirect if straight ahead leads off perimeter or into an unbridged water channel!
          if (!isValidTrafficExit(gxCurr, gyCurr, v.aiDir)) {
            v.aiDir = pickOpenTrafficDir(gxCurr, gyCurr, v.aiDir, 0)
            v.aiTimer = 1.4
          } else if (v.aiTimer <= 0) {
            v.aiTimer = 1.6 + Math.random() * 1.4
            v.aiDir = pickOpenTrafficDir(gxCurr, gyCurr, v.aiDir, 0.3)
          }
        }

        const redStop = shouldStopAtTrafficLight(v)
        const interBlocked = isUpcomingIntersectionBlocked(v, cars, deadlockIgnoreId)
        const obs = scanForwardObstacle(v, cars, peds, deadlockIgnoreId)

        if (redStop) {
          v.waitingAtLight = true
          v.stoppedForRedLight = true
          v.brakeLight = true
          v.waitTimer = 0
          v.deadlockBlockerId = 0
          v.speed = Math.max(0, v.speed - 420 * step)
          if (v.speed < 6) v.speed = 0
        } else if (interBlocked.blocked) {
          // Do NOT enter occupied/blocked intersection: stop cleanly behind stop line and wait until it clears!
          v.brakeLight = true
          v.deadlockBlockerId = interBlocked.blockerId
          v.speed = Math.max(0, v.speed - 440 * step)
          if (v.speed < 6) v.speed = 0
        } else if (obs.blocked && (obs.kind === 'PLAYER' || obs.kind === 'PED' || obs.kind === 'CAR')) {
          // Forward braking sensor (>= 1.5x car length): smoothly brake to complete stop (speed = 0), NO creeping!
          v.brakeLight = true
          v.deadlockBlockerId = obs.blockerId || 0
          v.speed = Math.max(0, v.speed - 440 * step)
          if (v.speed < 6) v.speed = 0
        } else if (obs.blocked && obs.swerveDir !== 0) {
          // Avoid static curb pole/wall gently
          v.deadlockBlockerId = 0
          v.swerveDir = obs.swerveDir
          v.swerveTimer = 0.45
          const evadeAng = v.aiDir * (Math.PI / 2) + obs.swerveDir * 0.52
          v.angle = lerpAngle(v.angle, evadeAng, step * 6.8)
          v.speed = Math.min(v.cruiseSpeed * 0.65, v.speed + 140 * step)
        } else if (obs.blocked) {
          // Solid obstacle directly ahead with no swerve room -> full stop (deadlock resolver will reverse away at 2.5s!)
          v.brakeLight = true
          v.deadlockBlockerId = obs.blockerId || 0
          v.speed = Math.max(0, v.speed - 420 * step)
          if (v.speed < 6) v.speed = 0
        } else if (v.swerveTimer > 0) {
          v.deadlockBlockerId = 0
          const mergeAng = v.aiDir * (Math.PI / 2) + v.swerveDir * 0.22
          v.angle = lerpAngle(v.angle, mergeAng, step * 5.6)
          v.speed = Math.min(v.cruiseSpeed * 0.85, v.speed + 160 * step)
        } else {
          v.deadlockBlockerId = 0
          v.waitTimer = Math.max(0, (v.waitTimer || 0) - step * 2)
          let desiredAng = v.aiDir * (Math.PI / 2)

          // Roundabout right-hand counter-clockwise flow around central island
          let onRoundabout = false
          const rbs = map.roundabouts || []
          for (let r = 0; r < rbs.length; r++) {
            const rb = rbs[r]
            const rdx = v.x - rb.x
            const rdy = v.y - rb.y
            const rDist = hypot2(rdx, rdy)
            if (rDist < rb.outerR + 8 && rDist > 4) {
              const targetRingR = (rb.outerR + rb.islandR) * 0.52
              const radialErr = targetRingR - rDist
              const tx = -rdy / rDist + (rdx / rDist) * clamp(radialErr * 0.04, -0.45, 0.45)
              const ty = rdx / rDist + (rdy / rDist) * clamp(radialErr * 0.04, -0.45, 0.45)
              const exitX = Math.cos(desiredAng)
              const exitY = Math.sin(desiredAng)
              if (tx * exitX + ty * exitY < 0.72) {
                desiredAng = Math.atan2(ty, tx)
                onRoundabout = true
              }
              break
            }
          }

          // Smooth right-hand lane alignment along streets, boulevards & bridges!
          if (!onRoundabout) {
            if (v.aiDir === 0 || v.aiDir === 2) {
              const snapGy = clamp(Math.round((v.y - STREET_W * 0.5) / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
              const laneY = getRightHandLaneCoord(snapGy, v.aiDir)
              const latErr = laneY - v.y
              const corr = clamp(latErr * 0.022, -0.34, 0.34)
              desiredAng = v.aiDir === 0 ? corr : Math.PI - corr
            } else {
              const snapGx = clamp(Math.round((v.x - STREET_W * 0.5) / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
              const laneX = getRightHandLaneCoord(snapGx, v.aiDir)
              const latErr = laneX - v.x
              const corr = clamp(latErr * 0.022, -0.34, 0.34)
              desiredAng = v.aiDir === 1 ? (Math.PI / 2) - corr : (-Math.PI / 2) + corr
            }
          }

          v.angle = lerpAngle(v.angle, desiredAng, step * 6.2)
          const targetCruise = deadlockIgnoreId ? v.cruiseSpeed * 0.62 : (onRoundabout ? v.cruiseSpeed * 0.78 : v.cruiseSpeed)
          v.speed = Math.min(targetCruise, v.speed + 170 * step)
        }

        v.vx = Math.cos(v.angle) * v.speed
        v.vy = Math.sin(v.angle) * v.speed
        v.x += v.vx * step
        v.y += v.vy * step
        handleVehicleBreakableProps(v)
        const wRes = resolveVehicleWorldCollision(v)
        if (wRes.hit) {
          v.aiDir = pickOpenTrafficDir(gxCurr, gyCurr, (v.aiDir + 1) % 4, 0)
          v.speed *= 0.3
        }
      } else {
        v.speed = Math.max(0, v.speed - 220 * step)
        v.vx = Math.cos(v.angle) * v.speed
        v.vy = Math.sin(v.angle) * v.speed
        if (v.speed > 4) {
          v.x += v.vx * step
          v.y += v.vy * step
          handleVehicleBreakableProps(v)
          resolveVehicleWorldCollision(v)
        }
        if (v.isPolice && v.isRoadblock && dPlayer < POLICE_SIGHT_RADIUS && hasLineOfSight(map, v.x, v.y, state.px, state.py)) {
          state.copSeenThisFrame = true
          state.lastKnownX = state.px
          state.lastKnownY = state.py
          state.hasLastKnownPos = true
        }
      }

      // Smooth turn lean / wheel steering frame for AI cars too!
      updateVehicleLeanState(v, normalizeAngle(v.angle - prevAngle), step)

      // Track stuckTimer for deadlock resolution (paused ONLY when lawfully waiting at a red light or parked EMS)
      if (isActiveAiDriver && !v.stoppedForRedLight) {
        const moved = hypot2(v.x - prevX, v.y - prevY)
        if (moved < 10 * step) {
          v.stuckTimer += step
        } else {
          v.stuckTimer = Math.max(0, v.stuckTimer - step * 2.0)
        }
      } else {
        v.stuckTimer = 0
      }

      // Despawn far non-mission / non-responding cars to recycle pool cleanly
      if (!v.isMissionTarget && !(v.isAmbulance && v.targetPedId > 0) && dPlayer > 1020) {
        v.active = false
      }
    }
  }

  // ---- STRICT PRE-RENDER MULTI-PASS SOLID COLLISION SOLVER ----
  // Enforces hard MTV separation for Car-vs-Car (SAT OBB), Car-vs-Building (3-circle),
  // On-Foot Player-vs-Car (Circle-vs-OBB), and Ped-vs-Car so NOTHING ever walks or drives through cars!
  function enforceAllSolidCollisions() {
    const cars = pools.vehicles.items
    const peds = pools.peds.items

    // 1. 4-Iteration Strict Vehicle-vs-Vehicle SAT OBB MTV Separation + Damped Inelastic Contact (Zero Overlap, Zero Jitter!)
    for (let iter = 0; iter < 4; iter++) {
      for (let i = 0; i < cars.length; i++) {
        const a = cars[i]
        if (!a.active || a.frozen) continue
        for (let j = i + 1; j < cars.length; j++) {
          const b = cars[j]
          if (!b.active || b.frozen) continue
          const hit = testVehicleObbOverlap(a, b)
          if (!hit) continue

          const invA = 1 / (a.mass || 1)
          const invB = 1 / (b.mass || 1)
          const invSum = invA + invB
          // Strict positional separation with safety buffer so vehicles never clip or stack
          const sepDist = hit.depth + 1.2
          const pushA = sepDist * (invA / invSum)
          const pushB = sepDist * (invB / invSum)

          a.x -= hit.nx * pushA
          a.y -= hit.ny * pushA
          b.x += hit.nx * pushB
          b.y += hit.ny * pushB

          // Clamp both cars against buildings; if one hits a wall, push the other completely clear!
          const wallA = resolveVehicleWorldCollision(a)
          const wallB = resolveVehicleWorldCollision(b)
          if (wallA.hit && !wallB.hit) {
            const reHit = testVehicleObbOverlap(a, b)
            if (reHit) {
              b.x += reHit.nx * (reHit.depth + 1.2)
              b.y += reHit.ny * (reHit.depth + 1.2)
              resolveVehicleWorldCollision(b)
            }
          } else if (wallB.hit && !wallA.hit) {
            const reHit = testVehicleObbOverlap(a, b)
            if (reHit) {
              a.x -= reHit.nx * (reHit.depth + 1.2)
              a.y -= reHit.ny * (reHit.depth + 1.2)
              resolveVehicleWorldCollision(a)
            }
          }

          // Record deadlock blocker IDs for AI cars in contact
          if (a.id !== state.playerCarId && a.deadlockBlockerId === 0) a.deadlockBlockerId = b.id
          if (b.id !== state.playerCarId && b.deadlockBlockerId === 0) b.deadlockBlockerId = a.id

          // Damped contact: zero out velocity component into the collision normal so cars NEVER jitter/vibrate!
          if (iter === 0) {
            const rvx = a.vx - b.vx
            const rvy = a.vy - b.vy
            const relVn = rvx * hit.nx + rvy * hit.ny
            const impact = Math.max(0, relVn)

            if (relVn > 0) {
              // Strictly inelastic damped contact (0.0 restitution below 110 px/s, tiny 0.06 on hard crashes)
              const restitution = impact >= 110 ? 0.06 : 0.0
              const jImp = ((1 + restitution) * relVn) / invSum
              a.vx -= jImp * invA * hit.nx
              a.vy -= jImp * invA * hit.ny
              b.vx += jImp * invB * hit.nx
              b.vy += jImp * invB * hit.ny
            }

            // Explicitly zero any remaining velocity component pointing into the collision normal
            const aVn = a.vx * hit.nx + a.vy * hit.ny
            if (aVn > 0) {
              a.vx -= aVn * hit.nx
              a.vy -= aVn * hit.ny
            }
            const bVn = b.vx * hit.nx + b.vy * hit.ny
            if (bVn < 0) {
              b.vx -= bVn * hit.nx
              b.vy -= bVn * hit.ny
            }

            // Sync scalar forward speed cleanly from damped projected velocity (snaps tiny creep to 0!)
            const aFwd = a.vx * Math.cos(a.angle) + a.vy * Math.sin(a.angle)
            const bFwd = b.vx * Math.cos(b.angle) + b.vy * Math.sin(b.angle)
            a.speed = Math.abs(aFwd) < 8 ? 0 : clamp(a.id === state.playerCarId ? aFwd : Math.max(0, aFwd * 0.65), -a.maxSpeed * 0.4, a.maxSpeed)
            b.speed = Math.abs(bFwd) < 8 ? 0 : clamp(b.id === state.playerCarId ? bFwd : Math.max(0, bFwd * 0.65), -b.maxSpeed * 0.4, b.maxSpeed)
            if (a.speed === 0) { a.vx = 0; a.vy = 0 }
            if (b.speed === 0) { b.vx = 0; b.vy = 0 }

            if (impact >= 145 && (a.crashCooldown <= 0 || b.crashCooldown <= 0)) {
              const aiAmbInvolved =
                (a.isAmbulance && a.id !== state.playerCarId) ||
                (b.isAmbulance && b.id !== state.playerCarId)
              a.crashCooldown = 0.32
              b.crashCooldown = 0.32
              if (!aiAmbInvolved) {
                const dmgA = Math.min(a.maxHp * 0.14, ((impact - 125) * 0.11) / a.ramPower)
                const dmgB = Math.min(b.maxHp * 0.14, ((impact - 125) * 0.11) / b.ramPower)
                a.hp = Math.max(0, a.hp - dmgA)
                b.hp = Math.max(0, b.hp - dmgB)
                if (a.hp <= 0 && a.fireTimer <= 0) {
                  a.fireTimer = VEHICLE_FIRE_DURATION
                  if (a.id === state.playerCarId) showToast('ENGINE ON FIRE! 2x TAP BAIL!', '#EF4444')
                }
                if (b.hp <= 0 && b.fireTimer <= 0) {
                  b.fireTimer = VEHICLE_FIRE_DURATION
                  if (b.id === state.playerCarId) showToast('ENGINE ON FIRE! 2x TAP BAIL!', '#EF4444')
                }
                spawnParticleBurst((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, '#FDE047', 5, 90)
                if (cb.sound && (a.id === state.playerCarId || b.id === state.playerCarId)) {
                  cb.sound('hit')
                }
                if (impact >= 185) alertNearbyPeds((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, 200)
              }

              if (
                impact > 170 &&
                state.crimeCooldown <= 0 &&
                ((a.id === state.playerCarId && b.isPolice) || (b.id === state.playerCarId && a.isPolice))
              ) {
                commitCrime(24, 1, { forceAlert: true })
              }

              if (impact >= 240) {
                if (a.id === state.playerCarId) {
                  ejectPlayerFromCar(a, -hit.nx, -hit.ny, impact)
                } else if (b.id === state.playerCarId) {
                  ejectPlayerFromCar(b, hit.nx, hit.ny, impact)
                }
              }
            }
          }
        }
      }
    }

    // Keep centered camera locked strictly to resolved player vehicle position
    if (state.playerCarId !== null) {
      const pCar = findVehicleById(state.playerCarId)
      if (pCar) {
        state.px = pCar.x
        state.py = pCar.y
      }
    }

    // 2. 2-Iteration Strict On-Foot Player vs. Every Vehicle OBB MTV Separation
    if (state.playerCarId === null) {
      for (let iter = 0; iter < 2; iter++) {
        for (let i = 0; i < cars.length; i++) {
          const v = cars[i]
          if (!v.active || v.frozen) continue
          const sep = resolveCircleVsVehicle(state.px, state.py, 9.5, v)
          if (sep) {
            const safeP = resolveWorldCollision(map, sep.x, sep.y, 9.5)
            state.px = safeP.x
            state.py = safeP.y
            if (iter === 0 && v.speed > 85) {
              hurtPlayer(v.isPolice ? 16 : 11)
              state.playerStunTimer = Math.max(state.playerStunTimer, 0.38)
              state.pKnockVx = sep.nx * 120
              state.pKnockVy = sep.ny * 120
              v.speed *= 0.45
            }
          }
        }
      }
    }

    // 3. 2-Iteration Strict Standing Pedestrians vs. Every Vehicle OBB MTV Separation
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i]
      if (!p.active || p.frozen || p.downTimer > 0) continue
      for (let c = 0; c < cars.length; c++) {
        const car = cars[c]
        if (!car.active || car.frozen) continue
        const sep = resolveCircleVsVehicle(p.x, p.y, 7.5, car)
        if (sep) {
          // AI Ambulances yield cleanly and never run over bystanders!
          if (car.isAmbulance && car.id !== state.playerCarId) {
            car.speed *= 0.2
            car.brakeLight = true
            const safePed = resolveWorldCollision(map, sep.x + sep.nx * 4, sep.y + sep.ny * 4, 7.5)
            p.x = safePed.x
            p.y = safePed.y
            p.angle = Math.atan2(sep.ny, sep.nx)
          } else if (car.speed > 95) {
            if (car.id === state.playerCarId && cb.sound) cb.sound('hit')
            killPed(p, car.id === state.playerCarId, 'FATAL')
            break
          } else if (car.speed > 55) {
            if (car.id === state.playerCarId && cb.sound) cb.sound('hit')
            killPed(p, car.id === state.playerCarId, 'KNOCKED_OUT')
            break
          } else {
            const safePed = resolveWorldCollision(map, sep.x, sep.y, 7.5)
            p.x = safePed.x
            p.y = safePed.y
            p.angle = Math.atan2(sep.ny, sep.nx)
          }
        }
      }
    }

    // 4. On-Foot Player vs. Standing NPC Reactive Shove & Hard Sprint Knockdown!
    if (state.playerCarId === null) {
      for (let i = 0; i < peds.length; i++) {
        const p = peds[i]
        if (!p.active || p.frozen || p.downTimer > 0 || p.knockdownTimer > 0) continue
        const dx = p.x - state.px
        const dy = p.y - state.py
        const d2 = dx * dx + dy * dy
        if (d2 >= 16 * 16) continue
        const d = Math.sqrt(d2) || 0.001
        const nx = dx / d
        const ny = dy / d
        const sep = 16.2 - d
        const safeP = resolveWorldCollision(map, p.x + nx * sep, p.y + ny * sep, 7.5)
        p.x = safeP.x
        p.y = safeP.y

        if (p.shoveCooldown <= 0 && p.role !== 'PARAMEDIC' && state.pMoveSpeed >= 12) {
          if (state.pMoveSpeed >= 68) {
            // Hard sprint collision -> temporary knockdown before fleeing or fighting back!
            p.knockdownTimer = 1.55
            p.shoveCooldown = 2.2
            p.animState = 'DOWN'
            const pushed = resolveWorldCollision(map, p.x + nx * 12, p.y + ny * 12, 7.5)
            p.x = pushed.x
            p.y = pushed.y
            spawnParticleBurst(p.x, p.y, '#CBD5E1', 4, 55)
            if (cb.sound) cb.sound('hit')
          } else {
            // Light walk bump -> gentle shove; NPC may panic or draw concealed Bat/Pistol!
            p.shoveCooldown = 0.9
            const pushed = resolveWorldCollision(map, p.x + nx * 7, p.y + ny * 7, 7.5)
            p.x = pushed.x
            p.y = pushed.y
            if ((p.concealedWeapon || p.role === 'GANG') && Math.random() < 0.52) {
              provokeNpc(p)
            } else if (Math.random() < 0.45) {
              p.panicTimer = 3.2
              p.panicFromX = state.px
              p.panicFromY = state.py
            }
          }
        }
      }
    }
  }

  function findPedById(id) {
    if (!id) return null
    const peds = pools.peds.items
    for (let i = 0; i < peds.length; i++) {
      if (peds[i].active && peds[i].id === id) return peds[i]
    }
    return null
  }

  function maybeStartAmbientStreetBrawl(peds) {
    let brawlers = 0
    for (let i = 0; i < peds.length; i++) {
      if (peds[i].active && peds[i].fightTargetId > 0) brawlers++
    }
    if (brawlers >= 4) return

    for (let i = 0; i < peds.length; i++) {
      const a = peds[i]
      if (!a.active || a.downTimer > 0 || (a.role !== 'GANG' && a.role !== 'CIV') || a.fightTargetId !== 0 || a.panicTimer > 0) continue
      if (distSq(a.x, a.y, state.px, state.py) > 360 * 360) continue
      for (let j = i + 1; j < peds.length; j++) {
        const b = peds[j]
        if (!b.active || b.downTimer > 0 || (b.role !== 'GANG' && b.role !== 'CIV') || b.fightTargetId !== 0 || b.panicTimer > 0) continue
        if (a.role === 'CIV' && b.role === 'CIV') continue // At least one gang/tough starts the brawl
        if (distSq(a.x, a.y, b.x, b.y) < 115 * 115) {
          a.fightTargetId = b.id
          b.fightTargetId = a.id
          alertNearbyPeds((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, 110)
          return
        }
      }
    }
  }

  // Active Pedestrian Self-Preservation: detect oncoming fast vehicles in a danger cone & leap toward inner sidewalk!
  function checkPedVehicleDodge(p, cars) {
    if (p.dodgeTimer > 0) return false
    for (let c = 0; c < cars.length; c++) {
      const v = cars[c]
      if (!v.active || v.speed < 52) continue
      const dx = p.x - v.x
      const dy = p.y - v.y
      const d2 = dx * dx + dy * dy
      if (d2 > 142 * 142 || d2 < 4) continue
      const fx = Math.cos(v.angle)
      const fy = Math.sin(v.angle)
      const ahead = dx * fx + dy * fy
      if (ahead < 4 || ahead > 134) continue
      const latSigned = -dx * fy + dy * fx
      if (Math.abs(latSigned) > 38) continue

      // Choose perpendicular sidestep direction away from the vehicle's trajectory (prefer inner sidewalk / away from road center)
      let side = latSigned >= 0 ? 1 : -1
      if (Math.abs(latSigned) < 8) {
        const rp = nearestRoadPoint(map, p.x, p.y)
        const rxA = -fy
        const ryA = fx
        const dA = hypot2(p.x + rxA * 26 - rp.x, p.y + ryA * 26 - rp.y)
        const dB = hypot2(p.x - rxA * 26 - rp.x, p.y - ryA * 26 - rp.y)
        side = dA >= dB ? 1 : -1
      }
      let rx = -fy * side
      let ry = fx * side
      if (collidesWorldSolid(map, p.x + rx * 28, p.y + ry * 28, 7.5)) {
        rx = -rx
        ry = -ry
      }
      const leapSpd = 178
      p.dodgeTimer = 0.44
      p.dodgeVx = rx * leapSpd
      p.dodgeVy = ry * leapSpd
      p.angle = Math.atan2(ry, rx)
      p.panicTimer = Math.max(p.panicTimer, 2.8)
      p.panicFromX = v.x
      p.panicFromY = v.y
      return true
    }
    return false
  }

  function updatePeds(step) {
    let copNearForBust = false
    const pCar = state.playerCarId !== null ? findVehicleById(state.playerCarId) : null
    const pSpd = pCar ? pCar.speed : 0
    const peds = pools.peds.items
    const cars = pools.vehicles.items

    state.brawlSpawnTimer -= step
    if (state.brawlSpawnTimer <= 0) {
      state.brawlSpawnTimer = 6.5 + Math.random() * 4.5
      maybeStartAmbientStreetBrawl(peds)
    }

    for (let i = 0; i < peds.length; i++) {
      const p = peds[i]
      if (!p.active) continue

      // ACTIVE BUBBLE: freeze peds outside BUBBLE_R, discard non-mission peds beyond DESPAWN_R
      const dBubble = hypot2(state.px - p.x, state.py - p.y)
      if (dBubble > BUBBLE_R) {
        p.frozen = true
        if (dBubble > DESPAWN_R && !p.missionTag) p.active = false
        continue
      }
      p.frozen = false

      // Handle knocked-out / fatal state countdown cleanly before recycling pool slot
      if (p.downTimer > 0) {
        p.downTimer -= step
        p.animState = 'DOWN'
        if (p.downTimer <= 0) {
          p.active = false
        }
        continue
      }

      if (p.shoveCooldown > 0) p.shoveCooldown = Math.max(0, p.shoveCooldown - step)

      // Handle temporary sprint-bump knockdown: gets back up, then flees or draws concealed weapon!
      if (p.knockdownTimer > 0) {
        p.knockdownTimer -= step
        p.animState = 'DOWN'
        p.moveSpeed = 0
        if (p.knockdownTimer <= 0) {
          p.knockdownTimer = 0
          if ((p.concealedWeapon || p.role === 'GANG' || p.role === 'COP') && Math.random() < 0.65) {
            provokeNpc(p)
          } else {
            p.panicTimer = 4.2
            p.panicFromX = state.px
            p.panicFromY = state.py
          }
        }
        continue
      }

      if (p.brawlCooldown > 0) p.brawlCooldown -= step
      if (p.meleeTimer > 0) p.meleeTimer = Math.max(0, p.meleeTimer - step)
      if (p.recoilTimer > 0) p.recoilTimer = Math.max(0, p.recoilTimer - step)
      p.moveSpeed = 0

      // Self-preservation hazard awareness: leap/sidestep rapidly out of oncoming fast vehicle trajectories!
      checkPedVehicleDodge(p, cars)
      if (p.dodgeTimer > 0) {
        p.dodgeTimer = Math.max(0, p.dodgeTimer - step)
        const res = moveWithSlide(p.x, p.y, p.dodgeVx * step, p.dodgeVy * step, 7)
        p.x = res.x
        p.y = res.y
        p.moveSpeed = 178
        p.walkPhase += step * 16
        p.animState = 'PANIC'
        continue
      }

      const dx = state.px - p.x
      const dy = state.py - p.y
      const d = hypot2(dx, dy)

      if (p.role === 'PARAMEDIC') {
        // Paramedic AI: rushes to downed NPC; revives KNOCKED_OUT NPCs, cannot revive FATAL!
        const patient = p.reviveTargetId > 0 ? findPedById(p.reviveTargetId) : null
        if (patient && patient.active && patient.downTimer > 0) {
          const tdx = patient.x - p.x
          const tdy = patient.y - p.y
          const td = hypot2(tdx, tdy)
          p.angle = Math.atan2(tdy, tdx)
          if (td > 22) {
            const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * p.speed * step, Math.sin(p.angle) * p.speed * step, 7)
            p.x = res.x
            p.y = res.y
            p.moveSpeed = p.speed
            p.walkPhase += step * 11
          } else {
            // Treating downed NPC on scene!
            p.reviveTimer += step
            p.meleeTimer = 0.12 // kneeling/CPR motion visual
            if (patient.downCause === 'KNOCKED_OUT' && p.reviveTimer >= 1.25) {
              // Revive unconscious NPC back to their feet!
              patient.downTimer = 0
              patient.downCause = ''
              patient.hp = Math.max(20, Math.round(patient.maxHp * 0.65))
              patient.animState = 'IDLE'
              patient.panicTimer = 3.4
              patient.panicFromX = state.px
              patient.panicFromY = state.py
              patient.ambulanceCalled = false
              spawnParticleBurst(patient.x, patient.y, '#4ADE80', 8, 70)
              if (hypot2(patient.x - state.px, patient.y - state.py) < 280) {
                showToast('PARAMEDIC REVIVED NPC!', '#4ADE80')
              }
              p.reviveTargetId = 0
              p.reviveTimer = 0
            } else if (patient.downCause === 'FATAL' && p.reviveTimer >= 0.95) {
              // Fatal injury cannot be revived
              spawnParticleBurst(patient.x, patient.y, '#94A3B8', 4, 40)
              if (hypot2(patient.x - state.px, patient.y - state.py) < 250) {
                showToast('FATAL — CANNOT REVIVE', '#94A3B8')
              }
              p.reviveTargetId = 0
              p.reviveTimer = 0
            }
          }
        } else {
          // Return to ambulance and board cleanly
          const amb = p.ambulanceId > 0 ? findVehicleById(p.ambulanceId) : null
          if (!amb || !amb.active || d > 820) {
            p.active = false
          } else {
            const adx = amb.x - p.x
            const ady = amb.y - p.y
            const ad = hypot2(adx, ady)
            p.angle = Math.atan2(ady, adx)
            if (ad < 32) {
              p.active = false
            } else {
              const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * p.speed * step, Math.sin(p.angle) * p.speed * step, 7)
              p.x = res.x
              p.y = res.y
              p.moveSpeed = p.speed
              p.walkPhase += step * 10
            }
          }
        }
      } else if (p.role === 'COP') {
        if (state.wantedStars > 0) {
          const seesPlayer = d < POLICE_SIGHT_RADIUS && hasLineOfSight(map, p.x, p.y, state.px, state.py)
          if (seesPlayer) {
            state.copSeenThisFrame = true
            state.lastKnownX = state.px
            state.lastKnownY = state.py
            state.hasLastKnownPos = true
          }
          const goalX = seesPlayer ? state.px : (state.hasLastKnownPos ? state.lastKnownX : p.x)
          const goalY = seesPlayer ? state.py : (state.hasLastKnownPos ? state.lastKnownY : p.y)
          const gdx = goalX - p.x
          const gdy = goalY - p.y
          const gd = hypot2(gdx, gdy)
          if (gd > 6) p.angle = Math.atan2(gdy, gdx)

          if (seesPlayer && d < 34 && pSpd < 34) copNearForBust = true
          if (gd > (seesPlayer ? 62 : 28)) {
            const spd = seesPlayer ? p.speed : p.speed * 0.78
            const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * spd * step, Math.sin(p.angle) * spd * step, 7)
            p.x = res.x
            p.y = res.y
            p.moveSpeed = spd
            p.walkPhase += step * 10.5
          }
          p.shootCooldown -= step
          if (seesPlayer && p.shootCooldown <= 0 && d < 215) {
            p.shootCooldown = Math.max(0.5, 1.4 - state.wantedStars * 0.16) + Math.random() * 0.35
            fireEnemyBullet(p, 7 + state.wantedStars)
          }
        } else {
          if (d > 480) p.active = false
        }
      } else if (p.role === 'ENEMY' || p.role === 'BOSS') {
        p.angle = Math.atan2(dy, dx)
        if (p.meleeOnly) {
          if (d > 24) {
            const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * p.speed * step, Math.sin(p.angle) * p.speed * step, 7)
            p.x = res.x
            p.y = res.y
            p.moveSpeed = p.speed
            p.walkPhase += step * 11
          } else {
            p.shootCooldown -= step
            if (p.shootCooldown <= 0) {
              p.shootCooldown = 0.75
              p.meleeTimer = 0.26
              hurtPlayer(9)
            }
          }
        } else {
          if (d > 95) {
            const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * p.speed * step, Math.sin(p.angle) * p.speed * step, 7)
            p.x = res.x
            p.y = res.y
            p.moveSpeed = p.speed
            p.walkPhase += step * 10
          }
          p.shootCooldown -= step
          if (p.shootCooldown <= 0 && d < 235) {
            p.shootCooldown = p.role === 'BOSS' ? 0.55 : 1.05 + Math.random() * 0.35
            fireEnemyBullet(p, p.role === 'BOSS' ? 14 : 9)
          }
        }
      } else if (p.fightTargetId === -1 && (p.role === 'GANG' || p.role === 'CIV')) {
        // Provoked Gang member or Armed Civilian retaliating with drawn Bat or 9mm Pistol!
        p.angle = Math.atan2(dy, dx)
        const hasGun = p.weaponId === 'PISTOL' || p.weaponId === 'SMG' || p.weaponId === 'SHOTGUN' || p.weaponId === 'RIFLE'
        if (!hasGun) {
          if (d > 24) {
            const chaseSpd = Math.max(54, p.speed * 1.28)
            const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * chaseSpd * step, Math.sin(p.angle) * chaseSpd * step, 7)
            p.x = res.x
            p.y = res.y
            p.moveSpeed = chaseSpd
            p.walkPhase += step * 10.5
          } else if (p.brawlCooldown <= 0) {
            p.brawlCooldown = 0.8
            p.meleeTimer = 0.26
            hurtPlayer(p.weaponId === 'BAT' ? 10 : 6)
          }
        } else {
          if (d > 98) {
            const chaseSpd = Math.max(52, p.speed * 1.2)
            const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * chaseSpd * step, Math.sin(p.angle) * chaseSpd * step, 7)
            p.x = res.x
            p.y = res.y
            p.moveSpeed = chaseSpd
            p.walkPhase += step * 9.5
          }
          p.shootCooldown -= step
          if (p.shootCooldown <= 0 && d < 215 && hasLineOfSight(map, p.x, p.y, state.px, state.py)) {
            p.shootCooldown = 1.15 + Math.random() * 0.4
            fireEnemyBullet(p, 8)
          }
        }
        if (d > 420) p.fightTargetId = 0
      } else if (p.fightTargetId > 0) {
        // Ambient NPC-vs-NPC Street Brawl!
        const rival = findPedById(p.fightTargetId)
        if (!rival || !rival.active || rival.downTimer > 0 || distSq(p.x, p.y, rival.x, rival.y) > 260 * 260) {
          p.fightTargetId = 0
        } else {
          const rdx = rival.x - p.x
          const rdy = rival.y - p.y
          const rd = hypot2(rdx, rdy)
          p.angle = Math.atan2(rdy, rdx)
          if (rd > 20) {
            const chaseSpd = p.speed * 1.3
            const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * chaseSpd * step, Math.sin(p.angle) * chaseSpd * step, 7)
            p.x = res.x
            p.y = res.y
            p.moveSpeed = chaseSpd
            p.walkPhase += step * 10.5
          } else if (p.brawlCooldown <= 0) {
            p.brawlCooldown = 0.65 + Math.random() * 0.35
            p.meleeTimer = 0.26
            rival.hp -= p.weaponId === 'BAT' ? 14 : 9
            rival.x += Math.cos(p.angle) * 6
            rival.y += Math.sin(p.angle) * 6
            spawnParticleBurst((p.x + rival.x) * 0.5, (p.y + rival.y) * 0.5, '#FACC15', 3, 55)
            if (rival.hp <= 0) {
              killPed(rival, false, 'KNOCKED_OUT')
              p.fightTargetId = 0
            }
          }
        }
        if (d > 760) p.active = false
      } else {
        // Structured Sidewalk & Crosswalk Pedestrian Flow (or fleeing gunfire/crashes when panicked)
        if (p.panicTimer > 0) {
          p.panicTimer -= step
          p.angle = Math.atan2(p.y - p.panicFromY, p.x - p.panicFromX)
          const spd = 78
          const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * spd * step, Math.sin(p.angle) * spd * step, 7)
          if (res.hit) p.angle += Math.PI * 0.5
          p.x = res.x
          p.y = res.y
          p.moveSpeed = spd
          p.walkPhase += step * 11
        } else {
          if (typeof p.walkDir !== 'number') {
            p.walkDir = ((Math.round(p.angle / (Math.PI / 2)) % 4) + 4) % 4
          }
          p.aiTimer -= step
          const onBridge = getBridgeAt(map, p.x, p.y, 2)
          let waitAtCrosswalk = false
          let targetAngle = p.walkDir * (Math.PI / 2)

          if (onBridge) {
            // Walk smoothly along the raised concrete bridge sidewalk across the water channel!
            if (onBridge.orientation === 'NS') {
              if (p.walkDir !== 1 && p.walkDir !== 3) p.walkDir = 1
              const leftWalkX = onBridge.x + 12
              const rightWalkX = onBridge.x + onBridge.w - 12
              const laneX = Math.abs(p.x - leftWalkX) < Math.abs(p.x - rightWalkX) ? leftWalkX : rightWalkX
              const lat = clamp((laneX - p.x) * 0.04, -0.35, 0.35)
              targetAngle = p.walkDir === 1 ? (Math.PI / 2) - lat : (-Math.PI / 2) + lat
            } else {
              if (p.walkDir !== 0 && p.walkDir !== 2) p.walkDir = 0
              const topWalkY = onBridge.y + 12
              const botWalkY = onBridge.y + onBridge.h - 12
              const laneY = Math.abs(p.y - topWalkY) < Math.abs(p.y - botWalkY) ? topWalkY : botWalkY
              const lat = clamp((laneY - p.y) * 0.04, -0.35, 0.35)
              targetAngle = p.walkDir === 0 ? lat : Math.PI - lat
            }
          } else {
            // Structured curb-hugging sidewalk lanes & zebra crosswalk transitions!
            const gxCell = clamp(Math.floor(p.x / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
            const gyCell = clamp(Math.floor(p.y / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
            const rwX = getRoadWidthAt(gxCell)
            const rwY = getRoadWidthAt(gyCell)
            const lx = ((p.x % CELL_SIZE) + CELL_SIZE) % CELL_SIZE
            const ly = ((p.y % CELL_SIZE) + CELL_SIZE) % CELL_SIZE
            const onRoadX = lx < rwX
            const onRoadY = ly < rwY
            const curbOff = 16

            // Gently align onto the sidewalk strip when walking along a block edge
            if (!onRoadX && !onRoadY) {
              const swTopY = gyCell * CELL_SIZE + rwY + curbOff
              const swBotY = (gyCell + 1) * CELL_SIZE - curbOff
              const swLeftX = gxCell * CELL_SIZE + rwX + curbOff
              const swRightX = (gxCell + 1) * CELL_SIZE - curbOff

              if (p.walkDir === 0 || p.walkDir === 2) {
                const laneY = Math.abs(p.y - swTopY) < Math.abs(p.y - swBotY) ? swTopY : swBotY
                const lat = clamp((laneY - p.y) * 0.032, -0.32, 0.32)
                targetAngle = p.walkDir === 0 ? lat : Math.PI - lat

                // Near corner crosswalk: turn along adjacent sidewalk OR cross straight if clear!
                const nearEastCorner = p.walkDir === 0 && (CELL_SIZE - lx) < 22
                const nearWestCorner = p.walkDir === 2 && (lx - rwX) < 22
                if ((nearEastCorner || nearWestCorner) && p.aiTimer <= 0) {
                  const turnToBlock = Math.abs(p.y - swTopY) < Math.abs(p.y - swBotY) ? 1 : 3
                  const canCross = !isSegmentBlockedByChannel(gxCell, gyCell, p.walkDir) &&
                    ((p.walkDir === 0 && gxCell < map.ringMaxIdx - 1) || (p.walkDir === 2 && gxCell > map.ringMinIdx))
                  if (!canCross || Math.random() < 0.56) {
                    p.walkDir = turnToBlock
                    p.aiTimer = 1.4
                  } else {
                    p.aiTimer = 2.0
                  }
                }
              } else {
                const laneX = Math.abs(p.x - swLeftX) < Math.abs(p.x - swRightX) ? swLeftX : swRightX
                const lat = clamp((laneX - p.x) * 0.032, -0.32, 0.32)
                targetAngle = p.walkDir === 1 ? (Math.PI / 2) - lat : (-Math.PI / 2) + lat

                const nearSouthCorner = p.walkDir === 1 && (CELL_SIZE - ly) < 22
                const nearNorthCorner = p.walkDir === 3 && (ly - rwY) < 22
                if ((nearSouthCorner || nearNorthCorner) && p.aiTimer <= 0) {
                  const turnToBlock = Math.abs(p.x - swLeftX) < Math.abs(p.x - swRightX) ? 0 : 2
                  const canCross = !isSegmentBlockedByChannel(gxCell, gyCell, p.walkDir) &&
                    ((p.walkDir === 1 && gyCell < map.ringMaxIdx - 1) || (p.walkDir === 3 && gyCell > map.ringMinIdx))
                  if (!canCross || Math.random() < 0.56) {
                    p.walkDir = turnToBlock
                    p.aiTimer = 1.4
                  } else {
                    p.aiTimer = 2.0
                  }
                }
              }

              // Look before stepping off the curb onto a zebra crosswalk if a fast car is approaching!
              const stepLookX = p.x + Math.cos(targetAngle) * 26
              const stepLookY = p.y + Math.sin(targetAngle) * 26
              const lookLx = ((stepLookX % CELL_SIZE) + CELL_SIZE) % CELL_SIZE
              const lookLy = ((stepLookY % CELL_SIZE) + CELL_SIZE) % CELL_SIZE
              const enteringRoad = lookLx < rwX || lookLy < rwY
              if (enteringRoad) {
                for (let c = 0; c < cars.length; c++) {
                  const vc = cars[c]
                  if (!vc.active || vc.speed < 48) continue
                  const cdx = p.x - vc.x
                  const cdy = p.y - vc.y
                  if (cdx * cdx + cdy * cdy < 82 * 82) {
                    const fwd = cdx * Math.cos(vc.angle) + cdy * Math.sin(vc.angle)
                    if (fwd > 0) {
                      waitAtCrosswalk = true
                      break
                    }
                  }
                }
              }
            }
          }

          p.angle = lerpAngle(p.angle, targetAngle, step * 7.5)
          if (waitAtCrosswalk) {
            p.moveSpeed = 0
          } else {
            const spd = p.speed
            const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * spd * step, Math.sin(p.angle) * spd * step, 7)
            if (res.hit) {
              p.walkDir = (p.walkDir + 1) % 4
              p.angle = p.walkDir * (Math.PI / 2)
              p.aiTimer = 0.8
            }
            p.x = res.x
            p.y = res.y
            p.moveSpeed = spd
            p.walkPhase += step * 6.2
          }
        }

        if (d > 760) p.active = false
      }

      // Compute multi-frame character animation state for rendering (including PANIC reaction!)
      if (p.meleeTimer > 0) p.animState = 'MELEE'
      else if (p.recoilTimer > 0) p.animState = 'SHOOT'
      else if (p.panicTimer > 0) p.animState = 'PANIC'
      else if (p.moveSpeed > 56) p.animState = 'RUN'
      else if (p.moveSpeed > 6) p.animState = 'WALK'
      else p.animState = 'IDLE'
    }

    if (copNearForBust && state.wantedStars > 0) {
      state.bustProgress += step
      if (state.bustProgress >= 1.35) {
        triggerGameOver('BUSTED')
      }
    } else {
      state.bustProgress = Math.max(0, state.bustProgress - step * 1.6)
    }
  }

  function fireEnemyBullet(shooter, dmg) {
    const b = pools.bullets.acquire()
    if (!b) return
    shooter.recoilTimer = 0.18
    const ba = shooter.angle + (Math.random() - 0.5) * 0.2
    b.x = shooter.x + Math.cos(ba) * 10
    b.y = shooter.y + Math.sin(ba) * 10
    b.vx = Math.cos(ba) * 340
    b.vy = Math.sin(ba) * 340
    b.life = 0.72
    b.fromPlayer = false
    b.shooterId = shooter.id
    b.damage = dmg
    b.knockback = 10
  }

  function updateBullets(step) {
    const bullets = pools.bullets.items
    const peds = pools.peds.items
    const cars = pools.vehicles.items

    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i]
      if (!b.active) continue
      b.x += b.vx * step
      b.y += b.vy * step
      b.life -= step

      if (b.life <= 0 || collidesWorldSolid(map, b.x, b.y, 2)) {
        if (b.life > 0) spawnParticleBurst(b.x, b.y, '#FDE047', 2, 55)
        b.active = false
        continue
      }

      if (b.fromPlayer) {
        let hit = false
        for (let j = 0; j < peds.length; j++) {
          const p = peds[j]
          if (p.active && p.downTimer <= 0 && distSq(b.x, b.y, p.x, p.y) < 13 * 13) {
            p.hp -= b.damage
            b.active = false
            hit = true
            spawnParticleBurst(p.x, p.y, '#DC2626', 3, 55)
            if (p.hp <= 0) {
              killPed(p, true, 'FATAL')
            } else {
              if (p.role === 'GANG' || p.concealedWeapon || p.weaponId) {
                provokeNpc(p)
              } else {
                p.panicTimer = 4.8
                p.panicFromX = state.px
                p.panicFromY = state.py
              }
              if (p.role === 'COP') commitCrime(20, 1, { loud: true, forceAlert: true })
            }
            break
          }
        }
        if (hit) continue

        for (let j = 0; j < cars.length; j++) {
          const v = cars[j]
          if (v.active && v.id !== state.playerCarId && distSq(b.x, b.y, v.x, v.y) < 21 * 21) {
            v.hp = Math.max(0, v.hp - b.damage * 0.55)
            b.active = false
            spawnParticleBurst(b.x, b.y, '#FDE047', 3, 65)
            if (v.isPolice) commitCrime(22, 1, { loud: true, forceAlert: true })
            if (v.hp <= 0 && v.fireTimer <= 0) v.fireTimer = VEHICLE_FIRE_DURATION
            break
          }
        }
      } else if (distSq(b.x, b.y, state.px, state.py) < 14 * 14) {
        b.active = false
        if (state.playerCarId !== null) {
          const car = findVehicleById(state.playerCarId)
          if (car) {
            car.hp = Math.max(0, car.hp - b.damage * 0.34)
            hurtPlayer(b.damage * 0.35)
            if (car.hp <= 0 && car.fireTimer <= 0) {
              car.fireTimer = VEHICLE_FIRE_DURATION
              showToast('ENGINE ON FIRE! 2x TAP BAIL!', '#EF4444')
            }
          }
        } else {
          hurtPlayer(b.damage)
        }
      }
    }
  }

  function updatePickups(step) {
    const pks = pools.pickups.items
    for (let i = 0; i < pks.length; i++) {
      const pk = pks[i]
      if (!pk.active) continue
      if (pk.life < 9000) {
        pk.life -= step
        if (pk.life <= 0) {
          pk.active = false
          continue
        }
      }
      if (distSq(pk.x, pk.y, state.px, state.py) < 28 * 28) {
        pk.active = false
        if (cb.sound) cb.sound('pickup')
        if (pk.kind === 'CASH') {
          state.pCash += pk.value
        } else if (pk.kind === 'WEAPON' && pk.weaponId && WEAPONS[pk.weaponId]) {
          const w = WEAPONS[pk.weaponId]
          const isPermOwned = state.boughtWeapons.indexOf(w.id) >= 0
          const isNew = state.ownedWeapons.indexOf(w.id) < 0
          if (!isPermOwned && state.lootedWeapons.indexOf(w.id) < 0) {
            state.lootedWeapons.push(w.id)
            rebuildOwnedWeapons()
          }
          if (w.ammoKey && pk.ammoAmount > 0) {
            state.ammo[w.ammoKey] = (state.ammo[w.ammoKey] || 0) + pk.ammoAmount
          }
          if (isNew || state.equippedWeapon === 'FISTS') {
            state.equippedWeapon = w.id
          }
          showToast(
            isNew
              ? 'PICKED UP ' + w.shortName + ' (TEMP)'
              : '+' + (pk.ammoAmount || 0) + ' ' + w.shortName + ' AMMO',
            '#38BDF8'
          )
          notifyUi()
        } else if (pk.kind === 'MEDKIT') {
          state.pHealth = Math.min(100, state.pHealth + pk.value)
        } else if (pk.kind === 'CRATE' && state.activeMission && state.activeMission.def.type === 'COLLECT_CRATES') {
          state.activeMission.progress++
          showToast('CRATE ' + state.activeMission.progress + '/' + state.activeMission.goal, '#FACC15')
          if (state.activeMission.progress >= state.activeMission.goal) {
            state.activeMission.stage = 1
            state.activeMission.targetPos = state.activeMission.def.targetPos
            showToast('DELIVER TO AMMU-SHOP!', '#4ADE80')
          } else {
            for (let k = 0; k < pks.length; k++) {
              if (pks[k].active && pks[k].kind === 'CRATE') {
                state.activeMission.targetPos = { x: pks[k].x, y: pks[k].y }
                break
              }
            }
          }
        }
      }
    }
  }

  function updateEffects(step) {
    const exs = pools.explosions.items
    for (let i = 0; i < exs.length; i++) {
      const ex = exs[i]
      if (!ex.active) continue
      ex.life -= step
      if (ex.life <= 0) {
        ex.active = false
      } else {
        ex.radius = ex.maxRadius * Math.pow(1 - ex.life / ex.maxLife, 0.55)
      }
    }
    const pts = pools.particles.items
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i]
      if (!pt.active) continue
      pt.x += pt.vx * step
      pt.y += pt.vy * step
      pt.vx *= 0.92
      pt.vy *= 0.92
      pt.life -= step
      if (pt.life <= 0) pt.active = false
    }
    for (let i = state.skids.length - 1; i >= 0; i--) {
      state.skids[i].alpha -= step * 0.06
      if (state.skids[i].alpha <= 0.02) state.skids.splice(i, 1)
    }
    // Smooth 2D falling/tilting animation for knocked-down traffic lights, streetlamps & trees!
    const props = map.props || []
    for (let i = 0; i < props.length; i++) {
      const pr = props[i]
      if (pr.broken && pr.fallProgress < 1) {
        pr.fallProgress = Math.min(1, pr.fallProgress + step * 2.2)
      }
    }
  }

  function updatePoisAndMissions(step) {
    state.poiPrompt = null

    // 1. Check Weapon Shops (2 locations)
    for (let i = 0; i < map.shops.length; i++) {
      const s = map.shops[i]
      if (hypot2(state.px - s.triggerX, state.py - s.triggerY) < s.radius) {
        state.poiPrompt = { kind: 'SHOP', label: 'OPEN WEAPON SHOP', id: s.id }
        if (state.poiCooldown <= 0 && state.playerCarId === null) {
          state.poiCooldown = 4.0
          openShopOverlay()
          return
        }
      }
    }

    // 2. Check Pay & Spray Garages (2 locations) with dynamic wealth-scaled cost
    for (let i = 0; i < map.garages.length; i++) {
      const g = map.garages[i]
      if (hypot2(state.px - g.triggerX, state.py - g.triggerY) < g.radius) {
        if (state.playerCarId !== null) {
          const sprayCost = getPayAndSprayCost(state.pCash, state.wantedStars)
          state.poiPrompt = { kind: 'GARAGE', label: 'PAY & SPRAY ($' + sprayCost + ')', id: g.id }
          if (state.poiCooldown <= 0) {
            usePayAndSpray()
          }
        }
      }
    }

    // 3. Mission Start Payphone Beacon (when no mission is active)
    if (!state.activeMission) {
      const nextDef = getMissionByIndex(state.currentMissionIndex)
      if (nextDef) {
        const d = hypot2(state.px - nextDef.startPos.x, state.py - nextDef.startPos.y)
        if (d < 54) {
          state.poiPrompt = { kind: 'MISSION', label: 'START M' + nextDef.id + ': ' + nextDef.title.toUpperCase(), id: 'M' + nextDef.id }
          if (state.poiCooldown <= 0) {
            state.poiCooldown = 4.0
            openMissionBriefing()
            return
          }
        }
      }
      return
    }

    // 4. Active Mission Objective Updates
    const m = state.activeMission
    const def = m.def

    if (m.timer > 0) {
      m.timer -= step
      if (m.timer <= 0) {
        failActiveMission('TIME UP')
        return
      }
    }

    if (def.type === 'DELIVER') {
      if (hypot2(state.px - def.targetPos.x, state.py - def.targetPos.y) < 58) {
        completeActiveMission()
      }
    } else if (def.type === 'STEAL_DELIVER') {
      const car = state.playerCarId !== null ? findVehicleById(state.playerCarId) : null
      if (car && car.kind === def.vehicleKind) {
        m.stage = 1
        m.targetPos = def.targetPos
        if (hypot2(state.px - def.targetPos.x, state.py - def.targetPos.y) < 64) {
          completeActiveMission()
        }
      } else {
        // Point to target vehicle if still around
        const cars = pools.vehicles.items
        for (let i = 0; i < cars.length; i++) {
          if (cars[i].active && cars[i].missionTag === 'STEAL_CAR') {
            m.targetPos = { x: cars[i].x, y: cars[i].y }
            break
          }
        }
      }
    } else if (def.type === 'HIT_ESCAPE') {
      if (m.stage === 0) {
        if (hypot2(state.px - def.targetPos.x, state.py - def.targetPos.y) < 58) {
          m.stage = 1
          commitCrime(def.wantedOnHit * 75, def.wantedOnHit, { forceAlert: true })
          showToast('ESCAPE THE POLICE!', '#60A5FA')
        }
      } else if (state.wantedStars === 0) {
        completeActiveMission()
      }
    } else if (def.type === 'COLLECT_CRATES' && m.stage === 1) {
      if (hypot2(state.px - def.targetPos.x, state.py - def.targetPos.y) < 56) {
        completeActiveMission()
      }
    } else if (def.type === 'SURVIVE_TIME') {
      if (m.stage === 0) {
        if (hypot2(state.px - def.targetPos.x, state.py - def.targetPos.y) < 88) {
          m.stage = 1
          for (let i = 0; i < (def.enemyCount || 3); i++) {
            spawnPed('ENEMY', def.targetPos.x + (i - 1) * 40, def.targetPos.y - 95, false, 'MISSION_ENEMY')
          }
          showToast('SURVIVE ' + def.surviveSeconds + 's!', '#FACC15')
        }
      } else {
        m.surviveTimer -= step
        if (def.wantedOnHit && state.wantedStars < def.wantedOnHit) {
          state.wantedStars = def.wantedOnHit
        }
        if (m.surviveTimer <= 0) {
          completeActiveMission()
        }
      }
    } else if (def.type === 'RACE_CHECKPOINTS') {
      const cp = def.checkpoints[m.checkpointIdx]
      if (cp && hypot2(state.px - cp.x, state.py - cp.y) < 68) {
        m.checkpointIdx++
        m.progress = m.checkpointIdx
        if (cb.sound) cb.sound('pickup')
        if (m.checkpointIdx >= def.checkpoints.length) {
          completeActiveMission()
        } else {
          m.targetPos = def.checkpoints[m.checkpointIdx]
          showToast('CHECKPOINT ' + m.checkpointIdx + '/' + def.checkpoints.length, '#FACC15')
        }
      }
    } else if (def.type === 'DESTROY_VEHICLES') {
      // Point radar to next surviving target car
      const cars = pools.vehicles.items
      for (let i = 0; i < cars.length; i++) {
        if (cars[i].active && cars[i].missionTag === 'DESTROY_TARGET') {
          m.targetPos = { x: cars[i].x, y: cars[i].y }
          break
        }
      }
    }
  }

  function updateFairPoliceSystem(step) {
    // Keep civilian traffic & peds lively INSIDE the active bubble only
    const civCars = pools.vehicles.countActive(function (v) { return !v.isPolice && v.occupied && !v.frozen })
    if (civCars < MAX_TRAFFIC && Math.random() < 0.12) spawnCivilianTraffic(true)

    const civPeds = pools.peds.countActive(function (p) { return (p.role === 'CIV' || p.role === 'GANG') && p.downTimer <= 0 && !p.frozen })
    if (civPeds < MAX_STREET_PEDS && Math.random() < 0.12) spawnCivilianPed(true)

    if (state.wantedStars > 0) {
      const polCars = pools.vehicles.countActive(function (v) { return v.isPolice })
      const maxPol = Math.min(MAX_POLICE_CARS, 1 + state.wantedStars)

      state.policeSpawnTimer -= step
      if (state.policeSpawnTimer <= 0 && polCars < maxPol) {
        state.policeSpawnTimer = Math.max(2.6, 6.0 - state.wantedStars * 0.65)
        spawnPoliceUnitFair()
      }

      if (state.wantedStars >= 3) {
        state.roadblockTimer -= step
        if (state.roadblockTimer <= 0 && polCars < maxPol + 2) {
          state.roadblockTimer = Math.max(10, 18 - state.wantedStars * 1.5)
          spawnRoadblockFair()
        }
      }

      // Fair Escape Cooldown: 14 seconds out of police line-of-sight cleanly drops Wanted Stars!
      if (!state.copSeenThisFrame && state.crimeCooldown <= 0) {
        state.escapeTimer += step
        if (state.escapeTimer >= ESCAPE_SECONDS) {
          state.wantedStars = Math.max(0, state.wantedStars - 1)
          state.heatScore = Math.max(0, state.wantedStars * 55)
          state.escapeTimer = 0
          showToast(state.wantedStars === 0 ? 'ESCAPED POLICE!' : 'WANTED ' + state.wantedStars + '★', '#4ADE80')
          notifyUi()
        }
      } else {
        state.escapeTimer = 0
      }
    } else {
      state.escapeTimer = 0
    }
  }

  function getUiSnapshot() {
    const car = state.playerCarId !== null ? findVehicleById(state.playerCarId) : null
    const w = WEAPONS[state.equippedWeapon] || WEAPONS.FISTS
    const nextDef = getMissionByIndex(state.currentMissionIndex)
    return {
      mode: state.mode,
      endReason: state.endReason,
      cash: state.pCash,
      health: Math.round(state.pHealth),
      armor: Math.round(state.pArmor),
      wantedStars: state.wantedStars,
      escapeProgress: clamp(state.escapeTimer / ESCAPE_SECONDS, 0, 1),
      district: getDistrictName(state.px, state.py),
      equippedWeapon: state.equippedWeapon,
      weaponName: w.name,
      weaponAmmo: w.ammoKey ? state.ammo[w.ammoKey] || 0 : -1,
      ownedWeapons: state.ownedWeapons.slice(),
      boughtWeapons: state.boughtWeapons.slice(),
      lootedWeapons: state.lootedWeapons.slice(),
      ammo: Object.assign({}, state.ammo),
      timeOfDay: state.timeOfDay,
      clockText: formatTimeOfDay(state.timeOfDay),
      inVehicle: !!car,
      vehicleName: car ? car.name : 'ON FOOT',
      speedKmh: car ? Math.round(car.speed * 0.44) : 0,
      currentMissionIndex: state.currentMissionIndex,
      completedCount: state.completedMissions.length,
      totalMissions: MISSIONS.length,
      activeMission: state.activeMission
        ? {
            id: state.activeMission.def.id,
            title: state.activeMission.def.title,
            objectiveText: state.activeMission.def.objectiveText,
            timer: Math.ceil(state.activeMission.timer),
            surviveTimer: Math.ceil(state.activeMission.surviveTimer),
            progress: state.activeMission.progress,
            goal: state.activeMission.goal
          }
        : null,
      nextMission: nextDef ? { id: nextDef.id, title: nextDef.title, brief: nextDef.brief, reward: nextDef.reward } : null,
      pendingBriefing: state.pendingBriefingMission,
      toastText: state.toast ? state.toast.text : '',
      hasSavedGame: state.hasSavedGame,
      shopItems: getScaledShopItems(state.pCash),
      payAndSprayCost: getPayAndSprayCost(state.pCash, state.wantedStars),
      respawnFee: getRespawnFee(state.pCash, state.endReason === 'BUSTED')
    }
  }

  function loadSavedState(onErr) {
    try {
      loadProfileFromStorage(
        function (saved) {
          try {
            if (saved) {
              applyLoadedProfile(saved)
              showToast('SAVE LOADED', '#4ADE80')
              notifyUi()
            }
          } catch (applyErr) {
            if (onErr) onErr(applyErr)
            if (cb.onError) cb.onError('loadSavedState', applyErr)
          }
        },
        function (storageErr) {
          if (onErr) onErr(storageErr)
          if (cb.onError) cb.onError('loadSavedState', storageErr)
        }
      )
    } catch (err) {
      if (onErr) onErr(err)
      if (cb.onError) cb.onError('loadSavedState', err)
    }
  }

  // Optional canvas rendering (browser preview only). The watch uses the native DOM renderer,
  // which reads `engine.state` directly, so the watch bundle never loads renderer.js/sprites.js.
  function render(ctx) {
    if (typeof cb.renderFrame !== 'function') {
      return { ok: false, error: 'No renderFrame hook (native DOM renderer reads engine.state)' }
    }
    if (!ctx) {
      const msg = 'Canvas 2D context is null'
      if (cb.onError) cb.onError('engine.render', msg)
      return { ok: false, error: msg }
    }
    try {
      const res = cb.renderFrame(ctx, state)
      if (res && res.ok === false && res.error) {
        if (cb.onError) cb.onError('engine.render', res.error)
      }
      return res || { ok: true, error: null }
    } catch (err) {
      const msg = err && err.message ? err.message : String(err)
      if (cb.onError) cb.onError('engine.render', err)
      return { ok: false, error: msg }
    }
  }

  // Initialize world safely inside try/catch so startup never silently blanks
  try {
    resetWorldFresh(true)
  } catch (initErr) {
    if (cb.onError) cb.onError('engine.init', initErr)
    throw initErr
  }

  return {
    state: state,
    update: update,
    render: render,
    loadSavedState: loadSavedState,
    handleTouchStart: handleTouchStart,
    handleTouchMove: handleTouchMove,
    handleTouchEnd: handleTouchEnd,
    setKeyboardVector: function (kx, ky) {
      state.keyX = kx
      state.keyY = ky
    },
    triggerShoot: function () {
      if (state.mode === 'PLAYING') performAttack()
    },
    triggerVehicle: function () {
      if (state.mode === 'PLAYING') toggleVehicle()
    },
    cycleWeapon: cycleEquippedWeapon,
    openMap: openMapOverlay,
    openShop: openShopOverlay,
    openBriefing: openMissionBriefing,
    acceptBriefing: acceptMissionBriefing,
    dismissOverlay: dismissOverlay,
    buyShopItem: buyShopItem,
    manualSave: function () {
      persistProgress(true)
    },
    resetSave: resetSaveData,
    respawn: respawnAfterGameOver,
    startGame: function () {
      if (state.mode === 'TITLE') {
        state.mode = 'PLAYING'
        notifyUi()
      } else if (state.mode === 'GAME_OVER') {
        respawnAfterGameOver()
      } else {
        dismissOverlay()
      }
    },
    getUiSnapshot: getUiSnapshot
  }
}
