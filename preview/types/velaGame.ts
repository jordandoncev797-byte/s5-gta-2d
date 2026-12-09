export interface ActiveMissionSnapshot {
  id: number;
  title: string;
  objectiveText: string;
  timer: number;
  surviveTimer: number;
  progress: number;
  goal: number;
}

export interface MissionSummary {
  id: number;
  title: string;
  brief: string;
  reward: number;
}

export interface VelaUiSnapshot {
  mode: 'TITLE' | 'PLAYING' | 'PAUSED' | 'MAP' | 'SHOP' | 'BRIEFING' | 'GAME_OVER';
  endReason: 'WASTED' | 'BUSTED' | null;
  cash: number;
  health: number;
  armor: number;
  wantedStars: number;
  escapeProgress: number;
  district: string;
  equippedWeapon: string;
  weaponName: string;
  weaponAmmo: number;
  ownedWeapons: string[];
  boughtWeapons?: string[];
  lootedWeapons?: string[];
  ammo: Record<string, number>;
  timeOfDay?: number;
  clockText?: string;
  inVehicle: boolean;
  vehicleName: string;
  speedKmh: number;
  currentMissionIndex: number;
  completedCount: number;
  totalMissions: number;
  activeMission: ActiveMissionSnapshot | null;
  nextMission: MissionSummary | null;
  pendingBriefing: MissionSummary | null;
  toastText: string;
  hasSavedGame: boolean;
  shopItems?: ShopItem[];
  payAndSprayCost?: number;
  respawnFee?: number;
}

export interface ShopItem {
  id: string;
  type: 'WEAPON' | 'ARMOR' | 'AMMO';
  name: string;
  price: number;
  desc: string;
}

export interface VelaEngineHandle {
  state: { mode: string };
  update: (dt: number) => void;
  render: (ctx: CanvasRenderingContext2D | null) => { ok: boolean; error: string | null };
  loadSavedState: (onError?: (err: unknown) => void) => void;
  handleTouchStart: (x: number, y: number) => void;
  handleTouchMove: (x: number, y: number) => void;
  handleTouchEnd: () => void;
  setKeyboardVector: (kx: number, ky: number) => void;
  triggerShoot: () => void;
  triggerVehicle: () => void;
  cycleWeapon: () => void;
  openMap: () => void;
  openShop: () => void;
  openBriefing: () => void;
  acceptBriefing: () => void;
  dismissOverlay: () => void;
  buyShopItem: (itemId: string) => { ok: boolean; msg: string };
  manualSave: () => void;
  resetSave: () => void;
  respawn: () => void;
  startGame: () => void;
  getUiSnapshot: () => VelaUiSnapshot;
}
