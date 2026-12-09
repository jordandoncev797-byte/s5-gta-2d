// 4800x4800 Multi-District Island City Generator for Xiaomi Watch S5 (Vela OS)
// Features: Continuous Coastal Ring Road (zero dead-ends), 4 corner roundabouts,
// natural ocean/beach/seawall coastline, Downtown / Docks / Suburbs / Highway districts,
// and interactive POIs (Police Precinct, Hospital, 2 Weapon Shops, 2 Pay & Spray Garages).

export const WORLD_SIZE = 4800
export const CELL_SIZE = 320
export const GRID_COUNT = 15 // 15 * 320 = 4800
export const ROAD_W = 104
export const SIDEWALK_W = 24

// Island landmass bounds (surrounded by ocean, sandy beaches, seawalls & piers)
// Road grid indices 1..13 form a continuous closed loop of avenues and coastal ring road!
export const RING_MIN_IDX = 1
export const RING_MAX_IDX = 13
export const ISLAND_MIN = RING_MIN_IDX * CELL_SIZE - 42 // 278 (seawall / beach outer edge)
export const ISLAND_MAX = RING_MAX_IDX * CELL_SIZE + ROAD_W + 42 // 4306
export const BEACH_MARGIN = 68 // sandy shore band before deep ocean water

export const ROAD_MIN = RING_MIN_IDX * CELL_SIZE // 320
export const ROAD_MAX = RING_MAX_IDX * CELL_SIZE + ROAD_W // 4264

export function getDistrictName(x, y) {
  if (x < ISLAND_MIN || x > ISLAND_MAX || y < ISLAND_MIN || y > ISLAND_MAX) return 'OPEN OCEAN'
  if (
    x < ROAD_MIN + ROAD_W + 20 ||
    x > ROAD_MAX - ROAD_W - 20 ||
    y < ROAD_MIN + ROAD_W + 20 ||
    y > ROAD_MAX - ROAD_W - 20
  ) {
    return 'PERIMETER HWY'
  }
  if (y > 3150) return 'INDUSTRIAL DOCKS'
  if (x > 2950 && y <= 3150) return 'SUBURBS'
  return 'DOWNTOWN'
}

export function generateCityMap() {
  const buildings = []
  const roundabouts = []
  const piers = []
  const pois = []

  // 4 Corner Roundabouts on the Perimeter Highway Ring Road for smooth continuous U-turns & traffic loops
  const cornerCoords = [
    [RING_MIN_IDX, RING_MIN_IDX],
    [RING_MAX_IDX, RING_MIN_IDX],
    [RING_MIN_IDX, RING_MAX_IDX],
    [RING_MAX_IDX, RING_MAX_IDX],
    [7, 7] // Central Downtown Plaza Roundabout
  ]
  for (let i = 0; i < cornerCoords.length; i++) {
    const gx = cornerCoords[i][0]
    const gy = cornerCoords[i][1]
    roundabouts.push({
      x: gx * CELL_SIZE + ROAD_W * 0.5,
      y: gy * CELL_SIZE + ROAD_W * 0.5,
      outerR: ROAD_W * 0.72,
      islandR: 26
    })
  }

  // Southern Industrial Piers jutting naturally into the ocean
  const pierXs = [980, 1760, 2680, 3520]
  for (let i = 0; i < pierXs.length; i++) {
    piers.push({
      x: pierXs[i],
      y: ISLAND_MAX - 10,
      w: 110,
      h: 230
    })
  }

  // Interactive City POIs (Stations, Shops, Garages, Bank)
  const precinct = {
    id: 'POLICE_STATION',
    type: 'POLICE',
    label: 'POLICE HQ',
    shortLabel: 'PD',
    color: '#3B82F6',
    x: 5 * CELL_SIZE + ROAD_W + 96,
    y: 5 * CELL_SIZE + ROAD_W + 96,
    spawnX: 5 * CELL_SIZE + ROAD_W * 0.5,
    spawnY: 5 * CELL_SIZE + ROAD_W + 60,
    radius: 54
  }
  const hospital = {
    id: 'HOSPITAL',
    type: 'HOSPITAL',
    label: 'CITY HOSPITAL',
    shortLabel: 'H',
    color: '#EF4444',
    x: 8 * CELL_SIZE + ROAD_W + 96,
    y: 4 * CELL_SIZE + ROAD_W + 96,
    spawnX: 8 * CELL_SIZE + ROAD_W * 0.5,
    spawnY: 4 * CELL_SIZE + ROAD_W * 0.5,
    radius: 54
  }
  const shopDowntown = {
    id: 'SHOP_DOWNTOWN',
    type: 'SHOP',
    label: 'AMMU-SHOP CENTRAL',
    shortLabel: 'GUN',
    color: '#F59E0B',
    x: 6 * CELL_SIZE + ROAD_W + 44,
    y: 7 * CELL_SIZE + ROAD_W + 44,
    triggerX: 6 * CELL_SIZE + ROAD_W + 14,
    triggerY: 7 * CELL_SIZE + ROAD_W + 14,
    radius: 48
  }
  const shopDocks = {
    id: 'SHOP_DOCKS',
    type: 'SHOP',
    label: 'AMMU-SHOP DOCKS',
    shortLabel: 'GUN',
    color: '#F59E0B',
    x: 10 * CELL_SIZE + ROAD_W + 44,
    y: 10 * CELL_SIZE + ROAD_W + 44,
    triggerX: 10 * CELL_SIZE + ROAD_W + 14,
    triggerY: 10 * CELL_SIZE + ROAD_W + 14,
    radius: 48
  }
  const garageWest = {
    id: 'GARAGE_WEST',
    type: 'GARAGE',
    label: 'PAY & SPRAY WEST',
    shortLabel: 'FIX',
    color: '#10B981',
    x: 3 * CELL_SIZE + ROAD_W + 48,
    y: 8 * CELL_SIZE + ROAD_W + 48,
    triggerX: 3 * CELL_SIZE + ROAD_W * 0.5,
    triggerY: 8 * CELL_SIZE + ROAD_W + 30,
    radius: 56
  }
  const garageEast = {
    id: 'GARAGE_EAST',
    type: 'GARAGE',
    label: 'PAY & SPRAY EAST',
    shortLabel: 'FIX',
    color: '#10B981',
    x: 11 * CELL_SIZE + ROAD_W + 48,
    y: 6 * CELL_SIZE + ROAD_W + 48,
    triggerX: 11 * CELL_SIZE + ROAD_W * 0.5,
    triggerY: 6 * CELL_SIZE + ROAD_W + 30,
    radius: 56
  }
  const bank = {
    id: 'DOWNTOWN_BANK',
    type: 'LANDMARK',
    label: 'METRO BANK',
    shortLabel: '$',
    color: '#EAB308',
    x: 7 * CELL_SIZE + ROAD_W + 96,
    y: 6 * CELL_SIZE + ROAD_W + 96,
    triggerX: 7 * CELL_SIZE + ROAD_W * 0.5,
    triggerY: 6 * CELL_SIZE + ROAD_W * 0.5,
    radius: 52
  }

  pois.push(precinct, hospital, shopDowntown, shopDocks, garageWest, garageEast, bank)

  // Generate City Blocks inside cells [RING_MIN_IDX .. RING_MAX_IDX - 1]
  // Note: Roads run along left edge (x = gx*CELL_SIZE .. +ROAD_W) and top edge (y = gy*CELL_SIZE .. +ROAD_W)
  // for gx = 1..13 and gy = 1..13, creating a 100% closed ring-road network with zero dead ends!
  const downtownColors = [
    { c: '#2E3644', t: '#49566B' },
    { c: '#26303E', t: '#3D4C63' },
    { c: '#363B47', t: '#535B6E' },
    { c: '#2C3845', t: '#475A70' }
  ]
  const dockColors = [
    { c: '#473A34', t: '#6E5A51' },
    { c: '#3B3D42', t: '#595C63' },
    { c: '#4D4133', t: '#73614C' }
  ]
  const suburbColors = [
    { c: '#5B4942', t: '#826A61' },
    { c: '#48524A', t: '#69786C' },
    { c: '#5C5242', t: '#80725C' }
  ]

  for (let gx = RING_MIN_IDX; gx < RING_MAX_IDX; gx++) {
    for (let gy = RING_MIN_IDX; gy < RING_MAX_IDX; gy++) {
      const bx = gx * CELL_SIZE + ROAD_W + SIDEWALK_W
      const by = gy * CELL_SIZE + ROAD_W + SIDEWALK_W
      const bw = CELL_SIZE - ROAD_W - SIDEWALK_W * 2 // 168
      const bh = CELL_SIZE - ROAD_W - SIDEWALK_W * 2 // 168

      // Special POI blocks
      if (gx === 5 && gy === 5) {
        buildings.push({
          x: bx, y: by, w: bw, h: bh,
          color: '#1E2D45', trim: '#3B82F6', roofType: 'POLICE', isPark: false, label: 'VPD HQ'
        })
        continue
      }
      if (gx === 8 && gy === 4) {
        buildings.push({
          x: bx, y: by, w: bw, h: bh,
          color: '#E2E8F0', trim: '#EF4444', roofType: 'HOSPITAL', isPark: false, label: 'HOSPITAL'
        })
        continue
      }
      if ((gx === 6 && gy === 7) || (gx === 10 && gy === 10)) {
        // Leave glowing front yard open for weapon shop entrance
        buildings.push({
          x: bx + 30, y: by + 30, w: bw - 30, h: bh - 30,
          color: '#3B2F23', trim: '#F59E0B', roofType: 'SHOP', isPark: false, label: 'AMMU'
        })
        continue
      }
      if ((gx === 3 && gy === 8) || (gx === 11 && gy === 6)) {
        // Garage bay open on west side so player can drive directly into Pay & Spray
        buildings.push({
          x: bx + 48, y: by + 10, w: bw - 48, h: bh - 20,
          color: '#1F3A32', trim: '#10B981', roofType: 'GARAGE', isPark: false, label: 'SPRAY'
        })
        continue
      }
      if (gx === 7 && gy === 6) {
        buildings.push({
          x: bx, y: by, w: bw, h: bh,
          color: '#333842', trim: '#EAB308', roofType: 'BANK', isPark: false, label: 'BANK'
        })
        continue
      }

      // Central Park & Waterfront Green Squares
      if ((gx === 6 && gy === 5) || (gx === 7 && gy === 5) || (gx === 9 && gy === 3) || (gx === 2 && gy === 4)) {
        buildings.push({
          x: bx, y: by, w: bw, h: bh,
          color: '#254D37', trim: '#387051', roofType: 'PARK', isPark: true, label: ''
        })
        continue
      }

      const cx = bx + bw * 0.5
      const cy = by + bh * 0.5
      const district = getDistrictName(cx, cy)

      if (district === 'SUBURBS') {
        // Suburbs: split block into 2 cozy houses + narrow walkable/drivable alley between them!
        const p1 = suburbColors[(gx * 5 + gy * 3) % suburbColors.length]
        const p2 = suburbColors[(gx * 3 + gy * 7 + 1) % suburbColors.length]
        buildings.push({
          x: bx + 4, y: by + 4, w: bw - 8, h: 58,
          color: p1.c, trim: p1.t, roofType: 'HOUSE', isPark: false, label: ''
        })
        buildings.push({
          x: bx + 4, y: by + bh - 62, w: bw - 8, h: 58,
          color: p2.c, trim: p2.t, roofType: 'HOUSE', isPark: false, label: ''
        })
      } else if (district === 'INDUSTRIAL DOCKS') {
        // Warehouses & colorful shipping container yards
        const p = dockColors[(gx * 7 + gy * 11) % dockColors.length]
        const isContainers = (gx + gy) % 3 === 0
        buildings.push({
          x: bx, y: by, w: bw, h: bh,
          color: p.c, trim: p.t, roofType: isContainers ? 'CONTAINERS' : 'WAREHOUSE', isPark: false, label: ''
        })
      } else {
        // Downtown high-rises & helipads
        const p = downtownColors[(gx * 11 + gy * 17) % downtownColors.length]
        const isHelipad = (gx === 4 && gy === 4) || (gx === 6 && gy === 8)
        buildings.push({
          x: bx, y: by, w: bw, h: bh,
          color: p.c, trim: p.t, roofType: isHelipad ? 'HELIPAD' : 'OFFICE', isPark: false, label: ''
        })
      }
    }
  }

  return {
    worldSize: WORLD_SIZE,
    cellSize: CELL_SIZE,
    roadW: ROAD_W,
    sidewalkW: SIDEWALK_W,
    ringMinIdx: RING_MIN_IDX,
    ringMaxIdx: RING_MAX_IDX,
    islandMin: ISLAND_MIN,
    islandMax: ISLAND_MAX,
    beachMargin: BEACH_MARGIN,
    roadMin: ROAD_MIN,
    roadMax: ROAD_MAX,
    buildings: buildings,
    roundabouts: roundabouts,
    piers: piers,
    pois: pois,
    precinct: precinct,
    hospital: hospital,
    shops: [shopDowntown, shopDocks],
    garages: [garageWest, garageEast],
    bank: bank
  }
}

export function isOnLandOrPier(map, x, y, r) {
  // Check main island bounds (seawall edge)
  if (
    x - r >= map.islandMin &&
    x + r <= map.islandMax &&
    y - r >= map.islandMin &&
    y + r <= map.islandMax
  ) {
    return true
  }
  // Check southern piers
  for (let i = 0; i < map.piers.length; i++) {
    const p = map.piers[i]
    if (x - r >= p.x && x + r <= p.x + p.w && y - r >= p.y && y + r <= p.y + p.h) {
      return true
    }
  }
  return false
}

export function collidesWorldSolid(map, x, y, r) {
  // Ocean / seawall natural border
  if (!isOnLandOrPier(map, x, y, r)) return true

  // Roundabout central monument islands
  for (let i = 0; i < map.roundabouts.length; i++) {
    const rb = map.roundabouts[i]
    const dx = x - rb.x
    const dy = y - rb.y
    const minDist = rb.islandR + r
    if (dx * dx + dy * dy < minDist * minDist) return true
  }

  // Solid buildings (skip walkable parks)
  for (let i = 0; i < map.buildings.length; i++) {
    const b = map.buildings[i]
    if (b.isPark) continue
    if (x + r > b.x && x - r < b.x + b.w && y + r > b.y && y - r < b.y + b.h) {
      return true
    }
  }
  return false
}
