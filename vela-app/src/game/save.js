// Persistent Save System for Xiaomi Vela OS (@system.storage) with safe localStorage fallback
import storage from '@system.storage'

const SAVE_KEY = 'vela_vice_s5_profile_v2'

export function createDefaultProfile() {
  return {
    currentMissionIndex: 0,
    completedMissions: [],
    cash: 250,
    ownedWeapons: ['FISTS'],
    equippedWeapon: 'FISTS',
    armor: 25,
    ammo: {
      PISTOL: 36,
      SMG: 0,
      SHOTGUN: 0,
      RIFLE: 0
    },
    playerPosition: {
      x: 2400,
      y: 2350
    },
    savedAt: 0
  }
}

function safeParseProfile(raw) {
  if (!raw || typeof raw !== 'string') return null
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const def = createDefaultProfile()
    return {
      currentMissionIndex: typeof parsed.currentMissionIndex === 'number' ? parsed.currentMissionIndex : 0,
      completedMissions: Array.isArray(parsed.completedMissions) ? parsed.completedMissions : [],
      cash: typeof parsed.cash === 'number' ? Math.max(0, Math.floor(parsed.cash)) : def.cash,
      ownedWeapons: Array.isArray(parsed.ownedWeapons) && parsed.ownedWeapons.length > 0 ? parsed.ownedWeapons : ['FISTS'],
      equippedWeapon: typeof parsed.equippedWeapon === 'string' ? parsed.equippedWeapon : 'FISTS',
      armor: typeof parsed.armor === 'number' ? Math.max(0, Math.min(100, parsed.armor)) : def.armor,
      ammo: parsed.ammo && typeof parsed.ammo === 'object' ? Object.assign({}, def.ammo, parsed.ammo) : def.ammo,
      playerPosition:
        parsed.playerPosition && typeof parsed.playerPosition.x === 'number' && typeof parsed.playerPosition.y === 'number'
          ? { x: parsed.playerPosition.x, y: parsed.playerPosition.y }
          : def.playerPosition,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now()
    }
  } catch (e) {
    return null
  }
}

export function saveGameProfile(profile, onDone) {
  const payload = Object.assign({}, profile, { savedAt: Date.now() })
  const serialized = JSON.stringify(payload)

  if (storage && typeof storage.set === 'function') {
    try {
      storage.set({
        key: SAVE_KEY,
        value: serialized,
        success: function () {
          if (onDone) onDone(true)
        },
        fail: function () {
          tryLocalSet(serialized)
          if (onDone) onDone(false)
        }
      })
      return
    } catch (e) {
      // Fallback below
    }
  }

  const ok = tryLocalSet(serialized)
  if (onDone) onDone(ok)
}

export function loadGameProfile(onLoaded) {
  if (storage && typeof storage.get === 'function') {
    try {
      storage.get({
        key: SAVE_KEY,
        success: function (data) {
          const parsed = safeParseProfile(data)
          if (onLoaded) onLoaded(parsed)
        },
        fail: function () {
          const parsed = safeParseProfile(tryLocalGet())
          if (onLoaded) onLoaded(parsed)
        }
      })
      return
    } catch (e) {
      // Fallback below
    }
  }

  const parsed = safeParseProfile(tryLocalGet())
  if (onLoaded) onLoaded(parsed)
}

export function clearGameProfile(onDone) {
  if (storage && typeof storage.delete === 'function') {
    try {
      storage.delete({
        key: SAVE_KEY,
        success: function () {
          tryLocalDelete()
          if (onDone) onDone(true)
        },
        fail: function () {
          tryLocalDelete()
          if (onDone) onDone(false)
        }
      })
      return
    } catch (e) {
      // Fallback below
    }
  }

  tryLocalDelete()
  if (onDone) onDone(true)
}

function tryLocalSet(str) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SAVE_KEY, str)
      return true
    }
  } catch (e) {
    // ignore
  }
  return false
}

function tryLocalGet() {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(SAVE_KEY)
    }
  } catch (e) {
    // ignore
  }
  return null
}

function tryLocalDelete() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(SAVE_KEY)
    }
  } catch (e) {
    // ignore
  }
}
