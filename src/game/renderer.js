// Authentic GTA 1 Pixel-Art & Pseudo-3D Perspective Renderer for Xiaomi Watch S5 (Vela OS, 466x466)
// Hardened for Xiaomi Vela OS:
// - Disables canvas smoothing (imageSmoothingEnabled = false) for crisp retro pixel art.
// - Uses procedural offscreen pixel-art sprite cache (sprites.js) with QuickJS fallback (zero image bloat).
// - True GTA 1 dynamic pseudo-3D building extrusion away from center camera (233, 233).
// - Always clears and draws #12263a ocean/ground base + center marker on Frame 1.
// - ZERO ctx.clip() calls, flushes with ctx.draw(), full try/catch error boundary.

import {
  BOULEVARD_W,
  CELL_SIZE,
  CENTER,
  HUD_BTN_CONTEXT,
  HUD_BTN_MAP,
  HUD_BTN_WEAPON,
  ROAD_W,
  SCREEN_SIZE,
  STREET_W,
  getRoadCenterAt,
  getRoadWidthAt,
  getSidewalkWidthAt,
  getTrafficLightState,
  isBoulevardIndex,
  isPointInWaterChannel,
  isSegmentBlockedByChannel
} from './map.js'
import { WEAPONS } from './entities.js'
import { getMissionByIndex } from './missions.js'
import {
  blitSpriteCentered,
  getCharacterPixelSprite,
  getPropPixelSprite,
  getVehiclePixelSprite
} from './sprites.js'

const CULL_MARGIN = 76
const BASE_BG_COLOR = '#12263a'

function hypot2(dx, dy) {
  return Math.sqrt(dx * dx + dy * dy)
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v
}

function disableSmoothing(ctx) {
  try {
    ctx.imageSmoothingEnabled = false
  } catch (e) {
    // Ignore on read-only embedded contexts
  }
}

// Smooth 15-minute (900s) Day / Dusk / Night / Dawn lighting calculator
// 0..900s maps smoothly to 00:00..24:00 (24h clock) with AMOLED-friendly max night darkness (0.48)
function computeDayNightLighting(timeOfDay) {
  const sec = (((typeof timeOfDay === 'number' ? timeOfDay : 280) % 900) + 900) % 900
  const hour = (sec / 900) * 24 // 0..24

  let darkness = 0
  let r = 10
  let g = 18
  let b = 42
  let phase = 'DAY'

  if (hour < 5.0) {
    darkness = 0.46
    r = 8; g = 16; b = 42
    phase = 'NIGHT'
  } else if (hour < 7.5) {
    // Dawn (05:00 -> 07:30): deep night -> warm sunrise -> clear morning
    const t = (hour - 5.0) / 2.5
    darkness = (1 - t) * 0.46
    const warm = Math.sin(t * Math.PI)
    r = Math.round(8 + warm * 155)
    g = Math.round(16 + warm * 78)
    b = Math.round(42 - warm * 10)
    phase = 'DAWN'
  } else if (hour < 17.5) {
    darkness = 0
    phase = 'DAY'
  } else if (hour < 20.0) {
    // Dusk (17:30 -> 20:00): clear afternoon -> golden sunset -> indigo night
    const t = (hour - 17.5) / 2.5
    darkness = t * 0.46
    const warm = Math.sin(t * Math.PI)
    r = Math.round(8 + warm * 165)
    g = Math.round(16 + warm * 72)
    b = Math.round(42 - warm * 14)
    phase = 'DUSK'
  } else {
    darkness = 0.46
    r = 8; g = 16; b = 42
    phase = 'NIGHT'
  }

  const lightIntensity = clamp((darkness - 0.1) / 0.34, 0, 1)
  const totalMins = Math.floor(hour * 60)
  const hh = Math.floor(totalMins / 60) % 24
  const mm = totalMins % 60
  const clockStr = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm

  return {
    darkness: darkness,
    lightIntensity: lightIntensity,
    lightsOn: lightIntensity > 0.08,
    tintCss: darkness > 0.01 ? 'rgba(' + r + ',' + g + ',' + b + ',' + darkness.toFixed(3) + ')' : '',
    phase: phase,
    clockStr: clockStr
  }
}

function drawCenterFallbackMarker(ctx) {
  ctx.save()
  ctx.beginPath()
  ctx.arc(CENTER, CENTER, 14, 0, Math.PI * 2)
  ctx.strokeStyle = '#FACC15'
  ctx.lineWidth = 2.5
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(CENTER - 20, CENTER)
  ctx.lineTo(CENTER + 20, CENTER)
  ctx.moveTo(CENTER, CENTER - 20)
  ctx.lineTo(CENTER, CENTER + 20)
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.7)'
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.restore()
}

export function drawCanvasError(ctx, message) {
  if (!ctx) return
  try {
    disableSmoothing(ctx)
    ctx.beginPath()
    ctx.clearRect(0, 0, SCREEN_SIZE, SCREEN_SIZE)
    ctx.fillStyle = BASE_BG_COLOR
    ctx.fillRect(0, 0, SCREEN_SIZE, SCREEN_SIZE)
    drawCenterFallbackMarker(ctx)

    ctx.fillStyle = 'rgba(127, 29, 29, 0.88)'
    ctx.fillRect(48, 170, SCREEN_SIZE - 96, 126)
    ctx.strokeStyle = '#F87171'
    ctx.lineWidth = 2
    ctx.strokeRect(48, 170, SCREEN_SIZE - 96, 126)

    ctx.fillStyle = '#FEF2F2'
    ctx.font = 'bold 16px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('RENDER / ENGINE ERROR', CENTER, 198)

    ctx.fillStyle = '#FECACA'
    ctx.font = '12px sans-serif'
    const text = String(message || 'Unknown error')
    ctx.fillText(text.slice(0, 40), CENTER, 230)
    if (text.length > 40) {
      ctx.fillText(text.slice(40, 80), CENTER, 252)
    }
    if (typeof ctx.draw === 'function') ctx.draw()
  } catch (e) {
    // Last-resort swallow so error screen itself never loops
  }
}

export function renderGameFrame(ctx, state) {
  if (!ctx) {
    return { ok: false, error: 'Canvas 2D context is null' }
  }

  try {
    disableSmoothing(ctx)

    // 1. ALWAYS clear and paint a guaranteed visible #12263a ocean/ground base + center marker on Frame 1
    ctx.beginPath()
    ctx.clearRect(0, 0, SCREEN_SIZE, SCREEN_SIZE)
    ctx.fillStyle = BASE_BG_COLOR
    ctx.fillRect(0, 0, SCREEN_SIZE, SCREEN_SIZE)
    drawCenterFallbackMarker(ctx)

    if (!state || !state.map) {
      if (typeof ctx.draw === 'function') ctx.draw()
      return { ok: true, error: null }
    }

    if (state.mode === 'MAP') {
      renderFullCityMap(ctx, state)
      if (typeof ctx.draw === 'function') ctx.draw()
      return { ok: true, error: null }
    }

    const camX = Math.round((state.px || 0) - CENTER)
    const camY = Math.round((state.py || 0) - CENTER)
    const minX = camX - CULL_MARGIN
    const maxX = camX + SCREEN_SIZE + CULL_MARGIN
    const minY = camY - CULL_MARGIN
    const maxY = camY + SCREEN_SIZE + CULL_MARGIN
    const lighting = computeDayNightLighting(state.timeOfDay)

    ctx.save()
    ctx.translate(-camX, -camY)

    // GROUND PASS: Ocean, foam, sand gradient, Boulevards & Streets, Water Channels & Bridges, Parks, Fountains & Secret Paths
    drawOceanWavesAndCoast(ctx, state, minX, maxX, minY, maxY)
    drawRoadsAndRoundabouts(ctx, state, minX, maxX, minY, maxY)
    drawWaterChannelsAndBridges(ctx, state, minX, maxX, minY, maxY)
    drawBuildingGroundPass(ctx, state, minX, maxX, minY, maxY)
    drawPoiAndMissionMarkers(ctx, state, minX, maxX, minY, maxY)
    drawSkidMarks(ctx, state, minX, maxX, minY, maxY)

    // STREET ENTITY PASS: Pickups -> downed peds -> vehicles -> standing peds -> player -> bullets -> props
    if (state.pools) {
      drawCulledPickups(ctx, state, minX, maxX, minY, maxY)
      drawCulledDownedPeds(ctx, state, minX, maxX, minY, maxY)
      drawCulledVehicles(ctx, state, minX, maxX, minY, maxY, lighting)
      drawCulledStandingPeds(ctx, state, minX, maxX, minY, maxY)
    }

    // Draw Player / Driven Vehicle at world (px, py) -> strictly maps to screen center (233, 233)!
    drawCenteredPlayerOrCar(ctx, state, lighting)

    if (state.pools) {
      drawCulledBullets(ctx, state, minX, maxX, minY, maxY)
      drawCulledParticlesAndExplosions(ctx, state, minX, maxX, minY, maxY)
    }

    // Breakable Traffic Lights, Streetlamps & Trees/Palms (with 2D fall/tilt animations!)
    drawCulledProps(ctx, state, minX, maxX, minY, maxY, lighting)

    // 2D EXTRUDED BUILDING PASS (GTA 1 Perspective Side Walls + Rooftops + Lit Night Windows!)
    drawPseudo3DBuildings(ctx, state, minX, maxX, minY, maxY, lighting)

    // Aim-assist lock reticle over locked hostile target
    if (state.aimLockTarget) {
      ctx.strokeStyle = '#FACC15'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(state.aimLockTarget.x, state.aimLockTarget.y, 13, 0, Math.PI * 2)
      ctx.stroke()
    }

    ctx.restore()

    // 15-MINUTE DAY / DUSK / NIGHT / DAWN AMBIENT LIGHTING PASS (before HUD so UI stays razor-sharp!)
    if (lighting.tintCss) {
      ctx.fillStyle = lighting.tintCss
      ctx.fillRect(0, 0, SCREEN_SIZE, SCREEN_SIZE)
    }
    if (lighting.lightIntensity > 0.05) {
      ctx.save()
      ctx.translate(-camX, -camY)
      drawNightLightingPass(ctx, state, minX, maxX, minY, maxY, lighting.lightIntensity)
      ctx.restore()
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

    // Directional Mission Beacon Arrow orbiting player at radius 74px when target is off-screen
    drawMissionDirectionArrow(ctx, state)

    // Circular Safe-Zone HUD (>= 38px from 233px rim) + Lower-left Circular Radar Minimap
    if (state.mode === 'PLAYING') {
      drawCircularRadar(ctx, state)
      drawSafeZoneHud(ctx, state, lighting)
    } else if (state.mode === 'TITLE') {
      drawTitleScreen(ctx, state)
    }

    // Flush frame on Xiaomi Vela / Quick App embedded canvas runtimes
    if (typeof ctx.draw === 'function') {
      ctx.draw()
    }
    return { ok: true, error: null }
  } catch (err) {
    const msg = err && err.message ? err.message : String(err)
    drawCanvasError(ctx, msg)
    return { ok: false, error: msg }
  }
}

function drawCenteredPlayerOrCar(ctx, state, lighting) {
  let drewCar = false
  if (state.playerCarId !== null && state.pools && state.pools.vehicles) {
    const cars = state.pools.vehicles.items
    for (let i = 0; i < cars.length; i++) {
      if (cars[i].active && cars[i].id === state.playerCarId) {
        drawVehicleSprite(ctx, state.px, state.py, cars[i], state, true, lighting)
        drewCar = true
        break
      }
    }
  }
  if (!drewCar) {
    drawPlayerSprite(ctx, state.px, state.py, state)
  }
}

function drawOceanWavesAndCoast(ctx, state, minX, maxX, minY, maxY) {
  const m = state.map
  const t = state.tickTime || 0
  const waveShift = Math.round(Math.sin(t * 2.2) * 8)

  // Pixel-art ocean wave crests in deep water
  ctx.fillStyle = 'rgba(56, 189, 248, 0.28)'
  const startWx = Math.floor(minX / 84) * 84
  const startWy = Math.floor(minY / 84) * 84
  for (let wx = startWx; wx <= maxX; wx += 84) {
    for (let wy = startWy; wy <= maxY; wy += 84) {
      if (wx > m.islandMin - 36 && wx < m.islandMax + 36 && wy > m.islandMin - 36 && wy < m.islandMax + 36) continue
      const rowOff = ((wy / 84) & 1) ? 24 : 0
      ctx.fillRect(wx + rowOff + waveShift, wy, 20, 3)
      ctx.fillStyle = 'rgba(186, 230, 253, 0.22)'
      ctx.fillRect(wx + rowOff + waveShift + 4, wy - 2, 10, 2)
      ctx.fillStyle = 'rgba(56, 189, 248, 0.28)'
    }
  }

  // Layered turquoise shallows & animated whitewater coastline foam!
  const foamPulse = Math.round(Math.sin(t * 3.2) * 4)
  const surfExpand = 26 + foamPulse
  ctx.fillStyle = '#155E85'
  ctx.fillRect(
    m.islandMin - m.beachMargin - surfExpand - 16,
    m.islandMin - m.beachMargin - surfExpand - 16,
    m.islandMax - m.islandMin + (m.beachMargin + surfExpand + 16) * 2,
    m.islandMax - m.islandMin + (m.beachMargin + surfExpand + 16) * 2
  )
  ctx.fillStyle = '#1D80AB'
  ctx.fillRect(
    m.islandMin - m.beachMargin - surfExpand,
    m.islandMin - m.beachMargin - surfExpand,
    m.islandMax - m.islandMin + (m.beachMargin + surfExpand) * 2,
    m.islandMax - m.islandMin + (m.beachMargin + surfExpand) * 2
  )

  // Animated whitewater surf foam rim hugging the beach edge
  const foamEdge = m.beachMargin + 8 + Math.round(Math.sin(t * 3.8) * 3)
  ctx.strokeStyle = 'rgba(224, 242, 254, 0.68)'
  ctx.lineWidth = 4
  ctx.strokeRect(
    m.islandMin - foamEdge,
    m.islandMin - foamEdge,
    m.islandMax - m.islandMin + foamEdge * 2,
    m.islandMax - m.islandMin + foamEdge * 2
  )

  // Multi-tone golden beach sand gradient (wet shore -> warm sand -> dry sunlit upper sand)
  ctx.fillStyle = '#B8975A'
  ctx.fillRect(
    m.islandMin - m.beachMargin,
    m.islandMin - m.beachMargin,
    m.islandMax - m.islandMin + m.beachMargin * 2,
    m.islandMax - m.islandMin + m.beachMargin * 2
  )
  ctx.fillStyle = '#D4B678'
  ctx.fillRect(
    m.islandMin - m.beachMargin + 14,
    m.islandMin - m.beachMargin + 14,
    m.islandMax - m.islandMin + (m.beachMargin - 14) * 2,
    m.islandMax - m.islandMin + (m.beachMargin - 14) * 2
  )
  ctx.fillStyle = '#E3C98D'
  ctx.fillRect(
    m.islandMin - m.beachMargin + 32,
    m.islandMin - m.beachMargin + 32,
    m.islandMax - m.islandMin + (m.beachMargin - 32) * 2,
    m.islandMax - m.islandMin + (m.beachMargin - 32) * 2
  )

  // Concrete seawall retaining edge (natural island border — NO red lines!)
  ctx.fillStyle = '#647080'
  ctx.fillRect(m.islandMin - 12, m.islandMin - 12, m.islandMax - m.islandMin + 24, m.islandMax - m.islandMin + 24)
  ctx.fillStyle = '#8C97A6'
  ctx.fillRect(m.islandMin - 8, m.islandMin - 8, m.islandMax - m.islandMin + 16, m.islandMax - m.islandMin + 16)

  // Island land base
  ctx.fillStyle = '#232933'
  ctx.fillRect(m.islandMin, m.islandMin, m.islandMax - m.islandMin, m.islandMax - m.islandMin)

  // Southern Industrial Piers jutting naturally into the ocean with pixel planks & pilings
  const piers = m.piers || []
  for (let i = 0; i < piers.length; i++) {
    const p = piers[i]
    if (p.x + p.w < minX || p.x > maxX || p.y + p.h < minY || p.y > maxY) continue
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)'
    ctx.fillRect(p.x + 6, p.y + 6, p.w, p.h)
    ctx.fillStyle = '#574C42'
    ctx.fillRect(p.x, p.y, p.w, p.h)
    ctx.strokeStyle = '#7D6F61'
    ctx.lineWidth = 3
    ctx.strokeRect(p.x + 2, p.y + 2, p.w - 4, p.h - 4)
    ctx.fillStyle = 'rgba(15, 23, 42, 0.26)'
    for (let py = p.y + 14; py < p.y + p.h - 8; py += 14) {
      ctx.fillRect(p.x + 6, py, p.w - 12, 2)
    }
    // Corner wooden mooring bollards
    ctx.fillStyle = '#94A3B8'
    ctx.fillRect(p.x + 6, p.y + p.h - 14, 6, 6)
    ctx.fillRect(p.x + p.w - 12, p.y + p.h - 14, 6, 6)
  }
}

function drawRoadsAndRoundabouts(ctx, state, minX, maxX, minY, maxY) {
  const m = state.map
  const startGx = Math.max(m.ringMinIdx, Math.floor(minX / CELL_SIZE))
  const endGx = Math.min(m.ringMaxIdx, Math.ceil(maxX / CELL_SIZE))
  const startGy = Math.max(m.ringMinIdx, Math.floor(minY / CELL_SIZE))
  const endGy = Math.min(m.ringMaxIdx, Math.ceil(maxY / CELL_SIZE))
  const manholeSprite = getPropPixelSprite('MANHOLE')

  for (let gx = startGx; gx <= endGx; gx++) {
    for (let gy = startGy; gy <= endGy; gy++) {
      const cx = gx * CELL_SIZE
      const cy = gy * CELL_SIZE
      const rwX = getRoadWidthAt(gx)
      const rwY = getRoadWidthAt(gy)
      const blvdX = isBoulevardIndex(gx)
      const blvdY = isBoulevardIndex(gy)
      const nextRwX = gx < m.ringMaxIdx ? getRoadWidthAt(gx + 1) : rwX
      const nextRwY = gy < m.ringMaxIdx ? getRoadWidthAt(gy + 1) : rwY

      const eastBlocked = isSegmentBlockedByChannel(gx, gy, 0)
      const southBlocked = isSegmentBlockedByChannel(gx, gy, 1)
      const westBlocked = isSegmentBlockedByChannel(gx, gy, 2)
      const northBlocked = isSegmentBlockedByChannel(gx, gy, 3)

      // Horizontal asphalt corridor: Wide multi-lane Boulevard (112px) vs. Local Street (72px)
      if (gx < m.ringMaxIdx && !eastBlocked) {
        const segLen = CELL_SIZE + nextRwX
        ctx.fillStyle = blvdY ? '#202736' : '#1A2029'
        ctx.fillRect(cx, cy, segLen, rwY)
        // Subtle pixel asphalt speckles
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
        for (let sx = cx + rwX + 16; sx < cx + CELL_SIZE - 8; sx += 38) {
          ctx.fillRect(sx, cy + 16, 4, 2)
          ctx.fillRect(sx + 14, cy + rwY - 20, 4, 2)
        }
        // Crisp curb shoulder lines
        ctx.fillStyle = blvdY ? 'rgba(250, 204, 21, 0.56)' : 'rgba(226, 232, 240, 0.34)'
        ctx.fillRect(cx + rwX, cy + 3, CELL_SIZE - rwX, 2)
        ctx.fillRect(cx + rwX, cy + rwY - 5, CELL_SIZE - rwX, 2)
      }

      // Vertical asphalt corridor: Wide multi-lane Boulevard (112px) vs. Local Street (72px)
      if (gy < m.ringMaxIdx && !southBlocked) {
        const segLen = CELL_SIZE + nextRwY
        ctx.fillStyle = blvdX ? '#202736' : '#1A2029'
        ctx.fillRect(cx, cy, rwX, segLen)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
        for (let sy = cy + rwY + 16; sy < cy + CELL_SIZE - 8; sy += 38) {
          ctx.fillRect(cx + 16, sy, 2, 4)
          ctx.fillRect(cx + rwX - 20, sy + 14, 2, 4)
        }
        ctx.fillStyle = blvdX ? 'rgba(250, 204, 21, 0.56)' : 'rgba(226, 232, 240, 0.34)'
        ctx.fillRect(cx + 3, cy + rwY, 2, CELL_SIZE - rwY)
        ctx.fillRect(cx + rwX - 5, cy + rwY, 2, CELL_SIZE - rwY)
      }

      // Intersection asphalt box + cast-iron pixel manhole cover
      ctx.fillStyle = '#171C25'
      ctx.fillRect(cx, cy, rwX, rwY)
      if (manholeSprite && ((gx + gy) & 1) === 0) {
        ctx.save()
        ctx.translate(cx + rwX * 0.5 + 12, cy + rwY * 0.5 + 12)
        blitSpriteCentered(ctx, manholeSprite, 1.5)
        ctx.restore()
      }

      // Varied Wide Unobstructed Sidewalk Platform (skip cells occupied by Docks Canal or Bayview Inlet!)
      if (gx < m.ringMaxIdx && gy < m.ringMaxIdx && gy !== 7 && !(gx === 7 && gy < 7)) {
        const swX = cx + rwX
        const swY = cy + rwY
        const swW = CELL_SIZE - rwX
        const swH = CELL_SIZE - rwY
        const swPad = getSidewalkWidthAt(gx, gy)
        ctx.fillStyle = '#5B6677'
        ctx.fillRect(swX, swY, swW, swH)
        ctx.strokeStyle = '#8E9BB0'
        ctx.lineWidth = 3
        ctx.strokeRect(swX + 1.5, swY + 1.5, swW - 3, swH - 3)
        ctx.strokeStyle = '#3E4756'
        ctx.lineWidth = 1
        ctx.strokeRect(swX + 6, swY + 6, swW - 12, swH - 12)
        ctx.fillStyle = 'rgba(15, 23, 42, 0.24)'
        const slabLen = Math.max(26, swPad - 4)
        for (let tPos = 24; tPos < swW - 18; tPos += 30) {
          ctx.fillRect(swX + tPos, swY + 2, 2, slabLen)
          ctx.fillRect(swX + tPos, swY + swH - slabLen - 2, 2, slabLen)
        }
        for (let tPos = 24; tPos < swH - 18; tPos += 30) {
          ctx.fillRect(swX + 2, swY + tPos, slabLen, 2)
          ctx.fillRect(swX + swW - slabLen - 2, swY + tPos, slabLen, 2)
        }
      }

      // Distinct Boulevard (double yellow median + white dashed lane dividers) vs. Street (single dashed yellow) + right-hand arrows!
      if (gx < m.ringMaxIdx && !eastBlocked) {
        if (blvdY) {
          ctx.fillStyle = '#EAB308'
          ctx.fillRect(cx + rwX + 12, cy + rwY * 0.5 - 3, CELL_SIZE - rwX - 24, 2)
          ctx.fillRect(cx + rwX + 12, cy + rwY * 0.5 + 1, CELL_SIZE - rwX - 24, 2)
          ctx.fillStyle = 'rgba(241, 245, 249, 0.42)'
          for (let d = rwX + 18; d < CELL_SIZE - 14; d += 26) {
            ctx.fillRect(cx + d, cy + rwY * 0.25 - 1, 12, 2)
            ctx.fillRect(cx + d, cy + rwY * 0.75 - 1, 12, 2)
          }
        } else {
          ctx.fillStyle = '#EAB308'
          for (let d = rwX + 14; d < CELL_SIZE - 12; d += 26) {
            ctx.fillRect(cx + d, cy + rwY * 0.5 - 1.5, 13, 3)
          }
        }
        // Subtle right-hand lane directional arrows (Westbound top lane, Eastbound bottom lane)
        const midSegX = cx + rwX + (CELL_SIZE - rwX) * 0.5
        ctx.fillStyle = 'rgba(226, 232, 240, 0.28)'
        // Westbound arrow (top lane pointing left)
        const wyTop = cy + rwY * 0.27
        ctx.fillRect(midSegX - 4, wyTop - 1, 10, 2)
        ctx.beginPath()
        ctx.moveTo(midSegX - 9, wyTop)
        ctx.lineTo(midSegX - 3, wyTop - 4)
        ctx.lineTo(midSegX - 3, wyTop + 4)
        ctx.closePath()
        ctx.fill()
        // Eastbound arrow (bottom lane pointing right)
        const wyBot = cy + rwY * 0.73
        ctx.fillRect(midSegX - 6, wyBot - 1, 10, 2)
        ctx.beginPath()
        ctx.moveTo(midSegX + 9, wyBot)
        ctx.lineTo(midSegX + 3, wyBot - 4)
        ctx.lineTo(midSegX + 3, wyBot + 4)
        ctx.closePath()
        ctx.fill()
      }

      if (gy < m.ringMaxIdx && !southBlocked) {
        if (blvdX) {
          ctx.fillStyle = '#EAB308'
          ctx.fillRect(cx + rwX * 0.5 - 3, cy + rwY + 12, 2, CELL_SIZE - rwY - 24)
          ctx.fillRect(cx + rwX * 0.5 + 1, cy + rwY + 12, 2, CELL_SIZE - rwY - 24)
          ctx.fillStyle = 'rgba(241, 245, 249, 0.42)'
          for (let d = rwY + 18; d < CELL_SIZE - 14; d += 26) {
            ctx.fillRect(cx + rwX * 0.25 - 1, cy + d, 2, 12)
            ctx.fillRect(cx + rwX * 0.75 - 1, cy + d, 2, 12)
          }
        } else {
          ctx.fillStyle = '#EAB308'
          for (let d = rwY + 14; d < CELL_SIZE - 12; d += 26) {
            ctx.fillRect(cx + rwX * 0.5 - 1.5, cy + d, 3, 13)
          }
        }
        // Subtle right-hand lane directional arrows (Southbound left lane, Northbound right lane)
        const midSegY = cy + rwY + (CELL_SIZE - rwY) * 0.5
        ctx.fillStyle = 'rgba(226, 232, 240, 0.28)'
        // Southbound arrow (left lane pointing down)
        const wxLeft = cx + rwX * 0.27
        ctx.fillRect(wxLeft - 1, midSegY - 6, 2, 10)
        ctx.beginPath()
        ctx.moveTo(wxLeft, midSegY + 9)
        ctx.lineTo(wxLeft - 4, midSegY + 3)
        ctx.lineTo(wxLeft + 4, midSegY + 3)
        ctx.closePath()
        ctx.fill()
        // Northbound arrow (right lane pointing up)
        const wxRight = cx + rwX * 0.73
        ctx.fillRect(wxRight - 1, midSegY - 4, 2, 10)
        ctx.beginPath()
        ctx.moveTo(wxRight, midSegY - 9)
        ctx.lineTo(wxRight - 4, midSegY - 3)
        ctx.lineTo(wxRight + 4, midSegY - 3)
        ctx.closePath()
        ctx.fill()
      }

      // Crisp zebra crosswalk stripes & stop bars scaled cleanly to Boulevard vs Street width!
      ctx.fillStyle = 'rgba(241, 245, 249, 0.54)'
      if (gx < m.ringMaxIdx && !eastBlocked) {
        for (let s = 12; s < rwY - 12; s += 13) {
          ctx.fillRect(cx + rwX + 3, cy + s, 10, 5)
        }
        ctx.fillRect(cx + rwX + 16, cy + 8, 3, rwY * 0.5 - 12)
      }
      if (gx > m.ringMinIdx && !westBlocked) {
        for (let s = 12; s < rwY - 12; s += 13) {
          ctx.fillRect(cx - 13, cy + s, 10, 5)
        }
        ctx.fillRect(cx - 19, cy + rwY * 0.5 + 4, 3, rwY * 0.5 - 12)
      }
      if (gy < m.ringMaxIdx && !southBlocked) {
        for (let s = 12; s < rwX - 12; s += 13) {
          ctx.fillRect(cx + s, cy + rwY + 3, 5, 10)
        }
        ctx.fillRect(cx + rwX * 0.5 + 4, cy + rwY + 16, rwX * 0.5 - 12, 3)
      }
      if (gy > m.ringMinIdx && !northBlocked) {
        for (let s = 12; s < rwX - 12; s += 13) {
          ctx.fillRect(cx + s, cy - 13, 5, 10)
        }
        ctx.fillRect(cx + 8, cy - 19, rwX * 0.5 - 12, 3)
      }
    }
  }

  // Roundabouts for smooth U-turns & coastal loops
  const rbs = m.roundabouts || []
  for (let i = 0; i < rbs.length; i++) {
    const rb = rbs[i]
    if (rb.x + rb.outerR < minX || rb.x - rb.outerR > maxX || rb.y + rb.outerR < minY || rb.y - rb.outerR > maxY) continue

    ctx.beginPath()
    ctx.arc(rb.x, rb.y, rb.outerR, 0, Math.PI * 2)
    ctx.fillStyle = '#1E2530'
    ctx.fill()
    ctx.strokeStyle = 'rgba(234, 179, 8, 0.78)'
    ctx.lineWidth = 2.5
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(rb.x, rb.y, (rb.outerR + rb.islandR) * 0.5, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)'
    ctx.lineWidth = 1.5
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(rb.x, rb.y, rb.islandR, 0, Math.PI * 2)
    ctx.fillStyle = '#2D5A3F'
    ctx.fill()
    ctx.strokeStyle = '#94A3B8'
    ctx.lineWidth = 3
    ctx.stroke()

    // Central plaza stone statue base
    ctx.fillStyle = '#CBD5E1'
    ctx.fillRect(rb.x - 6, rb.y - 6, 12, 12)
    ctx.fillStyle = '#64748B'
    ctx.fillRect(rb.x - 4, rb.y - 4, 8, 8)
  }
}

// NAVIGABLE WATER CHANNELS & ELEVATED 2D BRIDGES (With Seawalls, Sidewalks, Guardrails & Lane Lines!)
function drawWaterChannelsAndBridges(ctx, state, minX, maxX, minY, maxY) {
  const m = state.map
  if (!m) return
  const t = state.tickTime || 0
  const waveShift = Math.round(Math.sin(t * 2.5) * 7)
  const chs = m.waterChannels || []

  // 1. Concrete seawall embankments & animated navigable canal water
  for (let i = 0; i < chs.length; i++) {
    const ch = chs[i]
    if (ch.x + ch.w < minX - 16 || ch.x > maxX + 16 || ch.y + ch.h < minY - 16 || ch.y > maxY + 16) continue

    // Outer concrete seawall retaining rim
    ctx.fillStyle = '#5E6B7D'
    ctx.fillRect(ch.x - 10, ch.y - 10, ch.w + 20, ch.h + 20)
    ctx.fillStyle = '#8C9AB0'
    ctx.fillRect(ch.x - 6, ch.y - 6, ch.w + 12, ch.h + 12)

    // Shallow turquoise water shelf along seawalls
    ctx.fillStyle = '#14658C'
    ctx.fillRect(ch.x, ch.y, ch.w, ch.h)

    // Deep canal channel center
    ctx.fillStyle = '#0B3B5C'
    ctx.fillRect(ch.x + 12, ch.y + 12, ch.w - 24, ch.h - 24)

    // Subtle whitewater edge sheen along canal walls
    ctx.fillStyle = 'rgba(186, 230, 253, 0.24)'
    if (ch.orientation === 'EW') {
      ctx.fillRect(ch.x, ch.y + 3, ch.w, 3)
      ctx.fillRect(ch.x, ch.y + ch.h - 6, ch.w, 3)
    } else {
      ctx.fillRect(ch.x + 3, ch.y, 3, ch.h)
      ctx.fillRect(ch.x + ch.w - 6, ch.y, 3, ch.h)
    }

    // Animated canal ripples & sunlit current streaks
    ctx.fillStyle = 'rgba(56, 189, 248, 0.28)'
    const sx0 = Math.max(ch.x + 16, Math.floor(minX / 68) * 68)
    const sx1 = Math.min(ch.x + ch.w - 16, maxX)
    const sy0 = Math.max(ch.y + 16, Math.floor(minY / 56) * 56)
    const sy1 = Math.min(ch.y + ch.h - 16, maxY)
    for (let wx = sx0; wx <= sx1; wx += 68) {
      for (let wy = sy0; wy <= sy1; wy += 56) {
        if (ch.orientation === 'EW') {
          ctx.fillRect(wx + waveShift, wy, 20, 3)
        } else {
          ctx.fillRect(wx, wy + waveShift, 3, 20)
        }
      }
    }
  }

  // 2. Elevated 2D Bridges spanning both water channels (drop shadow, asphalt lanes, sidewalks & steel guardrails!)
  const bridges = m.bridges || []
  for (let i = 0; i < bridges.length; i++) {
    const br = bridges[i]
    if (br.x + br.w < minX - 18 || br.x > maxX + 18 || br.y + br.h < minY - 18 || br.y > maxY + 18) continue

    // Soft cast shadow onto canal water below for authentic 2D elevation depth
    ctx.fillStyle = 'rgba(2, 6, 23, 0.42)'
    ctx.fillRect(br.x + 10, br.y + 10, br.w, br.h)

    // Raised concrete bridge sidewalk deck (full bridge width)
    ctx.fillStyle = '#7C8798'
    ctx.fillRect(br.x, br.y, br.w, br.h)

    if (br.orientation === 'NS') {
      // Roadway asphalt surface down the center of the bridge
      ctx.fillStyle = '#232B3A'
      ctx.fillRect(br.roadX, br.y, br.roadW, br.h)

      // Curb edge highlights separating road from raised sidewalks
      ctx.fillStyle = '#CBD5E1'
      ctx.fillRect(br.roadX - 2, br.y, 2, br.h)
      ctx.fillRect(br.roadX + br.roadW, br.y, 2, br.h)

      // Double-yellow median + white lane dividers across bridge span
      const midX = br.roadX + br.roadW * 0.5
      ctx.fillStyle = '#EAB308'
      ctx.fillRect(midX - 3, br.y + 8, 2, br.h - 16)
      ctx.fillRect(midX + 1, br.y + 8, 2, br.h - 16)
      ctx.fillStyle = 'rgba(241, 245, 249, 0.46)'
      for (let d = br.y + 16; d < br.y + br.h - 14; d += 24) {
        ctx.fillRect(br.roadX + br.roadW * 0.25 - 1, d, 2, 11)
        ctx.fillRect(br.roadX + br.roadW * 0.75 - 1, d, 2, 11)
      }

      // Steel expansion joints at north & south bridge approaches
      ctx.fillStyle = '#475569'
      ctx.fillRect(br.x + 4, br.y + 2, br.w - 8, 5)
      ctx.fillRect(br.x + 4, br.y + br.h - 7, br.w - 8, 5)
      ctx.fillStyle = '#94A3B8'
      ctx.fillRect(br.x + 4, br.y + 4, br.w - 8, 1.5)
      ctx.fillRect(br.x + 4, br.y + br.h - 5, br.w - 8, 1.5)

      // Sidewalk paving seams & solid steel side railings with vertical stanchion posts
      ctx.fillStyle = 'rgba(15, 23, 42, 0.25)'
      for (let sy = br.y + 18; sy < br.y + br.h - 12; sy += 24) {
        ctx.fillRect(br.x + 5, sy, br.sidewalkW - 7, 2)
        ctx.fillRect(br.roadX + br.roadW + 2, sy, br.sidewalkW - 7, 2)
      }
      ctx.fillStyle = '#334155'
      ctx.fillRect(br.x, br.y, br.railW, br.h)
      ctx.fillRect(br.x + br.w - br.railW, br.y, br.railW, br.h)
      ctx.fillStyle = '#E2E8F0'
      ctx.fillRect(br.x + 1, br.y, 2, br.h)
      ctx.fillRect(br.x + br.w - br.railW + 2, br.y, 2, br.h)
      ctx.fillStyle = '#F59E0B'
      for (let py = br.y + 12; py < br.y + br.h - 8; py += 28) {
        ctx.fillRect(br.x, py, br.railW, 4)
        ctx.fillRect(br.x + br.w - br.railW, py, br.railW, 4)
      }
    } else {
      // East-West Bridge roadway asphalt
      ctx.fillStyle = '#232B3A'
      ctx.fillRect(br.x, br.roadY, br.w, br.roadW)

      ctx.fillStyle = '#CBD5E1'
      ctx.fillRect(br.x, br.roadY - 2, br.w, 2)
      ctx.fillRect(br.x, br.roadY + br.roadW, br.w, 2)

      // Double-yellow median + white dashed lane dividers
      const midY = br.roadY + br.roadW * 0.5
      ctx.fillStyle = '#EAB308'
      ctx.fillRect(br.x + 8, midY - 3, br.w - 16, 2)
      ctx.fillRect(br.x + 8, midY + 1, br.w - 16, 2)
      ctx.fillStyle = 'rgba(241, 245, 249, 0.46)'
      for (let d = br.x + 16; d < br.x + br.w - 14; d += 24) {
        ctx.fillRect(d, br.roadY + br.roadW * 0.25 - 1, 11, 2)
        ctx.fillRect(d, br.roadY + br.roadW * 0.75 - 1, 11, 2)
      }

      // Steel expansion joints at west & east approaches
      ctx.fillStyle = '#475569'
      ctx.fillRect(br.x + 2, br.y + 4, 5, br.h - 8)
      ctx.fillRect(br.x + br.w - 7, br.y + 4, 5, br.h - 8)
      ctx.fillStyle = '#94A3B8'
      ctx.fillRect(br.x + 4, br.y + 4, 1.5, br.h - 8)
      ctx.fillRect(br.x + br.w - 5, br.y + 4, 1.5, br.h - 8)

      // Sidewalk seams & steel guardrails on north/south edges
      ctx.fillStyle = 'rgba(15, 23, 42, 0.25)'
      for (let sx = br.x + 18; sx < br.x + br.w - 12; sx += 24) {
        ctx.fillRect(sx, br.y + 5, 2, br.sidewalkW - 7)
        ctx.fillRect(sx, br.roadY + br.roadW + 2, 2, br.sidewalkW - 7)
      }
      ctx.fillStyle = '#334155'
      ctx.fillRect(br.x, br.y, br.w, br.railW)
      ctx.fillRect(br.x, br.y + br.h - br.railW, br.w, br.railW)
      ctx.fillStyle = '#E2E8F0'
      ctx.fillRect(br.x, br.y + 1, br.w, 2)
      ctx.fillRect(br.x, br.y + br.h - br.railW + 2, br.w, 2)
      ctx.fillStyle = '#F59E0B'
      for (let px = br.x + 12; px < br.x + br.w - 8; px += 28) {
        ctx.fillRect(px, br.y, 4, br.railW)
        ctx.fillRect(px, br.y + br.h - br.railW, 4, br.railW)
      }
    }
  }
}

// GROUND PASS: Parks, Solid Park Fountains, Subtle Secret Paths, Suburban Yards, Plazas, Parking Lots & Building Bases
function drawBuildingGroundPass(ctx, state, minX, maxX, minY, maxY) {
  const blds = (state.map && state.map.buildings) || []
  const t = state.tickTime || 0

  // Subtle Hidden / Secret Paths (weathered cobblestone alleyways tucked quietly behind urban blocks!)
  const secrets = (state.map && state.map.secretPaths) || []
  for (let i = 0; i < secrets.length; i++) {
    const sp = secrets[i]
    if (sp.x + sp.w < minX || sp.x > maxX || sp.y + sp.h < minY || sp.y > maxY) continue
    ctx.fillStyle = '#2B313C'
    ctx.fillRect(sp.x, sp.y, sp.w, sp.h)
    // Recessed wall shadow edges along both alley margins
    ctx.fillStyle = 'rgba(2, 6, 23, 0.36)'
    if (sp.orientation === 'EW') {
      ctx.fillRect(sp.x, sp.y, sp.w, 5)
      ctx.fillRect(sp.x, sp.y + sp.h - 5, sp.w, 5)
      ctx.fillStyle = 'rgba(148, 163, 184, 0.14)'
      for (let px = sp.x + 12; px < sp.x + sp.w - 10; px += 18) {
        ctx.fillRect(px, sp.y + 10, 8, 6)
        ctx.fillRect(px + 6, sp.y + sp.h - 16, 8, 6)
      }
    } else {
      ctx.fillRect(sp.x, sp.y, 5, sp.h)
      ctx.fillRect(sp.x + sp.w - 5, sp.y, 5, sp.h)
      ctx.fillStyle = 'rgba(148, 163, 184, 0.14)'
      for (let py = sp.y + 12; py < sp.y + sp.h - 10; py += 18) {
        ctx.fillRect(sp.x + 10, py, 6, 8)
        ctx.fillRect(sp.x + sp.w - 16, py + 6, 6, 8)
      }
    }
  }

  for (let i = 0; i < blds.length; i++) {
    const b = blds[i]
    if (b.x + b.w < minX || b.x > maxX || b.y + b.h < minY || b.y > maxY) continue

    if (b.isPark) {
      // Lush multi-tone emerald park lawn + crisp stone curbing + gravel walkways + wooden park benches
      ctx.fillStyle = b.color
      ctx.fillRect(b.x, b.y, b.w, b.h)
      ctx.strokeStyle = '#3B845B'
      ctx.lineWidth = 2
      ctx.strokeRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2)
      ctx.fillStyle = 'rgba(74, 222, 128, 0.09)'
      ctx.fillRect(b.x + 10, b.y + 10, b.w * 0.5 - 16, b.h * 0.5 - 16)
      ctx.fillRect(b.x + b.w * 0.5 + 6, b.y + b.h * 0.5 + 6, b.w * 0.5 - 16, b.h * 0.5 - 16)
      // Cross gravel walkways & circular plaza ring around fountain
      ctx.fillStyle = '#858E9E'
      ctx.fillRect(b.x + b.w * 0.5 - 10, b.y, 20, b.h)
      ctx.fillRect(b.x, b.y + b.h * 0.5 - 10, b.w, 20)
      if (b.hasFountain) {
        ctx.beginPath()
        ctx.arc(b.x + b.w * 0.5, b.y + b.h * 0.5, 36, 0, Math.PI * 2)
        ctx.fillStyle = '#778294'
        ctx.fill()
        ctx.strokeStyle = '#A1ACBD'
        ctx.lineWidth = 2
        ctx.stroke()
      }
      // Wooden park benches flanking walkways
      ctx.fillStyle = '#92400E'
      ctx.fillRect(b.x + b.w * 0.5 - 24, b.y + 34, 10, 4)
      ctx.fillRect(b.x + b.w * 0.5 + 14, b.y + b.h - 38, 10, 4)
      ctx.fillRect(b.x + 34, b.y + b.h * 0.5 - 24, 4, 10)
      ctx.fillRect(b.x + b.w - 38, b.y + b.h * 0.5 + 14, 4, 10)
      continue
    }

    if (b.isYard) {
      // Lush residential lawn under suburban houses with subtle mowed turf bands
      ctx.fillStyle = b.color
      ctx.fillRect(b.x, b.y, b.w, b.h)
      ctx.fillStyle = 'rgba(74, 222, 128, 0.09)'
      for (let sy = b.y + 6; sy < b.y + b.h - 10; sy += 24) {
        ctx.fillRect(b.x + 4, sy, b.w - 8, 10)
      }
      ctx.strokeStyle = '#387A55'
      ctx.lineWidth = 2
      ctx.strokeRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2)
      continue
    }

    if (b.isPlaza) {
      // Tiled Midtown/Downtown pedestrian courtyard plaza
      ctx.fillStyle = '#6B7485'
      ctx.fillRect(b.x, b.y, b.w, b.h)
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.2)'
      ctx.lineWidth = 1
      for (let px = b.x + 24; px < b.x + b.w; px += 24) {
        ctx.beginPath()
        ctx.moveTo(px, b.y)
        ctx.lineTo(px, b.y + b.h)
        ctx.stroke()
      }
      for (let py = b.y + 24; py < b.y + b.h; py += 24) {
        ctx.beginPath()
        ctx.moveTo(b.x, py)
        ctx.lineTo(b.x + b.w, py)
        ctx.stroke()
      }
      continue
    }

    // Cast directional ground drop shadow scaled by building height
    const sh = Math.round(7 + (b.height || 1) * 7)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)'
    ctx.fillRect(b.x + sh, b.y + sh, b.w, b.h)

    // Grounded foundation base footprint
    ctx.fillStyle = b.wallDark || '#1E293B'
    ctx.fillRect(b.x, b.y, b.w, b.h)
  }

  // Solid 2D Layered Stone Park Fountains (rendered strictly at exact solid collider radius!)
  const fountains = (state.map && state.map.fountains) || []
  for (let i = 0; i < fountains.length; i++) {
    const f = fountains[i]
    if (f.x + f.radius + 10 < minX || f.x - f.radius - 10 > maxX || f.y + f.radius + 10 < minY || f.y - f.radius - 10 > maxY) continue

    // Ground drop shadow
    ctx.beginPath()
    ctx.arc(f.x + 5, f.y + 5, f.radius + 1, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)'
    ctx.fill()

    // Heavy carved outer granite basin rim (matches solid collision radius!)
    ctx.beginPath()
    ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2)
    ctx.fillStyle = '#CBD5E1'
    ctx.fill()
    ctx.strokeStyle = '#64748B'
    ctx.lineWidth = 2.5
    ctx.stroke()

    // Shimmering turquoise pool inside basin
    ctx.beginPath()
    ctx.arc(f.x, f.y, f.radius - 5, 0, Math.PI * 2)
    ctx.fillStyle = '#0284C7'
    ctx.fill()

    // Animated concentric water ripple ring
    const ripR = 8 + ((t * 14) % Math.max(6, f.radius - 12))
    ctx.beginPath()
    ctx.arc(f.x, f.y, ripR, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.55)'
    ctx.lineWidth = 1.4
    ctx.stroke()

    // Tiered stone centerpiece & animated foaming water jets
    ctx.beginPath()
    ctx.arc(f.x, f.y, 7.5, 0, Math.PI * 2)
    ctx.fillStyle = '#E2E8F0'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(f.x, f.y, 4.2 + Math.sin(t * 7) * 1.1, 0, Math.PI * 2)
    ctx.fillStyle = '#E0F2FE'
    ctx.fill()
  }

  // Marked Parking Bays & Lots with painted white stalls across all 4 districts!
  const lots = (state.map && state.map.parkingLots) || []
  for (let i = 0; i < lots.length; i++) {
    const lot = lots[i]
    if (lot.x + lot.w < minX || lot.x > maxX || lot.y + lot.h < minY || lot.y > maxY) continue

    ctx.fillStyle = '#1E2532'
    ctx.fillRect(lot.x, lot.y, lot.w, lot.h)
    ctx.strokeStyle = '#475569'
    ctx.lineWidth = 2
    ctx.strokeRect(lot.x + 1, lot.y + 1, lot.w - 2, lot.h - 2)

    // Painted white parking stall divider lines
    const stalls = lot.stalls || []
    ctx.fillStyle = 'rgba(241, 245, 249, 0.62)'
    if (lot.horizontalStalls && stalls.length > 0) {
      const stepX = (lot.w - 16) / stalls.length
      for (let k = 0; k <= stalls.length; k++) {
        ctx.fillRect(lot.x + 8 + k * stepX - 1, lot.y + 6, 2, lot.h - 12)
      }
    } else if (stalls.length > 0) {
      const stepY = (lot.h - 16) / stalls.length
      for (let k = 0; k <= stalls.length; k++) {
        ctx.fillRect(lot.x + 6, lot.y + 8 + k * stepY - 1, lot.w - 12, 2)
      }
    }
  }
}

// 2D EXTRUDED BUILDING PASS:
// Projects building rooftops dynamically away from camera center (state.px, state.py),
// renders shaded perspective side walls with pixel windows (glowing warmly at night!) + rooftops.
function drawPseudo3DBuildings(ctx, state, minX, maxX, minY, maxY, lighting) {
  const blds = (state.map && state.map.buildings) || []
  const px = state.px || 0
  const py = state.py || 0
  const isNightLit = lighting && lighting.lightsOn

  const visible = []
  for (let i = 0; i < blds.length; i++) {
    const b = blds[i]
    if (b.isPark || b.isYard || b.isPlaza) continue
    if (b.x + b.w < minX || b.x > maxX || b.y + b.h < minY || b.y > maxY) continue
    const bCx = b.x + b.w * 0.5
    const bCy = b.y + b.h * 0.5
    const d2 = (bCx - px) * (bCx - px) + (bCy - py) * (bCy - py)
    visible.push({ b: b, d2: d2 })
  }

  // Sort back-to-front (farthest first -> nearest skyscrapers overlap cleanly!)
  visible.sort(function (u, v) { return v.d2 - u.d2 })

  for (let i = 0; i < visible.length; i++) {
    const b = visible[i].b
    const h = b.height || 1.0
    const k = h * 0.135 // Classic GTA 1 2D perspective lift factor

    const bx1 = b.x
    const by1 = b.y
    const bx2 = b.x + b.w
    const by2 = b.y + b.h

    // Project 4 rooftop corners outward from centered camera (px, py) with clamped max offset
    const rx1 = bx1 + clamp((bx1 - px) * k, -34, 34)
    const ry1 = by1 + clamp((by1 - py) * k, -34, 34)
    const rx2 = bx2 + clamp((bx2 - px) * k, -34, 34)
    const ry2 = by2 + clamp((by2 - py) * k, -34, 34)

    const wallLit = b.wall || '#475569'
    const wallShade = b.wallDark || '#293548'
    const winCol = isNightLit ? (((b.seed || 0) & 1) === 0 ? '#FEF08A' : '#7DD3FC') : (b.win || '#93C5FD')

    // 1. Render ONLY the visible camera-facing 2D side walls!
    if (bx1 > px) {
      drawFacadeQuad(ctx, bx1, by1, bx1, by2, rx1, ry2, rx1, ry1, wallLit, winCol, h, true)
    }
    // Right (East) facade visible if building's right edge is left of camera center
    if (bx2 < px) {
      drawFacadeQuad(ctx, bx2, by1, bx2, by2, rx2, ry2, rx2, ry1, wallShade, winCol, h, true)
    }
    // Top (North) facade visible if building's top edge is below camera center
    if (by1 > py) {
      drawFacadeQuad(ctx, bx1, by1, bx2, by1, rx2, ry1, rx1, ry1, wallLit, winCol, h, false)
    }
    // Bottom (South) facade visible if building's bottom edge is above camera center
    if (by2 < py) {
      drawFacadeQuad(ctx, bx1, by2, bx2, by2, rx2, ry2, rx1, ry2, wallShade, winCol, h, false)
    }

    // 2. Render Elevated Rooftop Slab
    const rw = rx2 - rx1
    const rh = ry2 - ry1
    ctx.fillStyle = b.color
    ctx.fillRect(rx1, ry1, rw, rh)

    // Crisp dark architectural outline + raised parapet trim
    ctx.strokeStyle = '#0F172A'
    ctx.lineWidth = 2
    ctx.strokeRect(rx1, ry1, rw, rh)
    ctx.strokeStyle = b.trim || '#64748B'
    ctx.lineWidth = 3
    ctx.strokeRect(rx1 + 3, ry1 + 3, rw - 6, rh - 6)

    // 3. Detailed Rooftop Features (Helipads, Hospital Cross, AC Units, Skylights, Containers, Houses)
    drawRooftopDetails(ctx, b, rx1, ry1, rw, rh)
  }
}

function drawFacadeQuad(ctx, x1, y1, x2, y2, tx2, ty2, tx1, ty1, fillCol, winCol, height, isVerticalWall) {
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.lineTo(tx2, ty2)
  ctx.lineTo(tx1, ty1)
  ctx.closePath()
  ctx.fillStyle = fillCol
  ctx.fill()
  ctx.strokeStyle = '#0F172A'
  ctx.lineWidth = 1.4
  ctx.stroke()

  // Architectural floor stories & glowing pixel window strips along facade
  const stories = height >= 1.25 ? 3 : height >= 0.8 ? 2 : 1
  ctx.strokeStyle = winCol
  ctx.lineWidth = 2.2
  for (let s = 1; s <= stories; s++) {
    const f = s / (stories + 1)
    const sx1 = x1 + (tx1 - x1) * f
    const sy1 = y1 + (ty1 - y1) * f
    const sx2 = x2 + (tx2 - x2) * f
    const sy2 = y2 + (ty2 - y2) * f
    // Draw segmented pixel window dashes along this floor line
    const segs = isVerticalWall ? 4 : 4
    for (let g = 0; g < segs; g++) {
      const t0 = (g + 0.18) / segs
      const t1 = (g + 0.74) / segs
      ctx.beginPath()
      ctx.moveTo(sx1 + (sx2 - sx1) * t0, sy1 + (sy2 - sy1) * t0)
      ctx.lineTo(sx1 + (sx2 - sx1) * t1, sy1 + (sy2 - sy1) * t1)
      ctx.stroke()
    }
  }
}

function drawRooftopDetails(ctx, b, rx, ry, rw, rh) {
  const cx = rx + rw * 0.5
  const cy = ry + rh * 0.5

  if (b.roofType === 'HOSPITAL') {
    ctx.fillStyle = '#EF4444'
    ctx.fillRect(cx - 8, cy - 26, 16, 52)
    ctx.fillRect(cx - 26, cy - 8, 52, 16)
    ctx.strokeStyle = '#991B1B'
    ctx.lineWidth = 2
    ctx.strokeRect(rx + 10, ry + 10, rw - 20, rh - 20)
  } else if (b.roofType === 'HELIPAD') {
    ctx.beginPath()
    ctx.arc(cx, cy, Math.min(rw, rh) * 0.24, 0, Math.PI * 2)
    ctx.fillStyle = '#1E293B'
    ctx.fill()
    ctx.strokeStyle = '#FACC15'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.fillStyle = '#FACC15'
    ctx.font = 'bold 26px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('H', cx, cy + 1)
    // Corner red aviation beacons
    ctx.fillStyle = '#EF4444'
    ctx.fillRect(rx + 8, ry + 8, 5, 5)
    ctx.fillRect(rx + rw - 13, ry + 8, 5, 5)
    ctx.fillRect(rx + 8, ry + rh - 13, 5, 5)
    ctx.fillRect(rx + rw - 13, ry + rh - 13, 5, 5)
  } else if (b.roofType === 'CONTAINERS') {
    ctx.fillStyle = '#B91C1C'
    ctx.fillRect(rx + 14, ry + 16, rw * 0.36, rh * 0.17)
    ctx.fillStyle = '#1D4ED8'
    ctx.fillRect(rx + rw * 0.52, ry + 16, rw * 0.36, rh * 0.17)
    ctx.fillStyle = '#D97706'
    ctx.fillRect(rx + 14, ry + rh * 0.42, rw * 0.36, rh * 0.17)
    ctx.fillStyle = '#047857'
    ctx.fillRect(rx + rw * 0.52, ry + rh * 0.65, rw * 0.36, rh * 0.17)
  } else if (b.roofType === 'HOUSE') {
    // Classic GTA 1 pitched suburban roof ridge + chimney
    ctx.fillStyle = 'rgba(0, 0, 0, 0.16)'
    ctx.fillRect(rx + 5, cy, rw - 10, rh * 0.5 - 5)
    ctx.fillStyle = b.trim || '#A66853'
    ctx.fillRect(rx + 8, cy - 2, rw - 16, 4)
    ctx.fillStyle = '#78350F'
    ctx.fillRect(rx + rw - 24, ry + 10, 10, 10)
  } else if (b.roofType === 'DINER') {
    // Retro Midtown neon diner roof with striped awning edge & glowing pink/gold sign
    ctx.fillStyle = '#F8FAFC'
    ctx.fillRect(rx + 8, ry + rh - 10, rw - 16, 6)
    ctx.fillStyle = '#E11D48'
    for (let sx = rx + 8; sx < rx + rw - 14; sx += 14) {
      ctx.fillRect(sx, ry + rh - 10, 7, 6)
    }
    ctx.fillStyle = '#0F172A'
    ctx.fillRect(cx - 34, cy - 12, 68, 22)
    ctx.strokeStyle = '#FB7185'
    ctx.lineWidth = 2
    ctx.strokeRect(cx - 34, cy - 12, 68, 22)
    ctx.fillStyle = '#FEF08A'
    ctx.font = 'bold 12px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('DINER', cx, cy - 1)
  } else if (b.label) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.35)'
    ctx.fillRect(rx + 14, ry + 14, rw - 28, rh - 28)
    ctx.fillStyle = '#FFFFFF'
    ctx.font = 'bold 14px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(b.label, cx, cy)
  } else if (b.roofType === 'OFFICE' || b.roofType === 'WAREHOUSE' || b.roofType === 'SHOP_BLOCK') {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.28)'
    ctx.fillRect(rx + 14, ry + 14, rw - 28, rh - 28)
    ctx.fillStyle = '#64748B'
    ctx.fillRect(rx + 20, ry + 20, 26, 20)
    ctx.fillStyle = '#1E293B'
    ctx.fillRect(rx + 25, ry + 24, 16, 12)
    ctx.fillStyle = '#64748B'
    ctx.fillRect(rx + rw - 46, ry + rh - 40, 24, 18)
    ctx.fillStyle = '#1E293B'
    ctx.fillRect(rx + rw - 42, ry + rh - 36, 16, 10)
    if (b.roofType === 'SHOP_BLOCK') {
      ctx.fillStyle = '#F59E0B'
      ctx.fillRect(rx + 10, ry + rh - 9, rw - 20, 4)
    } else if (((b.seed || 0) & 1) === 0) {
      ctx.fillStyle = '#0F172A'
      ctx.fillRect(cx - 24, cy - 12, 48, 24)
      ctx.fillStyle = '#38BDF8'
      ctx.fillRect(cx - 20, cy - 8, 18, 16)
      ctx.fillRect(cx + 2, cy - 8, 18, 16)
    }
  }
}

// Breakable 2D Traffic Lights, Streetlamps & Trees/Palms with 2D depth tilt/fall animation!
function drawCulledProps(ctx, state, minX, maxX, minY, maxY, lighting) {
  const props = (state.map && state.map.props) || []
  const sway = Math.sin((state.tickTime || 0) * 2.4) * 1.4
  const px = state.px || 0
  const py = state.py || 0
  const lightsOn = lighting && lighting.lightsOn

  for (let i = 0; i < props.length; i++) {
    const pr = props[i]
    if (pr.x < minX - 28 || pr.x > maxX + 28 || pr.y < minY - 28 || pr.y > maxY + 28) continue

    if (pr.kind === 'TRAFFIC_LIGHT') {
      if (pr.broken) {
        // Knocked-down 2D traffic signal pole lying flat along fallAngle!
        const ease = 1 - (1 - pr.fallProgress) * (1 - pr.fallProgress)
        const len = 6 + ease * 20
        const tipX = pr.x + Math.cos(pr.fallAngle) * len
        const tipY = pr.y + Math.sin(pr.fallAngle) * len
        ctx.fillStyle = '#334155'
        ctx.fillRect(pr.x - 3, pr.y - 3, 6, 6)
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.34)'
        ctx.lineWidth = 4
        ctx.beginPath()
        ctx.moveTo(pr.x + 2, pr.y + 2)
        ctx.lineTo(tipX + 2, tipY + 2)
        ctx.stroke()
        ctx.strokeStyle = '#64748B'
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.moveTo(pr.x, pr.y)
        ctx.lineTo(tipX, tipY)
        ctx.stroke()
        // Dark broken signal head on pavement
        ctx.fillStyle = '#0F172A'
        ctx.fillRect(tipX - 4, tipY - 4, 8, 8)
        ctx.fillStyle = '#475569'
        ctx.fillRect(tipX - 2, tipY - 2, 4, 4)
      } else {
        // Intact 2D perspective-lifted 3-lens traffic signal housing with unmistakable Red/Yellow/Green lamps!
        const light = getTrafficLightState(pr.gx, pr.gy, state.tickTime)
        const sig = light ? (pr.axis === 'EW' ? light.ew : light.ns) : 'GREEN'
        const col = sig === 'GREEN' ? '#22C55E' : sig === 'YELLOW' ? '#FACC15' : '#EF4444'
        const liftX = clamp((pr.x - px) * 0.05, -8, 8)
        const liftY = clamp((pr.y - py) * 0.05, -8, 8)
        const topX = pr.x + liftX
        const topY = pr.y + liftY

        // Pole shadow + base + 2D stem
        ctx.strokeStyle = 'rgba(0,0,0,0.36)'
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.moveTo(pr.x, pr.y)
        ctx.lineTo(pr.x + 7, pr.y + 7)
        ctx.stroke()
        ctx.fillStyle = '#475569'
        ctx.fillRect(pr.x - 3, pr.y - 3, 6, 6)
        ctx.strokeStyle = '#94A3B8'
        ctx.lineWidth = 2.6
        ctx.beginPath()
        ctx.moveTo(pr.x, pr.y)
        ctx.lineTo(topX, topY)
        ctx.stroke()

        // Crisp 3-lens traffic light head (horizontal for EW, vertical for NS) + active glowing lamp
        const isEW = pr.axis === 'EW'
        const hw = isEW ? 8 : 4.5
        const hh = isEW ? 4.5 : 8
        ctx.fillStyle = '#090D16'
        ctx.fillRect(topX - hw, topY - hh, hw * 2, hh * 2)
        ctx.strokeStyle = '#475569'
        ctx.lineWidth = 1
        ctx.strokeRect(topX - hw, topY - hh, hw * 2, hh * 2)

        const offs = [-4.5, 0, 4.5]
        const lensCols = ['#EF4444', '#FACC15', '#22C55E']
        const activeIdx = sig === 'RED' ? 0 : sig === 'YELLOW' ? 1 : 2
        for (let k = 0; k < 3; k++) {
          const lx = isEW ? topX + offs[k] : topX
          const ly = isEW ? topY : topY + offs[k]
          if (k === activeIdx) {
            ctx.beginPath()
            ctx.arc(lx, ly, lightsOn ? 11 : 8, 0, Math.PI * 2)
            ctx.fillStyle = col === '#22C55E' ? 'rgba(34,197,94,0.38)' : col === '#FACC15' ? 'rgba(250,204,21,0.42)' : 'rgba(239,68,68,0.42)'
            ctx.fill()
            ctx.beginPath()
            ctx.arc(lx, ly, 2.6, 0, Math.PI * 2)
            ctx.fillStyle = lensCols[k]
            ctx.fill()
          } else {
            ctx.beginPath()
            ctx.arc(lx, ly, 1.6, 0, Math.PI * 2)
            ctx.fillStyle = '#1E293B'
            ctx.fill()
          }
        }
      }
    } else if (pr.kind === 'LAMP') {
      if (pr.broken) {
        // Knocked-down 2D streetlamp pole lying on sidewalk (dark/off!)
        const ease = 1 - (1 - pr.fallProgress) * (1 - pr.fallProgress)
        const len = 5 + ease * 20
        const tipX = pr.x + Math.cos(pr.fallAngle) * len
        const tipY = pr.y + Math.sin(pr.fallAngle) * len
        ctx.fillStyle = '#334155'
        ctx.fillRect(pr.x - 2, pr.y - 2, 5, 5)
        ctx.strokeStyle = '#64748B'
        ctx.lineWidth = 2.6
        ctx.beginPath()
        ctx.moveTo(pr.x, pr.y)
        ctx.lineTo(tipX, tipY)
        ctx.stroke()
        ctx.fillStyle = '#475569'
        ctx.fillRect(tipX - 3, tipY - 3, 6, 6)
      } else {
        const liftX = clamp((pr.x - px) * 0.04, -6, 6)
        const liftY = clamp((pr.y - py) * 0.04, -6, 6)
        const topX = pr.x + liftX
        const topY = pr.y + liftY
        ctx.strokeStyle = 'rgba(0,0,0,0.3)'
        ctx.lineWidth = 2.5
        ctx.beginPath()
        ctx.moveTo(pr.x, pr.y)
        ctx.lineTo(pr.x + 5, pr.y + 5)
        ctx.stroke()
        ctx.strokeStyle = '#94A3B8'
        ctx.lineWidth = 2.2
        ctx.beginPath()
        ctx.moveTo(pr.x, pr.y)
        ctx.lineTo(topX, topY)
        ctx.stroke()
        if (lightsOn) {
          ctx.beginPath()
          ctx.arc(topX, topY, 22, 0, Math.PI * 2)
          ctx.fillStyle = 'rgba(254, 240, 138, 0.22)'
          ctx.fill()
        }
        const sp = getPropPixelSprite('LAMP')
        ctx.save()
        ctx.translate(topX, topY)
        blitSpriteCentered(ctx, sp, 1.5)
        ctx.restore()
      }
    } else {
      // TREE or PALM: Solid trunk when intact, smooth 2D topple/fall animation when smashed by a fast car!
      const sp = getPropPixelSprite(pr.kind)
      if (pr.broken) {
        const ease = 1 - (1 - pr.fallProgress) * (1 - pr.fallProgress)
        const dist = 4 + ease * 22
        const crownX = pr.x + Math.cos(pr.fallAngle) * dist
        const crownY = pr.y + Math.sin(pr.fallAngle) * dist
        // Snapped wood stump at base
        ctx.beginPath()
        ctx.arc(pr.x, pr.y, 4.5, 0, Math.PI * 2)
        ctx.fillStyle = '#78350F'
        ctx.fill()
        ctx.fillStyle = '#D97706'
        ctx.fillRect(pr.x - 2, pr.y - 2, 4, 4)
        // Fallen trunk lying on ground
        ctx.strokeStyle = '#78350F'
        ctx.lineWidth = 5
        ctx.beginPath()
        ctx.moveTo(pr.x, pr.y)
        ctx.lineTo(crownX, crownY)
        ctx.stroke()
        // Tilted/flattened foliage resting on ground
        ctx.save()
        ctx.translate(crownX, crownY)
        ctx.rotate(pr.fallAngle)
        ctx.scale(1.15, 0.72)
        ctx.globalAlpha = 0.88
        blitSpriteCentered(ctx, sp, 1.65)
        ctx.restore()
      } else {
        // Intact solid tree: ground shadow + visible solid trunk + gently swaying 2D lifted canopy!
        const liftX = clamp((pr.x - px) * 0.038, -6, 6)
        const liftY = clamp((pr.y - py) * 0.038, -6, 6)
        ctx.beginPath()
        ctx.arc(pr.x + 5, pr.y + 5, 13, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.3)'
        ctx.fill()
        // Solid trunk base
        ctx.beginPath()
        ctx.arc(pr.x, pr.y, 5, 0, Math.PI * 2)
        ctx.fillStyle = '#78350F'
        ctx.fill()
        ctx.save()
        ctx.translate(pr.x + liftX + sway, pr.y + liftY)
        blitSpriteCentered(ctx, sp, 1.78)
        ctx.restore()
      }
    }
  }
}

// NIGHT & DUSK ILLUMINATION PASS:
// Drawn AFTER ambient sky darkness so intact streetlamps, traffic lights, headlights, taillights & sirens glow vividly!
function drawNightLightingPass(ctx, state, minX, maxX, minY, maxY, intensity) {
  const props = (state.map && state.map.props) || []
  const lampAlpha = (0.28 * intensity).toFixed(2)
  const lampCoreAlpha = (0.42 * intensity).toFixed(2)

  // 1. Intact Streetlamps & Traffic Lights glow pools
  for (let i = 0; i < props.length; i++) {
    const pr = props[i]
    if (pr.broken || pr.x < minX - 42 || pr.x > maxX + 42 || pr.y < minY - 42 || pr.y > maxY + 42) continue
    if (pr.kind === 'LAMP') {
      ctx.beginPath()
      ctx.arc(pr.x, pr.y, 40, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(254, 240, 138, ' + lampAlpha + ')'
      ctx.fill()
      ctx.beginPath()
      ctx.arc(pr.x, pr.y, 14, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(254, 249, 195, ' + lampCoreAlpha + ')'
      ctx.fill()
    } else if (pr.kind === 'TRAFFIC_LIGHT') {
      const light = getTrafficLightState(pr.gx, pr.gy, state.tickTime)
      const sig = light ? (pr.axis === 'EW' ? light.ew : light.ns) : 'GREEN'
      const glowCol =
        sig === 'GREEN'
          ? 'rgba(34, 197, 94, ' + (0.3 * intensity).toFixed(2) + ')'
          : sig === 'YELLOW'
            ? 'rgba(250, 204, 21, ' + (0.34 * intensity).toFixed(2) + ')'
            : 'rgba(239, 68, 68, ' + (0.32 * intensity).toFixed(2) + ')'
      ctx.beginPath()
      ctx.arc(pr.x, pr.y, 24, 0, Math.PI * 2)
      ctx.fillStyle = glowCol
      ctx.fill()
    }
  }

  // 2. Subtle Vehicle Headlight Cones, Taillight Glows & Police Emergency Sirens at night!
  const cars = state.pools && state.pools.vehicles ? state.pools.vehicles.items : []
  const beamAlpha = (0.12 * intensity).toFixed(2)
  const tailAlpha = (0.34 * intensity).toFixed(2)
  for (let i = 0; i < cars.length; i++) {
    const v = cars[i]
    if (!v.active) continue
    const isPlayerCar = v.id === state.playerCarId
    if (!v.occupied && !isPlayerCar && !v.isPolice) continue
    if (v.x < minX - 58 || v.x > maxX + 58 || v.y < minY - 58 || v.y > maxY + 58) continue

    ctx.save()
    ctx.translate(v.x, v.y)
    ctx.rotate(v.angle)
    const hw = v.w * 0.5
    const hh = v.h * 0.5

    // Subtle, shorter dual headlight cones (low opacity so multiple cars never stack into a solid yellow blob!)
    ctx.fillStyle = 'rgba(254, 249, 210, ' + beamAlpha + ')'
    ctx.beginPath()
    ctx.moveTo(hw, -hh + 2)
    ctx.lineTo(hw + 40, -hh - 8)
    ctx.lineTo(hw + 40, -1)
    ctx.lineTo(hw, -2)
    ctx.closePath()
    ctx.fill()

    ctx.beginPath()
    ctx.moveTo(hw, 2)
    ctx.lineTo(hw + 40, 1)
    ctx.lineTo(hw + 40, hh + 8)
    ctx.lineTo(hw, hh - 2)
    ctx.closePath()
    ctx.fill()

    // Warm red taillight / brake glow
    ctx.fillStyle = 'rgba(239, 68, 68, ' + (v.brakeLight ? (0.56 * intensity).toFixed(2) : tailAlpha) + ')'
    ctx.fillRect(-hw - (v.brakeLight ? 9 : 5), -hh + 1, v.brakeLight ? 9 : 5, v.h - 2)

    // Vivid flashing emergency siren wash on active police cruisers & EMS ambulances
    if (v.isPolice && (state.wantedStars > 0 || v.isRoadblock || isPlayerCar)) {
      const red = Math.sin(v.sirenPhase) >= 0
      ctx.beginPath()
      ctx.arc(0, red ? -8 : 8, 30, 0, Math.PI * 2)
      ctx.fillStyle = red
        ? 'rgba(239, 68, 68, ' + (0.42 * intensity).toFixed(2) + ')'
        : 'rgba(59, 130, 246, ' + (0.42 * intensity).toFixed(2) + ')'
      ctx.fill()
    } else if (v.isAmbulance && (v.targetPedId > 0 || isPlayerCar)) {
      const red = Math.sin(v.sirenPhase) >= 0
      ctx.beginPath()
      ctx.arc(4, red ? -8 : 8, 30, 0, Math.PI * 2)
      ctx.fillStyle = red
        ? 'rgba(239, 68, 68, ' + (0.44 * intensity).toFixed(2) + ')'
        : 'rgba(248, 250, 252, ' + (0.38 * intensity).toFixed(2) + ')'
      ctx.fill()
    }

    ctx.restore()
  }
}

function drawPoiAndMissionMarkers(ctx, state, minX, maxX, minY, maxY) {
  const pulse = 1 + Math.sin((state.tickTime || 0) * 5) * 0.14
  const shops = (state.map && state.map.shops) || []
  const garages = (state.map && state.map.garages) || []

  for (let i = 0; i < shops.length; i++) {
    const s = shops[i]
    if (s.triggerX < minX || s.triggerX > maxX || s.triggerY < minY || s.triggerY > maxY) continue
    ctx.beginPath()
    ctx.arc(s.triggerX, s.triggerY, 19 * pulse, 0, Math.PI * 2)
    ctx.strokeStyle = '#F59E0B'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.fillStyle = 'rgba(245, 158, 11, 0.22)'
    ctx.fill()
  }

  for (let i = 0; i < garages.length; i++) {
    const g = garages[i]
    if (g.triggerX < minX || g.triggerX > maxX || g.triggerY < minY || g.triggerY > maxY) continue
    ctx.beginPath()
    ctx.arc(g.triggerX, g.triggerY, 24 * pulse, 0, Math.PI * 2)
    ctx.strokeStyle = '#10B981'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.fillStyle = 'rgba(16, 185, 129, 0.22)'
    ctx.fill()
  }

  const nextM = getMissionByIndex(state.currentMissionIndex)
  const marker = state.activeMission ? state.activeMission.targetPos : (nextM ? nextM.startPos : null)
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
  const skids = state.skids || []
  ctx.lineWidth = 2.6
  for (let i = 0; i < skids.length; i++) {
    const s = skids[i]
    if (s.x1 < minX || s.x1 > maxX || s.y1 < minY || s.y1 > maxY) continue
    ctx.strokeStyle = 'rgba(8, 10, 14, ' + s.alpha.toFixed(2) + ')'
    ctx.beginPath()
    ctx.moveTo(s.x1, s.y1)
    ctx.lineTo(s.x2, s.y2)
    ctx.stroke()
  }
}

function drawCulledPickups(ctx, state, minX, maxX, minY, maxY) {
  const pks = state.pools.pickups.items
  const pulse = 1 + Math.sin((state.tickTime || 0) * 6) * 0.14
  for (let i = 0; i < pks.length; i++) {
    const pk = pks[i]
    if (!pk.active || pk.x < minX || pk.x > maxX || pk.y < minY || pk.y > maxY) continue
    if (pk.kind === 'CASH') {
      ctx.fillStyle = '#0F172A'
      ctx.fillRect(pk.x - 8, pk.y - 5, 16, 10)
      ctx.fillStyle = '#22C55E'
      ctx.fillRect(pk.x - 7, pk.y - 4, 14, 8)
      ctx.fillStyle = '#BBF7D0'
      ctx.fillRect(pk.x - 2, pk.y - 4, 4, 8)
    } else if (pk.kind === 'WEAPON') {
      const w = WEAPONS[pk.weaponId]
      ctx.beginPath()
      ctx.arc(pk.x, pk.y, 12 * pulse, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(56, 189, 248, 0.24)'
      ctx.fill()
      ctx.strokeStyle = '#38BDF8'
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.fillStyle = '#0F172A'
      ctx.fillRect(pk.x - 13, pk.y - 6, 26, 12)
      ctx.fillStyle = '#FACC15'
      ctx.font = 'bold 8px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(w ? w.shortName : 'GUN', pk.x, pk.y + 0.5)
    } else if (pk.kind === 'CRATE') {
      ctx.fillStyle = '#78350F'
      ctx.fillRect(pk.x - 10, pk.y - 10, 20, 20)
      ctx.fillStyle = '#F59E0B'
      ctx.fillRect(pk.x - 8, pk.y - 8, 16, 16)
      ctx.strokeStyle = '#FEF3C7'
      ctx.lineWidth = 2
      ctx.strokeRect(pk.x - 8, pk.y - 8, 16, 16)
    } else {
      ctx.fillStyle = '#F8FAFC'
      ctx.fillRect(pk.x - 7, pk.y - 7, 14, 14)
      ctx.fillStyle = '#EF4444'
      ctx.fillRect(pk.x - 2, pk.y - 5, 4, 10)
      ctx.fillRect(pk.x - 5, pk.y - 2, 10, 4)
    }
  }
}

function drawCulledVehicles(ctx, state, minX, maxX, minY, maxY, lighting) {
  const cars = state.pools.vehicles.items
  for (let i = 0; i < cars.length; i++) {
    const v = cars[i]
    if (!v.active || v.id === state.playerCarId) continue
    if (v.x < minX || v.x > maxX || v.y < minY || v.y > maxY) continue
    drawVehicleSprite(ctx, v.x, v.y, v, state, false, lighting)
  }
}

function drawVehicleSprite(ctx, sx, sy, v, state, isPlayerCar, lighting) {
  ctx.save()
  ctx.translate(sx, sy)
  ctx.rotate(v.angle)
  const hw = v.w * 0.5
  const hh = v.h * 0.5
  const tilt = v.tiltFrame || 0
  const lightsOn = lighting && lighting.lightsOn

  // Ground drop shadow shifted subtly by body roll lean
  ctx.fillStyle = 'rgba(0, 0, 0, 0.38)'
  ctx.fillRect(-hw + 3, -hh + 3 + tilt * 0.8, v.w, v.h)

  // Headlight beam cones (subtle in daytime, stronger at dusk/night!)
  if (v.occupied || isPlayerCar) {
    const coneLen = lightsOn ? 44 : 24
    ctx.fillStyle = lightsOn ? 'rgba(254, 249, 195, 0.22)' : 'rgba(254, 240, 138, 0.11)'
    ctx.beginPath()
    ctx.moveTo(hw, -hh + 2)
    ctx.lineTo(hw + coneLen, -hh - (lightsOn ? 10 : 5))
    ctx.lineTo(hw + coneLen, hh + (lightsOn ? 10 : 5))
    ctx.lineTo(hw, hh - 2)
    ctx.closePath()
    ctx.fill()
  }

  // Blit pre-baked crisp GTA 1 pixel-art sprite for current model & turning lean frame (-2..+2)!
  const sprite = getVehiclePixelSprite(v.kind, v.color, tilt)
  blitSpriteCentered(ctx, sprite, 2.0)

  // Bright red taillight / brake light glow when slowing, stopped, or driving at night!
  if (v.brakeLight || (lightsOn && (v.occupied || isPlayerCar))) {
    ctx.fillStyle = v.brakeLight ? '#FF2D2D' : '#EF4444'
    ctx.fillRect(-hw - 1, -hh + 2, 3, 5)
    ctx.fillRect(-hw - 1, hh - 7, 3, 5)
    if (v.brakeLight) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.38)'
      ctx.fillRect(-hw - 5, -hh + 1, 5, v.h - 2)
    }
  }

  // Progressive structural damage pixel overlays (dents + cracked windshield -> heavy scorch -> burning engine fire at 0 HP)
  const hpRatio = v.maxHp > 0 ? v.hp / v.maxHp : 1
  if (hpRatio < 0.65) {
    ctx.fillStyle = '#0F172A'
    ctx.fillRect(hw * 0.45, -hh + 3, 4, 3)
    ctx.fillRect(hw * 0.62, 1, 5, 3)
    // Cracked windshield lines
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(hw * 0.18, -hh + 5)
    ctx.lineTo(hw * 0.34, 0)
    ctx.lineTo(hw * 0.22, hh - 5)
    ctx.stroke()
  }
  if (hpRatio < 0.32) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.68)'
    ctx.fillRect(hw * 0.34, -hh + 3, hw * 0.56, v.h - 6)
    ctx.fillStyle = '#F97316'
    ctx.fillRect(hw * 0.56, -2, 3, 3)
  }
  if (v.hp <= 0) {
    const t = state.tickTime || 0
    const fl = 5.5 + Math.sin(t * 28) * 2.5
    ctx.beginPath()
    ctx.arc(hw * 0.58, 0, fl + 2, 0, Math.PI * 2)
    ctx.fillStyle = '#DC2626'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(hw * 0.56, Math.cos(t * 24) * 1.5, fl, 0, Math.PI * 2)
    ctx.fillStyle = '#F97316'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(hw * 0.58, 0, fl * 0.52, 0, Math.PI * 2)
    ctx.fillStyle = '#FEF08A'
    ctx.fill()
  }

  // Flashing Police / SWAT (Red/Blue) or Ambulance (Red/White) siren lightbar + emergency light wash
  if (v.isPolice && (state.wantedStars > 0 || v.isRoadblock || isPlayerCar)) {
    const red = Math.sin(v.sirenPhase) >= 0
    ctx.fillStyle = red ? '#EF4444' : '#3B82F6'
    ctx.fillRect(-2, -hh + 4 + tilt, 4, (v.h - 8) * 0.5)
    ctx.fillStyle = red ? '#3B82F6' : '#EF4444'
    ctx.fillRect(-2, tilt, 4, (v.h - 8) * 0.5)

    ctx.beginPath()
    ctx.arc(0, red ? -6 : 6, 17, 0, Math.PI * 2)
    ctx.fillStyle = red ? 'rgba(239,68,68,0.28)' : 'rgba(59,130,246,0.28)'
    ctx.fill()
  } else if (v.isAmbulance && (v.targetPedId > 0 || isPlayerCar)) {
    const red = Math.sin(v.sirenPhase) >= 0
    ctx.fillStyle = red ? '#EF4444' : '#FFFFFF'
    ctx.fillRect(6, -hh + 4 + tilt, 4, (v.h - 8) * 0.5)
    ctx.fillStyle = red ? '#FFFFFF' : '#EF4444'
    ctx.fillRect(6, tilt, 4, (v.h - 8) * 0.5)

    ctx.beginPath()
    ctx.arc(8, red ? -6 : 6, 18, 0, Math.PI * 2)
    ctx.fillStyle = red ? 'rgba(239,68,68,0.3)' : 'rgba(255,255,255,0.26)'
    ctx.fill()
  }

  if (v.isMissionTarget && !isPlayerCar) {
    ctx.strokeStyle = '#FACC15'
    ctx.lineWidth = 2
    ctx.strokeRect(-hw - 3, -hh - 3, v.w + 6, v.h + 6)
  }

  if (isPlayerCar && state.muzzleFlash > 0) {
    drawPixelMuzzleFlash(ctx, hw + 6, 0)
  }

  ctx.restore()
}

function drawPixelMuzzleFlash(ctx, fx, fy) {
  ctx.fillStyle = '#F97316'
  ctx.fillRect(fx - 3, fy - 5, 6, 10)
  ctx.fillRect(fx - 5, fy - 3, 12, 6)
  ctx.fillStyle = '#FEF08A'
  ctx.fillRect(fx - 2, fy - 3, 6, 6)
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(fx, fy - 1, 3, 2)
}

function getCharAnimFrame(animState, walkPhase, meleeTimer, recoilTimer, tickTime) {
  if (animState === 'DOWN') return 0
  if (animState === 'MELEE') {
    if (meleeTimer > 0.16) return 0 // windup
    if (meleeTimer > 0.07) return 1 // strike thrust
    return 2 // follow-through
  }
  if (animState === 'SHOOT') {
    return recoilTimer > 0.08 ? 0 : 1
  }
  if (animState === 'PANIC') {
    return Math.floor(walkPhase * 1.25) & 3
  }
  if (animState === 'WALK' || animState === 'RUN') {
    return Math.floor(walkPhase) & 3
  }
  // Idle breathing toggle
  return Math.floor((tickTime || 0) * 2.2) & 1
}

function drawCulledDownedPeds(ctx, state, minX, maxX, minY, maxY) {
  const peds = state.pools.peds.items
  const t = state.tickTime || 0
  for (let i = 0; i < peds.length; i++) {
    const p = peds[i]
    const isDown = p.downTimer > 0 || p.knockdownTimer > 0
    if (!p.active || !isDown || p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) continue

    ctx.save()
    ctx.translate(p.x, p.y)

    // Visual distinction: dark crimson pool for FATAL vs. dizzy stun ring for KNOCKED_OUT / sprint knockdown
    if (p.downTimer > 0 && p.downCause === 'FATAL') {
      ctx.beginPath()
      ctx.arc(0, 0, 10, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(153, 27, 27, 0.58)'
      ctx.fill()
    } else {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)'
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.arc(0, 0, 11 + Math.sin(t * 7 + p.id) * 1.4, 0, Math.PI * 2)
      ctx.stroke()
    }

    ctx.rotate(p.angle)
    ctx.globalAlpha = p.downTimer > 0 ? clamp(p.downTimer * 0.4, 0.35, 1) : 1
    const sp = getCharacterPixelSprite(p.color, p.hairColor, p.role, '', 'DOWN', 0)
    blitSpriteCentered(ctx, sp, 1.35)
    ctx.restore()
  }
}

function drawCulledStandingPeds(ctx, state, minX, maxX, minY, maxY) {
  const peds = state.pools.peds.items
  const t = state.tickTime || 0
  for (let i = 0; i < peds.length; i++) {
    const p = peds[i]
    if (!p.active || p.downTimer > 0 || p.knockdownTimer > 0 || p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) continue

    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.rotate(p.angle)

    // Ground contact shadow
    ctx.beginPath()
    ctx.arc(2, 2, 7.5, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)'
    ctx.fill()

    const animState = p.animState || 'IDLE'
    const frame = getCharAnimFrame(animState, p.walkPhase, p.meleeTimer, p.recoilTimer, t)
    const sp = getCharacterPixelSprite(p.color, p.hairColor, p.role, p.weaponId, animState, frame)
    blitSpriteCentered(ctx, sp, p.role === 'BOSS' ? 1.55 : 1.35)

    // Gun muzzle flash when NPC fires
    if (p.recoilTimer > 0.1) {
      drawPixelMuzzleFlash(ctx, 14, 3)
    }

    // Melee swing arc when brawling (skip for Paramedic CPR)
    if (p.meleeTimer > 0.08 && p.role !== 'PARAMEDIC') {
      ctx.beginPath()
      ctx.arc(3, 0, p.weaponId === 'BAT' ? 18 : 13, -0.8, 0.8)
      ctx.strokeStyle = p.weaponId === 'BAT' ? '#FACC15' : '#F8FAFC'
      ctx.lineWidth = 2.5
      ctx.stroke()
    }

    if (p.role === 'PARAMEDIC' && p.reviveTimer > 0.05) {
      // Pulsing green medical cross indicator while Paramedic treats a patient
      ctx.fillStyle = '#4ADE80'
      ctx.fillRect(-2, -16, 4, 10)
      ctx.fillRect(-5, -13, 10, 4)
    } else if (p.role === 'ENEMY' || p.role === 'BOSS') {
      ctx.strokeStyle = p.role === 'BOSS' ? '#A855F7' : '#EF4444'
      ctx.lineWidth = 1.8
      ctx.beginPath()
      ctx.arc(0, 0, p.role === 'BOSS' ? 13 : 10, 0, Math.PI * 2)
      ctx.stroke()
    } else if (p.fightTargetId !== 0) {
      ctx.strokeStyle = '#FACC15'
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.arc(0, 0, 10, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.restore()
  }
}

function drawPlayerSprite(ctx, sx, sy, state) {
  ctx.save()
  ctx.translate(sx, sy)
  ctx.rotate(state.pAngle || 0)

  const animState = state.pAnimState || 'IDLE'
  const w = WEAPONS[state.equippedWeapon] || WEAPONS.FISTS
  const frame = getCharAnimFrame(animState, state.pWalkPhase || 0, state.meleeSwing || 0, state.pRecoilTimer || 0, state.tickTime || 0)

  // Contact shadow
  ctx.beginPath()
  ctx.arc(2, 2, animState === 'DOWN' ? 11 : 9, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.4)'
  ctx.fill()

  // Crisp multi-frame GTA 1 pixel-art player sprite
  const sp = getCharacterPixelSprite('#F59E0B', '#1E293B', 'PLAYER', w.id, animState, frame)
  blitSpriteCentered(ctx, sp, 1.48)

  // Brief tumble/stun halo after high-speed crash ejection
  if (state.playerStunTimer > 0) {
    ctx.strokeStyle = '#FACC15'
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.arc(0, 0, 15, 0, Math.PI * 2)
    ctx.stroke()
  }

  if (state.meleeSwing > 0.05) {
    ctx.beginPath()
    ctx.arc(4, 0, w.id === 'BAT' ? 24 : 16, -0.95, 0.95)
    ctx.strokeStyle = w.id === 'BAT' ? '#FACC15' : '#F8FAFC'
    ctx.lineWidth = 3.5
    ctx.stroke()
  }

  if (state.muzzleFlash > 0) {
    drawPixelMuzzleFlash(ctx, w.id === 'RIFLE' || w.id === 'SHOTGUN' ? 18 : 15, 3)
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
    const sz = Math.max(2, Math.round(pt.size))
    ctx.fillRect(Math.round(pt.x - sz * 0.5), Math.round(pt.y - sz * 0.5), sz, sz)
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
  const nextM = getMissionByIndex(state.currentMissionIndex)
  const target = state.activeMission ? state.activeMission.targetPos : (nextM ? nextM.startPos : null)
  if (!target) return
  const dx = target.x - state.px
  const dy = target.y - state.py
  if (hypot2(dx, dy) < 165) return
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

// Exact segment-to-circle clipping (ZERO ctx.clip() for 100% Xiaomi Vela OS compatibility!)
function clipSegmentToCircle(x1, y1, x2, y2, cx, cy, r) {
  const dx = x2 - x1
  const dy = y2 - y1
  const fx = x1 - cx
  const fy = y1 - cy
  const a = dx * dx + dy * dy
  if (a < 0.0001) return null
  const b = 2 * (fx * dx + fy * dy)
  const c = fx * fx + fy * fy - r * r
  const disc = b * b - 4 * a * c
  if (disc < 0) return null
  const sq = Math.sqrt(disc)
  let t1 = (-b - sq) / (2 * a)
  let t2 = (-b + sq) / (2 * a)
  if (t2 < 0 || t1 > 1) return null
  if (t1 < 0) t1 = 0
  if (t2 > 1) t2 = 1
  return {
    x1: x1 + dx * t1,
    y1: y1 + dy * t1,
    x2: x1 + dx * t2,
    y2: y1 + dy * t2
  }
}

function drawGtaStar(ctx, x, y, outerR, innerR, fillCol, strokeCol) {
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const r = (i & 1) === 0 ? outerR : innerR
    const ang = -Math.PI / 2 + (i * Math.PI) / 5
    const sx = x + Math.cos(ang) * r
    const sy = y + Math.sin(ang) * r
    if (i === 0) ctx.moveTo(sx, sy)
    else ctx.lineTo(sx, sy)
  }
  ctx.closePath()
  ctx.fillStyle = fillCol
  ctx.fill()
  if (strokeCol) {
    ctx.strokeStyle = strokeCol
    ctx.lineWidth = 1.4
    ctx.stroke()
  }
}

function drawGtaBlipBadge(ctx, x, y, label, bgColor, textColor, halfSz) {
  const sz = halfSz * 2
  ctx.fillStyle = '#0B0D10'
  ctx.fillRect(x - halfSz - 1, y - halfSz - 1, sz + 2, sz + 2)
  ctx.fillStyle = bgColor
  ctx.fillRect(x - halfSz, y - halfSz, sz, sz)
  ctx.strokeStyle = '#FFFFFF'
  ctx.lineWidth = 1
  ctx.strokeRect(x - halfSz, y - halfSz, sz, sz)
  ctx.fillStyle = textColor || '#FFFFFF'
  ctx.font = 'bold ' + (halfSz >= 6 ? '9px' : '7px') + ' sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, x, y + 0.5)
}

function drawGtaPlayerArrow(ctx, x, y, angle, sc) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle || 0)
  ctx.beginPath()
  ctx.moveTo(8 * sc, 0)
  ctx.lineTo(-5.5 * sc, -5.2 * sc)
  ctx.lineTo(-2.8 * sc, 0)
  ctx.lineTo(-5.5 * sc, 5.2 * sc)
  ctx.closePath()
  ctx.fillStyle = '#FFFFFF'
  ctx.fill()
  ctx.strokeStyle = '#0B0D10'
  ctx.lineWidth = 1.8
  ctx.stroke()
  ctx.restore()
}

function getMapDistrictFill(wx, wy, m) {
  if (isPointInWaterChannel(m, wx, wy, 0)) {
    return '#0B466E'
  }
  if (wx < m.islandMin - m.beachMargin || wx > m.islandMax + m.beachMargin || wy < m.islandMin - m.beachMargin || wy > m.islandMax + m.beachMargin) {
    return '#0A2E4D'
  }
  if (wx < m.islandMin || wx > m.islandMax || wy < m.islandMin || wy > m.islandMax) {
    return '#D9BF84'
  }
  if (wy >= 3240) return '#756E68' // Industrial Docks
  if (wx >= 2850) return '#678F76' // Suburbs
  if (wy >= 2040) return '#9B7865' // Midtown
  return '#64748B' // Downtown
}

// Authentic Classic GTA-Style Circular Radar Minimap (ZERO ctx.clip() — uses exact circle math for 100% Vela compatibility!)
function drawCircularRadar(ctx, state) {
  const rx = 114
  const ry = 338
  const rr = 42
  const innerR = rr - 3
  const scale = 0.044
  const m = state.map

  ctx.save()

  // 1. Deep ocean circular backdrop
  ctx.beginPath()
  ctx.arc(rx, ry, rr, 0, Math.PI * 2)
  ctx.fillStyle = '#0A2E4D'
  ctx.fill()

  // 2. Clipped district land / coastline strips inside the circle (pure math chord clipping, zero ctx.clip()!)
  if (m) {
    const stripH = 4
    for (let sy = -innerR; sy < innerR; sy += stripH) {
      const midY = sy + stripH * 0.5
      const chordSq = innerR * innerR - midY * midY
      if (chordSq <= 0) continue
      const halfW = Math.sqrt(chordSq)
      const wy = state.py + midY / scale
      // Sample left, center, right spans across chord to cleanly show district/coast boundaries
      const segs = 6
      const segW = (halfW * 2) / segs
      for (let k = 0; k < segs; k++) {
        const sx = -halfW + k * segW
        const wx = state.px + (sx + segW * 0.5) / scale
        const col = getMapDistrictFill(wx, wy, m)
        if (col !== '#0A2E4D') {
          ctx.fillStyle = col
          ctx.fillRect(rx + sx, ry + sy, segW + 0.6, stripH + 0.4)
        }
      }
    }

    // 3. Local Parks & Plazas inside radar circle
    const blds = m.buildings || []
    for (let i = 0; i < blds.length; i++) {
      const b = blds[i]
      if (!b.isPark && !b.isPlaza) continue
      const cx = (b.x + b.w * 0.5 - state.px) * scale
      const cy = (b.y + b.h * 0.5 - state.py) * scale
      if (cx * cx + cy * cy > (innerR - 6) * (innerR - 6)) continue
      const rw = Math.max(4, b.w * scale)
      const rh = Math.max(4, b.h * scale)
      ctx.fillStyle = b.isPark ? '#16A34A' : '#94A3B8'
      ctx.fillRect(rx + cx - rw * 0.5, ry + cy - rh * 0.5, rw, rh)
    }

    // 4. High-contrast Boulevards, Side Streets & Bridges clipped mathematically to circle radius (ZERO ctx.clip()!)
    for (let g = m.ringMinIdx; g <= m.ringMaxIdx; g++) {
      const pos = getRoadCenterAt(g)
      const isBlvd = isBoulevardIndex(g)
      const isRing = g === m.ringMinIdx || g === m.ringMaxIdx
      const roadW = isRing ? 5.2 : isBlvd ? 4.4 : 2.8

      // Vertical street segments (skip unbridged Docks Canal crossings)
      const vx = rx + (pos - state.px) * scale
      if (Math.abs(vx - rx) <= innerR) {
        const vSpans = isBlvd
          ? [[getRoadCenterAt(m.ringMinIdx), getRoadCenterAt(m.ringMaxIdx)]]
          : [[getRoadCenterAt(m.ringMinIdx), getRoadCenterAt(7)], [getRoadCenterAt(8), getRoadCenterAt(m.ringMaxIdx)]]
        for (let sp = 0; sp < vSpans.length; sp++) {
          const segV = clipSegmentToCircle(
            vx, ry + (vSpans[sp][0] - state.py) * scale,
            vx, ry + (vSpans[sp][1] - state.py) * scale,
            rx, ry, innerR
          )
          if (segV) {
            ctx.strokeStyle = isRing ? '#0F172A' : '#1E293B'
            ctx.lineWidth = roadW
            ctx.beginPath()
            ctx.moveTo(segV.x1, segV.y1)
            ctx.lineTo(segV.x2, segV.y2)
            ctx.stroke()
            if (isBlvd || isRing) {
              ctx.strokeStyle = isRing ? '#FACC15' : '#F59E0B'
              ctx.lineWidth = 0.9
              ctx.beginPath()
              ctx.moveTo(segV.x1, segV.y1)
              ctx.lineTo(segV.x2, segV.y2)
              ctx.stroke()
            }
          }
        }
      }

      // Horizontal street segments (skip unbridged Bayview Inlet crossings)
      const hy = ry + (pos - state.py) * scale
      if (Math.abs(hy - ry) <= innerR) {
        const hSpans = (isBlvd || g >= 8)
          ? [[getRoadCenterAt(m.ringMinIdx), getRoadCenterAt(m.ringMaxIdx)]]
          : [[getRoadCenterAt(m.ringMinIdx), getRoadCenterAt(7)], [getRoadCenterAt(8), getRoadCenterAt(m.ringMaxIdx)]]
        for (let sp = 0; sp < hSpans.length; sp++) {
          const segH = clipSegmentToCircle(
            rx + (hSpans[sp][0] - state.px) * scale, hy,
            rx + (hSpans[sp][1] - state.px) * scale, hy,
            rx, ry, innerR
          )
          if (segH) {
            ctx.strokeStyle = isRing ? '#0F172A' : '#1E293B'
            ctx.lineWidth = roadW
            ctx.beginPath()
            ctx.moveTo(segH.x1, segH.y1)
            ctx.lineTo(segH.x2, segH.y2)
            ctx.stroke()
            if (isBlvd || isRing) {
              ctx.strokeStyle = isRing ? '#FACC15' : '#F59E0B'
              ctx.lineWidth = 0.9
              ctx.beginPath()
              ctx.moveTo(segH.x1, segH.y1)
              ctx.lineTo(segH.x2, segH.y2)
              ctx.stroke()
            }
          }
        }
      }
    }

    // 4b. Highlight nearby Bridges crossing water channels on radar
    const bridges = m.bridges || []
    for (let i = 0; i < bridges.length; i++) {
      const br = bridges[i]
      const bx1 = rx + (br.orientation === 'NS' ? (br.x + br.w * 0.5) - state.px : br.x - state.px) * scale
      const by1 = ry + (br.orientation === 'NS' ? br.y - state.py : (br.y + br.h * 0.5) - state.py) * scale
      const bx2 = rx + (br.orientation === 'NS' ? (br.x + br.w * 0.5) - state.px : (br.x + br.w) - state.px) * scale
      const by2 = ry + (br.orientation === 'NS' ? (br.y + br.h) - state.py : (br.y + br.h * 0.5) - state.py) * scale
      const segB = clipSegmentToCircle(bx1, by1, bx2, by2, rx, ry, innerR)
      if (segB) {
        ctx.strokeStyle = '#94A3B8'
        ctx.lineWidth = 6.2
        ctx.beginPath()
        ctx.moveTo(segB.x1, segB.y1)
        ctx.lineTo(segB.x2, segB.y2)
        ctx.stroke()
        ctx.strokeStyle = '#1E293B'
        ctx.lineWidth = 3.8
        ctx.beginPath()
        ctx.moveTo(segB.x1, segB.y1)
        ctx.lineTo(segB.x2, segB.y2)
        ctx.stroke()
        ctx.strokeStyle = '#FACC15'
        ctx.lineWidth = 1.0
        ctx.beginPath()
        ctx.moveTo(segB.x1, segB.y1)
        ctx.lineTo(segB.x2, segB.y2)
        ctx.stroke()
      }
    }
  }

  // 5. Color-coded GTA POI blips (P, H, W, G, $) inside radar radius
  const pois = (m && m.pois) || []
  for (let i = 0; i < pois.length; i++) {
    const poi = pois[i]
    const dx = (poi.x - state.px) * scale
    const dy = (poi.y - state.py) * scale
    if (dx * dx + dy * dy <= (innerR - 6) * (innerR - 6)) {
      const txtCol = poi.shortLabel === 'H' || poi.shortLabel === 'P' ? '#FFFFFF' : '#0B0D10'
      drawGtaBlipBadge(ctx, rx + dx, ry + dy, poi.shortLabel, poi.color, txtCol, 4.5)
    }
  }

  // 6. Nearby Police & Ambulance emergency blips
  const cars = state.pools ? state.pools.vehicles.items : []
  for (let i = 0; i < cars.length; i++) {
    const v = cars[i]
    if (!v.active || (!v.isPolice && !v.isAmbulance)) continue
    const dx = (v.x - state.px) * scale
    const dy = (v.y - state.py) * scale
    if (dx * dx + dy * dy <= (innerR - 4) * (innerR - 4)) {
      const flash = Math.sin((state.tickTime || 0) * 14) > 0
      ctx.fillStyle = v.isPolice ? (flash ? '#EF4444' : '#3B82F6') : (flash ? '#EF4444' : '#FFFFFF')
      ctx.beginPath()
      ctx.arc(rx + dx, ry + dy, 2.8, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // 7. Active / Next Mission 5-point Star Beacon clamped inside radar rim
  const nextM = getMissionByIndex(state.currentMissionIndex)
  const target = state.activeMission ? state.activeMission.targetPos : (nextM ? nextM.startPos : null)
  if (target) {
    let mdx = (target.x - state.px) * scale
    let mdy = (target.y - state.py) * scale
    const md = hypot2(mdx, mdy)
    if (md > innerR - 4 && md > 0) {
      mdx = (mdx / md) * (innerR - 4)
      mdy = (mdy / md) * (innerR - 4)
    }
    drawGtaStar(ctx, rx + mdx, ry + mdy, 5.5, 2.4, state.activeMission ? '#4ADE80' : '#FACC15', '#0B0D10')
  }

  // 8. Classic GTA double-ring radar bezel + crisp North compass pip
  ctx.beginPath()
  ctx.arc(rx, ry, rr, 0, Math.PI * 2)
  ctx.strokeStyle = '#0B0D10'
  ctx.lineWidth = 4.2
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(rx, ry, rr - 1, 0, Math.PI * 2)
  ctx.strokeStyle = '#CBD5E1'
  ctx.lineWidth = 1.6
  ctx.stroke()

  ctx.fillStyle = '#0B0D10'
  ctx.fillRect(rx - 6, ry - rr - 5, 12, 10)
  ctx.fillStyle = '#FACC15'
  ctx.font = 'bold 8px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('N', rx, ry - rr)

  // 9. Crisp Player Directional Arrow at radar center
  drawGtaPlayerArrow(ctx, rx, ry, state.pAngle, 0.85)

  ctx.restore()
}

// Circular Safe-Zone HUD (All elements strictly >= 38px inside the 466px circular screen)
function drawSafeZoneHud(ctx, state, lighting) {
  ctx.save()

  // 1. Curved Health (upper-left) & Armor (upper-right) arcs at r = 188px (45px margin)
  const arcR = 188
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

  // 2. Top Arc Wanted Stars (flash smoothly during escape cooldown)
  const isCooling = state.wantedStars > 0 && state.escapeTimer > 2.5
  const flashOff = isCooling && Math.sin((state.tickTime || 0) * 11) > 0
  ctx.font = 'bold 17px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let i = 0; i < 5; i++) {
    const rad = ((-114 + i * 12) * Math.PI) / 180
    ctx.fillStyle = i < state.wantedStars ? (flashOff ? '#78350F' : '#FACC15') : 'rgba(148,163,184,0.28)'
    ctx.fillText('★', CENTER + Math.cos(rad) * 176, CENTER + Math.sin(rad) * 176)
  }

  // 3. Cash + Compact 15-Minute Day/Night Clock centered cleanly below top stars
  ctx.fillStyle = 'rgba(11, 13, 16, 0.78)'
  ctx.fillRect(CENTER - 64, 71, 128, 22)
  ctx.font = 'bold 14px monospace'
  ctx.fillStyle = '#4ADE80'
  ctx.fillText('$' + state.pCash, CENTER - 22, 83)
  if (lighting && lighting.clockStr) {
    ctx.font = 'bold 10px monospace'
    ctx.fillStyle = lighting.lightsOn ? '#93C5FD' : '#FDE047'
    ctx.fillText(lighting.clockStr, CENTER + 38, 83)
  }

  // 4. Compact Weapon Switch Pill (Upper-left safe zone: x=112, y=112)
  const w = WEAPONS[state.equippedWeapon] || WEAPONS.FISTS
  ctx.beginPath()
  ctx.arc(HUD_BTN_WEAPON.x, HUD_BTN_WEAPON.y, 24, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)'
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

  // 5. Reachable MAP Button (Upper-right safe zone: x=354, y=112)
  ctx.beginPath()
  ctx.arc(HUD_BTN_MAP.x, HUD_BTN_MAP.y, 24, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)'
  ctx.fill()
  ctx.strokeStyle = '#38BDF8'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.font = 'bold 11px sans-serif'
  ctx.fillStyle = '#E0F2FE'
  ctx.fillText('MAP', HUD_BTN_MAP.x, HUD_BTN_MAP.y + 1)

  // 6. Urgent Burning Car Bailout Countdown, Toast, or Active Mission Objective
  let burningCar = null
  if (state.playerCarId !== null && state.pools && state.pools.vehicles) {
    const cars = state.pools.vehicles.items
    for (let i = 0; i < cars.length; i++) {
      if (cars[i].active && cars[i].id === state.playerCarId && cars[i].hp <= 0 && cars[i].fireTimer > 0) {
        burningCar = cars[i]
        break
      }
    }
  }

  if (burningCar) {
    const pulse = Math.sin((state.tickTime || 0) * 18) > 0
    ctx.fillStyle = pulse ? 'rgba(220, 38, 38, 0.92)' : 'rgba(153, 27, 27, 0.88)'
    ctx.fillRect(CENTER - 86, 98, 172, 20)
    ctx.font = 'bold 11px sans-serif'
    ctx.fillStyle = '#FEF08A'
    ctx.fillText('FIRE! BAIL OUT ' + burningCar.fireTimer.toFixed(1) + 's', CENTER, 108)
  } else if (state.toast) {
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
  ctx.fillStyle = 'rgba(12, 22, 36, 0.72)'
  ctx.fillRect(0, 0, SCREEN_SIZE, SCREEN_SIZE)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  ctx.font = 'bold 42px sans-serif'
  ctx.fillStyle = '#FACC15'
  ctx.fillText('VELA VICE', CENTER, 122)

  ctx.font = 'bold 12px monospace'
  ctx.fillStyle = '#CBD5E1'
  ctx.fillText('CLASSIC 2D PIXEL ENGINE · 15 MISSIONS', CENTER, 152)

  ctx.beginPath()
  ctx.arc(CENTER, 240, 56, 0, Math.PI * 2)
  ctx.fillStyle = '#F59E0B'
  ctx.fill()
  ctx.strokeStyle = '#FEF3C7'
  ctx.lineWidth = 4
  ctx.stroke()

  ctx.font = 'bold 22px sans-serif'
  ctx.fillStyle = '#0B0D10'
  ctx.fillText(state.hasSavedGame ? 'CONTINUE' : 'PLAY', CENTER, 241)

  ctx.font = '12px sans-serif'
  ctx.fillStyle = '#E2E8F0'
  ctx.fillText('DRAG: MOVE · TAP: FIRE · 2x: CAR', CENTER, 336)

  if (state.completedMissions && (state.completedMissions.length > 0 || state.pCash > 250)) {
    ctx.font = 'bold 12px monospace'
    ctx.fillStyle = '#4ADE80'
    ctx.fillText('M' + state.completedMissions.length + '/15 · $' + state.pCash, CENTER, 366)
  }

  ctx.restore()
}

// ---- AUTHENTIC CLASSIC GTA 1 / GTA 2 FULL-SCREEN CITY MAP VIEWER (466x466) ----
export function renderFullCityMap(ctx, state) {
  const m = state.map
  const mapSize = 286
  const ox = CENTER - mapSize * 0.5
  const oy = 76
  const s = mapSize / m.worldSize

  // 1. Deep Cartographic Ocean Background + Subtle Nautical Gridlines
  ctx.fillStyle = '#092742'
  ctx.fillRect(0, 0, SCREEN_SIZE, SCREEN_SIZE)

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)'
  ctx.lineWidth = 1
  for (let gx = 40; gx < SCREEN_SIZE; gx += 36) {
    ctx.beginPath()
    ctx.moveTo(gx, 0)
    ctx.lineTo(gx, SCREEN_SIZE)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, gx)
    ctx.lineTo(SCREEN_SIZE, gx)
    ctx.stroke()
  }

  // 2. Layered Island Coastline: Coastal Shelf -> Surf Foam -> Golden Beach -> Seawall
  const shelfPad = m.beachMargin + 38
  ctx.fillStyle = '#11527A'
  ctx.fillRect(
    ox + (m.islandMin - shelfPad) * s,
    oy + (m.islandMin - shelfPad) * s,
    (m.islandMax - m.islandMin + shelfPad * 2) * s,
    (m.islandMax - m.islandMin + shelfPad * 2) * s
  )

  const surfPad = m.beachMargin + 12
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.55)'
  ctx.lineWidth = 1.6
  ctx.strokeRect(
    ox + (m.islandMin - surfPad) * s,
    oy + (m.islandMin - surfPad) * s,
    (m.islandMax - m.islandMin + surfPad * 2) * s,
    (m.islandMax - m.islandMin + surfPad * 2) * s
  )

  ctx.fillStyle = '#E3C98F'
  ctx.fillRect(
    ox + (m.islandMin - m.beachMargin) * s,
    oy + (m.islandMin - m.beachMargin) * s,
    (m.islandMax - m.islandMin + m.beachMargin * 2) * s,
    (m.islandMax - m.islandMin + m.beachMargin * 2) * s
  )

  // 3. Classic GTA 4 Distinct Colored Urban Districts
  // Downtown (NW cool steel-slate)
  ctx.fillStyle = '#64748B'
  ctx.fillRect(ox + m.islandMin * s, oy + m.islandMin * s, (m.islandMax - m.islandMin) * s, (m.islandMax - m.islandMin) * s)
  // Midtown (W-Central warm terracotta-tan)
  ctx.fillStyle = '#9B7865'
  ctx.fillRect(ox + m.islandMin * s, oy + 2040 * s, (2850 - m.islandMin) * s, (3240 - 2040) * s)
  // Suburbs (East soft sage-green)
  ctx.fillStyle = '#678F76'
  ctx.fillRect(ox + 2850 * s, oy + m.islandMin * s, (m.islandMax - 2850) * s, (3240 - m.islandMin) * s)
  // Industrial Docks (South muted industrial concrete)
  ctx.fillStyle = '#756E68'
  ctx.fillRect(ox + m.islandMin * s, oy + 3240 * s, (m.islandMax - m.islandMin) * s, (m.islandMax - 3240) * s)

  // Crisp island seawall outline
  ctx.strokeStyle = '#0F172A'
  ctx.lineWidth = 1.6
  ctx.strokeRect(ox + m.islandMin * s, oy + m.islandMin * s, (m.islandMax - m.islandMin) * s, (m.islandMax - m.islandMin) * s)

  // 4. Southern Bridges / Industrial Piers with Deck Lines
  const piers = m.piers || []
  for (let i = 0; i < piers.length; i++) {
    const p = piers[i]
    const px = ox + p.x * s
    const py = oy + p.y * s
    const pw = Math.max(6, p.w * s)
    const ph = Math.max(12, p.h * s)
    ctx.fillStyle = '#9A7B4F'
    ctx.fillRect(px, py, pw, ph)
    ctx.strokeStyle = '#1E293B'
    ctx.lineWidth = 1
    ctx.strokeRect(px, py, pw, ph)
    ctx.fillStyle = '#CBD5E1'
    ctx.fillRect(px + pw * 0.45, py + 2, 1, ph - 4)
  }

  // 5. Crisp City Block Footprints, Vibrant Emerald Parks, Plazas & Parking Bays
  const blds = m.buildings || []
  for (let i = 0; i < blds.length; i++) {
    const b = blds[i]
    const bx = ox + b.x * s
    const by = oy + b.y * s
    const bw = Math.max(2.5, b.w * s)
    const bh = Math.max(2.5, b.h * s)
    if (b.isPark) {
      ctx.fillStyle = '#16A34A'
      ctx.fillRect(bx, by, bw, bh)
      ctx.strokeStyle = '#14532D'
      ctx.lineWidth = 0.8
      ctx.strokeRect(bx, by, bw, bh)
    } else if (b.isYard) {
      ctx.fillStyle = '#4D7C5F'
      ctx.fillRect(bx, by, bw, bh)
    } else if (b.isPlaza) {
      ctx.fillStyle = '#94A3B8'
      ctx.fillRect(bx, by, bw, bh)
    } else {
      ctx.fillStyle = '#475569'
      ctx.fillRect(bx + 0.8, by + 0.8, bw, bh)
      ctx.fillStyle = '#CBD5E1'
      ctx.fillRect(bx, by, bw, bh)
    }
  }

  const lots = m.parkingLots || []
  ctx.fillStyle = '#334155'
  for (let i = 0; i < lots.length; i++) {
    const l = lots[i]
    ctx.fillRect(ox + l.x * s, oy + l.y * s, Math.max(3, l.w * s), Math.max(3, l.h * s))
  }

  // 5b. Navigable Water Channels carved cleanly across the Full City Map!
  const chs = m.waterChannels || []
  for (let i = 0; i < chs.length; i++) {
    const ch = chs[i]
    const cx = ox + ch.x * s
    const cy = oy + ch.y * s
    const cw = ch.w * s
    const chH = ch.h * s
    ctx.fillStyle = '#334155'
    ctx.fillRect(cx - 1, cy - 1, cw + 2, chH + 2)
    ctx.fillStyle = '#0D4B73'
    ctx.fillRect(cx, cy, cw, chH)
    ctx.fillStyle = '#186E9E'
    ctx.fillRect(cx + 1.5, cy + 1.5, Math.max(1, cw - 3), Math.max(1, chH - 3))
  }

  // Park Fountain dots inside emerald parks
  const fountains = m.fountains || []
  for (let i = 0; i < fountains.length; i++) {
    const f = fountains[i]
    ctx.beginPath()
    ctx.arc(ox + f.x * s, oy + f.y * s, 2.2, 0, Math.PI * 2)
    ctx.fillStyle = '#38BDF8'
    ctx.fill()
    ctx.strokeStyle = '#E2E8F0'
    ctx.lineWidth = 0.7
    ctx.stroke()
  }

  // 6. High-Contrast Classic GTA Road Network (only valid road spans — bridges drawn cleanly over water channels!)
  const rMin = m.ringMinIdx * CELL_SIZE
  const rMaxEnd = m.ringMaxIdx * CELL_SIZE + BOULEVARD_W
  const r7End = 7 * CELL_SIZE + BOULEVARD_W
  const r8Start = 8 * CELL_SIZE

  // Asphalt roadbeds
  for (let g = m.ringMinIdx; g <= m.ringMaxIdx; g++) {
    const isBlvd = isBoulevardIndex(g)
    const isRing = g === m.ringMinIdx || g === m.ringMaxIdx
    const roadPx = Math.max(isRing ? 7.4 : isBlvd ? 6.4 : 4.0, getRoadWidthAt(g) * s)
    const x0 = ox + g * CELL_SIZE * s
    const y0 = oy + g * CELL_SIZE * s

    ctx.fillStyle = isRing ? '#0B1220' : isBlvd ? '#111827' : '#263040'
    if (isBlvd) {
      ctx.fillRect(x0, oy + rMin * s, roadPx, (rMaxEnd - rMin) * s)
    } else {
      ctx.fillRect(x0, oy + rMin * s, roadPx, (r7End - rMin) * s)
      ctx.fillRect(x0, oy + r8Start * s, roadPx, (rMaxEnd - r8Start) * s)
    }
    if (isBlvd || g >= 8) {
      ctx.fillRect(ox + rMin * s, y0, (rMaxEnd - rMin) * s, roadPx)
    } else {
      ctx.fillRect(ox + rMin * s, y0, (r7End - rMin) * s, roadPx)
      ctx.fillRect(ox + r8Start * s, y0, (rMaxEnd - r8Start) * s, roadPx)
    }
  }

  // Crisp gold boulevard medians & crisp light-grey side-street centerlines
  const a0 = getRoadCenterAt(m.ringMinIdx) * s
  const a1 = getRoadCenterAt(m.ringMaxIdx) * s
  const a7 = getRoadCenterAt(7) * s
  const a8 = getRoadCenterAt(8) * s
  for (let g = m.ringMinIdx; g <= m.ringMaxIdx; g++) {
    const isBlvd = isBoulevardIndex(g)
    const isRing = g === m.ringMinIdx || g === m.ringMaxIdx
    const pos = getRoadCenterAt(g)

    ctx.strokeStyle = isRing ? '#FACC15' : isBlvd ? '#F59E0B' : '#CBD5E1'
    ctx.lineWidth = isRing ? 1.8 : isBlvd ? 1.3 : 0.7

    if (isBlvd) {
      ctx.beginPath()
      ctx.moveTo(ox + pos * s, oy + a0)
      ctx.lineTo(ox + pos * s, oy + a1)
      ctx.stroke()
    } else {
      ctx.beginPath()
      ctx.moveTo(ox + pos * s, oy + a0)
      ctx.lineTo(ox + pos * s, oy + a7)
      ctx.moveTo(ox + pos * s, oy + a8)
      ctx.lineTo(ox + pos * s, oy + a1)
      ctx.stroke()
    }

    if (isBlvd || g >= 8) {
      ctx.beginPath()
      ctx.moveTo(ox + a0, oy + pos * s)
      ctx.lineTo(ox + a1, oy + pos * s)
      ctx.stroke()
    } else {
      ctx.beginPath()
      ctx.moveTo(ox + a0, oy + pos * s)
      ctx.lineTo(ox + a7, oy + pos * s)
      ctx.moveTo(ox + a8, oy + pos * s)
      ctx.lineTo(ox + a1, oy + pos * s)
      ctx.stroke()
    }
  }

  // 6b. Iconic Bridges with metallic rails highlighted cleanly across both water channels
  const bridges = m.bridges || []
  for (let i = 0; i < bridges.length; i++) {
    const br = bridges[i]
    const bx = ox + br.x * s
    const by = oy + br.y * s
    const bw = Math.max(5.5, br.w * s)
    const bh = Math.max(5.5, br.h * s)
    ctx.fillStyle = '#94A3B8'
    ctx.fillRect(bx, by, bw, bh)
    ctx.strokeStyle = '#E2E8F0'
    ctx.lineWidth = 1
    ctx.strokeRect(bx, by, bw, bh)
    ctx.fillStyle = '#1E293B'
    if (br.orientation === 'NS') {
      ctx.fillRect(bx + 1.5, by, bw - 3, bh)
      ctx.fillStyle = '#FACC15'
      ctx.fillRect(bx + bw * 0.5 - 0.6, by, 1.2, bh)
    } else {
      ctx.fillRect(bx, by + 1.5, bw, bh - 3)
      ctx.fillStyle = '#FACC15'
      ctx.fillRect(bx, by + bh * 0.5 - 0.6, bw, 1.2)
    }
  }

  // Roundabouts with emerald central islands
  const rbs = m.roundabouts || []
  for (let i = 0; i < rbs.length; i++) {
    const rb = rbs[i]
    const rx = ox + rb.x * s
    const ry = oy + rb.y * s
    ctx.beginPath()
    ctx.arc(rx, ry, Math.max(5.5, rb.outerR * s), 0, Math.PI * 2)
    ctx.fillStyle = '#0F172A'
    ctx.fill()
    ctx.strokeStyle = '#FACC15'
    ctx.lineWidth = 1.4
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(rx, ry, Math.max(2.3, rb.islandR * s), 0, Math.PI * 2)
    ctx.fillStyle = '#22C55E'
    ctx.fill()
  }

  // 7. Classic Outlined District Nameplates
  const dLabels = [
    { txt: 'DOWNTOWN', x: ox + 1620 * s, y: oy + 1240 * s },
    { txt: 'MIDTOWN', x: ox + 1620 * s, y: oy + 2640 * s },
    { txt: 'SUBURBS', x: ox + 3500 * s, y: oy + 1900 * s },
    { txt: 'DOCKS', x: ox + 2250 * s, y: oy + 3720 * s }
  ]
  ctx.font = 'bold 9px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let i = 0; i < dLabels.length; i++) {
    const dl = dLabels[i]
    ctx.fillStyle = 'rgba(11, 13, 16, 0.72)'
    ctx.fillRect(dl.x - 28, dl.y - 6, 56, 12)
    ctx.fillStyle = '#F8FAFC'
    ctx.fillText(dl.txt, dl.x, dl.y + 0.5)
  }

  // 8. Live Emergency Units (Active Police when wanted & Active EMS Ambulances)
  const cars = state.pools ? state.pools.vehicles.items : []
  for (let i = 0; i < cars.length; i++) {
    const v = cars[i]
    if (!v.active) continue
    if (v.isAmbulance && v.targetPedId > 0) {
      ctx.fillStyle = '#FFFFFF'
      ctx.fillRect(ox + v.x * s - 2.5, oy + v.y * s - 2.5, 5, 5)
      ctx.fillStyle = '#EF4444'
      ctx.fillRect(ox + v.x * s - 1, oy + v.y * s - 1, 2, 2)
    } else if (v.isPolice && state.wantedStars > 0) {
      ctx.fillStyle = Math.sin((state.tickTime || 0) * 14) > 0 ? '#3B82F6' : '#EF4444'
      ctx.beginPath()
      ctx.arc(ox + v.x * s, oy + v.y * s, 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // 9. Recognizable Classic GTA Color-Coded POI Badges (P, H, W, G, $)
  const pois = m.pois || []
  for (let i = 0; i < pois.length; i++) {
    const poi = pois[i]
    const px = ox + poi.x * s
    const py = oy + poi.y * s
    const txtCol = poi.shortLabel === 'H' || poi.shortLabel === 'P' ? '#FFFFFF' : '#0B0D10'
    drawGtaBlipBadge(ctx, px, py, poi.shortLabel, poi.color, txtCol, 6.5)
  }

  // 10. Active / Next Mission 5-Point Star Beacon with Pulsing Ring
  const nextM = getMissionByIndex(state.currentMissionIndex)
  const mTarget = state.activeMission ? state.activeMission.targetPos : (nextM ? nextM.startPos : null)
  if (mTarget) {
    const mx = ox + mTarget.x * s
    const my = oy + mTarget.y * s
    const pulse = 1 + Math.sin((state.tickTime || 0) * 6) * 0.18
    ctx.beginPath()
    ctx.arc(mx, my, 10 * pulse, 0, Math.PI * 2)
    ctx.strokeStyle = state.activeMission ? '#4ADE80' : '#FACC15'
    ctx.lineWidth = 1.6
    ctx.stroke()
    drawGtaStar(ctx, mx, my, 8.5, 3.8, state.activeMission ? '#4ADE80' : '#FACC15', '#0B0D10')
  }

  // 11. Crisp Classic GTA Player Directional Arrow
  drawGtaPlayerArrow(ctx, ox + state.px * s, oy + state.py * s, state.pAngle, 1.15)

  // 12. Header & Compact Safe-Zone Blip Legend
  ctx.font = 'bold 15px sans-serif'
  ctx.fillStyle = '#FACC15'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('VELA VICE MAP', CENTER, 52)

  ctx.fillStyle = 'rgba(11, 13, 16, 0.8)'
  ctx.fillRect(CENTER - 118, 369, 236, 17)
  ctx.font = 'bold 9px monospace'
  ctx.fillStyle = '#E2E8F0'
  ctx.fillText('P:PD  H:HOSP  W:SHOP  G:FIX  ★:JOB', CENTER, 378)
}
