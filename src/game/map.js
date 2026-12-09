// 4800x4800 Non-Repetitive 4-District 2D Island City Generator for Xiaomi Watch S5 (Vela OS)
// Features:
// - Longer, less repetitive city blocks (CELL_SIZE = 400, 10x10 road grid)
// - 4 Distinct Districts: Downtown (skyscrapers/plazas), Midtown (shops/diners/courtyards),
//   Suburbs (detached houses/green yards/pocket parks), Industrial Docks (warehouses/containers/piers)
// - Wide Boulevards (112px multi-lane avenues & Perimeter Hwy) vs. Local Streets (72px)
// - Varied wide unobstructed sidewalks (34px-42px) + marked Parking Bays / Lots across all districts
// - Breakable 2D Traffic Lights, Streetlamps, and Solid Trees/Palms + fast 2D Line-of-Sight raycast

export const SCREEN_SIZE = 466
export const CENTER = 233
export const HUD_BTN_WEAPON = { x: 112, y: 112, r: 30 }
export const HUD_BTN_MAP = { x: 354, y: 112, r: 30 }
export const HUD_BTN_CONTEXT = { x: 233, y: 374, w: 152, h: 34 }

export const WORLD_SIZE = 4800
export const CELL_SIZE = 400
export const GRID_COUNT = 12 // 12 * 400 = 4800
export const BOULEVARD_W = 112 // Wide multi-lane main avenues & Perimeter Highway
export const STREET_W = 72 // Narrower 2-lane local neighborhood streets
export const ROAD_W = BOULEVARD_W // Default reference width for ring/outer bounds
export const SIDEWALK_W = 36 // Baseline wide unobstructed sidewalk

// Road grid indices 1..10 form a continuous closed loop of boulevards & streets with longer 400px blocks
export const RING_MIN_IDX = 1
export const RING_MAX_IDX = 10
export const ISLAND_MIN = RING_MIN_IDX * CELL_SIZE - 46 // 354
export const ISLAND_MAX = RING_MAX_IDX * CELL_SIZE + BOULEVARD_W + 46 // 4158
export const BEACH_MARGIN = 76

export const ROAD_MIN = RING_MIN_IDX * CELL_SIZE // 400
export const ROAD_MAX = RING_MAX_IDX * CELL_SIZE + BOULEVARD_W // 4112

// Boulevards: Coastal Perimeter Highway (1, 10) + Major Cross-Island Avenues (4, 7)
export function isBoulevardIndex(idx) {
  return (
    idx === RING_MIN_IDX ||
    idx === RING_MAX_IDX ||
    idx === 4 ||
    idx === 7
  )
}

export function getRoadWidthAt(idx) {
  return isBoulevardIndex(idx) ? BOULEVARD_W : STREET_W
}

export function getRoadCenterAt(idx) {
  return idx * CELL_SIZE + getRoadWidthAt(idx) * 0.5
}

export function getDistrictName(x, y) {
  if (x < ISLAND_MIN || x > ISLAND_MAX || y < ISLAND_MIN || y > ISLAND_MAX) return 'OPEN OCEAN'
  if (
    x < ROAD_MIN + BOULEVARD_W + 18 ||
    x > ROAD_MAX - BOULEVARD_W - 18 ||
    y < ROAD_MIN + BOULEVARD_W + 18 ||
    y > ROAD_MAX - BOULEVARD_W - 18
  ) {
    return 'PERIMETER HWY'
  }
  if (y >= 3240) return 'INDUSTRIAL DOCKS'
  if (x >= 2850 && y < 3240) return 'SUBURBS'
  if (y >= 2040 && y < 3240) return 'MIDTOWN'
  return 'DOWNTOWN'
}

// Varied wide unobstructed sidewalks per district (34px to 42px)
export function getSidewalkWidthAt(gx, gy) {
  const cx = gx * CELL_SIZE + CELL_SIZE * 0.5
  const cy = gy * CELL_SIZE + CELL_SIZE * 0.5
  const d = getDistrictName(cx, cy)
  if (d === 'MIDTOWN') return 42
  if (d === 'DOWNTOWN') return 38
  if (d === 'SUBURBS') return 36
  return 34
}

export function isRoundaboutGrid(gx, gy) {
  return (
    (gx === RING_MIN_IDX && gy === RING_MIN_IDX) ||
    (gx === RING_MAX_IDX && gy === RING_MIN_IDX) ||
    (gx === RING_MIN_IDX && gy === RING_MAX_IDX) ||
    (gx === RING_MAX_IDX && gy === RING_MAX_IDX) ||
    (gx === 4 && gy === 4) ||
    (gx === 7 && gy === 7)
  )
}

function isNonSolidGround(b) {
  return !!(b.isPark || b.isYard || b.isPlaza)
}

// Water channels dividing key districts of the island (connected by 7 bridges!)
export const CANAL_Y1 = 2962 // Docks Canal (East-West between gy=7 Blvd & gy=8 Street)
export const CANAL_Y2 = 3150
export const INLET_X1 = 2962 // Bayview Inlet (North-South between gx=7 Blvd & gx=8 Street, north of Docks Canal)
export const INLET_X2 = 3150
export const BRIDGE_SIDEWALK_W = 22
export const BRIDGE_RAIL_W = 5

// Returns true if the road segment leaving intersection (gx, gy) in dir (0=E, 1=S, 2=W, 3=N) hits an unbridged canal
export function isSegmentBlockedByChannel(gx, gy, dir) {
  // Docks Canal runs East-West between gy=7 and gy=8; only Boulevards (gx=1, 4, 7, 10) cross via bridges
  if ((gy === 7 && dir === 1) || (gy === 8 && dir === 3)) {
    return !isBoulevardIndex(gx)
  }
  // Bayview Inlet runs North-South between gx=7 and gx=8 for gy <= 7; only Boulevards (gy=1, 4, 7) cross via bridges
  if (((gx === 7 && dir === 0) || (gx === 8 && dir === 2)) && gy <= 7) {
    return !isBoulevardIndex(gy)
  }
  return false
}

// Returns true if grid intersection (gx, gy) is an approach to one of the 7 island bridges
export function isBridgeApproachGrid(gx, gy) {
  if ((gy === 7 || gy === 8) && isBoulevardIndex(gx)) return true
  if ((gx === 7 || gx === 8) && (gy === 1 || gy === 4 || gy === 7)) return true
  return false
}

// Deterministic cycling traffic lights at Boulevard intersections, key junctions, AND all bridge approaches
export function getTrafficLightState(gx, gy, tickTime) {
  if (gx < RING_MIN_IDX || gx > RING_MAX_IDX || gy < RING_MIN_IDX || gy > RING_MAX_IDX) {
    return null
  }
  if (isRoundaboutGrid(gx, gy)) return null

  const blvdX = isBoulevardIndex(gx)
  const blvdY = isBoulevardIndex(gy)
  const isBridgeApp = isBridgeApproachGrid(gx, gy)
  const isKeyStreet =
    (gx === 3 && gy === 3) ||
    (gx === 6 && gy === 3) ||
    (gx === 5 && gy === 5) ||
    (gx === 3 && gy === 6) ||
    (gx === 5 && gy === 8)

  if (!isBridgeApp && !isKeyStreet) {
    if (!blvdX && !blvdY) return null
    const isOuter = gx === RING_MIN_IDX || gx === RING_MAX_IDX || gy === RING_MIN_IDX || gy === RING_MAX_IDX
    if (isOuter && !(blvdX && blvdY)) return null
  }

  const cycle = 16.0
  const offset = ((gx * 3 + gy * 5) % 4) * 4.0
  const t = (((tickTime || 0) + offset) % cycle + cycle) % cycle

  let ew = 'RED'
  let ns = 'RED'
  if (t < 6.2) {
    ew = 'GREEN'
    ns = 'RED'
  } else if (t < 8.0) {
    ew = 'YELLOW'
    ns = 'RED'
  } else if (t < 14.2) {
    ew = 'RED'
    ns = 'GREEN'
  } else {
    ew = 'RED'
    ns = 'YELLOW'
  }
  return { ew: ew, ns: ns }
}

export function generateCityMap() {
  const buildings = []
  const roundabouts = []
  const piers = []
  const pois = []
  const props = []
  const parkingLots = []
  const waterChannels = []
  const bridges = []
  const fountains = []
  const secretPaths = []
  let propId = 1

  function addProp(kind, x, y, extra) {
    const isTree = kind === 'TREE' || kind === 'PALM'
    const p = {
      id: propId++,
      kind: kind, // 'TREE' | 'PALM' | 'LAMP' | 'TRAFFIC_LIGHT'
      x: x,
      y: y,
      radius: isTree ? 9.5 : 4.5,
      solidForFoot: isTree,
      broken: false,
      fallProgress: 0,
      fallAngle: 0,
      gx: extra && typeof extra.gx === 'number' ? extra.gx : -1,
      gy: extra && typeof extra.gy === 'number' ? extra.gy : -1,
      axis: extra && extra.axis ? extra.axis : ''
    }
    props.push(p)
    return p
  }

  function addParkingLot(x, y, w, h, horizontalStalls, preferKind) {
    const stalls = []
    if (horizontalStalls) {
      const count = Math.max(2, Math.min(4, Math.floor((w - 14) / 52)))
      const stepX = (w - 16) / count
      for (let i = 0; i < count; i++) {
        stalls.push({
          x: x + 8 + stepX * (i + 0.5),
          y: y + h * 0.5,
          angle: Math.PI / 2,
          preferKind: preferKind || ''
        })
      }
    } else {
      const count = Math.max(2, Math.min(4, Math.floor((h - 14) / 50)))
      const stepY = (h - 16) / count
      for (let i = 0; i < count; i++) {
        stalls.push({
          x: x + w * 0.5,
          y: y + 8 + stepY * (i + 0.5),
          angle: 0,
          preferKind: preferKind || ''
        })
      }
    }
    parkingLots.push({
      x: x,
      y: y,
      w: w,
      h: h,
      horizontalStalls: !!horizontalStalls,
      stalls: stalls
    })
  }

  // 4 Perimeter Highway Corner Roundabouts + 2 Central District Plaza Roundabouts
  const cornerCoords = [
    [RING_MIN_IDX, RING_MIN_IDX],
    [RING_MAX_IDX, RING_MIN_IDX],
    [RING_MIN_IDX, RING_MAX_IDX],
    [RING_MAX_IDX, RING_MAX_IDX],
    [4, 4],
    [7, 7]
  ]
  for (let i = 0; i < cornerCoords.length; i++) {
    const gx = cornerCoords[i][0]
    const gy = cornerCoords[i][1]
    roundabouts.push({
      x: getRoadCenterAt(gx),
      y: getRoadCenterAt(gy),
      outerR: BOULEVARD_W * 0.72,
      islandR: 26
    })
  }

  // Southern Industrial Piers jutting naturally into the ocean
  const pierXs = [920, 1740, 2660, 3440]
  for (let i = 0; i < pierXs.length; i++) {
    piers.push({
      x: pierXs[i],
      y: ISLAND_MAX - 10,
      w: 120,
      h: 250
    })
  }

  // Navigable Water Channels dividing the island cleanly (Midtown/Downtown vs Docks & Suburbs)
  waterChannels.push({
    id: 'DOCKS_CANAL',
    name: 'DOCKS CANAL',
    orientation: 'EW',
    x: ISLAND_MIN - BEACH_MARGIN - 24,
    y: CANAL_Y1,
    w: ISLAND_MAX - ISLAND_MIN + (BEACH_MARGIN + 24) * 2,
    h: CANAL_Y2 - CANAL_Y1
  })
  waterChannels.push({
    id: 'BAYVIEW_INLET',
    name: 'BAYVIEW INLET',
    orientation: 'NS',
    x: INLET_X1,
    y: ISLAND_MIN - BEACH_MARGIN - 24,
    w: INLET_X2 - INLET_X1,
    h: CANAL_Y1 - (ISLAND_MIN - BEACH_MARGIN - 24) + 32
  })

  // 7 Elevated 2D Bridges with full multi-lane roads, raised sidewalks & solid side railings
  const nsBridgeGrids = [
    { gx: 1, name: 'WEST COAST BRIDGE' },
    { gx: 4, name: 'GRAND CENTRAL BRIDGE' },
    { gx: 7, name: 'EASTSIDE CANAL BRIDGE' },
    { gx: 10, name: 'HARBOR RING BRIDGE' }
  ]
  for (let i = 0; i < nsBridgeGrids.length; i++) {
    const gx = nsBridgeGrids[i].gx
    const roadX = gx * CELL_SIZE
    const roadW = getRoadWidthAt(gx)
    bridges.push({
      id: 'BRIDGE_NS_' + gx,
      name: nsBridgeGrids[i].name,
      orientation: 'NS',
      gx: gx,
      gy: 7,
      x: roadX - BRIDGE_SIDEWALK_W,
      y: CANAL_Y1 - 12,
      w: roadW + BRIDGE_SIDEWALK_W * 2,
      h: (CANAL_Y2 - CANAL_Y1) + 24,
      roadX: roadX,
      roadW: roadW,
      sidewalkW: BRIDGE_SIDEWALK_W,
      railW: BRIDGE_RAIL_W
    })
  }

  const ewBridgeGrids = [
    { gy: 1, name: 'NORTH BAY BRIDGE' },
    { gy: 4, name: 'MIDTOWN SUBURBS BRIDGE' },
    { gy: 7, name: 'CANAL JUNCTION BRIDGE' }
  ]
  for (let i = 0; i < ewBridgeGrids.length; i++) {
    const gy = ewBridgeGrids[i].gy
    const roadY = gy * CELL_SIZE
    const roadW = getRoadWidthAt(gy)
    bridges.push({
      id: 'BRIDGE_EW_' + gy,
      name: ewBridgeGrids[i].name,
      orientation: 'EW',
      gx: 7,
      gy: gy,
      x: INLET_X1 - 12,
      y: roadY - BRIDGE_SIDEWALK_W,
      w: (INLET_X2 - INLET_X1) + 24,
      h: roadW + BRIDGE_SIDEWALK_W * 2,
      roadY: roadY,
      roadW: roadW,
      sidewalkW: BRIDGE_SIDEWALK_W,
      railW: BRIDGE_RAIL_W
    })
  }

  // Interactive City POIs (Stations, Shops, Garages, Bank) on the 1..10 road grid
  const precinct = {
    id: 'POLICE_STATION',
    type: 'POLICE',
    label: 'POLICE HQ',
    shortLabel: 'P',
    color: '#3B82F6',
    x: 3 * CELL_SIZE + getRoadWidthAt(3) + 124,
    y: 3 * CELL_SIZE + getRoadWidthAt(3) + 114,
    spawnX: getRoadCenterAt(3),
    spawnY: 3 * CELL_SIZE + getRoadWidthAt(3) + 86,
    radius: 56
  }
  const hospital = {
    id: 'HOSPITAL',
    type: 'HOSPITAL',
    label: 'CITY HOSPITAL',
    shortLabel: 'H',
    color: '#EF4444',
    x: 6 * CELL_SIZE + getRoadWidthAt(6) + 124,
    y: 3 * CELL_SIZE + getRoadWidthAt(3) + 114,
    spawnX: getRoadCenterAt(6),
    spawnY: getRoadCenterAt(3),
    radius: 56
  }
  const shopDowntown = {
    id: 'SHOP_DOWNTOWN',
    type: 'SHOP',
    label: 'AMMU-SHOP MIDTOWN',
    shortLabel: 'W',
    color: '#F59E0B',
    x: 4 * CELL_SIZE + getRoadWidthAt(4) + 64,
    y: 5 * CELL_SIZE + getRoadWidthAt(5) + 64,
    triggerX: 4 * CELL_SIZE + getRoadWidthAt(4) + 26,
    triggerY: 5 * CELL_SIZE + getRoadWidthAt(5) + 26,
    radius: 50
  }
  const shopDocks = {
    id: 'SHOP_DOCKS',
    type: 'SHOP',
    label: 'AMMU-SHOP DOCKS',
    shortLabel: 'W',
    color: '#F59E0B',
    x: 8 * CELL_SIZE + getRoadWidthAt(8) + 64,
    y: 8 * CELL_SIZE + getRoadWidthAt(8) + 64,
    triggerX: 8 * CELL_SIZE + getRoadWidthAt(8) + 26,
    triggerY: 8 * CELL_SIZE + getRoadWidthAt(8) + 26,
    radius: 50
  }
  const garageWest = {
    id: 'GARAGE_WEST',
    type: 'GARAGE',
    label: 'PAY & SPRAY WEST',
    shortLabel: 'G',
    color: '#10B981',
    x: 2 * CELL_SIZE + getRoadWidthAt(2) + 64,
    y: 6 * CELL_SIZE + getRoadWidthAt(6) + 64,
    triggerX: getRoadCenterAt(2),
    triggerY: 6 * CELL_SIZE + getRoadWidthAt(6) + 42,
    radius: 58
  }
  const garageEast = {
    id: 'GARAGE_EAST',
    type: 'GARAGE',
    label: 'PAY & SPRAY EAST',
    shortLabel: 'G',
    color: '#10B981',
    x: 8 * CELL_SIZE + getRoadWidthAt(8) + 64,
    y: 5 * CELL_SIZE + getRoadWidthAt(5) + 64,
    triggerX: getRoadCenterAt(8),
    triggerY: 5 * CELL_SIZE + getRoadWidthAt(5) + 42,
    radius: 58
  }
  const bank = {
    id: 'DOWNTOWN_BANK',
    type: 'LANDMARK',
    label: 'METRO BANK',
    shortLabel: '$',
    color: '#EAB308',
    x: 5 * CELL_SIZE + getRoadWidthAt(5) + 124,
    y: 4 * CELL_SIZE + getRoadWidthAt(4) + 114,
    triggerX: getRoadCenterAt(5),
    triggerY: getRoadCenterAt(4),
    radius: 54
  }

  pois.push(precinct, hospital, shopDowntown, shopDocks, garageWest, garageEast, bank)

  // Breakable Traffic Light poles at Boulevard, key street & bridge-approach intersections (strictly at curb edge!)
  for (let gx = RING_MIN_IDX; gx <= RING_MAX_IDX; gx++) {
    for (let gy = RING_MIN_IDX; gy <= RING_MAX_IDX; gy++) {
      if (!getTrafficLightState(gx, gy, 0)) continue
      const cx = gx * CELL_SIZE
      const cy = gy * CELL_SIZE
      const rwX = getRoadWidthAt(gx)
      const rwY = getRoadWidthAt(gy)
      const corners = [
        { x: cx + rwX + 5, y: cy - 5, axis: 'EW' },
        { x: cx - 5, y: cy + rwY + 5, axis: 'EW' },
        { x: cx - 5, y: cy - 5, axis: 'NS' },
        { x: cx + rwX + 5, y: cy + rwY + 5, axis: 'NS' }
      ]
      for (let c = 0; c < corners.length; c++) {
        const pt = corners[c]
        if (pt.y > CANAL_Y1 - 6 && pt.y < CANAL_Y2 + 6) continue
        if (pt.x > INLET_X1 - 6 && pt.x < INLET_X2 + 6 && pt.y < CANAL_Y2 + 6) continue
        addProp('TRAFFIC_LIGHT', pt.x, pt.y, { gx: gx, gy: gy, axis: pt.axis })
      }
    }
  }

  const downtownColors = [
    { c: '#334155', t: '#64748B', w: '#475569', wd: '#293548', win: '#93C5FD' },
    { c: '#2B3648', t: '#526582', w: '#3E4F6B', wd: '#232E40', win: '#BAE6FD' },
    { c: '#3F3B47', t: '#6D677A', w: '#575163', wd: '#332E3B', win: '#FDE68A' },
    { c: '#2D3F47', t: '#4E6B78', w: '#3D5763', wd: '#23353D', win: '#99F6E4' }
  ]
  const midtownColors = [
    { c: '#5B3F3B', t: '#96665E', w: '#7A544E', wd: '#4A312E', win: '#FEF08A' },
    { c: '#3C4E5E', t: '#64839E', w: '#526B80', wd: '#2D3B47', win: '#BAE6FD' },
    { c: '#564938', t: '#8F7A5D', w: '#73614B', wd: '#453A2C', win: '#FDE68A' },
    { c: '#4B3E57', t: '#7D6691', w: '#645275', wd: '#382D42', win: '#F9A8D4' }
  ]
  const dockColors = [
    { c: '#544239', t: '#806658', w: '#6B5347', wd: '#42332B', win: '#FDBA74' },
    { c: '#42464D', t: '#6B717D', w: '#565B66', wd: '#33373D', win: '#CBD5E1' },
    { c: '#5A4A38', t: '#877054', w: '#705D46', wd: '#45382A', win: '#FDE047' }
  ]
  const suburbColors = [
    { c: '#7C4A3A', t: '#A66853', w: '#C7B8A5', wd: '#9E8F7D', win: '#FEF08A' },
    { c: '#486050', t: '#6C8C77', w: '#D4CFC5', wd: '#ACA69B', win: '#BAE6FD' },
    { c: '#735E42', t: '#9E835E', w: '#D6C7B2', wd: '#AD9E8A', win: '#FEF08A' },
    { c: '#584B63', t: '#857196', w: '#D8D1DC', wd: '#B0A7B5', win: '#FDE68A' }
  ]

  for (let gx = RING_MIN_IDX; gx < RING_MAX_IDX; gx++) {
    for (let gy = RING_MIN_IDX; gy < RING_MAX_IDX; gy++) {
      // Skip cells carved out by the Docks Canal (row gy=7) or Bayview Inlet (col gx=7 north of canal)
      if (gy === 7 || (gx === 7 && gy < 7)) continue

      const rwLeft = getRoadWidthAt(gx)
      const rwTop = getRoadWidthAt(gy)
      const swX = gx * CELL_SIZE + rwLeft
      const swY = gy * CELL_SIZE + rwTop
      const swW = CELL_SIZE - rwLeft // 288 (boulevard side) or 328 (street side)
      const swH = CELL_SIZE - rwTop
      const swPad = getSidewalkWidthAt(gx, gy)

      const bx = swX + swPad
      const by = swY + swPad
      const bw = swW - swPad * 2 // 204..260px spacious varied blocks!
      const bh = swH - swPad * 2
      const seed = (gx * 37 + gy * 23 + gx * gy * 7) & 255

      // Breakable Streetlamps positioned right at curb edge (leaves >= 28px open sidewalk behind!)
      addProp('LAMP', swX + swW * 0.5, swY + 5)
      addProp('LAMP', swX + 5, swY + swH * 0.5)

      // Coastal boulevard palms or avenue trees along wide sidewalks
      if (gx === RING_MIN_IDX || gx === RING_MAX_IDX - 1 || gy === RING_MIN_IDX || gy === RING_MAX_IDX - 1) {
        addProp('PALM', swX + swW * 0.26, swY + 9)
        addProp('PALM', swX + 9, swY + swH * 0.74)
      } else if ((gx + gy) % 2 === 0 && (isBoulevardIndex(gx) || isBoulevardIndex(gy))) {
        addProp('TREE', swX + swW - 9, swY + swH * 0.34)
      }

      // ---- SPECIAL POI BLOCKS (with integrated Parking Bays!) ----
      if (gx === 3 && gy === 3) {
        // VPD HQ + Patrol Cruiser Parking Bay
        buildings.push({
          x: bx, y: by, w: bw, h: bh - 68, height: 1.18, seed: seed,
          color: '#1E2D45', trim: '#3B82F6', wall: '#2B4263', wallDark: '#17253B', win: '#93C5FD',
          roofType: 'POLICE', isPark: false, label: 'VPD HQ'
        })
        addParkingLot(bx + 6, by + bh - 60, bw - 12, 58, true, 'POLICE')
        continue
      }
      if (gx === 6 && gy === 3) {
        // City Hospital + Ambulance Emergency Bay
        buildings.push({
          x: bx, y: by, w: bw, h: bh - 68, height: 1.24, seed: seed,
          color: '#E2E8F0', trim: '#EF4444', wall: '#CBD5E1', wallDark: '#94A3B8', win: '#38BDF8',
          roofType: 'HOSPITAL', isPark: false, label: 'HOSPITAL'
        })
        addParkingLot(bx + 6, by + bh - 60, bw - 12, 58, true, 'AMBULANCE')
        continue
      }
      if ((gx === 4 && gy === 5) || (gx === 8 && gy === 8)) {
        // Ammu-Shop + Customer Parking Lot
        buildings.push({
          x: bx + 32, y: by + 32, w: bw - 32, h: bh - 92, height: 0.78, seed: seed,
          color: '#473626', trim: '#F59E0B', wall: '#614A35', wallDark: '#3B2C1F', win: '#FDE047',
          roofType: 'SHOP', isPark: false, label: 'AMMU'
        })
        addParkingLot(bx + 12, by + bh - 54, bw - 20, 52, true, '')
        continue
      }
      if ((gx === 2 && gy === 6) || (gx === 8 && gy === 5)) {
        // Pay & Spray Garage + Drive-in Apron
        buildings.push({
          x: bx + 52, y: by + 12, w: bw - 52, h: bh - 24, height: 0.74, seed: seed,
          color: '#1F3A32', trim: '#10B981', wall: '#2B5246', wallDark: '#172E27', win: '#6EE7B7',
          roofType: 'GARAGE', isPark: false, label: 'SPRAY'
        })
        continue
      }
      if (gx === 5 && gy === 4) {
        // Metro Bank + Armored Lot
        buildings.push({
          x: bx, y: by, w: bw, h: bh - 62, height: 1.42, seed: seed,
          color: '#3A3F4B', trim: '#EAB308', wall: '#52596B', wallDark: '#2E333E', win: '#FEF08A',
          roofType: 'BANK', isPark: false, label: 'BANK'
        })
        addParkingLot(bx + 10, by + bh - 56, bw - 20, 54, true, 'ARMORED')
        continue
      }

      // ---- SUBTLE HIDDEN / SECRET PATHS (Tucked-away shortcuts behind urban blocks!) ----
      if (gx === 4 && gy === 6) {
        // Secret Path #1: Midtown Smuggler's Back-Alley (narrow 38px E-W cut-through between tight shopfronts)
        const alleyH = 38
        const topH = Math.floor((bh - alleyH) * 0.5)
        const alleyY = by + topH
        const botY = alleyY + alleyH
        const botH = bh - topH - alleyH
        const p1 = midtownColors[0]
        const p2 = midtownColors[2]
        secretPaths.push({
          id: 'SECRET_MIDTOWN_ALLEY',
          name: 'BACK-ALLEY SHORTCUT',
          orientation: 'EW',
          x: swX + 4,
          y: alleyY,
          w: swW - 8,
          h: alleyH,
          stashX: bx + bw * 0.5,
          stashY: alleyY + alleyH * 0.5,
          stashKind: 'CASH',
          stashValue: 250,
          bonusAmmoX: bx + bw * 0.34,
          bonusAmmoY: alleyY + alleyH * 0.5
        })
        buildings.push({
          x: bx, y: by, w: bw, h: topH, height: 0.92, seed: seed,
          color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
          roofType: 'SHOP_BLOCK', isPark: false, label: ''
        })
        buildings.push({
          x: bx, y: botY, w: bw, h: botH, height: 0.88, seed: (seed + 11) & 255,
          color: p2.c, trim: p2.t, wall: p2.w, wallDark: p2.wd, win: p2.win,
          roofType: 'SHOP_BLOCK', isPark: false, label: ''
        })
        continue
      }

      if (gx === 3 && gy === 2) {
        // Secret Path #2: Downtown Tower Service Cut-Through (narrow 36px N-S passage behind office towers)
        const alleyW = 36
        const leftW = Math.floor((bw - alleyW) * 0.5)
        const alleyX = bx + leftW
        const rightX = alleyX + alleyW
        const rightW = bw - leftW - alleyW
        const p1 = downtownColors[1]
        const p2 = downtownColors[3]
        secretPaths.push({
          id: 'SECRET_DOWNTOWN_PASSAGE',
          name: 'SERVICE PASSAGE',
          orientation: 'NS',
          x: alleyX,
          y: swY + 4,
          w: alleyW,
          h: swH - 8,
          stashX: alleyX + alleyW * 0.5,
          stashY: by + bh * 0.5,
          stashKind: 'MEDKIT',
          stashValue: 45,
          bonusAmmoX: alleyX + alleyW * 0.5,
          bonusAmmoY: by + bh * 0.34
        })
        buildings.push({
          x: bx, y: by, w: leftW, h: bh, height: 1.34, seed: seed,
          color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
          roofType: 'OFFICE', isPark: false, label: ''
        })
        buildings.push({
          x: rightX, y: by, w: rightW, h: bh, height: 1.26, seed: (seed + 7) & 255,
          color: p2.c, trim: p2.t, wall: p2.w, wallDark: p2.wd, win: p2.win,
          roofType: 'OFFICE', isPark: false, label: ''
        })
        continue
      }

      // ---- EXPANDED LUSH PARKS & STRICT SOLID PARK FOUNTAINS ----
      const isGrandNorthPark = (gx === 5 && gy === 2) || (gx === 6 && gy === 2)
      const isWestBotanicalPark = (gx === 2 && gy === 3) || (gx === 2 && gy === 4)
      const isMidtownFountainPark = gx === 3 && gy === 5
      const isSuburbsMeadowPark = (gx === 8 && gy === 3) || (gx === 9 && gy === 3)
      const isDocksWaterfrontPark = gx === 5 && gy === 8

      if (isGrandNorthPark || isWestBotanicalPark || isMidtownFountainPark || isSuburbsMeadowPark || isDocksWaterfrontPark) {
        const hasFountain =
          (gx === 5 && gy === 2) ||
          (gx === 3 && gy === 5) ||
          (gx === 2 && gy === 3) ||
          (gx === 8 && gy === 3)
        // Expand park footprint slightly into the wide sidewalk band so parks feel genuinely grand & spacious!
        const pkX = swX + 18
        const pkY = swY + 18
        const pkW = swW - 36
        const pkH = swH - 36
        buildings.push({
          x: pkX, y: pkY, w: pkW, h: pkH, height: 0, seed: seed,
          color: '#24583B', trim: '#3B845B', wall: '#24583B', wallDark: '#1A3F2B', win: '#4ADE80',
          roofType: 'PARK', isPark: true, hasFountain: hasFountain, label: ''
        })
        if (hasFountain) {
          fountains.push({
            id: 'FOUNTAIN_' + gx + '_' + gy,
            x: pkX + pkW * 0.5,
            y: pkY + pkH * 0.5,
            radius: gx === 5 && gy === 2 ? 25 : 22
          })
        }
        addProp('TREE', pkX + 26, pkY + 26)
        addProp('TREE', pkX + pkW - 26, pkY + 28)
        addProp('TREE', pkX + 28, pkY + pkH - 26)
        addProp('TREE', pkX + pkW - 26, pkY + pkH - 26)
        if (!hasFountain) {
          addProp('PALM', pkX + pkW * 0.5, pkY + pkH * 0.28)
          addProp('TREE', pkX + pkW * 0.5, pkY + pkH * 0.72)
        }
        continue
      }

      const cx = bx + bw * 0.5
      const cy = by + bh * 0.5
      const district = getDistrictName(cx, cy)
      const variant = (gx * 3 + gy * 5) % 4

      if (district === 'SUBURBS') {
        // Green residential yard base (non-solid walkable lawn!) + 2-3 varied detached houses
        buildings.push({
          x: bx - 4, y: by - 4, w: bw + 8, h: bh + 8, height: 0, seed: seed,
          color: '#2A593E', trim: '#3A7A55', wall: '#2A593E', wallDark: '#1E422E', win: '#4ADE80',
          roofType: 'YARD', isYard: true, isPark: false, label: ''
        })
        const p1 = suburbColors[(gx * 5 + gy * 3) % suburbColors.length]
        const p2 = suburbColors[(gx * 3 + gy * 7 + 1) % suburbColors.length]
        const p3 = suburbColors[(gx * 7 + gy * 2 + 2) % suburbColors.length]

        if (variant === 0) {
          // 2 wide houses + residential driveway parking bay
          const hH = Math.min(72, Math.floor((bh - 74) * 0.5))
          buildings.push({
            x: bx + 8, y: by + 8, w: bw - 16, h: hH, height: 0.56, seed: seed,
            color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
            roofType: 'HOUSE', isPark: false, label: ''
          })
          buildings.push({
            x: bx + 8, y: by + hH + 26, w: bw * 0.56, h: hH, height: 0.58, seed: (seed + 5) & 255,
            color: p2.c, trim: p2.t, wall: p2.w, wallDark: p2.wd, win: p2.win,
            roofType: 'HOUSE', isPark: false, label: ''
          })
          addParkingLot(bx + bw * 0.56 + 18, by + hH + 26, bw * 0.44 - 24, hH + 14, false, '')
          addProp('TREE', bx + 22, by + bh - 18)
        } else if (variant === 1) {
          // 3 staggered suburban cottages with green pocket lawn
          const cw = Math.floor((bw - 36) * 0.5)
          const ch = Math.floor((bh - 36) * 0.5)
          buildings.push({
            x: bx + 6, y: by + 6, w: cw, h: ch, height: 0.54, seed: seed,
            color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
            roofType: 'HOUSE', isPark: false, label: ''
          })
          buildings.push({
            x: bx + bw - cw - 6, y: by + 12, w: cw, h: ch - 6, height: 0.58, seed: (seed + 9) & 255,
            color: p2.c, trim: p2.t, wall: p2.w, wallDark: p2.wd, win: p2.win,
            roofType: 'HOUSE', isPark: false, label: ''
          })
          buildings.push({
            x: bx + 18, y: by + bh - ch - 6, w: bw - 36, h: ch - 4, height: 0.55, seed: (seed + 15) & 255,
            color: p3.c, trim: p3.t, wall: p3.w, wallDark: p3.wd, win: p3.win,
            roofType: 'HOUSE', isPark: false, label: ''
          })
          addProp('PALM', bx + bw * 0.5, by + bh * 0.48)
        } else {
          // Twin suburban homes with wide central green walkway & shade trees
          const hH = Math.min(76, Math.floor((bh - 52) * 0.5))
          buildings.push({
            x: bx + 8, y: by + 6, w: bw - 16, h: hH, height: 0.56, seed: seed,
            color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
            roofType: 'HOUSE', isPark: false, label: ''
          })
          buildings.push({
            x: bx + 12, y: by + bh - hH - 6, w: bw - 24, h: hH, height: 0.56, seed: (seed + 11) & 255,
            color: p2.c, trim: p2.t, wall: p2.w, wallDark: p2.wd, win: p2.win,
            roofType: 'HOUSE', isPark: false, label: ''
          })
          addProp('TREE', bx + 20, by + bh * 0.5)
          addProp('PALM', bx + bw - 20, by + bh * 0.5)
        }
      } else if (district === 'INDUSTRIAL DOCKS') {
        const p = dockColors[(gx * 7 + gy * 11) % dockColors.length]
        if (variant === 0 || variant === 2) {
          // Warehouse + Open Cargo / Truck Parking Bay
          const whH = Math.floor(bh * 0.58)
          buildings.push({
            x: bx, y: by, w: bw, h: whH, height: 0.82, seed: seed,
            color: p.c, trim: p.t, wall: p.w, wallDark: p.wd, win: p.win,
            roofType: 'WAREHOUSE', isPark: false, label: ''
          })
          addParkingLot(bx + 6, by + whH + 14, bw - 12, bh - whH - 18, true, 'PICKUP')
        } else if (variant === 1) {
          // Open Cargo Container Yard (split stacks with drive-through lane!)
          const stackW = Math.floor((bw - 42) * 0.5)
          buildings.push({
            x: bx, y: by + 4, w: stackW, h: bh - 8, height: 0.5, seed: seed,
            color: p.c, trim: p.t, wall: p.w, wallDark: p.wd, win: p.win,
            roofType: 'CONTAINERS', isPark: false, label: ''
          })
          buildings.push({
            x: bx + bw - stackW, y: by + 4, w: stackW, h: bh - 8, height: 0.5, seed: (seed + 7) & 255,
            color: p.c, trim: p.t, wall: p.w, wallDark: p.wd, win: p.win,
            roofType: 'CONTAINERS', isPark: false, label: ''
          })
        } else {
          // Large Freight Depot
          buildings.push({
            x: bx + 4, y: by + 4, w: bw - 8, h: bh - 8, height: 0.84, seed: seed,
            color: p.c, trim: p.t, wall: p.w, wallDark: p.wd, win: p.win,
            roofType: 'WAREHOUSE', isPark: false, label: 'CARGO'
          })
        }
      } else if (district === 'MIDTOWN') {
        // Midtown: Shops, Retro Diners, Open Courtyards & Customer Parking Bays (non-repetitive!)
        const p1 = midtownColors[(gx * 5 + gy * 9) % midtownColors.length]
        const p2 = midtownColors[(gx * 9 + gy * 3 + 1) % midtownColors.length]

        if (variant === 0) {
          // Retro Neon Diner + Corner Parking Lot!
          buildings.push({
            x: bx, y: by, w: bw, h: Math.floor(bh * 0.52), height: 0.72, seed: seed,
            color: '#6B2838', trim: '#F43F5E', wall: '#8F364B', wallDark: '#521D2A', win: '#FEF08A',
            roofType: 'DINER', isPark: false, label: 'DINER'
          })
          addParkingLot(bx + 8, by + Math.floor(bh * 0.52) + 14, bw - 16, bh - Math.floor(bh * 0.52) - 18, true, '')
        } else if (variant === 1) {
          // Tiled Midtown Courtyard Plaza flanked by two shopfronts
          buildings.push({
            x: bx, y: by, w: bw, h: bh, height: 0, seed: seed,
            color: '#4B5563', trim: '#64748B', wall: '#4B5563', wallDark: '#334155', win: '#94A3B8',
            roofType: 'PLAZA', isPlaza: true, isPark: false, label: ''
          })
          const shopW = Math.floor((bw - 52) * 0.5)
          buildings.push({
            x: bx, y: by, w: shopW, h: bh, height: 0.88, seed: seed,
            color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
            roofType: 'SHOP_BLOCK', isPark: false, label: ''
          })
          buildings.push({
            x: bx + bw - shopW, y: by + 16, w: shopW, h: bh - 32, height: 0.82, seed: (seed + 13) & 255,
            color: p2.c, trim: p2.t, wall: p2.w, wallDark: p2.wd, win: p2.win,
            roofType: 'SHOP_BLOCK', isPark: false, label: ''
          })
          addProp('TREE', bx + bw * 0.5, by + 26)
          addProp('TREE', bx + bw * 0.5, by + bh - 26)
        } else if (variant === 2) {
          // L-shaped retail block + open corner parking bay
          const wingH = Math.floor(bh * 0.5)
          const wingW = Math.floor(bw * 0.5)
          buildings.push({
            x: bx, y: by, w: bw, h: wingH, height: 0.92, seed: seed,
            color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
            roofType: 'OFFICE', isPark: false, label: ''
          })
          buildings.push({
            x: bx, y: by + wingH + 10, w: wingW, h: bh - wingH - 10, height: 0.82, seed: (seed + 3) & 255,
            color: p2.c, trim: p2.t, wall: p2.w, wallDark: p2.wd, win: p2.win,
            roofType: 'SHOP_BLOCK', isPark: false, label: ''
          })
          addParkingLot(bx + wingW + 12, by + wingH + 12, bw - wingW - 14, bh - wingH - 14, false, '')
        } else {
          // Mixed Midtown Commercial Block
          buildings.push({
            x: bx + 6, y: by + 6, w: bw - 12, h: bh - 12, height: 0.94, seed: seed,
            color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
            roofType: 'OFFICE', isPark: false, label: ''
          })
        }
      } else {
        // DOWNTOWN: Tall varied skyscraper blocks, helipad towers, twin towers & corner plazas!
        const p1 = downtownColors[(gx * 11 + gy * 17) % downtownColors.length]
        const p2 = downtownColors[(gx * 7 + gy * 13 + 1) % downtownColors.length]
        const isHelipad = (gx === 4 && gy === 2) || (gx === 2 && gy === 4)

        if (isHelipad) {
          buildings.push({
            x: bx, y: by, w: bw, h: bh, height: 1.52, seed: seed,
            color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
            roofType: 'HELIPAD', isPark: false, label: ''
          })
        } else if (variant === 0) {
          // Twin high-rise towers with walkable sunlit plaza breezeway
          buildings.push({
            x: bx, y: by, w: bw, h: bh, height: 0, seed: seed,
            color: '#475569', trim: '#64748B', wall: '#475569', wallDark: '#334155', win: '#94A3B8',
            roofType: 'PLAZA', isPlaza: true, isPark: false, label: ''
          })
          const tW = Math.floor((bw - 40) * 0.5)
          buildings.push({
            x: bx, y: by, w: tW, h: bh, height: 1.38, seed: seed,
            color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
            roofType: 'OFFICE', isPark: false, label: ''
          })
          buildings.push({
            x: bx + bw - tW, y: by + 12, w: tW, h: bh - 12, height: 1.24, seed: (seed + 5) & 255,
            color: p2.c, trim: p2.t, wall: p2.w, wallDark: p2.wd, win: p2.win,
            roofType: 'OFFICE', isPark: false, label: ''
          })
        } else if (variant === 1) {
          // Skyscraper + Downtown Executive Parking Bay
          const towerH = Math.floor(bh * 0.62)
          buildings.push({
            x: bx, y: by, w: bw, h: towerH, height: 1.32, seed: seed,
            color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
            roofType: 'OFFICE', isPark: false, label: ''
          })
          addParkingLot(bx + 8, by + towerH + 14, bw - 16, bh - towerH - 18, true, '')
        } else {
          // Grand Downtown Tower
          const towerHeight = 1.08 + ((gx * 3 + gy * 5) % 4) * 0.14
          buildings.push({
            x: bx, y: by, w: bw, h: bh, height: towerHeight, seed: seed,
            color: p1.c, trim: p1.t, wall: p1.w, wallDark: p1.wd, win: p1.win,
            roofType: 'OFFICE', isPark: false, label: ''
          })
        }
      }
    }
  }

  // Beachfront palm trees lining the sandy shores around the island (skip water channel mouths!)
  for (let pos = ISLAND_MIN + 90; pos <= ISLAND_MAX - 90; pos += 240) {
    if (pos < INLET_X1 - 30 || pos > INLET_X2 + 30) {
      addProp('PALM', pos, ISLAND_MIN - 34)
    }
    addProp('PALM', pos, ISLAND_MAX + 34)
    if (pos < CANAL_Y1 - 30 || pos > CANAL_Y2 + 30) {
      addProp('PALM', ISLAND_MIN - 34, pos)
      addProp('PALM', ISLAND_MAX + 34, pos)
    }
  }

  return {
    worldSize: WORLD_SIZE,
    cellSize: CELL_SIZE,
    roadW: ROAD_W,
    boulevardW: BOULEVARD_W,
    streetW: STREET_W,
    sidewalkW: SIDEWALK_W,
    ringMinIdx: RING_MIN_IDX,
    ringMaxIdx: RING_MAX_IDX,
    islandMin: ISLAND_MIN,
    islandMax: ISLAND_MAX,
    beachMargin: BEACH_MARGIN,
    roadMin: ROAD_MIN,
    roadMax: ROAD_MAX,
    buildings: buildings,
    parkingLots: parkingLots,
    roundabouts: roundabouts,
    piers: piers,
    waterChannels: waterChannels,
    bridges: bridges,
    fountains: fountains,
    secretPaths: secretPaths,
    pois: pois,
    props: props,
    precinct: precinct,
    hospital: hospital,
    shops: [shopDowntown, shopDocks],
    garages: [garageWest, garageEast],
    bank: bank
  }
}

export function getBridgeAt(map, x, y, pad) {
  const bridges = map.bridges || []
  const p = pad || 0
  for (let i = 0; i < bridges.length; i++) {
    const br = bridges[i]
    if (x >= br.x - p && x <= br.x + br.w + p && y >= br.y - p && y <= br.y + br.h + p) {
      return br
    }
  }
  return null
}

export function isPointInWaterChannel(map, x, y, r) {
  const chs = map.waterChannels || []
  const rad = r || 0
  for (let i = 0; i < chs.length; i++) {
    const ch = chs[i]
    if (x + rad > ch.x && x - rad < ch.x + ch.w && y + rad > ch.y && y - rad < ch.y + ch.h) {
      return ch
    }
  }
  return null
}

export function isOnLandOrPier(map, x, y, r) {
  // Check bridges FIRST: entities within a bridge deck (inside side railings) cross water channels smoothly!
  const bridges = map.bridges || []
  for (let i = 0; i < bridges.length; i++) {
    const br = bridges[i]
    const rw = br.railW || BRIDGE_RAIL_W
    if (br.orientation === 'NS') {
      if (x - r >= br.x + rw && x + r <= br.x + br.w - rw && y + r >= br.y && y - r <= br.y + br.h) {
        return true
      }
    } else {
      if (y - r >= br.y + rw && y + r <= br.y + br.h - rw && x + r >= br.x && x - r <= br.x + br.w) {
        return true
      }
    }
  }

  // Water channels cut cleanly through island land anywhere outside a bridge deck
  if (isPointInWaterChannel(map, x, y, r)) {
    return false
  }

  if (
    x - r >= map.islandMin &&
    x + r <= map.islandMax &&
    y - r >= map.islandMin &&
    y + r <= map.islandMax
  ) {
    return true
  }
  for (let i = 0; i < map.piers.length; i++) {
    const p = map.piers[i]
    if (x - r >= p.x && x + r <= p.x + p.w && y - r >= p.y && y + r <= p.y + p.h) {
      return true
    }
  }
  return false
}

// Fast 2D Line-of-Sight ray check against solid buildings (used for fair Police LOS!)
export function hasLineOfSight(map, x1, y1, x2, y2) {
  const dx = x2 - x1
  const dy = y2 - y1
  const dist = Math.sqrt(dx * dx + dy * dy)
  if (dist < 10) return true
  const steps = Math.max(2, Math.min(18, Math.ceil(dist / 24)))
  const blds = map.buildings
  for (let s = 1; s < steps; s++) {
    const t = s / steps
    const sx = x1 + dx * t
    const sy = y1 + dy * t
    for (let i = 0; i < blds.length; i++) {
      const b = blds[i]
      if (isNonSolidGround(b)) continue
      if (sx > b.x && sx < b.x + b.w && sy > b.y && sy < b.y + b.h) {
        return false
      }
    }
  }
  return true
}

export function collidesWorldSolid(map, x, y, r, skipTrees) {
  if (!isOnLandOrPier(map, x, y, r)) return true

  for (let i = 0; i < map.roundabouts.length; i++) {
    const rb = map.roundabouts[i]
    const dx = x - rb.x
    const dy = y - rb.y
    const minDist = rb.islandR + r
    if (dx * dx + dy * dy < minDist * minDist) return true
  }

  // Strict solid collision for all Park Fountains (NEVER skipped for player, NPCs, or vehicles!)
  const fountains = map.fountains || []
  for (let i = 0; i < fountains.length; i++) {
    const f = fountains[i]
    const dx = x - f.x
    const dy = y - f.y
    const minDist = f.radius + r
    if (dx * dx + dy * dy < minDist * minDist) return true
  }

  for (let i = 0; i < map.buildings.length; i++) {
    const b = map.buildings[i]
    if (isNonSolidGround(b)) continue
    if (x + r > b.x && x - r < b.x + b.w && y + r > b.y && y - r < b.y + b.h) {
      return true
    }
  }

  if (!skipTrees && map.props) {
    const props = map.props
    for (let i = 0; i < props.length; i++) {
      const pr = props[i]
      if (pr.broken || !pr.solidForFoot) continue
      const dx = x - pr.x
      const dy = y - pr.y
      const minD = pr.radius + r
      if (dx * dx + dy * dy < minD * minD) return true
    }
  }
  return false
}

// Strict anti-stuck collision push-out: resolves overlaps with bridge railings, water channel banks,
// solid park fountains, buildings, roundabouts, solid trees, and coastline!
export function resolveWorldCollision(map, x, y, r, skipTrees) {
  let rx = x
  let ry = y
  let hit = false
  let hitNx = 0
  let hitNy = 0

  let inPier = false
  for (let i = 0; i < map.piers.length; i++) {
    const p = map.piers[i]
    if (rx >= p.x && rx <= p.x + p.w && ry >= p.y - 6 && ry <= p.y + p.h) {
      inPier = true
      if (rx - r < p.x) { rx = p.x + r; hit = true; hitNx = 1 }
      if (rx + r > p.x + p.w) { rx = p.x + p.w - r; hit = true; hitNx = -1 }
      if (ry + r > p.y + p.h) { ry = p.y + p.h - r; hit = true; hitNy = -1 }
      break
    }
  }
  if (!inPier) {
    if (rx - r < map.islandMin) { rx = map.islandMin + r; hit = true; hitNx = 1 }
    else if (rx + r > map.islandMax) { rx = map.islandMax - r; hit = true; hitNx = -1 }
    if (ry - r < map.islandMin) { ry = map.islandMin + r; hit = true; hitNy = 1 }
    else if (ry + r > map.islandMax) { ry = map.islandMax - r; hit = true; hitNy = -1 }
  }

  // Bridge side railings & Water Channel seawall barriers (with seamless longitudinal approach overlap!)
  let onBridge = null
  const bridges = map.bridges || []
  for (let i = 0; i < bridges.length; i++) {
    const br = bridges[i]
    if (br.orientation === 'NS') {
      if (rx >= br.x - 2 && rx <= br.x + br.w + 2 && ry + r >= br.y && ry - r <= br.y + br.h) {
        onBridge = br
        break
      }
    } else {
      if (ry >= br.y - 2 && ry <= br.y + br.h + 2 && rx + r >= br.x && rx - r <= br.x + br.w) {
        onBridge = br
        break
      }
    }
  }

  if (onBridge) {
    const rw = onBridge.railW || BRIDGE_RAIL_W
    if (onBridge.orientation === 'NS') {
      const minBx = onBridge.x + rw + r
      const maxBx = onBridge.x + onBridge.w - rw - r
      if (rx < minBx) { rx = minBx; hit = true; hitNx = 1; hitNy = 0 }
      else if (rx > maxBx) { rx = maxBx; hit = true; hitNx = -1; hitNy = 0 }
    } else {
      const minBy = onBridge.y + rw + r
      const maxBy = onBridge.y + onBridge.h - rw - r
      if (ry < minBy) { ry = minBy; hit = true; hitNx = 0; hitNy = 1 }
      else if (ry > maxBy) { ry = maxBy; hit = true; hitNx = 0; hitNy = -1 }
    }
  } else {
    const chs = map.waterChannels || []
    for (let i = 0; i < chs.length; i++) {
      const ch = chs[i]
      if (rx + r <= ch.x || rx - r >= ch.x + ch.w || ry + r <= ch.y || ry - r >= ch.y + ch.h) continue
      if (ch.orientation === 'EW') {
        const midY = ch.y + ch.h * 0.5
        if (ry < midY) { ry = ch.y - r; hit = true; hitNx = 0; hitNy = -1 }
        else { ry = ch.y + ch.h + r; hit = true; hitNx = 0; hitNy = 1 }
      } else {
        const midX = ch.x + ch.w * 0.5
        if (rx < midX) { rx = ch.x - r; hit = true; hitNx = -1; hitNy = 0 }
        else { rx = ch.x + ch.w + r; hit = true; hitNx = 1; hitNy = 0 }
      }
    }
  }

  for (let i = 0; i < map.roundabouts.length; i++) {
    const rb = map.roundabouts[i]
    const dx = rx - rb.x
    const dy = ry - rb.y
    const minDist = rb.islandR + r
    const d2 = dx * dx + dy * dy
    if (d2 < minDist * minDist) {
      const d = Math.sqrt(d2) || 0.001
      const nx = dx / d
      const ny = dy / d
      rx = rb.x + nx * minDist
      ry = rb.y + ny * minDist
      hit = true
      hitNx = nx
      hitNy = ny
    }
  }

  // Strict solid collision push-out for Park Fountains (blocks player, NPCs & vehicles!)
  const fountains = map.fountains || []
  for (let i = 0; i < fountains.length; i++) {
    const f = fountains[i]
    const dx = rx - f.x
    const dy = ry - f.y
    const minDist = f.radius + r
    const d2 = dx * dx + dy * dy
    if (d2 < minDist * minDist) {
      const d = Math.sqrt(d2) || 0.001
      const nx = dx / d
      const ny = dy / d
      rx = f.x + nx * minDist
      ry = f.y + ny * minDist
      hit = true
      hitNx = nx
      hitNy = ny
    }
  }

  if (!skipTrees && map.props) {
    const props = map.props
    for (let i = 0; i < props.length; i++) {
      const pr = props[i]
      if (pr.broken || !pr.solidForFoot) continue
      const dx = rx - pr.x
      const dy = ry - pr.y
      const minD = pr.radius + r
      const d2 = dx * dx + dy * dy
      if (d2 < minD * minD) {
        const d = Math.sqrt(d2) || 0.001
        const nx = dx / d
        const ny = dy / d
        rx = pr.x + nx * minD
        ry = pr.y + ny * minD
        hit = true
        hitNx = nx
        hitNy = ny
      }
    }
  }

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < map.buildings.length; i++) {
      const b = map.buildings[i]
      if (isNonSolidGround(b)) continue
      const bx2 = b.x + b.w
      const by2 = b.y + b.h
      if (rx + r <= b.x || rx - r >= bx2 || ry + r <= b.y || ry - r >= by2) continue

      const cx = rx < b.x ? b.x : rx > bx2 ? bx2 : rx
      const cy = ry < b.y ? b.y : ry > by2 ? by2 : ry
      const dx = rx - cx
      const dy = ry - cy
      const d2 = dx * dx + dy * dy

      if (d2 > 0.0001) {
        const d = Math.sqrt(d2)
        if (d < r) {
          const push = r - d
          const nx = dx / d
          const ny = dy / d
          rx += nx * push
          ry += ny * push
          hit = true
          hitNx = nx
          hitNy = ny
        }
      } else {
        const leftPen = rx - b.x
        const rightPen = bx2 - rx
        const topPen = ry - b.y
        const bottomPen = by2 - ry
        const minPen = Math.min(leftPen, rightPen, topPen, bottomPen)
        if (minPen === leftPen) { rx = b.x - r - 1; hitNx = -1; hitNy = 0 }
        else if (minPen === rightPen) { rx = bx2 + r + 1; hitNx = 1; hitNy = 0 }
        else if (minPen === topPen) { ry = b.y - r - 1; hitNx = 0; hitNy = -1 }
        else { ry = by2 + r + 1; hitNx = 0; hitNy = 1 }
        hit = true
      }
    }
  }

  return { x: rx, y: ry, hit: hit, nx: hitNx, ny: hitNy }
}

export function nearestRoadPoint(map, x, y) {
  const gx = Math.max(map.ringMinIdx, Math.min(map.ringMaxIdx, Math.round((x - STREET_W * 0.5) / CELL_SIZE)))
  const gy = Math.max(map.ringMinIdx, Math.min(map.ringMaxIdx, Math.round((y - STREET_W * 0.5) / CELL_SIZE)))
  const roadX = getRoadCenterAt(gx)
  const roadY = getRoadCenterAt(gy)
  const dx = Math.abs(x - roadX)
  const dy = Math.abs(y - roadY)
  if (dx < dy) {
    return {
      x: roadX,
      y: Math.max(map.roadMin + 34, Math.min(map.roadMax - 34, y)),
      gx: gx,
      gy: gy,
      vertical: true
    }
  }
  return {
    x: Math.max(map.roadMin + 34, Math.min(map.roadMax - 34, x)),
    y: roadY,
    gx: gx,
    gy: gy,
    vertical: false
  }
}

export function hasIntactTrafficLight(map, gx, gy, axis) {
  const props = map.props || []
  for (let i = 0; i < props.length; i++) {
    const pr = props[i]
    if (pr.kind === 'TRAFFIC_LIGHT' && pr.gx === gx && pr.gy === gy && pr.axis === axis && !pr.broken) {
      return true
    }
  }
  return false
}
