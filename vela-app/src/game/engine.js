// Core 2D Top-Down Embedded Game Engine for Xiaomi Watch S5 (Vela OS, 466x466)
// Includes: Center-locked camera, analog drag joystick, Smart 35° Aim Assist,
// Fair non-cheating Police AI (>= 420px off-screen / Precinct spawns, no rubber-banding),
// 15-Mission Story Campaign, Pay & Spray, Ammu-Shop, and @system.storage Save/Load.

import {
  CELL_SIZE,
  ROAD_W,
  SIDEWALK_W,
  collidesWorldSolid,
  generateCityMap,
  getDistrictName
} from './map.js'
import {
  SHOP_ITEMS,
  VEHICLE_CLASSES,
  WEAPONS,
  WEAPON_ORDER,
  createEntityPools
} from './entities.js'
import { MISSIONS, getMissionByIndex } from './missions.js'
import {
  clearGameProfile,
  createDefaultProfile,
  loadGameProfile,
  saveGameProfile
} from './save.js'

export const SCREEN_SIZE = 466
export const CENTER = 233

const DOUBLE_TAP_MS = 300
const TAP_MAX_MS = 220
const DRAG_THRESHOLD = 12
const JOY_MAX_RADIUS = 64
const AIM_ASSIST_CONE_RAD = (35 * Math.PI) / 180
const ESCAPE_SECONDS = 14.0 // 12-15s fair cooldown
const POLICE_SIGHT_RADIUS = 300
const MIN_POLICE_SPAWN_DIST = 420 // Strictly off-screen (>= 420px away!)

// HUD button coordinates (strictly inside >= 38px circular safe margin)
export const HUD_BTN_WEAPON = { x: 112, y: 112, r: 30 }
export const HUD_BTN_MAP = { x: 354, y: 112, r: 30 }
export const HUD_BTN_CONTEXT = { x: 233, y: 374, w: 152, h: 34 }

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v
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

    // Player state
    px: 2350,
    py: 2350,
    pAngle: -Math.PI / 2,
    pHealth: 100,
    pArmor: 25,
    pCash: 250,
    ownedWeapons: ['FISTS'],
    equippedWeapon: 'FISTS',
    ammo: { PISTOL: 36, SMG: 0, SHOTGUN: 0, RIFLE: 0 },
    pFireCooldown: 0,
    pWalkPhase: 0,
    muzzleFlash: 0,
    meleeSwing: 0,
    aimLockTarget: null, // { x, y, timer }
    playerCarId: null,
    bustProgress: 0,
    damageFlash: 0,
    hornFlash: 0,

    // Campaign & Mission state
    currentMissionIndex: 0,
    completedMissions: [],
    activeMission: null, // { def, stage, progress, goal, timer, surviveTimer, checkpointIdx, targetPos }
    pendingBriefingMission: null,
    poiPrompt: null, // { kind: 'SHOP'|'MISSION'|'GARAGE', label, id }
    poiCooldown: 0,

    // Wanted & Fair Police state
    wantedStars: 0,
    heatScore: 0,
    escapeTimer: 0,
    crimeCooldown: 0,
    policeSpawnTimer: 0,
    roadblockTimer: 0,
    copSeenThisFrame: false,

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

  function notifyUi() {
    if (cb.onStateChange) cb.onStateChange(getUiSnapshot())
  }

  function showToast(text, color) {
    state.toast = { text: text, color: color || '#FACC15', timer: 2.3 }
    notifyUi()
  }

  function buildProfileFromState() {
    return {
      currentMissionIndex: state.currentMissionIndex,
      completedMissions: state.completedMissions.slice(),
      cash: state.pCash,
      ownedWeapons: state.ownedWeapons.slice(),
      equippedWeapon: state.equippedWeapon,
      armor: Math.round(state.pArmor),
      ammo: Object.assign({}, state.ammo),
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
    state.ownedWeapons = Array.isArray(prof.ownedWeapons) && prof.ownedWeapons.length > 0 ? prof.ownedWeapons.slice() : ['FISTS']
    state.equippedWeapon = state.ownedWeapons.indexOf(prof.equippedWeapon) >= 0 ? prof.equippedWeapon : state.ownedWeapons[0]
    state.pArmor = clamp(typeof prof.armor === 'number' ? prof.armor : 25, 0, 100)
    state.ammo = Object.assign({ PISTOL: 36, SMG: 0, SHOTGUN: 0, RIFLE: 0 }, prof.ammo || {})
    if (prof.playerPosition && !collidesWorldSolid(map, prof.playerPosition.x, prof.playerPosition.y, 10)) {
      state.px = prof.playerPosition.x
      state.py = prof.playerPosition.y
    }
  }

  // ---- COLLISION HELPER ----
  function moveWithSlide(x, y, dx, dy, r) {
    let nx = x + dx
    let ny = y
    let hit = false
    if (collidesWorldSolid(map, nx, ny, r)) {
      nx = x
      hit = true
    }
    ny = y + dy
    if (collidesWorldSolid(map, nx, ny, r)) {
      ny = y
      hit = true
    }
    return { x: nx, y: ny, hit: hit }
  }

  // ---- POOLED ENTITY SPAWNERS ----
  function spawnVehicleAt(kind, x, y, angle, occupied, isRoadblock, missionTag) {
    const v = pools.vehicles.acquire()
    if (!v) return null
    const spec = VEHICLE_CLASSES[kind] || VEHICLE_CLASSES.SEDAN
    v.id = state.nextId++
    v.kind = spec.kind
    v.name = spec.name
    v.x = x
    v.y = y
    v.vx = 0
    v.vy = 0
    v.angle = angle
    v.speed = occupied ? spec.maxSpeed * 0.42 : 0
    v.maxSpeed = spec.maxSpeed
    v.accel = spec.accel
    v.turnRate = spec.turnRate
    v.drift = spec.drift
    v.w = spec.w
    v.h = spec.h
    v.color = spec.colors[Math.floor(Math.random() * spec.colors.length)]
    v.hp = spec.hp
    v.maxHp = spec.hp
    v.ramPower = spec.ramPower
    v.isPolice = spec.isPolice
    v.isRoadblock = !!isRoadblock
    v.isMissionTarget = !!missionTag
    v.missionTag = missionTag || ''
    v.occupied = !!occupied
    v.aiDir = Math.round(((angle / (Math.PI / 2)) % 4 + 4) % 4)
    v.aiTimer = 1.2 + Math.random() * 1.8
    v.sirenPhase = Math.random() * 6.28
    v.fireTimer = 0
    v.copSpawned = false
    return v
  }

  function pickRoadSpawn(minDist, maxDist) {
    for (let attempt = 0; attempt < 26; attempt++) {
      const horiz = Math.random() < 0.5
      const lane = Math.random() < 0.5 ? 0 : 1
      let x = 0
      let y = 0
      let angle = 0
      const span = map.ringMaxIdx - map.ringMinIdx
      if (horiz) {
        const gy = map.ringMinIdx + Math.floor(Math.random() * (span + 1))
        y = gy * CELL_SIZE + (lane === 0 ? ROAD_W * 0.28 : ROAD_W * 0.72)
        x = map.roadMin + 40 + Math.random() * (map.roadMax - map.roadMin - 80)
        angle = lane === 0 ? Math.PI : 0
      } else {
        const gx = map.ringMinIdx + Math.floor(Math.random() * (span + 1))
        x = gx * CELL_SIZE + (lane === 0 ? ROAD_W * 0.28 : ROAD_W * 0.72)
        y = map.roadMin + 40 + Math.random() * (map.roadMax - map.roadMin - 80)
        angle = lane === 0 ? Math.PI / 2 : -Math.PI / 2
      }
      const d = Math.hypot(x - state.px, y - state.py)
      if (d < minDist || d > maxDist) continue
      if (collidesWorldSolid(map, x, y, 16)) continue

      // Avoid stacking onto another active car
      let clear = true
      const arr = pools.vehicles.items
      for (let i = 0; i < arr.length; i++) {
        if (arr[i].active && distSq(x, y, arr[i].x, arr[i].y) < 62 * 62) {
          clear = false
          break
        }
      }
      if (clear) return { x: x, y: y, angle: angle }
    }
    return null
  }

  function spawnCivilianTraffic(offScreenOnly) {
    const pt = pickRoadSpawn(offScreenOnly ? 320 : 120, offScreenOnly ? 680 : 950)
    if (!pt) return
    const roll = Math.random()
    const kind = roll < 0.44 ? 'SEDAN' : roll < 0.68 ? 'TAXI' : roll < 0.86 ? 'SUPERCAR' : 'ARMORED'
    spawnVehicleAt(kind, pt.x, pt.y, pt.angle, Math.random() < 0.78, false, '')
  }

  // FAIR POLICE SPAWN: Strictly >= 420px off-screen OR emerging from Police Station!
  function spawnPoliceUnitFair() {
    const kind = state.wantedStars >= 4 || (state.wantedStars === 3 && Math.random() < 0.45) ? 'SWAT' : 'POLICE'
    const precinctD = Math.hypot(map.precinct.spawnX - state.px, map.precinct.spawnY - state.py)

    // 40% chance to dispatch directly from the Police Station if it's safely off-screen (>= 420px)
    if (precinctD >= MIN_POLICE_SPAWN_DIST && precinctD <= 1300 && Math.random() < 0.45) {
      spawnVehicleAt(kind, map.precinct.spawnX, map.precinct.spawnY, Math.PI / 2, true, false, '')
      return
    }

    // Otherwise spawn on an off-screen road at least 420px away (NEVER on screen!)
    const pt = pickRoadSpawn(MIN_POLICE_SPAWN_DIST, 760)
    if (!pt) return
    spawnVehicleAt(kind, pt.x, pt.y, Math.atan2(state.py - pt.y, state.px - pt.x), true, false, '')
  }

  // Fair Roadblock: Placed >= 450px ahead along a road, never popping in on-screen
  function spawnRoadblockFair() {
    const dirX = Math.cos(state.pAngle)
    const dirY = Math.sin(state.pAngle)
    const targetX = clamp(state.px + dirX * 510, map.roadMin + 80, map.roadMax - 80)
    const targetY = clamp(state.py + dirY * 510, map.roadMin + 80, map.roadMax - 80)
    const gx = clamp(Math.round((targetX - ROAD_W * 0.5) / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
    const gy = clamp(Math.round((targetY - ROAD_W * 0.5) / CELL_SIZE), map.ringMinIdx, map.ringMaxIdx)
    const sx = gx * CELL_SIZE + ROAD_W * 0.5
    const sy = gy * CELL_SIZE + ROAD_W * 0.5

    if (Math.hypot(sx - state.px, sy - state.py) < MIN_POLICE_SPAWN_DIST) return
    if (collidesWorldSolid(map, sx, sy, 28)) return

    const kind = state.wantedStars >= 4 ? 'SWAT' : 'POLICE'
    if (Math.abs(dirX) > Math.abs(dirY)) {
      spawnVehicleAt(kind, sx, sy - 22, Math.PI / 2 + 0.18, false, true, '')
      spawnVehicleAt(kind, sx, sy + 22, Math.PI / 2 - 0.18, false, true, '')
      spawnPed('COP', sx + 22, sy - 18, false, '')
      spawnPed('COP', sx + 22, sy + 18, false, '')
    } else {
      spawnVehicleAt(kind, sx - 22, sy, 0.18, false, true, '')
      spawnVehicleAt(kind, sx + 22, sy, -0.18, false, true, '')
      spawnPed('COP', sx - 18, sy + 22, false, '')
      spawnPed('COP', sx + 18, sy + 22, false, '')
    }
    showToast('ROADBLOCK AHEAD', '#60A5FA')
  }

  function spawnPed(role, x, y, meleeOnly, missionTag) {
    const p = pools.peds.acquire()
    if (!p) return null
    const civColors = ['#E2E8F0', '#F59E0B', '#10B981', '#EC4899', '#38BDF8', '#FB7185']
    p.id = state.nextId++
    p.x = x
    p.y = y
    p.vx = 0
    p.vy = 0
    p.angle = Math.atan2(state.py - y, state.px - x)
    p.role = role
    p.meleeOnly = !!meleeOnly
    p.missionTag = missionTag || ''
    p.aiTimer = 0.6 + Math.random() * 1.8
    p.shootCooldown = 0.75 + Math.random() * 0.55
    p.panicTimer = 0
    p.walkPhase = Math.random() * 6.28

    if (role === 'COP') {
      p.speed = 76 + state.wantedStars * 5
      p.hp = 55 + state.wantedStars * 5
      p.maxHp = p.hp
      p.color = '#1D4ED8'
      p.hairColor = '#0F172A'
    } else if (role === 'ENEMY') {
      p.speed = meleeOnly ? 92 : 76
      p.hp = meleeOnly ? 55 : 65
      p.maxHp = p.hp
      p.color = '#DC2626'
      p.hairColor = '#1E293B'
    } else if (role === 'BOSS') {
      p.speed = 88
      p.hp = 210
      p.maxHp = 210
      p.color = '#7C3AED'
      p.hairColor = '#FACC15'
    } else {
      p.speed = 36 + Math.random() * 16
      p.hp = 35
      p.maxHp = 35
      p.color = civColors[Math.floor(Math.random() * civColors.length)]
      p.hairColor = '#1E293B'
    }
    return p
  }

  function spawnCivilianPed(offScreenOnly) {
    const span = map.ringMaxIdx - map.ringMinIdx
    for (let a = 0; a < 14; a++) {
      const gx = map.ringMinIdx + Math.floor(Math.random() * span)
      const gy = map.ringMinIdx + Math.floor(Math.random() * span)
      const x = gx * CELL_SIZE + ROAD_W + SIDEWALK_W * 0.5 + Math.random() * (CELL_SIZE - ROAD_W - SIDEWALK_W)
      const y = gy * CELL_SIZE + ROAD_W + SIDEWALK_W * 0.5
      const d = Math.hypot(x - state.px, y - state.py)
      if (offScreenOnly && (d < 290 || d > 620)) continue
      if (!offScreenOnly && d < 80) continue
      if (collidesWorldSolid(map, x, y, 8)) continue
      spawnPed('CIV', x, y, true, '')
      return
    }
  }

  function spawnPickup(kind, x, y, value, missionTag) {
    const pk = pools.pickups.acquire()
    if (!pk) return null
    pk.x = x
    pk.y = y
    pk.kind = kind
    pk.value = value
    pk.life = missionTag ? 9999 : 28
    pk.missionTag = missionTag || ''
    return pk
  }

  function spawnParticleBurst(x, y, color, count, speed) {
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
    if (cb.sound) cb.sound('explosion')

    if (state.playerCarId === v.id) {
      state.playerCarId = null
      hurtPlayer(55)
    } else if (Math.hypot(state.px - vx, state.py - vy) < 80) {
      hurtPlayer(32)
    }

    const peds = pools.peds.items
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i]
      if (p.active && Math.hypot(p.x - vx, p.y - vy) < 82) {
        killPed(p)
      }
    }

    if (mTag === 'DESTROY_TARGET' && state.activeMission && state.activeMission.def.type === 'DESTROY_VEHICLES') {
      state.activeMission.progress++
      showToast('CAR DESTROYED ' + state.activeMission.progress + '/' + state.activeMission.goal, '#FACC15')
      if (state.activeMission.progress >= state.activeMission.goal) {
        completeActiveMission()
      }
    }

    state.pCash += wasPolice ? 180 : 90
    commitCrime(wasPolice ? 60 : 40, wasPolice ? 2 : 1)
  }

  function killPed(p) {
    if (!p.active) return
    p.active = false
    spawnParticleBurst(p.x, p.y, '#DC2626', 6, 65)
    spawnPickup('CASH', p.x, p.y, p.role === 'BOSS' ? 350 : p.role === 'COP' ? 120 : 65, '')

    if (p.role === 'COP') {
      commitCrime(55, 2)
    } else if (p.role === 'CIV') {
      commitCrime(32, 1)
    } else if (p.role === 'ENEMY' || p.role === 'BOSS') {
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

  // ---- FAIR CRIME & WANTED ESCALATION ----
  function commitCrime(heatGain, minStar) {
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
      showToast('WANTED ' + '★'.repeat(state.wantedStars), '#FACC15')
    }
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
      if (!p.active) continue
      const dx = p.x - state.px
      const dy = p.y - state.py
      const d = Math.hypot(dx, dy)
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
      state.meleeSwing = 0.18
      if (cb.sound) cb.sound('melee')
      const hitDist = w.range
      const peds = pools.peds.items
      for (let i = 0; i < peds.length; i++) {
        const p = peds[i]
        if (!p.active) continue
        const dx = p.x - state.px
        const dy = p.y - state.py
        const d = Math.hypot(dx, dy)
        if (d <= hitDist) {
          const ang = Math.atan2(dy, dx)
          if (Math.abs(normalizeAngle(ang - state.pAngle)) <= 1.15) {
            p.hp -= w.damage
            p.x += Math.cos(ang) * (w.knockback * 0.22)
            p.y += Math.sin(ang) * (w.knockback * 0.22)
            spawnParticleBurst(p.x, p.y, '#FDE047', 4, 70)
            if (cb.sound) cb.sound('hit')
            if (p.hp <= 0) {
              killPed(p)
            } else {
              p.panicTimer = 4.5
              if (p.role === 'COP') commitCrime(25, 1)
            }
          }
        }
      }
      return
    }

    // Firearm shot (supports multi-pellet shotgun & rapid Uzi)
    if (w.ammoKey) {
      state.ammo[w.ammoKey] = Math.max(0, (state.ammo[w.ammoKey] || 0) - 1)
    }
    state.muzzleFlash = 0.08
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
      b.damage = w.damage
      b.knockback = w.knockback
    }

    // Alert nearby civilians
    const peds = pools.peds.items
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i]
      if (p.active && p.role === 'CIV' && distSq(p.x, p.y, state.px, state.py) < 210 * 210) {
        p.panicTimer = 4.5
      }
    }
  }

  // ---- HIJACK / ENTER / EXIT VEHICLE ----
  function toggleVehicle() {
    if (state.playerCarId !== null) {
      const car = findVehicleById(state.playerCarId)
      state.playerCarId = null
      if (car) {
        car.occupied = false
        const sa = car.angle - Math.PI / 2
        const ex = car.x + Math.cos(sa) * 26
        const ey = car.y + Math.sin(sa) * 26
        if (!collidesWorldSolid(map, ex, ey, 9)) {
          state.px = ex
          state.py = ey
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
      const d = Math.hypot(v.x - state.px, v.y - state.py)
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
        commitCrime(50, 2)
      } else {
        const civ = spawnPed('CIV', best.x + Math.cos(ea) * 24, best.y + Math.sin(ea) * 24, true, '')
        if (civ) civ.panicTimer = 5
        commitCrime(28, 1)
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
        commitCrime(70, state.activeMission.def.wantedOnHit)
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
        commitCrime(400, def.wantedOnHit)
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

  // ---- SHOP PURCHASE (AUTO-SAVES) ----
  function buyShopItem(itemId) {
    const item = SHOP_ITEMS.find(function (s) {
      return s.id === itemId
    })
    if (!item) return { ok: false, msg: 'Item not found' }

    if (item.type === 'WEAPON' && state.ownedWeapons.indexOf(item.id) >= 0) {
      state.equippedWeapon = item.id
      showToast('EQUIPPED ' + item.name.toUpperCase(), '#FACC15')
      persistProgress(false)
      return { ok: true, msg: 'Equipped ' + item.name }
    }

    if (state.pCash < item.price) {
      showToast('NEED $' + item.price, '#EF4444')
      return { ok: false, msg: 'Not enough cash' }
    }

    state.pCash -= item.price
    if (item.type === 'WEAPON') {
      state.ownedWeapons.push(item.id)
      state.equippedWeapon = item.id
      const w = WEAPONS[item.id]
      if (w && w.ammoKey) {
        state.ammo[w.ammoKey] = (state.ammo[w.ammoKey] || 0) + w.ammoPack
      }
      showToast('BOUGHT ' + item.name.toUpperCase(), '#4ADE80')
    } else if (item.type === 'ARMOR') {
      state.pArmor = 100
      showToast('ARMOR 100%', '#38BDF8')
    } else if (item.type === 'AMMO') {
      for (let i = 0; i < state.ownedWeapons.length; i++) {
        const w = WEAPONS[state.ownedWeapons[i]]
        if (w && w.ammoKey) {
          state.ammo[w.ammoKey] = (state.ammo[w.ammoKey] || 0) + w.ammoPack
        }
      }
      showToast('AMMO RESTOCKED', '#FACC15')
    }
    if (cb.sound) cb.sound('pickup')
    // AUTO-SAVE on shop purchase
    persistProgress(false)
    return { ok: true, msg: 'Purchased ' + item.name }
  }

  // ---- HOSPITAL / PRECINCT RESPAWN (AUTO-SAVES) ----
  function respawnAfterGameOver() {
    const wasBusted = state.endReason === 'BUSTED'
    const fee = Math.min(state.pCash, 100)
    state.pCash -= fee
    state.pHealth = 100
    state.wantedStars = 0
    state.heatScore = 0
    state.escapeTimer = 0
    state.bustProgress = 0
    state.playerCarId = null
    state.endReason = null

    if (wasBusted) {
      state.px = map.precinct.spawnX
      state.py = map.precinct.spawnY
      showToast('RELEASED (-$' + fee + ' BAIL)', '#60A5FA')
    } else {
      state.px = map.hospital.spawnX
      state.py = map.hospital.spawnY
      showToast('HOSPITAL (-$' + fee + ' FEE)', '#4ADE80')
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
    // AUTO-SAVE on hospital / precinct respawn
    persistProgress(false)
  }

  function resetWorldFresh(stayOnTitle) {
    pools.vehicles.clear()
    pools.peds.clear()
    pools.bullets.clear()
    pools.explosions.clear()
    pools.particles.clear()
    pools.pickups.clear()
    state.skids = []
    state.activeMission = null
    state.pendingBriefingMission = null
    state.wantedStars = 0
    state.heatScore = 0
    state.escapeTimer = 0
    state.playerCarId = null
    state.pHealth = 100
    state.endReason = null

    // Inviting starter cars right near Downtown spawn
    spawnVehicleAt('SUPERCAR', state.px + 54, state.py + 10, 0, false, false, '')
    spawnVehicleAt('TAXI', state.px - 60, state.py + 44, Math.PI, false, false, '')
    spawnVehicleAt('ARMORED', state.px + 12, state.py - 62, -Math.PI / 2, false, false, '')

    for (let i = 0; i < 18; i++) spawnCivilianTraffic(false)
    for (let i = 0; i < 24; i++) spawnCivilianPed(false)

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
      state.ownedWeapons = def.ownedWeapons.slice()
      state.equippedWeapon = def.equippedWeapon
      state.pArmor = def.armor
      state.ammo = Object.assign({}, def.ammo)
      state.px = def.playerPosition.x
      state.py = def.playerPosition.y
      resetWorldFresh(false)
      showToast('SAVE RESET', '#FACC15')
    })
  }

  // ---- TOUCH / POINTER INPUT ----
  function handleTouchStart(x, y) {
    if (state.mode === 'TITLE') {
      if (Math.hypot(x - CENTER, y - CENTER) <= 115) {
        state.mode = 'PLAYING'
        showToast('DRAG: MOVE · TAP: FIRE · 2×: CAR', '#FACC15')
        notifyUi()
      }
      return
    }

    if (state.mode !== 'PLAYING') return

    // Check safe-zone HUD buttons first (no accidental shots when tapping HUD!)
    if (Math.hypot(x - HUD_BTN_MAP.x, y - HUD_BTN_MAP.y) <= HUD_BTN_MAP.r) {
      openMapOverlay()
      return
    }
    if (Math.hypot(x - HUD_BTN_WEAPON.x, y - HUD_BTN_WEAPON.y) <= HUD_BTN_WEAPON.r) {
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
    const d = Math.hypot(dx, dy)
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
    const cost = Math.min(state.pCash, state.wantedStars > 0 ? 200 : 100)
    state.pCash -= cost
    car.hp = car.maxHp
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
    const step = Math.min(dt, 0.05)
    state.tickTime += step

    if (state.mode !== 'PLAYING') return

    if (state.pFireCooldown > 0) state.pFireCooldown -= step
    if (state.muzzleFlash > 0) state.muzzleFlash -= step
    if (state.meleeSwing > 0) state.meleeSwing -= step
    if (state.damageFlash > 0) state.damageFlash -= step
    if (state.hornFlash > 0) state.hornFlash -= step
    if (state.crimeCooldown > 0) state.crimeCooldown -= step
    if (state.poiCooldown > 0) state.poiCooldown -= step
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
    const mag = Math.min(1, Math.hypot(ix, iy))

    // Update Player
    if (state.playerCarId === null) {
      if (mag > 0.08) {
        const ta = Math.atan2(iy, ix)
        state.pAngle = lerpAngle(state.pAngle, ta, step * 14)
        const spd = 144 * mag
        const res = moveWithSlide(state.px, state.py, Math.cos(ta) * spd * step, Math.sin(ta) * spd * step, 9)
        state.px = res.x
        state.py = res.y
        state.pWalkPhase += step * 12 * mag
      }
    } else {
      const car = findVehicleById(state.playerCarId)
      if (!car) {
        state.playerCarId = null
      } else {
        if (mag > 0.08) {
          const ta = Math.atan2(iy, ix)
          const diff = Math.abs(normalizeAngle(ta - car.angle))
          car.angle = lerpAngle(car.angle, ta, step * car.turnRate)
          const targetSpd = car.maxSpeed * (0.4 + 0.6 * mag)
          car.speed = Math.min(targetSpd, car.speed + car.accel * step)

          // Drift velocity blending (Supercars drift cleanly on sharp corners!)
          const grip = 1 - car.drift * clamp(diff / 1.5, 0, 1)
          const wishVx = Math.cos(car.angle) * car.speed
          const wishVy = Math.sin(car.angle) * car.speed
          car.vx = car.vx * (1 - grip) + wishVx * grip
          car.vy = car.vy * (1 - grip) + wishVy * grip

          if (diff > 0.5 && car.speed > 140) {
            state.skids.push({
              x1: car.x - Math.cos(car.angle) * 12,
              y1: car.y - Math.sin(car.angle) * 12,
              x2: car.x - Math.cos(car.angle) * 20,
              y2: car.y - Math.sin(car.angle) * 20,
              alpha: 0.42
            })
            if (state.skids.length > 44) state.skids.shift()
          }
        } else {
          car.speed = Math.max(0, car.speed - car.accel * 1.45 * step)
          car.vx = Math.cos(car.angle) * car.speed
          car.vy = Math.sin(car.angle) * car.speed
        }

        const res = moveWithSlide(car.x, car.y, car.vx * step, car.vy * step, 14)
        if (res.hit && car.speed > 130) {
          car.hp -= car.speed * 0.04
          car.speed *= 0.45
          car.vx *= 0.45
          car.vy *= 0.45
          spawnParticleBurst(car.x, car.y, '#FDE047', 4, 70)
        }
        car.x = res.x
        car.y = res.y
        state.px = car.x
        state.py = car.y
        state.pAngle = car.angle
      }
    }

    updateVehicles(step)
    updatePeds(step)
    updateBullets(step)
    updatePickups(step)
    updateEffects(step)
    updatePoisAndMissions(step)
    updateFairPoliceSystem(step)
  }

  function updateVehicles(step) {
    state.copSeenThisFrame = false
    const cars = pools.vehicles.items

    for (let i = 0; i < cars.length; i++) {
      const v = cars[i]
      if (!v.active) continue

      if (v.isPolice && (state.wantedStars > 0 || v.isRoadblock)) {
        v.sirenPhase += step * 11
      }
      if (v.hp <= 0) {
        v.fireTimer -= step
        if (v.fireTimer <= 0) {
          explodeVehicle(v)
          continue
        }
      }
      if (v.id === state.playerCarId) continue

      const dPlayer = Math.hypot(state.px - v.x, state.py - v.y)

      if (v.isPolice && !v.isRoadblock && state.wantedStars > 0) {
        if (dPlayer < POLICE_SIGHT_RADIUS) state.copSeenThisFrame = true

        // Exit cruiser to pursue on foot when close to player on foot
        if (!v.copSpawned && dPlayer < 120 && (state.playerCarId === null || dPlayer < 72)) {
          v.copSpawned = true
          v.occupied = false
          v.speed *= 0.25
          const sa = v.angle + Math.PI / 2
          spawnPed('COP', v.x + Math.cos(sa) * 20, v.y + Math.sin(sa) * 20, false, '')
          continue
        }

        if (v.occupied) {
          // FAIR REALISTIC PURSUIT: No rubber-banding, strictly capped to vehicle's real maxSpeed & turnRate!
          const ta = Math.atan2(state.py - v.y, state.px - v.x)
          v.angle = lerpAngle(v.angle, ta, step * (v.turnRate * 0.72))
          const turnPenalty = Math.abs(normalizeAngle(ta - v.angle)) > 0.7 ? 0.65 : 1.0
          v.speed = Math.min(v.maxSpeed * turnPenalty, v.speed + v.accel * step)
          const res = moveWithSlide(v.x, v.y, Math.cos(v.angle) * v.speed * step, Math.sin(v.angle) * v.speed * step, 14)
          if (res.hit) {
            v.angle += 0.95
            v.speed *= 0.48
          }
          v.x = res.x
          v.y = res.y
        } else {
          v.speed = Math.max(0, v.speed - 240 * step)
        }
      } else if (v.occupied && !v.isRoadblock) {
        // Endless Island Traffic Loop AI (4-way intersections + corner ring-road U-turns, ZERO dead ends!)
        v.aiTimer -= step
        const lx = ((v.x % CELL_SIZE) + CELL_SIZE) % CELL_SIZE
        const ly = ((v.y % CELL_SIZE) + CELL_SIZE) % CELL_SIZE
        const inInter = lx < ROAD_W && ly < ROAD_W

        // Keep traffic smoothly turning along the continuous coastal ring road edges
        const nearWest = v.x < map.roadMin + ROAD_W
        const nearEast = v.x > map.roadMax - ROAD_W
        const nearNorth = v.y < map.roadMin + ROAD_W
        const nearSouth = v.y > map.roadMax - ROAD_W

        if (inInter && v.aiTimer <= 0) {
          v.aiTimer = 1.6 + Math.random() * 1.5
          if (nearWest && v.aiDir === 2) v.aiDir = nearNorth ? 1 : 3
          else if (nearEast && v.aiDir === 0) v.aiDir = nearSouth ? 3 : 1
          else if (nearNorth && v.aiDir === 3) v.aiDir = nearEast ? 2 : 0
          else if (nearSouth && v.aiDir === 1) v.aiDir = nearWest ? 0 : 2
          else if (Math.random() < 0.35) {
            v.aiDir = (v.aiDir + (Math.random() < 0.5 ? 1 : 3)) % 4
          }
        }

        const da = v.aiDir * (Math.PI / 2)
        v.angle = lerpAngle(v.angle, da, step * 5.2)
        v.speed = Math.min(v.maxSpeed * 0.42, v.speed + 135 * step)
        const res = moveWithSlide(v.x, v.y, Math.cos(v.angle) * v.speed * step, Math.sin(v.angle) * v.speed * step, 14)
        if (res.hit) {
          v.aiDir = (v.aiDir + 1) % 4
          v.speed *= 0.3
        }
        v.x = res.x
        v.y = res.y
      } else {
        v.speed = Math.max(0, v.speed - 220 * step)
        if (v.isPolice && v.isRoadblock && dPlayer < POLICE_SIGHT_RADIUS) {
          state.copSeenThisFrame = true
        }
      }

      // Despawn far non-mission cars to recycle pool cleanly
      if (!v.isMissionTarget && dPlayer > 980) {
        v.active = false
      }
    }

    // Vehicle-to-Vehicle collisions (with Armored Van ramming bonus & fair fender-bender tolerance)
    for (let i = 0; i < cars.length; i++) {
      const a = cars[i]
      if (!a.active) continue
      for (let j = i + 1; j < cars.length; j++) {
        const b = cars[j]
        if (!b.active) continue
        const dx = b.x - a.x
        const dy = b.y - a.y
        const d = Math.hypot(dx, dy)
        if (d > 0 && d < 30) {
          const push = (30 - d) * 0.5
          const nx = dx / d
          const ny = dy / d
          a.x -= nx * push
          a.y -= ny * push
          b.x += nx * push
          b.y += ny * push

          const impact = Math.abs(a.speed - b.speed) + 25
          if (impact > 120) {
            a.hp -= (impact * 0.07) / a.ramPower
            b.hp -= (impact * 0.07) / b.ramPower
            if (a.hp <= 0 && a.fireTimer <= 0) a.fireTimer = 0.5
            if (b.hp <= 0 && b.fireTimer <= 0) b.fireTimer = 0.5
            spawnParticleBurst((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, '#FDE047', 4, 80)

            // Fair Escalation: only HARD deliberate ramming of a police car triggers crime (minor bumps ignored!)
            if (
              impact > 170 &&
              state.crimeCooldown <= 0 &&
              ((a.id === state.playerCarId && b.isPolice) || (b.id === state.playerCarId && a.isPolice))
            ) {
              commitCrime(24, 1)
            }
          }
          a.speed *= 0.65
          b.speed *= 0.65
        }
      }

      // Moving car striking player on foot
      if (state.playerCarId === null && a.speed > 80 && distSq(a.x, a.y, state.px, state.py) < 22 * 22) {
        hurtPlayer(a.isPolice ? 16 : 10)
        const pa = Math.atan2(state.py - a.y, state.px - a.x)
        state.px += Math.cos(pa) * 18
        state.py += Math.sin(pa) * 18
        a.speed *= 0.45
      }
    }
  }

  function updatePeds(step) {
    let copNearForBust = false
    const pCar = state.playerCarId !== null ? findVehicleById(state.playerCarId) : null
    const pSpd = pCar ? pCar.speed : 0
    const peds = pools.peds.items

    for (let i = 0; i < peds.length; i++) {
      const p = peds[i]
      if (!p.active) continue
      const dx = state.px - p.x
      const dy = state.py - p.y
      const d = Math.hypot(dx, dy)

      if (p.role === 'COP') {
        if (state.wantedStars > 0) {
          if (d < POLICE_SIGHT_RADIUS) state.copSeenThisFrame = true
          p.angle = Math.atan2(dy, dx)
          if (d < 34 && pSpd < 34) copNearForBust = true
          if (d > 62) {
            const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * p.speed * step, Math.sin(p.angle) * p.speed * step, 7)
            p.x = res.x
            p.y = res.y
            p.walkPhase += step * 10
          }
          p.shootCooldown -= step
          if (p.shootCooldown <= 0 && d < 215) {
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
            p.walkPhase += step * 11
          } else {
            p.shootCooldown -= step
            if (p.shootCooldown <= 0) {
              p.shootCooldown = 0.75
              hurtPlayer(9)
            }
          }
        } else {
          if (d > 95) {
            const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * p.speed * step, Math.sin(p.angle) * p.speed * step, 7)
            p.x = res.x
            p.y = res.y
            p.walkPhase += step * 10
          }
          p.shootCooldown -= step
          if (p.shootCooldown <= 0 && d < 235) {
            p.shootCooldown = p.role === 'BOSS' ? 0.55 : 1.05 + Math.random() * 0.35
            fireEnemyBullet(p, p.role === 'BOSS' ? 14 : 9)
          }
        }
      } else {
        // Civilian walking / fleeing
        if (p.panicTimer > 0) {
          p.panicTimer -= step
          p.angle = Math.atan2(p.y - state.py, p.x - state.px)
        } else {
          p.aiTimer -= step
          if (p.aiTimer <= 0) {
            p.aiTimer = 1.6 + Math.random() * 2.5
            p.angle = Math.floor(Math.random() * 4) * (Math.PI / 2)
          }
        }
        const spd = p.panicTimer > 0 ? 94 : p.speed
        const res = moveWithSlide(p.x, p.y, Math.cos(p.angle) * spd * step, Math.sin(p.angle) * spd * step, 7)
        if (res.hit) p.angle += Math.PI * 0.5
        p.x = res.x
        p.y = res.y
        p.walkPhase += step * 6

        if (d > 760) p.active = false
      }

      // Run over by player's fast car
      if (pCar && pCar.speed > 75 && distSq(p.x, p.y, pCar.x, pCar.y) < 22 * 22) {
        if (cb.sound) cb.sound('hit')
        killPed(p)
      }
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
    const ba = shooter.angle + (Math.random() - 0.5) * 0.2
    b.x = shooter.x + Math.cos(ba) * 10
    b.y = shooter.y + Math.sin(ba) * 10
    b.vx = Math.cos(ba) * 340
    b.vy = Math.sin(ba) * 340
    b.life = 0.72
    b.fromPlayer = false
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
          if (p.active && distSq(b.x, b.y, p.x, p.y) < 13 * 13) {
            p.hp -= b.damage
            b.active = false
            hit = true
            spawnParticleBurst(p.x, p.y, '#DC2626', 3, 55)
            if (p.hp <= 0) {
              killPed(p)
            } else {
              p.panicTimer = 4.5
              if (p.role === 'COP') commitCrime(20, 1)
            }
            break
          }
        }
        if (hit) continue

        for (let j = 0; j < cars.length; j++) {
          const v = cars[j]
          if (v.active && v.id !== state.playerCarId && distSq(b.x, b.y, v.x, v.y) < 21 * 21) {
            v.hp -= b.damage
            b.active = false
            spawnParticleBurst(b.x, b.y, '#FDE047', 3, 65)
            if (v.isPolice) commitCrime(22, 1)
            if (v.hp <= 0 && v.fireTimer <= 0) v.fireTimer = 0.35
            break
          }
        }
      } else if (distSq(b.x, b.y, state.px, state.py) < 14 * 14) {
        b.active = false
        if (state.playerCarId !== null) {
          const car = findVehicleById(state.playerCarId)
          if (car) {
            car.hp -= b.damage * 0.55
            hurtPlayer(b.damage * 0.4)
            if (car.hp <= 0 && car.fireTimer <= 0) car.fireTimer = 0.45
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
            // Point to next remaining crate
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
  }

  function updatePoisAndMissions(step) {
    state.poiPrompt = null

    // 1. Check Weapon Shops (2 locations)
    for (let i = 0; i < map.shops.length; i++) {
      const s = map.shops[i]
      if (Math.hypot(state.px - s.triggerX, state.py - s.triggerY) < s.radius) {
        state.poiPrompt = { kind: 'SHOP', label: 'OPEN WEAPON SHOP', id: s.id }
        if (state.poiCooldown <= 0 && state.playerCarId === null) {
          state.poiCooldown = 4.0
          openShopOverlay()
          return
        }
      }
    }

    // 2. Check Pay & Spray Garages (2 locations)
    for (let i = 0; i < map.garages.length; i++) {
      const g = map.garages[i]
      if (Math.hypot(state.px - g.triggerX, state.py - g.triggerY) < g.radius) {
        if (state.playerCarId !== null) {
          state.poiPrompt = { kind: 'GARAGE', label: 'PAY & SPRAY ($200)', id: g.id }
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
        const d = Math.hypot(state.px - nextDef.startPos.x, state.py - nextDef.startPos.y)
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
      if (Math.hypot(state.px - def.targetPos.x, state.py - def.targetPos.y) < 58) {
        completeActiveMission()
      }
    } else if (def.type === 'STEAL_DELIVER') {
      const car = state.playerCarId !== null ? findVehicleById(state.playerCarId) : null
      if (car && car.kind === def.vehicleKind) {
        m.stage = 1
        m.targetPos = def.targetPos
        if (Math.hypot(state.px - def.targetPos.x, state.py - def.targetPos.y) < 64) {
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
        if (Math.hypot(state.px - def.targetPos.x, state.py - def.targetPos.y) < 58) {
          m.stage = 1
          commitCrime(def.wantedOnHit * 75, def.wantedOnHit)
          showToast('ESCAPE THE POLICE!', '#60A5FA')
        }
      } else if (state.wantedStars === 0) {
        completeActiveMission()
      }
    } else if (def.type === 'COLLECT_CRATES' && m.stage === 1) {
      if (Math.hypot(state.px - def.targetPos.x, state.py - def.targetPos.y) < 56) {
        completeActiveMission()
      }
    } else if (def.type === 'SURVIVE_TIME') {
      if (m.stage === 0) {
        if (Math.hypot(state.px - def.targetPos.x, state.py - def.targetPos.y) < 88) {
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
      if (cp && Math.hypot(state.px - cp.x, state.py - cp.y) < 68) {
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
    // Keep civilian traffic & peds lively
    const civCars = pools.vehicles.countActive(function (v) { return !v.isPolice })
    if (civCars < 16 && Math.random() < 0.08) spawnCivilianTraffic(true)

    const civPeds = pools.peds.countActive(function (p) { return p.role === 'CIV' })
    if (civPeds < 20 && Math.random() < 0.1) spawnCivilianPed(true)

    if (state.wantedStars > 0) {
      const polCars = pools.vehicles.countActive(function (v) { return v.isPolice })
      const maxPol = Math.min(6, 1 + state.wantedStars)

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
      ammo: Object.assign({}, state.ammo),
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
      hasSavedGame: state.hasSavedGame
    }
  }

  // Initialize world & asynchronously auto-load saved game if one exists
  resetWorldFresh(true)
  loadGameProfile(function (saved) {
    if (saved) {
      applyLoadedProfile(saved)
      showToast('SAVE LOADED', '#4ADE80')
      notifyUi()
    }
  })

  return {
    state: state,
    update: update,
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
