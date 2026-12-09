// High-Performance Procedural Canvas 2D Renderer with Strict Viewport Culling (466x466 + 64px margin)
// Draws: Animated ocean/beach/seawalls/piers (ZERO red border lines), continuous ring road & roundabouts,
// 5 vehicle classes, aim-assist lock, melee arcs, circular safe-zone HUD, radar minimap, and full-screen island map.

import { CELL_SIZE, ROAD_W } from './map.js'
import { WEAPONS } from './entities.js'
import { getMissionByIndex } from './missions.js'
import { CENTER, HUD_BTN_CONTEXT, HUD_BTN_MAP, HUD_BTN_WEAPON, SCREEN_SIZE } from './engine.js'

const CULL_MARGIN = 64

export function renderGameFrame(ctx, state) {
  ctx.save()

  // Strict circular 466x466 AMOLED clip
  ctx.beginPath()
  ctx.arc(CENTER, CENTER, CENTER, 0, Math.PI * 2)
  ctx.clip()

  if (state.mode === 'MAP') {
    renderFullCityMap(ctx, state)
    ctx.restore()
    return
  }

  // Deep animated ocean background
  ctx.fillStyle = '#0B3556'
  ctx.fillRect(0, 0, SCREEN_SIZE, SCREEN_SIZE)

  const camX = state.px - CENTER
  const camY = state.py - CENTER
  const minX = camX - CULL_MARGIN
  const maxX = camX + SCREEN_SIZE + CULL_MARGIN
  const minY = camY - CULL_MARGIN
  const maxY = camY + SCREEN_SIZE + CULL_MARGIN

  ctx.save()
  ctx.translate(-camX, -camY)

  drawOceanWavesAndCoast(ctx, state, minX, maxX, minY, maxY)
  drawRoadsAndRoundabouts(ctx, state, minX, maxX, minY, maxY)
  drawCulledBuildings(ctx, state, minX, maxX, minY, maxY)
  drawPoiAndMissionMarkers(ctx, state, minX, maxX, minY, maxY)
  drawSkidMarks(ctx, state, minX, maxX, minY, maxY)
  drawCulledPickups(ctx, state, minX, maxX, minY, maxY)
  drawCulledVehicles(ctx, state, minX, maxX, minY, maxY)
  drawCulledPeds(ctx, state, minX, maxX, minY, maxY)
  drawCulledBullets(ctx, state, minX, maxX, minY, maxY)
  drawCulledParticlesAndExplosions(ctx, state, minX, maxX, minY, maxY)

  // Aim-assist lock reticle over locked hostile target
  if (state.aimLockTarget) {
    ctx.strokeStyle = '#FACC15'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(state.aimLockTarget.x, state.aimLockTarget.y, 13, 0, Math.PI * 2)
    ctx.stroke()
  }

  ctx.restore()

  // Draw Player / Driven Vehicle STRICTLY centered at (233, 233)
  if (state.playerCarId !== null) {
    const cars = state.pools.vehicles.items
    for (let i = 0; i < cars.length; i++) {
      if (cars[i].active && cars[i].id === state.playerCarId) {
        drawVehicleSprite(ctx, CENTER, CENTER, cars[i], state, true)
        break
      }
    }
  } else {
    drawPlayerSprite(ctx, CENTER, CENTER, state)
  }

  // Subtle translucent virtual joystick while dragging
  if (state.mode === 'PLAYING' && state.isDragging) {
    drawVirtualJoystick(ctx, state)
  }

  // Busted arrest progress ring around center
  if (state.bustProgress > 0.05 && state.mode === 'PLAYING') {
    ctx.beginPath()
    ctx.arc(CENTER, CENTER, 34, -Math.PI / 2, -Math.PI / 2 + (state.bustProgress / 1.35) * Math.PI * 2)
    ctx.strokeStyle = '#EF4444'
    ctx.lineWidth = 4
    ctx.stroke()
  }

  // Damage flash rim
  if (state.damageFlash > 0) {
    ctx.strokeStyle = 'rgba(239, 68, 68, ' + (state.damageFlash * 2.2).toFixed(2) + ')'
    ctx.lineWidth = 26
    ctx.beginPath()
    ctx.arc(CENTER, CENTER, CENTER - 12, 0, Math.PI * 2)
    ctx.stroke()
  }

  // Directional Mission Beacon Arrow orbiting player at radius 72px when target is off-screen
  drawMissionDirectionArrow(ctx, state)

  // Circular Safe-Zone HUD (>= 38px from 233px rim) + Lower-left Circular Radar Minimap
  if (state.mode === 'PLAYING') {
    drawCircularRadar(ctx, state)
    drawSafeZoneHud(ctx, state)
  } else if (state.mode === 'TITLE') {
    drawTitleScreen(ctx, state)
  }

  ctx.restore()
}

function drawOceanWavesAndCoast(ctx, state, minX, maxX, minY, maxY) {
  const m = state.map
  const waveShift = Math.sin(state.tickTime * 2.2) * 8

  // Subtle animated ocean wave dashes in visible water
  ctx.fillStyle = 'rgba(56, 189, 248, 0.22)'
  const startWx = Math.floor(minX / 90) * 90
  const startWy = Math.floor(minY / 90) * 90
  for (let wx = startWx; wx <= maxX; wx += 90) {
    for (let wy = startWy; wy <= maxY; wy += 90) {
      if (wx > m.islandMin - 30 && wx < m.islandMax + 30 && wy > m.islandMin - 30 && wy < m.islandMax + 30) continue
      ctx.fillRect(wx + waveShift, wy, 24, 3)
    }
  }

  // Shallow aqua surf band around island
  const surfExpand = 20 + Math.sin(state.tickTime * 3) * 4
  ctx.fillStyle = '#186B94'
  ctx.fillRect(
    m.islandMin - m.beachMargin - surfExpand,
    m.islandMin - m.beachMargin - surfExpand,
    m.islandMax - m.islandMin + (m.beachMargin + surfExpand) * 2,
    m.islandMax - m.islandMin + (m.beachMargin + surfExpand) * 2
  )

  // Golden sandy beaches surrounding entire island
  ctx.fillStyle = '#D4B77A'
  ctx.fillRect(
    m.islandMin - m.beachMargin,
    m.islandMin - m.beachMargin,
    m.islandMax - m.islandMin + m.beachMargin * 2,
    m.islandMax - m.islandMin + m.beachMargin * 2
  )

  // Concrete seawall retaining edge (natural island border — NO red lines!)
  ctx.fillStyle = '#7A8390'
  ctx.fillRect(m.islandMin - 10, m.islandMin - 10, m.islandMax - m.islandMin + 20, m.islandMax - m.islandMin + 20)

  // Island asphalt/land base
  ctx.fillStyle = '#21262E'
  ctx.fillRect(m.islandMin, m.islandMin, m.islandMax - m.islandMin, m.islandMax - m.islandMin)

  // Southern Industrial Piers jutting naturally into the blue ocean
  for (let i = 0; i < m.piers.length; i++) {
    const p = m.piers[i]
    if (p.x + p.w < minX || p.x > maxX || p.y + p.h < minY || p.y > maxY) continue
    ctx.fillStyle = '#524940'
    ctx.fillRect(p.x, p.y, p.w, p.h)
    ctx.strokeStyle = '#73675B'
    ctx.lineWidth = 3
    ctx.strokeRect(p.x + 2, p.y + 2, p.w - 4, p.h - 4)
    // Pier deck planks
    ctx.fillStyle = 'rgba(0,0,0,0.18)'
    for (let py = p.y + 18; py < p.y + p.h - 10; py += 20) {
      ctx.fillRect(p.x + 6, py, p.w - 12, 2)
    }
  }
}

function drawRoadsAndRoundabouts(ctx, state, minX, maxX, minY, maxY) {
  const m = state.map
  const startGx = Math.max(m.ringMinIdx, Math.floor(minX / CELL_SIZE))
  const endGx = Math.min(m.ringMaxIdx, Math.ceil(maxX / CELL_SIZE))
  const startGy = Math.max(m.ringMinIdx, Math.floor(minY / CELL_SIZE))
  const endGy = Math.min(m.ringMaxIdx, Math.ceil(maxY / CELL_SIZE))

  // Sidewalk blocks & dashed road markings (strictly viewport-culled)
  for (let gx = startGx; gx <= endGx; gx++) {
    for (let gy = startGy; gy <= endGy; gy++) {
      const cx = gx * CELL_SIZE
      const cy = gy * CELL_SIZE

      if (gx < m.ringMaxIdx && gy < m.ringMaxIdx) {
        ctx.fillStyle = '#4B525E'
        ctx.fillRect(cx + ROAD_W, cy + ROAD_W, CELL_SIZE - ROAD_W, CELL_SIZE - ROAD_W)
        ctx.strokeStyle = '#646E7E'
        ctx.lineWidth = 1.5
        ctx.strokeRect(cx + ROAD_W + 1, cy + ROAD_W + 1, CELL_SIZE - ROAD_W - 2, CELL_SIZE - ROAD_W - 2)
      }

      // Dashed yellow centerlines along closed road segments (zero dead ends past ringMaxIdx!)
      ctx.fillStyle = '#D9A62E'
      if (gx < m.ringMaxIdx) {
        for (let d = ROAD_W + 16; d < CELL_SIZE - 10; d += 30) {
          ctx.fillRect(cx + d, cy + ROAD_W * 0.5 - 1.5, 15, 3)
        }
      }
      if (gy < m.ringMaxIdx) {
        for (let d = ROAD_W + 16; d < CELL_SIZE - 10; d += 30) {
          ctx.fillRect(cx + ROAD_W * 0.5 - 1.5, cy + d, 3, 15)
        }
      }

      // Crosswalk stripes at 4-way intersections
      ctx.fillStyle = 'rgba(226, 232, 240, 0.34)'
      if (gx < m.ringMaxIdx) {
        for (let s = 14; s < ROAD_W - 14; s += 16) {
          ctx.fillRect(cx + ROAD_W + 3, cy + s, 9, 6)
        }
      }
      if (gy < m.ringMaxIdx) {
        for (let s = 14; s < ROAD_W - 14; s += 16) {
          ctx.fillRect(cx + s, cy + ROAD_W + 3, 6, 9)
        }
      }
    }
  }

  // Roundabouts for smooth U-turns & coastal loops
  for (let i = 0; i < m.roundabouts.length; i++) {
    const rb = m.roundabouts[i]
    if (rb.x + rb.outerR < minX || rb.x - rb.outerR > maxX || rb.y + rb.outerR < minY || rb.y - rb.outerR > maxY) continue

    ctx.beginPath()
    ctx.arc(rb.x, rb.y, rb.outerR, 0, Math.PI * 2)
    ctx.fillStyle = '#252B35'
    ctx.fill()
    ctx.strokeStyle = 'rgba(217, 166, 46, 0.55)'
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(rb.x, rb.y, rb.islandR, 0, Math.PI * 2)
    ctx.fillStyle = '#2D5A3F'
    ctx.fill()
    ctx.strokeStyle = '#94A3B8'
    ctx.lineWidth = 3
    ctx.stroke()
  }
}

function drawCulledBuildings(ctx, state, minX, maxX, minY, maxY) {
  const blds = state.map.buildings
  for (let i = 0; i < blds.length; i++) {
    const b = blds[i]
    if (b.x + b.w < minX || b.x > maxX || b.y + b.h < minY || b.y > maxY) continue

    if (b.isPark) {
      ctx.fillStyle = b.color
      ctx.fillRect(b.x, b.y, b.w, b.h)
      ctx.fillStyle = '#6B7280'
      ctx.fillRect(b.x + b.w * 0.5 - 7, b.y, 14, b.h)
      ctx.fillRect(b.x, b.y + b.h * 0.5 - 7, b.w, 14)
      ctx.beginPath()
      ctx.arc(b.x + b.w * 0.5, b.y + b.h * 0.5, 16, 0, Math.PI * 2)
      ctx.fillStyle = '#38BDF8'
      ctx.fill()
      continue
    }

    // Drop shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)'
    ctx.fillRect(b.x + 8, b.y + 8, b.w, b.h)

    // Roof body
    ctx.fillStyle = b.color
    ctx.fillRect(b.x, b.y, b.w, b.h)

    // Parapet trim
    ctx.strokeStyle = b.trim
    ctx.lineWidth = 3
    ctx.strokeRect(b.x + 4, b.y + 4, b.w - 8, b.h - 8)

    if (b.roofType === 'HOSPITAL') {
      ctx.fillStyle = '#EF4444'
      ctx.fillRect(b.x + b.w * 0.5 - 8, b.y + b.h * 0.5 - 24, 16, 48)
      ctx.fillRect(b.x + b.w * 0.5 - 24, b.y + b.h * 0.5 - 8, 48, 16)
    } else if (b.roofType === 'HELIPAD') {
      ctx.beginPath()
      ctx.arc(b.x + b.w * 0.5, b.y + b.h * 0.5, 32, 0, Math.PI * 2)
      ctx.strokeStyle = '#FACC15'
      ctx.lineWidth = 3
      ctx.stroke()
      ctx.fillStyle = '#FACC15'
      ctx.font = 'bold 26px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('H', b.x + b.w * 0.5, b.y + b.h * 0.5 + 1)
    } else if (b.roofType === 'CONTAINERS') {
      ctx.fillStyle = '#B91C1C'
      ctx.fillRect(b.x + 16, b.y + 18, 56, 24)
      ctx.fillStyle = '#1D4ED8'
      ctx.fillRect(b.x + 86, b.y + 18, 56, 24)
      ctx.fillStyle = '#D97706'
      ctx.fillRect(b.x + 16, b.y + 56, 56, 24)
      ctx.fillStyle = '#047857'
      ctx.fillRect(b.x + 86, b.y + 102, 56, 24)
    } else if (b.label) {
      ctx.fillStyle = '#FFFFFF'
      ctx.font = 'bold 14px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(b.label, b.x + b.w * 0.5, b.y + b.h * 0.5)
    } else if (b.roofType === 'OFFICE' || b.roofType === 'WAREHOUSE') {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.42)'
      ctx.fillRect(b.x + 16, b.y + 16, 28, 20)
      ctx.fillRect(b.x + b.w - 44, b.y + b.h - 36, 26, 20)
    }
  }
}

function drawPoiAndMissionMarkers(ctx, state, minX, maxX, minY, maxY) {
  const pulse = 1 + Math.sin(state.tickTime * 5) * 0.14

  // Weapon Shops glowing amber entrance rings
  for (let i = 0; i < state.map.shops.length; i++) {
    const s = state.map.shops[i]
    if (s.triggerX < minX || s.triggerX > maxX || s.triggerY < minY || s.triggerY > maxY) continue
    ctx.beginPath()
    ctx.arc(s.triggerX, s.triggerY, 19 * pulse, 0, Math.PI * 2)
    ctx.strokeStyle = '#F59E0B'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.fillStyle = 'rgba(245, 158, 11, 0.22)'
    ctx.fill()
  }

  // Pay & Spray Garages glowing emerald zones
  for (let i = 0; i < state.map.garages.length; i++) {
    const g = state.map.garages[i]
    if (g.triggerX < minX || g.triggerX > maxX || g.triggerY < minY || g.triggerY > maxY) continue
    ctx.beginPath()
    ctx.arc(g.triggerX, g.triggerY, 24 * pulse, 0, Math.PI * 2)
    ctx.strokeStyle = '#10B981'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.fillStyle = 'rgba(16, 185, 129, 0.22)'
    ctx.fill()
  }

  // Active Mission Beacon OR Next Mission Payphone Ring
  const marker = state.activeMission
    ? state.activeMission.targetPos
    : (getMissionByIndex(state.currentMissionIndex) || {}).startPos

  if (marker && marker.x >= minX && marker.x <= maxX && marker.y >= minY && marker.y <= maxY) {
    const color = state.activeMission ? '#4ADE80' : '#FACC15'
    ctx.beginPath()
    ctx.arc(marker.x, marker.y, 26 * pulse, 0, Math.PI * 2)
    ctx.strokeStyle = color
    ctx.lineWidth = 4
    ctx.stroke()
    ctx.fillStyle = state.activeMission ? 'rgba(74, 222, 128, 0.2)' : 'rgba(250, 204, 21, 0.22)'
    ctx.fill()
  }
}

function drawSkidMarks(ctx, state, minX, maxX, minY, maxY) {
  ctx.lineWidth = 3
  for (let i = 0; i < state.skids.length; i++) {
    const s = state.skids[i]
    if (s.x1 < minX || s.x1 > maxX || s.y1 < minY || s.y1 > maxY) continue
    ctx.strokeStyle = 'rgba(10, 12, 16, ' + s.alpha.toFixed(2) + ')'
    ctx.beginPath()
    ctx.moveTo(s.x1, s.y1)
    ctx.lineTo(s.x2, s.y2)
    ctx.stroke()
  }
}

function drawCulledPickups(ctx, state, minX, maxX, minY, maxY) {
  const pks = state.pools.pickups.items
  for (let i = 0; i < pks.length; i++) {
    const pk = pks[i]
    if (!pk.active || pk.x < minX || pk.x > maxX || pk.y < minY || pk.y > maxY) continue
    if (pk.kind === 'CASH') {
      ctx.fillStyle = '#22C55E'
      ctx.fillRect(pk.x - 7, pk.y - 4, 14, 8)
    } else if (pk.kind === 'CRATE') {
      ctx.fillStyle = '#F59E0B'
      ctx.fillRect(pk.x - 9, pk.y - 9, 18, 18)
      ctx.strokeStyle = '#FEF3C7'
      ctx.lineWidth = 2
      ctx.strokeRect(pk.x - 9, pk.y - 9, 18, 18)
    } else {
      ctx.fillStyle = '#F8FAFC'
      ctx.fillRect(pk.x - 7, pk.y - 7, 14, 14)
      ctx.fillStyle = '#EF4444'
      ctx.fillRect(pk.x - 2, pk.y - 5, 4, 10)
      ctx.fillRect(pk.x - 5, pk.y - 2, 10, 4)
    }
  }
}

function drawCulledVehicles(ctx, state, minX, maxX, minY, maxY) {
  const cars = state.pools.vehicles.items
  for (let i = 0; i < cars.length; i++) {
    const v = cars[i]
    if (!v.active || v.id === state.playerCarId) continue
    if (v.x < minX || v.x > maxX || v.y < minY || v.y > maxY) continue
    drawVehicleSprite(ctx, v.x, v.y, v, state, false)
  }
}

function drawVehicleSprite(ctx, sx, sy, v, state, isPlayerCar) {
  ctx.save()
  ctx.translate(sx, sy)
  ctx.rotate(v.angle)
  const hw = v.w * 0.5
  const hh = v.h * 0.5

  // Shadow
  ctx.fillStyle = 'rgba(0,0,0,0.36)'
  ctx.fillRect(-hw + 3, -hh + 3, v.w, v.h)

  // Tires
  ctx.fillStyle = '#090B0E'
  ctx.fillRect(-hw + 4, -hh - 1.5, 8, 3)
  ctx.fillRect(hw - 12, -hh - 1.5, 8, 3)
  ctx.fillRect(-hw + 4, hh - 1.5, 8, 3)
  ctx.fillRect(hw - 12, hh - 1.5, 8, 3)

  // Body
  ctx.fillStyle = v.color
  ctx.fillRect(-hw, -hh, v.w, v.h)

  // Class-specific procedural details
  if (v.kind === 'SUPERCAR') {
    // Racing stripe + rear spoiler
    ctx.fillStyle = 'rgba(255,255,255,0.85)'
    ctx.fillRect(-hw + 3, -2, v.w - 6, 4)
    ctx.fillStyle = '#0F172A'
    ctx.fillRect(-hw, -hh, 4, v.h)
  } else if (v.kind === 'TAXI') {
    ctx.fillStyle = '#111827'
    ctx.fillRect(-4, -hh + 3, 6, v.h - 6)
    ctx.fillStyle = '#FEF08A'
    ctx.fillRect(-2, -3, 4, 6)
  } else if (v.kind === 'ARMORED') {
    ctx.strokeStyle = '#94A3B8'
    ctx.lineWidth = 2
    ctx.strokeRect(-hw + 2, -hh + 2, v.w - 4, v.h - 4)
    ctx.fillStyle = '#334155'
    ctx.fillRect(-hw + 5, -hh + 4, v.w * 0.55, v.h - 8)
  } else if (v.isPolice) {
    ctx.fillStyle = '#F8FAFC'
    ctx.fillRect(-hw * 0.35, -hh + 2, v.w * 0.35, v.h - 4)
  }

  // Windshield & rear window
  ctx.fillStyle = '#0F172A'
  ctx.fillRect(hw * 0.18, -hh + 3, hw * 0.32, v.h - 6)
  if (v.kind !== 'ARMORED') {
    ctx.fillRect(-hw * 0.62, -hh + 3, hw * 0.24, v.h - 6)
  }

  // Headlights & Taillights
  ctx.fillStyle = '#FEF08A'
  ctx.fillRect(hw - 2, -hh + 2, 2.5, 4)
  ctx.fillRect(hw - 2, hh - 6, 2.5, 4)
  ctx.fillStyle = '#EF4444'
  ctx.fillRect(-hw - 0.5, -hh + 2, 2, 4)
  ctx.fillRect(-hw - 0.5, hh - 6, 2, 4)

  // Police / SWAT Flashing Red-Blue Lightbar
  if (v.isPolice && (state.wantedStars > 0 || v.isRoadblock || isPlayerCar)) {
    const red = Math.sin(v.sirenPhase) >= 0
    ctx.fillStyle = red ? '#EF4444' : '#3B82F6'
    ctx.fillRect(-2, -hh + 3, 4, (v.h - 6) * 0.5)
    ctx.fillStyle = red ? '#3B82F6' : '#EF4444'
    ctx.fillRect(-2, 0, 4, (v.h - 6) * 0.5)

    ctx.beginPath()
    ctx.arc(0, red ? -5 : 5, 16, 0, Math.PI * 2)
    ctx.fillStyle = red ? 'rgba(239,68,68,0.28)' : 'rgba(59,130,246,0.28)'
    ctx.fill()
  }

  // Mission target highlight ring
  if (v.isMissionTarget && !isPlayerCar) {
    ctx.strokeStyle = '#FACC15'
    ctx.lineWidth = 2
    ctx.strokeRect(-hw - 3, -hh - 3, v.w + 6, v.h + 6)
  }

  if (isPlayerCar && state.muzzleFlash > 0) {
    ctx.fillStyle = '#FEF08A'
    ctx.beginPath()
    ctx.arc(hw + 7, 0, 6, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()
}

function drawCulledPeds(ctx, state, minX, maxX, minY, maxY) {
  const peds = state.pools.peds.items
  for (let i = 0; i < peds.length; i++) {
    const p = peds[i]
    if (!p.active || p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) continue

    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.rotate(p.angle)

    const sw = Math.sin(p.walkPhase) * 2.2
    ctx.fillStyle = p.color
    ctx.fillRect(-4, -6 + sw * 0.3, 8, 12)

    ctx.beginPath()
    ctx.arc(1, 0, 4.2, 0, Math.PI * 2)
    ctx.fillStyle = '#FDBA74'
    ctx.fill()

    ctx.beginPath()
    ctx.arc(0, 0, 3.6, 0, Math.PI * 2)
    ctx.fillStyle = p.role === 'COP' ? '#1E3A8A' : p.hairColor
    ctx.fill()

    if (p.role === 'ENEMY' || p.role === 'BOSS') {
      ctx.strokeStyle = p.role === 'BOSS' ? '#A855F7' : '#EF4444'
      ctx.lineWidth = 1.8
      ctx.beginPath()
      ctx.arc(0, 0, p.role === 'BOSS' ? 12 : 9, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.restore()
  }
}

function drawPlayerSprite(ctx, sx, sy, state) {
  ctx.save()
  ctx.translate(sx, sy)
  ctx.rotate(state.pAngle)

  const sw = Math.sin(state.pWalkPhase) * 2.4
  ctx.beginPath()
  ctx.arc(2, 2, 9, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(0,0,0,0.38)'
  ctx.fill()

  // Protagonist amber leather jacket
  ctx.fillStyle = '#F59E0B'
  ctx.fillRect(-5, -7 + sw * 0.25, 10, 14)

  const w = WEAPONS[state.equippedWeapon] || WEAPONS.FISTS
  if (w.id === 'BAT') {
    ctx.fillStyle = '#D97706'
    ctx.fillRect(4, 2, 13, 3)
  } else if (!w.melee) {
    ctx.fillStyle = '#1E293B'
    ctx.fillRect(4, 1.5, w.id === 'RIFLE' || w.id === 'SHOTGUN' ? 12 : 8, 3)
  }

  // Head
  ctx.beginPath()
  ctx.arc(0.5, 0, 4.6, 0, Math.PI * 2)
  ctx.fillStyle = '#1E293B'
  ctx.fill()

  // Melee punch / bat swing arc
  if (state.meleeSwing > 0) {
    ctx.beginPath()
    ctx.arc(4, 0, w.id === 'BAT' ? 24 : 16, -0.9, 0.9)
    ctx.strokeStyle = w.id === 'BAT' ? '#FACC15' : '#F8FAFC'
    ctx.lineWidth = 3.5
    ctx.stroke()
  }

  // Muzzle flash
  if (state.muzzleFlash > 0) {
    ctx.fillStyle = '#FEF08A'
    ctx.beginPath()
    ctx.arc(16, 3, 6, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()
}

function drawCulledBullets(ctx, state, minX, maxX, minY, maxY) {
  const bs = state.pools.bullets.items
  ctx.lineWidth = 2.4
  for (let i = 0; i < bs.length; i++) {
    const b = bs[i]
    if (!b.active || b.x < minX || b.x > maxX || b.y < minY || b.y > maxY) continue
    ctx.strokeStyle = b.fromPlayer ? '#FDE047' : '#FB7185'
    ctx.beginPath()
    ctx.moveTo(b.x, b.y)
    ctx.lineTo(b.x - b.vx * 0.025, b.y - b.vy * 0.025)
    ctx.stroke()
  }
}

function drawCulledParticlesAndExplosions(ctx, state, minX, maxX, minY, maxY) {
  const pts = state.pools.particles.items
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i]
    if (!pt.active || pt.x < minX || pt.x > maxX || pt.y < minY || pt.y > maxY) continue
    ctx.fillStyle = pt.color
    ctx.fillRect(pt.x - pt.size * 0.5, pt.y - pt.size * 0.5, pt.size, pt.size)
  }

  const exs = state.pools.explosions.items
  for (let i = 0; i < exs.length; i++) {
    const ex = exs[i]
    if (!ex.active || ex.x < minX - 80 || ex.x > maxX + 80 || ex.y < minY - 80 || ex.y > maxY + 80) continue
    ctx.beginPath()
    ctx.arc(ex.x, ex.y, ex.radius, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(249, 115, 22, 0.72)'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(ex.x, ex.y, ex.radius * 0.52, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(254, 240, 138, 0.9)'
    ctx.fill()
  }
}

function drawVirtualJoystick(ctx, state) {
  const bx = state.touchStartX
  const by = state.touchStartY
  const kx = bx + state.joyX * 42
  const ky = by + state.joyY * 42
  ctx.save()
  ctx.beginPath()
  ctx.arc(bx, by, 44, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(kx, ky, 16, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(245, 158, 11, 0.35)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.8)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.restore()
}

function drawMissionDirectionArrow(ctx, state) {
  const target = state.activeMission
    ? state.activeMission.targetPos
    : (getMissionByIndex(state.currentMissionIndex) || {}).startPos
  if (!target) return
  const dx = target.x - state.px
  const dy = target.y - state.py
  if (Math.hypot(dx, dy) < 165) return
  const ang = Math.atan2(dy, dx)
  const ax = CENTER + Math.cos(ang) * 74
  const ay = CENTER + Math.sin(ang) * 74

  ctx.save()
  ctx.translate(ax, ay)
  ctx.rotate(ang)
  ctx.fillStyle = state.activeMission ? '#4ADE80' : '#FACC15'
  ctx.beginPath()
  ctx.moveTo(9, 0)
  ctx.lineTo(-6, -5)
  ctx.lineTo(-3, 0)
  ctx.lineTo(-6, 5)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

// Compact Semi-Transparent Circular Radar Minimap in Lower-Left Safe Zone
function drawCircularRadar(ctx, state) {
  const rx = 114
  const ry = 340
  const rr = 38
  const scale = 0.042 // ~900px radius shown on radar

  ctx.save()
  ctx.beginPath()
  ctx.arc(rx, ry, rr, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(11, 20, 32, 0.72)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.clip()

  // Island land patch relative to player
  const m = state.map
  ctx.fillStyle = 'rgba(55, 65, 81, 0.65)'
  ctx.fillRect(
    rx + (m.islandMin - state.px) * scale,
    ry + (m.islandMin - state.py) * scale,
    (m.islandMax - m.islandMin) * scale,
    (m.islandMax - m.islandMin) * scale
  )

  // POIs (Shops orange, Garages green, Police blue, Hospital red)
  for (let i = 0; i < m.pois.length; i++) {
    const poi = m.pois[i]
    const px = rx + (poi.x - state.px) * scale
    const py = ry + (poi.y - state.py) * scale
    ctx.fillStyle = poi.color
    ctx.fillRect(px - 2.5, py - 2.5, 5, 5)
  }

  // Nearby Police blips
  const cars = state.pools.vehicles.items
  for (let i = 0; i < cars.length; i++) {
    const v = cars[i]
    if (!v.active || !v.isPolice) continue
    const bx = rx + (v.x - state.px) * scale
    const by = ry + (v.y - state.py) * scale
    ctx.fillStyle = Math.sin(state.tickTime * 14) > 0 ? '#EF4444' : '#3B82F6'
    ctx.beginPath()
    ctx.arc(bx, by, 2.8, 0, Math.PI * 2)
    ctx.fill()
  }

  // Active Mission or Next Mission Beacon clamped inside radar rim
  const target = state.activeMission
    ? state.activeMission.targetPos
    : (getMissionByIndex(state.currentMissionIndex) || {}).startPos
  if (target) {
    let mdx = (target.x - state.px) * scale
    let mdy = (target.y - state.py) * scale
    const md = Math.hypot(mdx, mdy)
    if (md > rr - 5) {
      mdx = (mdx / md) * (rr - 5)
      mdy = (mdy / md) * (rr - 5)
    }
    ctx.fillStyle = state.activeMission ? '#4ADE80' : '#FACC15'
    ctx.beginPath()
    ctx.arc(rx + mdx, ry + mdy, 3.8, 0, Math.PI * 2)
    ctx.fill()
  }

  // Player directional arrow at radar center
  ctx.translate(rx, ry)
  ctx.rotate(state.pAngle)
  ctx.fillStyle = '#FFFFFF'
  ctx.beginPath()
  ctx.moveTo(6, 0)
  ctx.lineTo(-4, -4)
  ctx.lineTo(-4, 4)
  ctx.closePath()
  ctx.fill()

  ctx.restore()
}

// Circular Safe-Zone HUD (All elements strictly >= 38px inside the 466px circular screen)
function drawSafeZoneHud(ctx, state) {
  ctx.save()

  // 1. Curved Health (upper-left) & Armor (upper-right) arcs at r = 188px (45px margin!)
  const arcR = 188
  ctx.lineCap = 'round'
  ctx.lineWidth = 7

  ctx.beginPath()
  ctx.arc(CENTER, CENTER, arcR, (206 * Math.PI) / 180, (240 * Math.PI) / 180)
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.78)'
  ctx.stroke()
  if (state.pHealth > 0) {
    ctx.beginPath()
    ctx.arc(CENTER, CENTER, arcR, (206 * Math.PI) / 180, ((206 + 34 * (state.pHealth / 100)) * Math.PI) / 180)
    ctx.strokeStyle = state.pHealth > 30 ? '#22C55E' : '#EF4444'
    ctx.stroke()
  }

  ctx.beginPath()
  ctx.arc(CENTER, CENTER, arcR, (300 * Math.PI) / 180, (334 * Math.PI) / 180)
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.78)'
  ctx.stroke()
  if (state.pArmor > 0) {
    ctx.beginPath()
    ctx.arc(CENTER, CENTER, arcR, (300 * Math.PI) / 180, ((300 + 34 * (state.pArmor / 100)) * Math.PI) / 180)
    ctx.strokeStyle = '#38BDF8'
    ctx.stroke()
  }

  // 2. Top Arc Wanted Stars (flash smoothly during escape cooldown!)
  const isCooling = state.wantedStars > 0 && state.escapeTimer > 2.5
  const flashOff = isCooling && Math.sin(state.tickTime * 11) > 0
  ctx.font = 'bold 17px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let i = 0; i < 5; i++) {
    const rad = ((-114 + i * 12) * Math.PI) / 180
    ctx.fillStyle = i < state.wantedStars ? (flashOff ? '#78350F' : '#FACC15') : 'rgba(148,163,184,0.24)'
    ctx.fillText('★', CENTER + Math.cos(rad) * 176, CENTER + Math.sin(rad) * 176)
  }

  // 3. Cash display centered below top stars
  ctx.fillStyle = 'rgba(11, 13, 16, 0.72)'
  ctx.fillRect(CENTER - 48, 72, 96, 22)
  ctx.font = 'bold 15px monospace'
  ctx.fillStyle = '#4ADE80'
  ctx.fillText('$' + state.pCash, CENTER, 84)

  // 4. Compact Weapon Switch Pill (Upper-left safe zone: x=112, y=112)
  const w = WEAPONS[state.equippedWeapon] || WEAPONS.FISTS
  ctx.beginPath()
  ctx.arc(HUD_BTN_WEAPON.x, HUD_BTN_WEAPON.y, 24, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)'
  ctx.fill()
  ctx.strokeStyle = '#F59E0B'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.font = 'bold 10px sans-serif'
  ctx.fillStyle = '#FACC15'
  ctx.fillText(w.shortName, HUD_BTN_WEAPON.x, HUD_BTN_WEAPON.y - 3)
  ctx.font = 'bold 9px monospace'
  ctx.fillStyle = '#CBD5E1'
  const ammoTxt = w.ammoKey ? String(state.ammo[w.ammoKey] || 0) : 'INF'
  ctx.fillText(ammoTxt, HUD_BTN_WEAPON.x, HUD_BTN_WEAPON.y + 9)

  // 5. Reachable MAP Button (Upper-right safe zone: x=354, y=112, >= 45px from circular rim!)
  ctx.beginPath()
  ctx.arc(HUD_BTN_MAP.x, HUD_BTN_MAP.y, 24, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)'
  ctx.fill()
  ctx.strokeStyle = '#38BDF8'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.font = 'bold 11px sans-serif'
  ctx.fillStyle = '#E0F2FE'
  ctx.fillText('MAP', HUD_BTN_MAP.x, HUD_BTN_MAP.y + 1)

  // 6. Active Mission Objective or Toast Banner (y = 104..122, never covers player)
  if (state.toast) {
    ctx.font = 'bold 12px sans-serif'
    ctx.fillStyle = state.toast.color
    ctx.fillText(state.toast.text, CENTER, 108)
  } else if (state.activeMission) {
    const m = state.activeMission
    let txt = m.def.objectiveText
    if (m.timer > 0) txt = Math.ceil(m.timer) + 's · ' + txt
    else if (m.surviveTimer > 0 && m.stage === 1) txt = Math.ceil(m.surviveTimer) + 's LEFT'
    ctx.font = 'bold 11px sans-serif'
    ctx.fillStyle = '#4ADE80'
    ctx.fillText(txt, CENTER, 108)
  }

  // 7. Contextual POI Action Button (Weapon Shop / Start Mission / Pay & Spray)
  if (state.poiPrompt) {
    ctx.fillStyle = '#F59E0B'
    ctx.fillRect(
      HUD_BTN_CONTEXT.x - HUD_BTN_CONTEXT.w * 0.5,
      HUD_BTN_CONTEXT.y - HUD_BTN_CONTEXT.h * 0.5,
      HUD_BTN_CONTEXT.w,
      HUD_BTN_CONTEXT.h
    )
    ctx.font = 'bold 12px sans-serif'
    ctx.fillStyle = '#0B0D10'
    ctx.fillText(state.poiPrompt.label, HUD_BTN_CONTEXT.x, HUD_BTN_CONTEXT.y + 1)
  }

  ctx.restore()
}

function drawTitleScreen(ctx, state) {
  ctx.save()
  ctx.fillStyle = 'rgba(8, 12, 18, 0.8)'
  ctx.fillRect(0, 0, SCREEN_SIZE, SCREEN_SIZE)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  ctx.font = 'bold 42px sans-serif'
  ctx.fillStyle = '#FACC15'
  ctx.fillText('VELA VICE', CENTER, 122)

  ctx.font = 'bold 12px monospace'
  ctx.fillStyle = '#94A3B8'
  ctx.fillText('4800px ISLAND · 15 MISSIONS', CENTER, 152)

  ctx.beginPath()
  ctx.arc(CENTER, 240, 56, 0, Math.PI * 2)
  ctx.fillStyle = '#F59E0B'
  ctx.fill()
  ctx.strokeStyle = '#FEF3C7'
  ctx.lineWidth = 4
  ctx.stroke()

  ctx.font = 'bold 24px sans-serif'
  ctx.fillStyle = '#0B0D10'
  ctx.fillText(state.hasSavedGame ? 'CONTINUE' : 'PLAY', CENTER, 241)

  ctx.font = '12px sans-serif'
  ctx.fillStyle = '#CBD5E1'
  ctx.fillText('DRAG: MOVE · TAP: FIRE · 2×: CAR', CENTER, 336)

  if (state.completedMissions.length > 0 || state.pCash > 250) {
    ctx.font = 'bold 12px monospace'
    ctx.fillStyle = '#4ADE80'
    ctx.fillText('M' + state.completedMissions.length + '/15 · $' + state.pCash, CENTER, 366)
  }

  ctx.restore()
}

// ---- FULL-SCREEN INTERACTIVE ISLAND MAP RENDERER (466x466 Circular) ----
export function renderFullCityMap(ctx, state) {
  const m = state.map
  // Map fits inside a 296x296 centered square (leaves space for top title + bottom SAVE / RESET / BACK buttons!)
  const mapSize = 276
  const ox = CENTER - mapSize * 0.5
  const oy = 84
  const s = mapSize / m.worldSize

  // Ocean backdrop
  ctx.fillStyle = '#0A2C47'
  ctx.fillRect(0, 0, SCREEN_SIZE, SCREEN_SIZE)

  // Sandy beach rim
  ctx.fillStyle = '#D4B77A'
  ctx.fillRect(
    ox + (m.islandMin - m.beachMargin) * s,
    oy + (m.islandMin - m.beachMargin) * s,
    (m.islandMax - m.islandMin + m.beachMargin * 2) * s,
    (m.islandMax - m.islandMin + m.beachMargin * 2) * s
  )

  // Island landmass
  ctx.fillStyle = '#2A313D'
  ctx.fillRect(
    ox + m.islandMin * s,
    oy + m.islandMin * s,
    (m.islandMax - m.islandMin) * s,
    (m.islandMax - m.islandMin) * s
  )

  // Piers
  ctx.fillStyle = '#73675B'
  for (let i = 0; i < m.piers.length; i++) {
    const p = m.piers[i]
    ctx.fillRect(ox + p.x * s, oy + p.y * s, Math.max(4, p.w * s), Math.max(8, p.h * s))
  }

  // Closed Road Grid + Coastal Ring Road
  ctx.strokeStyle = '#64748B'
  ctx.lineWidth = 2
  for (let g = m.ringMinIdx; g <= m.ringMaxIdx; g++) {
    const pos = g * CELL_SIZE + ROAD_W * 0.5
    // Vertical
    ctx.beginPath()
    ctx.moveTo(ox + pos * s, oy + (m.ringMinIdx * CELL_SIZE + ROAD_W * 0.5) * s)
    ctx.lineTo(ox + pos * s, oy + (m.ringMaxIdx * CELL_SIZE + ROAD_W * 0.5) * s)
    ctx.stroke()
    // Horizontal
    ctx.beginPath()
    ctx.moveTo(ox + (m.ringMinIdx * CELL_SIZE + ROAD_W * 0.5) * s, oy + pos * s)
    ctx.lineTo(ox + (m.ringMaxIdx * CELL_SIZE + ROAD_W * 0.5) * s, oy + pos * s)
    ctx.stroke()
  }

  // District Labels
  ctx.font = 'bold 9px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillStyle = 'rgba(226, 232, 240, 0.55)'
  ctx.fillText('DOWNTOWN', ox + 1700 * s, oy + 1750 * s)
  ctx.fillText('SUBURBS', ox + 3650 * s, oy + 1750 * s)
  ctx.fillText('DOCKS', ox + 2400 * s, oy + 3820 * s)

  // POIs (Police HQ, Hospital, 2 Weapon Shops, 2 Pay & Spray Garages)
  for (let i = 0; i < m.pois.length; i++) {
    const poi = m.pois[i]
    const px = ox + poi.x * s
    const py = oy + poi.y * s
    ctx.beginPath()
    ctx.arc(px, py, 7, 0, Math.PI * 2)
    ctx.fillStyle = poi.color
    ctx.fill()
    ctx.fillStyle = '#0B0D10'
    ctx.font = 'bold 7px sans-serif'
    ctx.textBaseline = 'middle'
    ctx.fillText(poi.shortLabel, px, py + 0.5)
  }

  // Active / Next Mission Marker
  const mTarget = state.activeMission
    ? state.activeMission.targetPos
    : (getMissionByIndex(state.currentMissionIndex) || {}).startPos
  if (mTarget) {
    const mx = ox + mTarget.x * s
    const my = oy + mTarget.y * s
    ctx.beginPath()
    ctx.arc(mx, my, 8, 0, Math.PI * 2)
    ctx.fillStyle = state.activeMission ? '#4ADE80' : '#FACC15'
    ctx.fill()
    ctx.strokeStyle = '#0B0D10'
    ctx.lineWidth = 2
    ctx.stroke()
  }

  // Player Arrow
  ctx.save()
  ctx.translate(ox + state.px * s, oy + state.py * s)
  ctx.rotate(state.pAngle)
  ctx.fillStyle = '#FFFFFF'
  ctx.beginPath()
  ctx.moveTo(8, 0)
  ctx.lineTo(-5, -5)
  ctx.lineTo(-5, 5)
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  // Map Title Header inside top safe arc
  ctx.font = 'bold 16px sans-serif'
  ctx.fillStyle = '#FACC15'
  ctx.textAlign = 'center'
  ctx.fillText('ISLAND MAP', CENTER, 56)
}
