// Persistent Save System for Xiaomi Vela OS (@system.storage) with safe localStorage fallback
// Every operation is wrapped in try/catch so missing storage APIs never crash startup.
import storage from '@system.storage'

const SAVE_KEY = 'vela_vice_s5_profile_v2'

export function createDefaultProfile() {
  return {
    currentMissionIndex: 0,
    completedMissions: [],
    cash: 250,
    boughtWeapons: ['FISTS'],
    ownedWeapons: ['FISTS'],
    equippedWeapon: 'FISTS',
    armor: 25,
    timeOfDay: 280, // Starts sunny mid-morning (~09:20) in 900s (15-min) cycle
    ammo: {
      PISTOL: 36,
      SMG: 0,
      SHOTGUN: 0,
      RIFLE: 0
    },
    playerPosition: {
      x: 1656,
      y: 2036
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
    const bought =
      Array.isArray(parsed.boughtWeapons) && parsed.boughtWeapons.length > 0
        ? parsed.boughtWeapons
        : (Array.isArray(parsed.ownedWeapons) && parsed.ownedWeapons.length > 0 ? parsed.ownedWeapons : ['FISTS'])
    const owned =
      Array.isArray(parsed.ownedWeapons) && parsed.ownedWeapons.length > 0 ? parsed.ownedWeapons : bought.slice()
    return {
      currentMissionIndex: typeof parsed.currentMissionIndex === 'number' ? parsed.currentMissionIndex : 0,
      completedMissions: Array.isArray(parsed.completedMissions) ? parsed.completedMissions : [],
      cash: typeof parsed.cash === 'number' ? Math.max(0, Math.floor(parsed.cash)) : def.cash,
      boughtWeapons: bought,
      ownedWeapons: owned,
      equippedWeapon: typeof parsed.equippedWeapon === 'string' ? parsed.equippedWeapon : 'FISTS',
      armor: typeof parsed.armor === 'number' ? Math.max(0, Math.min(100, parsed.armor)) : def.armor,
      timeOfDay: typeof parsed.timeOfDay === 'number' ? ((parsed.timeOfDay % 900) + 900) % 900 : def.timeOfDay,
      ammo: parsed.ammo && typeof parsed.ammo === 'object' ? Object.assign({}, def.ammo, parsed.ammo) : def.ammo,
      playerPosition:
        parsed.playerPosition &&
        typeof parsed.playerPosition.x === 'number' &&
        typeof parsed.playerPosition.y === 'number'
          ? { x: parsed.playerPosition.x, y: parsed.playerPosition.y }
          : def.playerPosition,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now()
    }
  } catch (err) {
    return null
  }
}

export function saveGameProfile(profile, onDone) {
  try {
    const payload = Object.assign({}, profile, { savedAt: Date.now() })
    const serialized = JSON.stringify(payload)

    if (storage && typeof storage.set === 'function') {
      try {
        storage.set({
          key: SAVE_KEY,
          value: serialized,
          success: function () {
            if (onDone) onDone(true, null)
          },
          fail: function (data, code) {
            tryLocalSet(serialized)
            if (onDone) onDone(false, 'storage.set fail: ' + String(code || data || ''))
          }
        })
        return
      } catch (err) {
        tryLocalSet(serialized)
        if (onDone) onDone(false, err && err.message ? err.message : String(err))
        return
      }
    }

    const ok = tryLocalSet(serialized)
    if (onDone) onDone(ok, null)
  } catch (err) {
    if (onDone) onDone(false, err && err.message ? err.message : String(err))
  }
}

export function loadSavedState(onLoaded, onError) {
  try {
    if (storage && typeof storage.get === 'function') {
      try {
        storage.get({
          key: SAVE_KEY,
          success: function (data) {
            try {
              const parsed = safeParseProfile(data)
              if (onLoaded) onLoaded(parsed)
            } catch (parseErr) {
              if (onError) onError(parseErr)
              if (onLoaded) onLoaded(null)
            }
          },
          fail: function () {
            const parsed = safeParseProfile(tryLocalGet())
            if (onLoaded) onLoaded(parsed)
          }
        })
        return
      } catch (err) {
        if (onError) onError(err)
        const parsed = safeParseProfile(tryLocalGet())
        if (onLoaded) onLoaded(parsed)
        return
      }
    }

    const parsed = safeParseProfile(tryLocalGet())
    if (onLoaded) onLoaded(parsed)
  } catch (err) {
    if (onError) onError(err)
    if (onLoaded) onLoaded(null)
  }
}

// Backwards-compatible alias
export function loadGameProfile(onLoaded, onError) {
  return loadSavedState(onLoaded, onError)
}

export function clearGameProfile(onDone) {
  try {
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
      } catch (err) {
        tryLocalDelete()
        if (onDone) onDone(false)
        return
      }
    }
    tryLocalDelete()
    if (onDone) onDone(true)
  } catch (err) {
    if (onDone) onDone(false)
  }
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
