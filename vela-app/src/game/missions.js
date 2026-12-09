// 15-Mission Progressive Story Campaign State Machine for Vela Vice (Watch S5)
// Watch-friendly concise 1-2 line briefings, varied objectives, and escalating cash rewards.

import { CELL_SIZE, ROAD_W } from './map.js'

function roadPt(gx, gy) {
  return {
    x: gx * CELL_SIZE + ROAD_W * 0.5,
    y: gy * CELL_SIZE + ROAD_W * 0.5
  }
}

export const MISSIONS = [
  {
    id: 1,
    title: 'First Run',
    brief: 'Deliver the hot parcel across Downtown before the timer runs out.',
    objectiveText: 'Reach Downtown drop-off',
    reward: 350,
    type: 'DELIVER',
    startPos: roadPt(6, 6),
    targetPos: roadPt(3, 3),
    timeLimit: 55
  },
  {
    id: 2,
    title: 'Hot Wheels',
    brief: 'Steal the red Sports Supercar nearby and deliver it to the Docks.',
    objectiveText: 'Deliver Supercar to Docks',
    reward: 500,
    type: 'STEAL_DELIVER',
    vehicleKind: 'SUPERCAR',
    startPos: roadPt(6, 7),
    spawnPos: roadPt(7, 8),
    targetPos: roadPt(5, 12),
    timeLimit: 85
  },
  {
    id: 3,
    title: 'Street Debt',
    brief: 'Three rival enforcers owe cash. Brawl them down in Downtown.',
    objectiveText: 'Beat 3 rival enforcers',
    reward: 600,
    type: 'KILL_ENEMIES',
    startPos: roadPt(6, 5),
    enemyCount: 3,
    meleeEnemies: true,
    enemyPos: roadPt(4, 6),
    timeLimit: 0
  },
  {
    id: 4,
    title: 'Corner Store',
    brief: 'Hit the rival front on 4th Ave and lose the 1-star police chase.',
    objectiveText: 'Hit front, then lose cops',
    reward: 700,
    type: 'HIT_ESCAPE',
    startPos: roadPt(5, 7),
    targetPos: roadPt(3, 5),
    wantedOnHit: 1,
    timeLimit: 0
  },
  {
    id: 5,
    title: 'Gunrunner',
    brief: 'Grab 3 weapon crates along the highway and deliver to Ammu-Shop.',
    objectiveText: 'Collect 3 crates & visit Shop',
    reward: 850,
    type: 'COLLECT_CRATES',
    startPos: roadPt(7, 7),
    crates: [roadPt(9, 7), roadPt(11, 8), roadPt(9, 10)],
    targetPos: { x: 6 * CELL_SIZE + ROAD_W + 14, y: 7 * CELL_SIZE + ROAD_W + 14 },
    timeLimit: 0
  },
  {
    id: 6,
    title: 'Getaway Driver',
    brief: 'Pick up the crew outside Metro Bank and escape a 2-star pursuit.',
    objectiveText: 'Pick up crew & lose 2★ cops',
    reward: 1000,
    type: 'HIT_ESCAPE',
    startPos: roadPt(6, 6),
    targetPos: roadPt(7, 6),
    wantedOnHit: 2,
    timeLimit: 0
  },
  {
    id: 7,
    title: 'Turf War',
    brief: 'Clear 5 armed gang members holding the Suburbs alleys.',
    objectiveText: 'Eliminate 5 gang members',
    reward: 1150,
    type: 'KILL_ENEMIES',
    startPos: roadPt(9, 5),
    enemyCount: 5,
    meleeEnemies: false,
    enemyPos: roadPt(11, 5),
    timeLimit: 0
  },
  {
    id: 8,
    title: 'Armored Intercept',
    brief: 'Hijack the moving Armored Van in traffic and stash it at the Docks.',
    objectiveText: 'Hijack Armored Van to Docks',
    reward: 1300,
    type: 'STEAL_DELIVER',
    vehicleKind: 'ARMORED',
    startPos: roadPt(8, 7),
    spawnPos: roadPt(8, 9),
    targetPos: roadPt(3, 12),
    wantedOnHit: 2,
    timeLimit: 110
  },
  {
    id: 9,
    title: 'Pier Ambush',
    brief: 'Hold the southern pier for 45 seconds against syndicate hitmen.',
    objectiveText: 'Survive Pier shootout (45s)',
    reward: 1500,
    type: 'SURVIVE_TIME',
    startPos: roadPt(6, 12),
    targetPos: { x: 1815, y: 4390 },
    surviveSeconds: 45,
    enemyCount: 4,
    timeLimit: 0
  },
  {
    id: 10,
    title: 'Midnight Sprint',
    brief: 'Blaze through 5 Perimeter Highway checkpoints in a Supercar.',
    objectiveText: 'Hit 5 highway checkpoints',
    reward: 1700,
    type: 'RACE_CHECKPOINTS',
    startPos: roadPt(1, 5),
    checkpoints: [roadPt(1, 1), roadPt(7, 1), roadPt(13, 1), roadPt(13, 7), roadPt(13, 13)],
    timeLimit: 95
  },
  {
    id: 11,
    title: 'Precinct Raid',
    brief: 'Extract your ally outside VPD HQ under 3-star heat and escape.',
    objectiveText: 'Rescue ally at VPD & lose 3★',
    reward: 1950,
    type: 'HIT_ESCAPE',
    startPos: roadPt(6, 4),
    targetPos: roadPt(5, 5),
    wantedOnHit: 3,
    timeLimit: 0
  },
  {
    id: 12,
    title: 'Demolition',
    brief: 'Locate and destroy 4 rival syndicate cars parked near the Docks.',
    objectiveText: 'Destroy 4 syndicate cars',
    reward: 2200,
    type: 'DESTROY_VEHICLES',
    startPos: roadPt(7, 10),
    vehicleSpots: [roadPt(5, 11), roadPt(7, 12), roadPt(9, 12), roadPt(11, 11)],
    timeLimit: 0
  },
  {
    id: 13,
    title: 'Double Cross',
    brief: 'Survive the Suburbs trap and eliminate the traitor syndicate boss.',
    objectiveText: 'Eliminate the traitor boss',
    reward: 2600,
    type: 'BOSS_FIGHT',
    startPos: roadPt(10, 4),
    enemyPos: roadPt(12, 3),
    enemyCount: 4,
    timeLimit: 0
  },
  {
    id: 14,
    title: 'Vault Heist',
    brief: 'Crack Metro Bank Downtown and outrun 4-star SWAT Interceptors.',
    objectiveText: 'Rob Metro Bank & lose 4★',
    reward: 3200,
    type: 'HIT_ESCAPE',
    startPos: roadPt(6, 6),
    targetPos: roadPt(7, 6),
    wantedOnHit: 4,
    timeLimit: 0
  },
  {
    id: 15,
    title: 'King of the City',
    brief: 'Survive 45 seconds at maximum 5-star heat to rule the entire island.',
    objectiveText: 'Survive 5★ Maximum Heat (45s)',
    reward: 5000,
    type: 'SURVIVE_TIME',
    startPos: roadPt(7, 7),
    targetPos: roadPt(7, 7),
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
