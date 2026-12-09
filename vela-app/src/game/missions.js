// 15-Mission Progressive Story Campaign State Machine for Vela Vice (Watch S5)
// Watch-friendly concise 1-2 line briefings, varied objectives across all 4 districts,
// and lucrative mission-first payouts ($450 -> $6,000) so missions reward far more than random street drops.

import { BOULEVARD_W, CELL_SIZE, STREET_W, getRoadCenterAt } from './map.js'

function roadPt(gx, gy) {
  return {
    x: getRoadCenterAt(gx),
    y: getRoadCenterAt(gy)
  }
}

export const MISSIONS = [
  {
    id: 1,
    title: 'First Run',
    brief: 'Deliver the hot parcel from Midtown across Downtown before the timer runs out.',
    objectiveText: 'Reach Downtown drop-off',
    reward: 450,
    type: 'DELIVER',
    startPos: { x: 1790, y: 2036 },
    targetPos: roadPt(2, 2),
    timeLimit: 60
  },
  {
    id: 2,
    title: 'Hot Wheels',
    brief: 'Steal the red Sports Supercar in Midtown and deliver it to Industrial Docks.',
    objectiveText: 'Deliver Supercar to Docks',
    reward: 650,
    type: 'STEAL_DELIVER',
    vehicleKind: 'SUPERCAR',
    startPos: roadPt(5, 5),
    spawnPos: roadPt(6, 6),
    targetPos: roadPt(4, 9),
    timeLimit: 90
  },
  {
    id: 3,
    title: 'Street Debt',
    brief: 'Three rival enforcers owe cash. Brawl them down in Downtown.',
    objectiveText: 'Beat 3 rival enforcers',
    reward: 800,
    type: 'KILL_ENEMIES',
    startPos: roadPt(4, 3),
    enemyCount: 3,
    meleeEnemies: true,
    enemyPos: roadPt(3, 4),
    timeLimit: 0
  },
  {
    id: 4,
    title: 'Corner Diner',
    brief: 'Hit the rival front in Midtown and shake the 1-star police chase.',
    objectiveText: 'Hit front, then lose cops',
    reward: 950,
    type: 'HIT_ESCAPE',
    startPos: roadPt(4, 6),
    targetPos: roadPt(2, 5),
    wantedOnHit: 1,
    timeLimit: 0
  },
  {
    id: 5,
    title: 'Gunrunner',
    brief: 'Grab 3 weapon crates along the Boulevards and deliver to Ammu-Shop Midtown.',
    objectiveText: 'Collect 3 crates & visit Shop',
    reward: 1150,
    type: 'COLLECT_CRATES',
    startPos: roadPt(5, 6),
    crates: [roadPt(7, 5), roadPt(9, 6), roadPt(7, 8)],
    targetPos: { x: 4 * CELL_SIZE + BOULEVARD_W + 26, y: 5 * CELL_SIZE + STREET_W + 26 },
    timeLimit: 0
  },
  {
    id: 6,
    title: 'Getaway Driver',
    brief: 'Pick up the crew outside Metro Bank and escape a 2-star pursuit.',
    objectiveText: 'Pick up crew & lose 2★ cops',
    reward: 1350,
    type: 'HIT_ESCAPE',
    startPos: roadPt(4, 5),
    targetPos: roadPt(5, 4),
    wantedOnHit: 2,
    timeLimit: 0
  },
  {
    id: 7,
    title: 'Turf War',
    brief: 'Clear 5 armed gang members holding the quiet Suburbs yards.',
    objectiveText: 'Eliminate 5 gang members',
    reward: 1600,
    type: 'KILL_ENEMIES',
    startPos: roadPt(7, 4),
    enemyCount: 5,
    meleeEnemies: false,
    enemyPos: roadPt(9, 4),
    timeLimit: 0
  },
  {
    id: 8,
    title: 'Armored Intercept',
    brief: 'Hijack the moving Armored Van in traffic and stash it at Industrial Docks.',
    objectiveText: 'Hijack Armored Van to Docks',
    reward: 1850,
    type: 'STEAL_DELIVER',
    vehicleKind: 'ARMORED',
    startPos: roadPt(6, 6),
    spawnPos: roadPt(6, 7),
    targetPos: roadPt(3, 9),
    wantedOnHit: 2,
    timeLimit: 115
  },
  {
    id: 9,
    title: 'Pier Ambush',
    brief: 'Hold the southern Docks pier for 45 seconds against syndicate hitmen.',
    objectiveText: 'Survive Pier shootout (45s)',
    reward: 2150,
    type: 'SURVIVE_TIME',
    startPos: roadPt(5, 9),
    targetPos: { x: 1800, y: 4290 },
    surviveSeconds: 45,
    enemyCount: 4,
    timeLimit: 0
  },
  {
    id: 10,
    title: 'Midnight Sprint',
    brief: 'Blaze through 5 Perimeter Highway checkpoints in a Supercar.',
    objectiveText: 'Hit 5 highway checkpoints',
    reward: 2500,
    type: 'RACE_CHECKPOINTS',
    startPos: roadPt(1, 5),
    checkpoints: [roadPt(1, 2), roadPt(4, 1), roadPt(9, 1), roadPt(10, 4), roadPt(10, 9)],
    timeLimit: 100
  },
  {
    id: 11,
    title: 'Precinct Raid',
    brief: 'Extract your ally outside VPD HQ under 3-star heat and escape.',
    objectiveText: 'Rescue ally at VPD & lose 3★',
    reward: 2900,
    type: 'HIT_ESCAPE',
    startPos: roadPt(4, 3),
    targetPos: roadPt(3, 3),
    wantedOnHit: 3,
    timeLimit: 0
  },
  {
    id: 12,
    title: 'Demolition',
    brief: 'Locate and destroy 4 rival syndicate cars staged near the Docks.',
    objectiveText: 'Destroy 4 syndicate cars',
    reward: 3300,
    type: 'DESTROY_VEHICLES',
    startPos: roadPt(6, 8),
    vehicleSpots: [roadPt(3, 9), roadPt(5, 9), roadPt(7, 9), roadPt(9, 9)],
    timeLimit: 0
  },
  {
    id: 13,
    title: 'Double Cross',
    brief: 'Survive the Suburbs trap and eliminate the traitor syndicate boss.',
    objectiveText: 'Eliminate the traitor boss',
    reward: 3900,
    type: 'BOSS_FIGHT',
    startPos: roadPt(8, 3),
    enemyPos: roadPt(9, 2),
    enemyCount: 4,
    timeLimit: 0
  },
  {
    id: 14,
    title: 'Vault Heist',
    brief: 'Crack Metro Bank Downtown and outrun 4-star SWAT Interceptors.',
    objectiveText: 'Rob Metro Bank & lose 4★',
    reward: 4700,
    type: 'HIT_ESCAPE',
    startPos: roadPt(4, 5),
    targetPos: roadPt(5, 4),
    wantedOnHit: 4,
    timeLimit: 0
  },
  {
    id: 15,
    title: 'King of the City',
    brief: 'Survive 45 seconds at maximum 5-star heat to rule the entire island.',
    objectiveText: 'Survive 5★ Maximum Heat (45s)',
    reward: 6000,
    type: 'SURVIVE_TIME',
    startPos: roadPt(5, 5),
    targetPos: roadPt(5, 5),
    surviveSeconds: 45,
    wantedOnHit: 5,
    enemyCount: 3,
    timeLimit: 0
  }
]

export function getMissionByIndex(index) {
  if (index < 0 || index >= MISSIONS.length) return null
  return MISSIONS[index]
}
