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
  { id: 'BAT', type: 'WEAPON', name: 'Baseball Bat', price: 150, desc: 'Heavy melee knockback' },
  { id: 'PISTOL', type: 'WEAPON', name: '9mm Pistol', price: 400, desc: '48 rds · Balanced sidearm' },
  { id: 'SMG', type: 'WEAPON', name: 'Uzi SMG', price: 900, desc: '90 rds · Rapid drive-by' },
  { id: 'SHOTGUN', type: 'WEAPON', name: 'Pump Shotgun', price: 1400, desc: '24 rds · 5-pellet blast' },
  { id: 'RIFLE', type: 'WEAPON', name: 'Assault Rifle', price: 2500, desc: '90 rds · Heavy long range' },
  { id: 'ARMOR', type: 'ARMOR', name: 'Body Armor', price: 500, desc: 'Refills Armor to 100%' },
  { id: 'AMMO', type: 'AMMO', name: 'Ammo Refill', price: 200, desc: 'Restocks all owned guns' }
]

// 5 Distinct Vehicle Classes (+ SWAT variant of Police class)
export const VEHICLE_CLASSES = {
  SEDAN: {
    kind: 'SEDAN',
    name: 'COMPACT SEDAN',
    w: 38,
    h: 20,
    maxSpeed: 235,
    accel: 260,
    turnRate: 6.4,
    drift: 0.1,
    hp: 105,
    ramPower: 1.0,
    isPolice: false,
    colors: ['#C4523E', '#3F7EA6', '#567D63', '#8B6284', '#CBD5E1', '#B89B4D']
  },
  TAXI: {
    kind: 'TAXI',
    name: 'YELLOW TAXI',
    w: 38,
    h: 20,
    maxSpeed: 250,
    accel: 295,
    turnRate: 7.8,
    drift: 0.14,
    hp: 110,
    ramPower: 1.0,
    isPolice: false,
    colors: ['#EAB308']
  },
  SUPERCAR: {
    kind: 'SUPERCAR',
    name: 'SPORTS SUPERCAR',
    w: 42,
    h: 20,
    maxSpeed: 345,
    accel: 420,
    turnRate: 8.6,
    drift: 0.34,
    hp: 95,
    ramPower: 0.9,
    isPolice: false,
    colors: ['#DC2626', '#F97316', '#0EA5E9', '#F8FAFC', '#FACC15']
  },
  ARMORED: {
    kind: 'ARMORED',
    name: 'ARMORED VAN',
    w: 46,
    h: 24,
    maxSpeed: 195,
    accel: 190,
    turnRate: 4.9,
    drift: 0.06,
    hp: 260,
    ramPower: 2.3,
    isPolice: false,
    colors: ['#475569', '#64748B', '#3F4F48']
  },
  POLICE: {
    kind: 'POLICE',
    name: 'POLICE CRUISER',
    w: 40,
    h: 21,
    maxSpeed: 272, // Fair speed: Supercar (345) can genuinely outrun it!
    accel: 310,
    turnRate: 5.8,
    drift: 0.16,
    hp: 135,
    ramPower: 1.25,
    isPolice: true,
    colors: ['#1E293B']
  },
  SWAT: {
    kind: 'SWAT',
    name: 'SWAT INTERCEPTOR',
    w: 43,
    h: 22,
    maxSpeed: 306, // Fast, still outmaneuverable by sharp Supercar cornering
    accel: 345,
    turnRate: 5.4,
    drift: 0.18,
    hp: 190,
    ramPower: 1.65,
    isPolice: true,
    colors: ['#0F172A']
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
    vehicles: createObjectPool(34, function () {
      return {
        active: false,
        id: 0,
        kind: 'SEDAN',
        name: 'COMPACT SEDAN',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        angle: 0,
        speed: 0,
        maxSpeed: 235,
        accel: 260,
        turnRate: 6.4,
        drift: 0.1,
        w: 38,
        h: 20,
        color: '#C4523E',
        hp: 105,
        maxHp: 105,
        ramPower: 1.0,
        isPolice: false,
        isRoadblock: false,
        isMissionTarget: false,
        missionTag: '',
        occupied: false,
        aiDir: 0,
        aiTimer: 0,
        sirenPhase: 0,
        fireTimer: 0,
        copSpawned: false
      }
    }),
    peds: createObjectPool(48, function () {
      return {
        active: false,
        id: 0,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        angle: 0,
        speed: 40,
        hp: 35,
        maxHp: 35,
        role: 'CIV', // 'CIV' | 'COP' | 'ENEMY' | 'BOSS' | 'ALLY'
        color: '#E2E8F0',
        hairColor: '#1E293B',
        aiTimer: 0,
        shootCooldown: 0,
        panicTimer: 0,
        walkPhase: 0,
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
    particles: createObjectPool(84, function () {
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
    pickups: createObjectPool(28, function () {
      return {
        active: false,
        x: 0,
        y: 0,
        kind: 'CASH', // 'CASH' | 'MEDKIT' | 'CRATE'
        value: 50,
        life: 30,
        missionTag: ''
      }
    })
  }
}
