// Lightweight Procedural Pixel-Art Sprite Atlas for Xiaomi Watch S5 (Vela OS, 466x466)
// Zero external image files -> keeps .rpk bundle tiny (< 5 MB) while delivering crisp GTA 1 retro pixel art!
// - Uses offscreen <canvas> / OffscreenCanvas caching with imageSmoothingEnabled = false when supported.
// - Automatically falls back to pre-baked integer pixel-rect command lists on embedded QuickJS without DOM.
// - Supports 9 vehicle classes x 5 turning lean/tilt frames (-2..+2) and multi-frame character animations.

const VEHICLE_CACHE = {}
const CHAR_CACHE = {}
const PROP_CACHE = {}

function createOffscreenBuffer(w, h) {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const oc = new OffscreenCanvas(w, h)
      const octx = oc.getContext('2d')
      if (octx) {
        try { octx.imageSmoothingEnabled = false } catch (e) {}
        return { canvas: oc, ctx: octx }
      }
    }
  } catch (e) {}

  try {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const octx = c.getContext('2d')
      if (octx) {
        try { octx.imageSmoothingEnabled = false } catch (e) {}
        return { canvas: c, ctx: octx }
      }
    }
  } catch (e) {}

  return null
}

// Color hex helper for pixel-art shading (QuickJS safe, zero allocations)
function shadeHex(hex, delta) {
  if (!hex || hex.charAt(0) !== '#' || hex.length !== 7) return hex || '#888888'
  const n = parseInt(hex.slice(1), 16)
  let r = ((n >> 16) & 255) + delta
  let g = ((n >> 8) & 255) + delta
  let b = (n & 255) + delta
  r = r < 0 ? 0 : r > 255 ? 255 : r
  g = g < 0 ? 0 : g > 255 ? 255 : g
  b = b < 0 ? 0 : b > 255 ? 255 : b
  const hr = (r < 16 ? '0' : '') + r.toString(16)
  const hg = (g < 16 ? '0' : '') + g.toString(16)
  const hb = (b < 16 ? '0' : '') + b.toString(16)
  return '#' + hr + hg + hb
}

// Build a crisp pixel-art command buffer + optional offscreen canvas image
function compilePixelSprite(w, h, drawFn) {
  const cmds = []
  const builder = {
    rect: function (x, y, rw, rh, c) {
      const ix = Math.round(x)
      const iy = Math.round(y)
      const iw = Math.round(rw)
      const ih = Math.round(rh)
      if (iw <= 0 || ih <= 0) return
      cmds.push({ x: ix, y: iy, w: iw, h: ih, c: c })
    },
    px: function (x, y, c) {
      cmds.push({ x: Math.round(x), y: Math.round(y), w: 1, h: 1, c: c })
    }
  }

  drawFn(builder, w, h)

  const buf = createOffscreenBuffer(w, h)
  if (buf) {
    for (let i = 0; i < cmds.length; i++) {
      const cmd = cmds[i]
      buf.ctx.fillStyle = cmd.c
      buf.ctx.fillRect(cmd.x, cmd.y, cmd.w, cmd.h)
    }
    return { w: w, h: h, canvas: buf.canvas, cmds: cmds }
  }

  return { w: w, h: h, canvas: null, cmds: cmds }
}

export function blitSpriteCentered(ctx, sprite, scale) {
  if (!sprite) return
  const s = scale || 1
  const dw = sprite.w * s
  const dh = sprite.h * s
  const ox = -dw * 0.5
  const oy = -dh * 0.5

  if (sprite.canvas) {
    try {
      ctx.drawImage(sprite.canvas, ox, oy, dw, dh)
      return
    } catch (e) {
      // Fall back to direct integer rects if host canvas rejects offscreen drawImage
    }
  }

  const cmds = sprite.cmds
  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i]
    ctx.fillStyle = c.c
    ctx.fillRect(ox + c.x * s, oy + c.y * s, c.w * s, c.h * s)
  }
}

// ---- 1. VEHICLE PIXEL-ART SPRITE GENERATOR (9 MODELS x 5 TILT/LEAN FRAMES) ----
// Logical pixel grid: 26x16 rendered at 2x -> crisp 52x32 retro pixel-art sprites!
// tiltFrame: -2 (hard left lean), -1 (slight left), 0 (neutral), +1 (slight right), +2 (hard right lean)
export function getVehiclePixelSprite(kind, baseColor, tiltFrame) {
  const tf = tiltFrame < -2 ? -2 : tiltFrame > 2 ? 2 : (tiltFrame | 0)
  const key = kind + '|' + baseColor + '|' + tf
  if (VEHICLE_CACHE[key]) return VEHICLE_CACHE[key]

  const darkOutline = '#0B0F17'
  const bodyDark = shadeHex(baseColor, -42)
  const bodyMid = baseColor
  const bodyHi = shadeHex(baseColor, 38)
  const roofCol = shadeHex(baseColor, 18)
  const glassDark = '#0F1B2E'
  const glassHi = '#60A5FA'
  const wheelCol = '#090B0E'
  const rimCol = '#64748B'

  const sprite = compilePixelSprite(28, 18, function (g) {
    // Pixel-grid body dimensions tailored per class
    let x0 = 4
    let x1 = 23
    let y0 = 3
    let y1 = 14

    if (kind === 'COMPACT') {
      x0 = 6; x1 = 21; y0 = 4; y1 = 13
    } else if (kind === 'SUPERCAR') {
      x0 = 3; x1 = 25; y0 = 4; y1 = 13
    } else if (kind === 'MUSCLE') {
      x0 = 3; x1 = 24; y0 = 3; y1 = 14
    } else if (kind === 'PICKUP') {
      x0 = 3; x1 = 25; y0 = 3; y1 = 14
    } else if (kind === 'ARMORED' || kind === 'SWAT' || kind === 'AMBULANCE') {
      x0 = 2; x1 = 25; y0 = 2; y1 = 15
    } else if (kind === 'POLICE') {
      x0 = 3; x1 = 24; y0 = 3; y1 = 14
    }

    const bw = x1 - x0 + 1
    const bh = y1 - y0 + 1

    // Body roll / perspective lean offset when cornering or drifting!
    const roofShiftY = tf
    const sideExpose = tf !== 0 ? (tf > 0 ? 1 : -1) : 0
    const wheelSteerY = tf < 0 ? -1 : tf > 0 ? 1 : 0

    // 1. Wheel wells & tires (rear fixed, front visibly steered in turning frames!)
    // Rear wheels
    g.rect(x0 + 2, y0 - 1, 4, 2, wheelCol)
    g.rect(x0 + 2, y1, 4, 2, wheelCol)
    // Front wheels (shifted/angled when steering left/right)
    if (wheelSteerY === 0) {
      g.rect(x1 - 5, y0 - 1, 4, 2, wheelCol)
      g.rect(x1 - 5, y1, 4, 2, wheelCol)
    } else if (wheelSteerY < 0) {
      // Turning left (-Y): front of tire angles toward -Y
      g.rect(x1 - 5, y0 - 1, 2, 2, wheelCol)
      g.rect(x1 - 3, y0 - 2, 2, 2, wheelCol)
      g.rect(x1 - 5, y1, 2, 2, wheelCol)
      g.rect(x1 - 3, y1 - 1, 2, 2, wheelCol)
    } else {
      // Turning right (+Y): front of tire angles toward +Y
      g.rect(x1 - 5, y0 - 1, 2, 2, wheelCol)
      g.rect(x1 - 3, y0, 2, 2, wheelCol)
      g.rect(x1 - 5, y1, 2, 2, wheelCol)
      g.rect(x1 - 3, y1 + 1, 2, 2, wheelCol)
    }
    // Subtle hubcap pixel on outer lean side
    if (tf > 0) {
      g.px(x0 + 3, y0 - 1, rimCol)
      g.px(x1 - 4, y0 - 1, rimCol)
    } else if (tf < 0) {
      g.px(x0 + 3, y1 + 1, rimCol)
      g.px(x1 - 4, y1 + 1, rimCol)
    }

    // 2. Crisp dark pixel silhouette outline (tapered bumpers)
    g.rect(x0 + 1, y0, bw - 2, bh, darkOutline)
    g.rect(x0, y0 + 1, bw, bh - 2, darkOutline)

    // 3. Lower chassis fill + exposed 3D side panel during turn banking
    g.rect(x0 + 1, y0 + 1, bw - 2, bh - 2, bodyMid)

    // Side body shading (simulates 3D side door panel visible when car leans in turns!)
    if (sideExpose > 0) {
      // Leaning right (+Y) exposes left side door panel (-Y) in darker shade
      g.rect(x0 + 2, y0 + 1, bw - 4, Math.min(3, Math.abs(tf) + 1), bodyDark)
      g.rect(x0 + 2, y1 - 1, bw - 4, 1, bodyHi)
    } else if (sideExpose < 0) {
      // Leaning left (-Y) exposes right side door panel (+Y) in darker shade
      g.rect(x0 + 2, y1 - Math.min(3, Math.abs(tf) + 1), bw - 4, Math.min(3, Math.abs(tf) + 1), bodyDark)
      g.rect(x0 + 2, y0 + 1, bw - 4, 1, bodyHi)
    } else {
      // Neutral top-down: subtle bottom edge shadow + top edge highlight
      g.rect(x0 + 2, y0 + 1, bw - 4, 1, bodyHi)
      g.rect(x0 + 2, y1 - 1, bw - 4, 1, bodyDark)
    }

    // 4. Hood creases, front grille & trunk/exhaust detail
    g.rect(x1 - 4, y0 + 2, 3, bh - 4, bodyHi)
    g.rect(x1 - 1, y0 + 4, 1, Math.max(2, bh - 8), '#1E293B') // Front radiator grille
    g.rect(x0 + 1, y0 + 2, 2, bh - 4, bodyDark)
    // Chrome rear exhaust tip(s) & side mirrors
    g.px(x0 - 1, y0 + 2, '#94A3B8')
    if (kind === 'SUPERCAR' || kind === 'MUSCLE') {
      g.px(x0 - 1, y1 - 2, '#94A3B8')
    }
    const mirrorX = kind === 'PICKUP' ? x0 + 14 : kind === 'COMPACT' ? x0 + 9 : x0 + 13
    g.px(mirrorX, y0, darkOutline)
    g.px(mirrorX, y1, darkOutline)
    g.px(mirrorX - 1, y0, bodyHi)
    g.px(mirrorX - 1, y1, bodyDark)

    // 5. Cabin roof, windshield & rear glass shifted by roofShiftY for authentic 3D banking!
    const cabY0 = Math.max(y0 + 1, Math.min(y1 - 4, y0 + 2 + Math.round(roofShiftY * 0.65)))
    const cabH = Math.max(4, bh - 4)

    if (kind === 'PICKUP') {
      // Rear recessed cargo bed
      g.rect(x0 + 2, y0 + 2, 8, bh - 4, '#1E293B')
      g.rect(x0 + 3, y0 + 3, 6, 1, '#334155')
      g.rect(x0 + 3, y1 - 3, 6, 1, '#334155')
      // Forward cab roof & windshield
      g.rect(x0 + 10, cabY0, 6, cabH, roofCol)
      g.rect(x0 + 11, cabY0 + 1, 3, 1, shadeHex(roofCol, 28))
      g.rect(x0 + 15, cabY0, 3, cabH, glassDark)
      g.rect(x0 + 16, cabY0 + 1, 1, Math.max(2, cabH - 3), glassHi)
    } else if (kind === 'AMBULANCE') {
      // Boxy white EMS Ambulance roof with bold crimson cross & red side trim
      g.rect(x0 + 2, y0 + 1, bw - 5, 1, '#DC2626')
      g.rect(x0 + 2, y1 - 1, bw - 5, 1, '#DC2626')
      g.rect(x0 + 2, cabY0, bw - 7, cabH, '#F8FAFC')
      g.rect(x0 + 3, cabY0 + 1, bw - 9, 1, '#E2E8F0')
      // Bold red medical cross on ambulance roof
      const crossX = x0 + 9
      const crossY = cabY0 + Math.floor(cabH * 0.5)
      g.rect(crossX - 1, crossY - 3, 2, 6, '#DC2626')
      g.rect(crossX - 3, crossY - 1, 6, 2, '#DC2626')
      // Forward cab windshield
      g.rect(x1 - 5, cabY0 + 1, 3, cabH - 2, glassDark)
      g.rect(x1 - 4, cabY0 + 2, 1, Math.max(2, cabH - 4), glassHi)
    } else if (kind === 'ARMORED' || kind === 'SWAT') {
      const plateCol = kind === 'SWAT' ? '#1E293B' : '#64748B'
      const rivetCol = kind === 'SWAT' ? '#475569' : '#CBD5E1'
      // Heavy boxy armored roof
      g.rect(x0 + 2, cabY0, bw - 7, cabH, plateCol)
      g.rect(x0 + 3, cabY0 + 1, bw - 9, 1, rivetCol)
      g.rect(x0 + 3, cabY0 + cabH - 2, bw - 9, 1, bodyDark)
      // Narrow armored windshield slit
      g.rect(x1 - 5, cabY0 + 1, 2, cabH - 2, glassDark)
      g.px(x1 - 4, cabY0 + 2, glassHi)
      // Roof hatch
      g.rect(x0 + 7, cabY0 + 2, 4, Math.max(2, cabH - 4), '#0F172A')
      g.rect(x0 + 8, cabY0 + 3, 2, Math.max(1, cabH - 6), rivetCol)
    } else {
      // Standard & sport cabin layout (windshield + roof + rear window + pillar trim)
      const cabX0 = kind === 'COMPACT' ? x0 + 2 : x0 + 5
      const cabW = kind === 'COMPACT' ? 9 : kind === 'SUPERCAR' ? 10 : 10

      // Rear glass + specular glint
      g.rect(cabX0, cabY0, 2, cabH, glassDark)
      g.px(cabX0, cabY0 + 1, '#3B82F6')
      // Roof panel
      const midRoofCol = kind === 'POLICE' ? '#F8FAFC' : roofCol
      g.rect(cabX0 + 2, cabY0, cabW - 5, cabH, midRoofCol)
      // Roof shine pixel line + subtle sunroof on sedans
      g.rect(cabX0 + 3, cabY0 + 1, Math.max(2, cabW - 7), 1, shadeHex(midRoofCol, 32))
      if (kind === 'SEDAN' && cabH >= 6) {
        g.rect(cabX0 + 3, cabY0 + 2, 2, cabH - 4, '#1E293B')
      }
      // Front windshield + diagonal glass reflection
      g.rect(cabX0 + cabW - 3, cabY0, 3, cabH, glassDark)
      g.rect(cabX0 + cabW - 2, cabY0 + 1, 1, Math.max(2, cabH - 3), glassHi)
      g.px(cabX0 + cabW - 1, cabY0 + Math.max(1, cabH - 2), '#93C5FD')
    }

    // 6. Model-specific iconic GTA 1 details
    if (kind === 'SUPERCAR') {
      // Center white racing stripe + black rear aero spoiler + hood vents
      g.rect(x0 + 2, Math.floor((y0 + y1) * 0.5), bw - 4, 2, '#F8FAFC')
      g.rect(x0, y0 + 1, 2, bh - 2, '#0F172A')
      g.px(x1 - 3, y0 + 2, '#0F172A')
      g.px(x1 - 3, y1 - 2, '#0F172A')
    } else if (kind === 'MUSCLE') {
      // Twin white racing stripes + chrome hood supercharger blower
      g.rect(x0 + 2, y0 + 3, bw - 4, 1, '#F8FAFC')
      g.rect(x0 + 2, y1 - 3, bw - 4, 1, '#F8FAFC')
      g.rect(x1 - 5, Math.floor((y0 + y1) * 0.5) - 1, 3, 3, '#334155')
      g.px(x1 - 4, Math.floor((y0 + y1) * 0.5), '#CBD5E1')
    } else if (kind === 'TAXI') {
      // Checkerboard side trim + glowing yellow TAXI roof sign
      for (let tx = x0 + 3; tx < x1 - 3; tx += 2) {
        g.px(tx, y0 + 1, '#111827')
        g.px(tx, y1 - 1, '#111827')
      }
      g.rect(x0 + 9, cabY0 + 2, 2, Math.max(2, cabH - 4), '#111827')
      g.rect(x0 + 9, cabY0 + 3, 2, Math.max(1, cabH - 6), '#FEF08A')
    } else if (kind === 'POLICE') {
      // White cruiser doors, push-bumper & hood badge
      g.rect(x0 + 7, y0 + 1, 7, 1, '#F8FAFC')
      g.rect(x0 + 7, y1 - 1, 7, 1, '#F8FAFC')
      g.rect(x1 - 3, Math.floor((y0 + y1) * 0.5), 1, 2, '#FACC15')
      g.rect(x1, y0 + 3, 1, bh - 6, '#334155')
    }

    // 7. Crisp Headlights (front) & Taillights (rear)
    g.rect(x1 - 1, y0 + 1, 2, 2, '#FEF08A')
    g.rect(x1 - 1, y1 - 2, 2, 2, '#FEF08A')
    g.rect(x0, y0 + 1, 1, 2, '#DC2626')
    g.rect(x0, y1 - 2, 1, 2, '#DC2626')
  })

  VEHICLE_CACHE[key] = sprite
  return sprite
}

// ---- 2. MULTI-FRAME PIXEL-ART CHARACTER SPRITE GENERATOR ----
// Logical pixel grid: 18x18 rendered at 1.4x..1.6x -> ultra-crisp retro top-down characters!
// animState: 'IDLE' | 'WALK' | 'RUN' | 'MELEE' | 'SHOOT' | 'DOWN'
// frame: 0..3
export function getCharacterPixelSprite(shirtColor, hairColor, role, weaponId, animState, frame) {
  const f = (frame | 0) & 3
  const wKey = weaponId || 'NONE'
  const key = shirtColor + '|' + hairColor + '|' + role + '|' + wKey + '|' + animState + '|' + f
  if (CHAR_CACHE[key]) return CHAR_CACHE[key]

  const outline = '#0B0F17'
  const shirtDark = shadeHex(shirtColor, -36)
  const shirtHi = shadeHex(shirtColor, 28)
  const skin = '#FDBA74'
  const skinDark = '#EA9B52'
  const pants = role === 'COP' ? '#1E3A8A' : role === 'BOSS' ? '#3B0764' : '#334155'
  const shoe = '#0F172A'

  const sprite = compilePixelSprite(20, 20, function (g) {
    // DOWN / KNOCKDOWN / INJURED SPRAWLED POSE
    if (animState === 'DOWN') {
      // Sprawled legs & torso lying flat on pavement
      g.rect(2, 7, 5, 2, pants)
      g.rect(2, 11, 5, 2, pants)
      g.rect(1, 7, 2, 2, shoe)
      g.rect(1, 11, 2, 2, shoe)
      g.rect(6, 6, 7, 8, outline)
      g.rect(7, 7, 5, 6, shirtDark)
      g.rect(8, 8, 3, 4, shirtColor)
      // Outstretched arms
      g.rect(8, 3, 2, 4, shirtColor)
      g.rect(8, 2, 2, 2, skin)
      g.rect(9, 13, 2, 4, shirtColor)
      g.rect(9, 16, 2, 2, skin)
      // Head tilted sideways
      g.rect(12, 7, 5, 6, outline)
      g.rect(13, 8, 3, 4, skin)
      g.rect(13, 8, 2, 4, role === 'COP' ? '#1E3A8A' : hairColor)
      return
    }

    // 4-frame stride cycle offsets for alternating legs & swinging arms
    let leftLegX = 0
    let rightLegX = 0
    let leftArmX = 0
    let rightArmX = 0
    let torsoShiftX = 0
    let breathW = 0

    if (animState === 'IDLE') {
      breathW = (f % 2 === 1) ? 1 : 0
    } else if (animState === 'PANIC') {
      // Frantic fleeing stride with BOTH arms thrown forward/outward in panic!
      const amp = 3
      if (f === 0) {
        leftLegX = amp; rightLegX = -amp
        leftArmX = 3; rightArmX = 4
      } else if (f === 1) {
        leftLegX = 1; rightLegX = -1
        leftArmX = 4; rightArmX = 3
      } else if (f === 2) {
        leftLegX = -amp; rightLegX = amp
        leftArmX = 3; rightArmX = 4
      } else {
        leftLegX = -1; rightLegX = 1
        leftArmX = 4; rightArmX = 3
      }
    } else if (animState === 'WALK' || animState === 'RUN') {
      const amp = animState === 'RUN' ? 3 : 2
      if (f === 0) {
        leftLegX = amp; rightLegX = -amp
        leftArmX = -amp + 1; rightArmX = amp - 1
      } else if (f === 1) {
        leftLegX = 1; rightLegX = -1
        leftArmX = 0; rightArmX = 0
      } else if (f === 2) {
        leftLegX = -amp; rightLegX = amp
        leftArmX = amp - 1; rightArmX = -amp + 1
      } else {
        leftLegX = -1; rightLegX = 1
        leftArmX = 0; rightArmX = 0
      }
    } else if (animState === 'MELEE') {
      // Frame 0: windup, Frame 1: strike thrust, Frame 2/3: follow-through
      if (f === 0) {
        rightArmX = -2; leftArmX = 1; torsoShiftX = -1
      } else if (f === 1) {
        rightArmX = 4; leftArmX = -2; torsoShiftX = 1
      } else {
        rightArmX = 2; leftArmX = -1; torsoShiftX = 0
      }
    } else if (animState === 'SHOOT') {
      // Frame 0: recoil kickback, Frame 1: recovery aim
      torsoShiftX = f === 0 ? -1 : 0
      rightArmX = f === 0 ? 1 : 2
      leftArmX = f === 0 ? 1 : 2
    }

    const cx = 8 + torsoShiftX
    const cy = 10

    // 1. Animated Legs / Feet peeking out beneath shoulders during stride!
    if (leftLegX !== 0 || rightLegX !== 0) {
      g.rect(cx - 1 + leftLegX, cy - 4, 4, 2, pants)
      g.rect(cx + 2 + leftLegX, cy - 4, 2, 2, shoe)
      g.rect(cx - 1 + rightLegX, cy + 2, 4, 2, pants)
      g.rect(cx + 2 + rightLegX, cy + 2, 2, 2, shoe)
    }

    // 2. Swinging Arms (Left = -Y, Right = +Y)
    // Left arm
    const lArmY = animState === 'PANIC' ? cy - 7 : cy - 6
    g.rect(cx - 1 + leftArmX, lArmY, 4, 3, outline)
    g.rect(cx + leftArmX, lArmY + 1, 2, 2, shirtDark)
    g.rect(cx + 2 + leftArmX, lArmY + 1, 2, 2, skin)

    // Right arm (weapon hand)
    const hasGun = wKey === 'PISTOL' || wKey === 'SMG' || wKey === 'SHOTGUN' || wKey === 'RIFLE'
    const rArmOff = hasGun ? 2 : rightArmX
    const rArmY = animState === 'PANIC' ? cy + 4 : cy + 3
    g.rect(cx - 1 + rArmOff, rArmY, 4, 3, outline)
    g.rect(cx + rArmOff, rArmY, 2, 2, shirtDark)
    g.rect(cx + 2 + rArmOff, rArmY, 2, 2, skin)

    // 3. Shoulders & Torso (GTA 1 broad top-down jacket/vest + collar trim)
    g.rect(cx - 3, cy - 5 - breathW, 6, 10 + breathW * 2, outline)
    g.rect(cx - 2, cy - 4, 4, 8, shirtColor)
    g.rect(cx - 2, cy - 4, 4, 2, shirtHi)
    g.rect(cx - 2, cy + 2, 4, 2, shirtDark)
    // Crisp jacket lapel / collar highlight on front shoulders
    g.px(cx + 1, cy - 3, shirtHi)
    g.px(cx + 1, cy + 2, shirtHi)
    g.px(cx - 2, cy, shirtDark)

    // Police shoulder stripes / Paramedic red cross / Boss collar trim / Player leather stripe
    if (role === 'COP') {
      g.px(cx, cy - 3, '#FACC15')
      g.px(cx, cy + 2, '#FACC15')
    } else if (role === 'PARAMEDIC') {
      g.rect(cx - 2, cy - 1, 3, 2, '#EF4444')
      g.px(cx - 1, cy - 2, '#EF4444')
      g.px(cx - 1, cy + 1, '#EF4444')
    } else if (role === 'BOSS') {
      g.rect(cx - 1, cy - 2, 2, 4, '#FACC15')
    } else if (role === 'PLAYER') {
      g.rect(cx - 2, cy - 1, 2, 2, '#1E293B')
    }

    // 4. Held Weapon Pixel Art
    if (wKey === 'BAT') {
      if (animState === 'MELEE' && f === 1) {
        // Swung forward across arc!
        g.rect(cx + 4, cy - 2, 7, 2, '#D97706')
        g.rect(cx + 9, cy - 3, 2, 3, '#FDE68A')
      } else {
        g.rect(cx + 3 + rArmOff, cy + 3, 6, 2, '#D97706')
        g.px(cx + 8 + rArmOff, cy + 3, '#FDE68A')
      }
    } else if (wKey === 'PISTOL') {
      g.rect(cx + 4 + rArmOff, cy + 2, 4, 2, '#0F172A')
      g.px(cx + 5 + rArmOff, cy + 2, '#94A3B8')
    } else if (wKey === 'SMG') {
      g.rect(cx + 3 + rArmOff, cy + 2, 5, 2, '#1E293B')
      g.px(cx + 7 + rArmOff, cy + 2, '#64748B')
    } else if (wKey === 'SHOTGUN') {
      g.rect(cx + 3 + rArmOff, cy + 1, 7, 2, '#1E293B')
      g.rect(cx + 5 + rArmOff, cy + 2, 2, 1, '#B45309')
    } else if (wKey === 'RIFLE') {
      g.rect(cx + 2 + rArmOff, cy + 1, 8, 2, '#0F172A')
      g.rect(cx + 5 + rArmOff, cy + 1, 3, 1, '#475569')
    }

    // 5. Pixel-Art Head (Face + Hair / Police Cap / Gang Bandana)
    g.rect(cx - 2, cy - 3, 6, 6, outline)
    g.rect(cx - 1, cy - 2, 4, 4, skin)
    g.px(cx + 2, cy - 1, skinDark)
    g.px(cx + 2, cy + 1, skinDark)

    if (role === 'COP') {
      // Navy peaked police cap with gold emblem
      g.rect(cx - 2, cy - 2, 4, 4, '#1E3A8A')
      g.px(cx + 1, cy, '#FACC15')
      g.rect(cx + 2, cy - 2, 1, 4, '#0F172A')
    } else if (role === 'PARAMEDIC') {
      // Crisp white EMS cap with red cross accent
      g.rect(cx - 2, cy - 2, 4, 4, '#F8FAFC')
      g.px(cx, cy, '#EF4444')
      g.rect(cx + 2, cy - 2, 1, 4, '#DC2626')
    } else if (role === 'GANG') {
      // Hair + colored bandana strip
      g.rect(cx - 2, cy - 2, 3, 4, hairColor)
      g.rect(cx, cy - 2, 1, 4, shirtHi)
    } else {
      g.rect(cx - 2, cy - 2, 3, 4, hairColor)
      g.px(cx, cy - 2, hairColor)
      g.px(cx, cy + 1, hairColor)
    }
  })

  CHAR_CACHE[key] = sprite
  return sprite
}

// ---- 3. PIXEL-ART WORLD PROPS (PALM TREE, PARK TREE, STREETLAMP) ----
export function getPropPixelSprite(kind) {
  if (PROP_CACHE[kind]) return PROP_CACHE[kind]

  let sprite = null
  if (kind === 'PALM') {
    sprite = compilePixelSprite(18, 18, function (g) {
      // Shadowed lush palm fronds radiating in 8 directions
      g.rect(7, 1, 4, 16, '#14532D')
      g.rect(1, 7, 16, 4, '#14532D')
      g.rect(3, 3, 12, 12, '#166534')
      // Bright pixel frond highlights
      g.rect(8, 2, 2, 14, '#22C55E')
      g.rect(2, 8, 14, 2, '#22C55E')
      g.rect(4, 4, 3, 3, '#4ADE80')
      g.rect(11, 4, 3, 3, '#4ADE80')
      g.rect(4, 11, 3, 3, '#16A34A')
      g.rect(11, 11, 3, 3, '#16A34A')
      // Coconuts & center crown
      g.rect(7, 7, 4, 4, '#78350F')
      g.px(8, 8, '#A16207')
    })
  } else if (kind === 'TREE') {
    sprite = compilePixelSprite(16, 16, function (g) {
      g.rect(4, 1, 8, 14, '#14532D')
      g.rect(1, 4, 14, 8, '#14532D')
      g.rect(3, 3, 10, 10, '#15803D')
      g.rect(4, 3, 6, 5, '#22C55E')
      g.rect(5, 4, 3, 2, '#4ADE80')
      g.rect(9, 9, 4, 3, '#14532D')
    })
  } else if (kind === 'LAMP') {
    sprite = compilePixelSprite(8, 8, function (g) {
      g.rect(2, 2, 4, 4, '#334155')
      g.rect(3, 3, 2, 2, '#CBD5E1')
      g.px(3, 3, '#FEF08A')
    })
  } else if (kind === 'MANHOLE') {
    sprite = compilePixelSprite(8, 8, function (g) {
      g.rect(2, 1, 4, 6, '#334155')
      g.rect(1, 2, 6, 4, '#334155')
      g.rect(2, 2, 4, 4, '#475569')
      g.px(3, 3, '#1E293B')
      g.px(4, 4, '#1E293B')
    })
  }

  PROP_CACHE[kind] = sprite
  return sprite
}
