// Lightweight Object Pooling, 5 Vehicle Classes, and 6-Weapon Arsenal for Xiaomi Watch S5 (Vela OS)

export const WEAPONS = {
  FISTS: {
    id: 'FISTS',
    name: 'Fists',
    shortName: 'FISTS',
    price: 0,
    damage: 18,
    range: 34,
    cooldown: 0.34,
    melee: true,
    knockback: 45,
    pellets: 1,
    spread: 0,
    bulletSpeed: 0,
    driveBy: false,
    ammoKey: null,
    ammoPack: 0,
    stats: 'Free · Melee Brawl'
  },
  BAT: {
    id: 'BAT',
    name: 'Baseball Bat',
    shortName: 'BAT',
    price: 150,
    damage: 36,
    range: 42,
    cooldown: 0.42,
    melee: true,
    knockback: 95,
    pellets: 1,
    spread: 0,
    bulletSpeed: 0,
    driveBy: false,
    ammoKey: null,
    ammoPack: 0,
    stats: 'High Knockback Melee'
  },
  PISTOL: {
    id: 'PISTOL',
    name: '9mm Pistol',
    shortName: '9MM',
    price: 400,
    damage: 28,
    range: 240,
    cooldown: 0.28,
    melee: false,
    knockback: 18,
    pellets: 1,
    spread: 0.04,
    bulletSpeed: 540,
    driveBy: true,
    ammoKey: 'PISTOL',
    ammoPack: 48,
    stats: 'Balanced · Drive-By'
  },
  SMG: {
    id: 'SMG',
    name: 'Uzi SMG',
    shortName: 'UZI',
    price: 900,
    damage: 20,
    range: 220,
    cooldown: 0.11,
    melee: false,
    knockback: 12,
    pellets: 1,
    spread: 0.11,
    bulletSpeed: 560,
    driveBy: true,
    ammoKey: 'SMG',
    ammoPack: 90,
    stats: 'Rapid Fire · Drive-By'
  },
  SHOTGUN: {
    id: 'SHOTGUN',
    name: 'Pump Shotgun',
    shortName: 'SHOTG',
    price: 1400,
    damage: 17,
    range: 165,
    cooldown: 0.62,
    melee: false,
    knockback: 65,
    pellets: 5,
    spread: 0.34,
    bulletSpeed: 500,
    driveBy: false,
    ammoKey: 'SHOTGUN',
    ammoPack: 24,
    stats: '5-Pellet Close Blast'
  },
  RIFLE: {
    id: 'RIFLE',
    name: 'Assault Rifle',
    shortName: 'RIFLE',
    price: 2500,
    damage: 34,
    range: 310,
    cooldown: 0.14,
    melee: false,
    knockback: 22,
    pellets: 1,
    spread: 0.05,
    bulletSpeed: 640,
    driveBy: false,
    ammoKey: 'RIFLE',
    ammoPack: 90,
    stats: 'High Dmg · Long Range'
  }
}

export const WEAPON_ORDER = ['FISTS', 'BAT', 'PISTOL', 'SMG', 'SHOTGUN', 'RIFLE']

export const SHOP_ITEMS = [
  { id: 'BAT', type: 'WEAPON', name: 'Baseball Bat', price: 150, desc: 'Heavy melee & car smasher' },
  { id: 'PISTOL', type: 'WEAPON', name: '9mm Pistol', price: 400, desc: '48 rds · Balanced sidearm' },
  { id: 'SMG', type: 'WEAPON', name: 'Uzi SMG', price: 900, desc: '90 rds · Rapid drive-by' },
  { id: 'SHOTGUN', type: 'WEAPON', name: 'Pump Shotgun', price: 1400, desc: '24 rds · 5-pellet blast' },
  { id: 'RIFLE', type: 'WEAPON', name: 'Assault Rifle', price: 2500, desc: '90 rds · Heavy long range' },
  { id: 'ARMOR', type: 'ARMOR', name: 'Body Armor', price: 420, desc: 'Refills Armor to 100%' },
  { id: 'AMMO', type: 'AMMO', name: 'Ammo Refill', price: 180, desc: 'Restocks all owned guns' }
]

// Wealth-scaled economy multiplier: forgiving when broke, steeper when wealthy, strictly capped
export function getEconomyMultiplier(cash) {
  const c = typeof cash === 'number' && cash > 0 ? cash : 0
  if (c < 250) return 0.72
  if (c < 700) return 0.9
  if (c < 1500) return 1.0
  if (c < 3500) return 1.0 + ((c - 1500) / 2000) * 0.45
  if (c < 7500) return 1.45 + ((c - 3500) / 4000) * 0.4
  return 1.85
}

export function getScaledShopPrice(item, cash) {
  if (!item) return 0
  const mult = getEconomyMultiplier(cash)
  const raw = Math.round((item.price * mult) / 10) * 10
  const minP = Math.max(40, Math.round((item.price * 0.65) / 10) * 10)
  const maxP = Math.round((item.price * 1.85) / 10) * 10
  return Math.max(minP, Math.min(maxP, raw))
}

export function getScaledShopItems(cash) {
  const out = []
  for (let i = 0; i < SHOP_ITEMS.length; i++) {
    const it = SHOP_ITEMS[i]
    out.push({
      id: it.id,
      type: it.type,
      name: it.name,
      basePrice: it.price,
      price: getScaledShopPrice(it, cash),
      desc: it.desc
    })
  }
  return out
}

export function getPayAndSprayCost(cash, wantedStars) {
  const base = wantedStars > 0 ? 180 : 90
  const mult = getEconomyMultiplier(cash)
  const scaled = Math.round((base * mult) / 10) * 10
  const cap = wantedStars > 0 ? 520 : 280
  return Math.min(cash, Math.max(30, Math.min(cap, scaled)))
}

export function getRespawnFee(cash, wasBusted) {
  const c = typeof cash === 'number' && cash > 0 ? cash : 0
  if (c <= 40) return Math.floor(c * 0.5)
  const base = wasBusted ? 110 : 85
  const pctFee = Math.round((c * (wasBusted ? 0.08 : 0.06)) / 10) * 10
  const scaled = Math.round((base * getEconomyMultiplier(c)) / 10) * 10
  const fee = Math.max(35, Math.min(450, Math.max(scaled, pctFee)))
  return Math.min(c, fee)
}

// 10 Distinct Vehicle Models across all urban, sport, utility & emergency classes (high durability)
export const VEHICLE_CLASSES = {
  COMPACT: {
    kind: 'COMPACT',
    name: 'CITY HATCHBACK',
    w: 32,
    h: 18,
    maxSpeed: 215,
    cruiseSpeed: 132,
    accel: 265,
    turnRate: 8.3,
    drift: 0.09,
    hp: 240,
    mass: 0.85,
    ramPower: 0.9,
    isPolice: false,
    colors: ['#38BDF8', '#A3E635', '#FB7185', '#F8FAFC', '#F472B6']
  },
  SEDAN: {
    kind: 'SEDAN',
    name: 'METRO SEDAN',
    w: 38,
    h: 20,
    maxSpeed: 240,
    cruiseSpeed: 142,
    accel: 270,
    turnRate: 6.8,
    drift: 0.11,
    hp: 300,
    mass: 1.0,
    ramPower: 1.05,
    isPolice: false,
    colors: ['#C4523E', '#3F7EA6', '#567D63', '#8B6284', '#CBD5E1', '#B89B4D']
  },
  TAXI: {
    kind: 'TAXI',
    name: 'YELLOW CAB',
    w: 38,
    h: 20,
    maxSpeed: 256,
    cruiseSpeed: 152,
    accel: 300,
    turnRate: 7.9,
    drift: 0.14,
    hp: 320,
    mass: 1.05,
    ramPower: 1.1,
    isPolice: false,
    colors: ['#EAB308']
  },
  MUSCLE: {
    kind: 'MUSCLE',
    name: 'V8 MUSCLE COUPE',
    w: 41,
    h: 21,
    maxSpeed: 298,
    cruiseSpeed: 162,
    accel: 365,
    turnRate: 7.4,
    drift: 0.27,
    hp: 350,
    mass: 1.2,
    ramPower: 1.25,
    isPolice: false,
    colors: ['#B91C1C', '#1D4ED8', '#D97706', '#18181B', '#047857']
  },
  SUPERCAR: {
    kind: 'SUPERCAR',
    name: 'APEX SUPERCAR',
    w: 43,
    h: 20,
    maxSpeed: 340,
    cruiseSpeed: 170,
    accel: 410,
    turnRate: 8.6,
    drift: 0.34,
    hp: 285,
    mass: 0.95,
    ramPower: 1.0,
    isPolice: false,
    colors: ['#DC2626', '#F97316', '#0EA5E9', '#F8FAFC', '#FACC15']
  },
  PICKUP: {
    kind: 'PICKUP',
    name: 'UTILITY PICKUP',
    w: 44,
    h: 22,
    maxSpeed: 226,
    cruiseSpeed: 138,
    accel: 235,
    turnRate: 5.9,
    drift: 0.1,
    hp: 440,
    mass: 1.55,
    ramPower: 1.65,
    isPolice: false,
    colors: ['#15803D', '#9A3412', '#334155', '#CA8A04', '#475569']
  },
  ARMORED: {
    kind: 'ARMORED',
    name: 'ARMORED VAN',
    w: 46,
    h: 24,
    maxSpeed: 202,
    cruiseSpeed: 128,
    accel: 195,
    turnRate: 5.0,
    drift: 0.06,
    hp: 680,
    mass: 2.3,
    ramPower: 2.4,
    isPolice: false,
    colors: ['#475569', '#64748B', '#3F4F48']
  },
  POLICE: {
    kind: 'POLICE',
    name: 'VPD CRUISER',
    w: 40,
    h: 21,
    maxSpeed: 278,
    cruiseSpeed: 155,
    accel: 315,
    turnRate: 6.1,
    drift: 0.16,
    hp: 380,
    mass: 1.25,
    ramPower: 1.35,
    isPolice: true,
    colors: ['#1E293B']
  },
  SWAT: {
    kind: 'SWAT',
    name: 'SWAT INTERCEPTOR',
    w: 45,
    h: 23,
    maxSpeed: 306,
    cruiseSpeed: 162,
    accel: 345,
    turnRate: 5.6,
    drift: 0.18,
    hp: 540,
    mass: 1.8,
    ramPower: 1.85,
    isPolice: true,
    isAmbulance: false,
    colors: ['#0F172A']
  },
  AMBULANCE: {
    kind: 'AMBULANCE',
    name: 'EMS AMBULANCE',
    w: 44,
    h: 22,
    maxSpeed: 210,
    cruiseSpeed: 126,
    accel: 240,
    turnRate: 6.6,
    drift: 0.09,
    hp: 420,
    mass: 1.5,
    ramPower: 1.5,
    isPolice: false,
    isAmbulance: true,
    colors: ['#F8FAFC']
  }
}

export function createObjectPool(size, factory) {
  const items = []
  for (let i = 0; i < size; i++) {
    const obj = factory()
    obj.active = false
    items.push(obj)
  }
  return {
    items: items,
    acquire: function () {
      for (let i = 0; i < items.length; i++) {
        if (!items[i].active) {
          items[i].active = true
          return items[i]
        }
      }
      return null
    },
    clear: function () {
      for (let i = 0; i < items.length; i++) {
        items[i].active = false
      }
    },
    countActive: function (predicate) {
      let c = 0
      for (let i = 0; i < items.length; i++) {
        if (items[i].active && (!predicate || predicate(items[i]))) c++
      }
      return c
    }
  }
}

export function createEntityPools() {
  return {
    vehicles: createObjectPool(42, function () {
      return {
        active: false,
        id: 0,
        kind: 'SEDAN',
        name: 'METRO SEDAN',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        angle: 0,
        speed: 0,
        maxSpeed: 240,
        cruiseSpeed: 142,
        accel: 270,
        turnRate: 6.8,
        drift: 0.11,
        w: 38,
        h: 20,
        color: '#C4523E',
        hp: 300,
        maxHp: 300,
        mass: 1.0,
        ramPower: 1.05,
        isPolice: false,
        isAmbulance: false,
        isRoadblock: false,
        isMissionTarget: false,
        missionTag: '',
        occupied: false,
        aiDir: 0,
        aiTimer: 0,
        stuckTimer: 0,
        waitTimer: 0,
        swerveDir: 0,
        swerveTimer: 0,
        searchAngle: 0,
        smokeTimer: 0,
        waitingAtLight: false,
        brakeLight: false,
        steerInput: 0,
        tiltFrame: 0,
        driftAmount: 0,
        crashCooldown: 0,
        sirenPhase: 0,
        fireTimer: 0,
        copSpawned: false,
        targetPedId: 0,
        medSpawned: false,
        departTimer: 0
      }
    }),
    peds: createObjectPool(58, function () {
      return {
        active: false,
        id: 0,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        angle: 0,
        speed: 38,
        moveSpeed: 0,
        hp: 35,
        maxHp: 35,
        role: 'CIV', // 'CIV' | 'GANG' | 'COP' | 'ENEMY' | 'BOSS' | 'PARAMEDIC'
        weaponId: '', // Active weapon (dropped if defeated)
        concealedWeapon: '', // Hidden BAT or PISTOL drawn when provoked!
        color: '#E2E8F0',
        hairColor: '#1E293B',
        aiTimer: 0,
        shootCooldown: 0,
        panicTimer: 0,
        panicFromX: 0,
        panicFromY: 0,
        dodgeTimer: 0, // Active quick sidestep/leap away from fast oncoming vehicles
        dodgeVx: 0,
        dodgeVy: 0,
        fightTargetId: 0,
        brawlCooldown: 0,
        walkPhase: 0,
        animState: 'IDLE', // 'IDLE' | 'WALK' | 'RUN' | 'PANIC' | 'MELEE' | 'SHOOT' | 'DOWN'
        meleeTimer: 0,
        recoilTimer: 0,
        downTimer: 0,
        downCause: '', // '' | 'KNOCKED_OUT' | 'FATAL'
        knockdownTimer: 0, // Temporary sprint-bump knockdown before getting up
        shoveCooldown: 0,
        reviveTimer: 0,
        reviveTargetId: 0,
        ambulanceId: 0,
        ambulanceCalled: false,
        meleeOnly: false,
        missionTag: ''
      }
    }),
    bullets: createObjectPool(72, function () {
      return {
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        fromPlayer: true,
        shooterId: 0,
        damage: 20,
        knockback: 15
      }
    }),
    explosions: createObjectPool(12, function () {
      return {
        active: false,
        x: 0,
        y: 0,
        radius: 10,
        maxRadius: 72,
        life: 0,
        maxLife: 0.45
      }
    }),
    particles: createObjectPool(96, function () {
      return {
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 3,
        color: '#FDE047',
        life: 0,
        maxLife: 0.4
      }
    }),
    pickups: createObjectPool(34, function () {
      return {
        active: false,
        x: 0,
        y: 0,
        kind: 'CASH', // 'CASH' | 'MEDKIT' | 'CRATE' | 'WEAPON'
        weaponId: '',
        ammoAmount: 0,
        value: 15,
        life: 32,
        missionTag: ''
      }
    })
  }
}
