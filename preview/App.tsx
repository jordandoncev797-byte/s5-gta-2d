import { useCallback, useState } from 'react';
import { Download } from 'lucide-react';
import velaLogoUrl from '../src/common/logo.png';
import { WatchSimulator } from './components/WatchSimulator';
import { VELA_PROJECT_FILES, VelaProjectInspector } from './components/VelaProjectInspector';
import { VelaUiSnapshot } from './types/velaGame';
import { buildZipBlob } from './utils/zipBuilder';

const INITIAL_HUD: VelaUiSnapshot = {
  mode: 'TITLE',
  endReason: null,
  cash: 250,
  health: 100,
  armor: 25,
  wantedStars: 0,
  escapeProgress: 0,
  district: 'DOWNTOWN',
  equippedWeapon: 'FISTS',
  weaponName: 'Fists',
  weaponAmmo: -1,
  ownedWeapons: ['FISTS'],
  ammo: { PISTOL: 36, SMG: 0, SHOTGUN: 0, RIFLE: 0 },
  inVehicle: false,
  vehicleName: 'ON FOOT',
  speedKmh: 0,
  currentMissionIndex: 0,
  completedCount: 0,
  totalMissions: 15,
  activeMission: null,
  nextMission: {
    id: 1,
    title: 'First Run',
    brief: 'Deliver the hot parcel across Downtown before the timer runs out.',
    reward: 350,
  },
  pendingBriefing: null,
  toastText: '',
  hasSavedGame: false,
};

const CAMPAIGN_OVERVIEW = [
  '01. First Run — Timed Downtown parcel delivery',
  '02. Hot Wheels — Steal Supercar to the Docks',
  '03. Street Debt — Melee brawl 3 rival enforcers',
  '04. Corner Store — Hit front & lose 1-star chase',
  '05. Gunrunner — Collect 3 crates to Ammu-Shop',
  '06. Getaway Driver — Bank pickup & escape 2-star',
  '07. Turf War — Clear 5 gang members in Suburbs',
  '08. Armored Intercept — Hijack moving Armored Van',
  '09. Pier Ambush — Survive 45s dockside shootout',
  '10. Midnight Sprint — 5-checkpoint Supercar race',
  '11. Precinct Raid — Rescue ally at VPD under 3-star',
  '12. Demolition — Destroy 4 syndicate vehicles',
  '13. Double Cross — Eliminate the traitor boss',
  '14. Vault Heist — Metro Bank vs 4-star SWAT',
  '15. King of the City — Survive 5-star max heat',
];

export default function App() {
  const [hud, setHud] = useState<VelaUiSnapshot>(INITIAL_HUD);

  const handleHudChange = useCallback((snap: VelaUiSnapshot) => {
    setHud(snap);
  }, []);

  const handleDownloadProject = useCallback(async () => {
    const entries = VELA_PROJECT_FILES.map((f) => ({
      path: f.repoPath,
      content: f.content as string | Uint8Array,
    }));

    try {
      const res = await fetch(velaLogoUrl);
      const buf = await res.arrayBuffer();
      entries.push({
        path: 'src/common/logo.png',
        content: new Uint8Array(buf),
      });
    } catch {
      // Non-fatal fallback
    }

    entries.push({
      path: 'README.md',
      content: [
        '# Vela Vice — Xiaomi Watch S5 (466x466 Circular AMOLED)',
        '',
        'Modular 2D top-down open-world action game engineered for Xiaomi Vela OS (.rpk).',
        '',
        '## Official Xiaomi Vela OS Project Structure',
        '- `package.json` — Configured for `aiot-toolkit` (`npm run build`)',
        '- `src/manifest.json` — 466x466 circular watch config (`designWidth: 466`, `minAPILevel: 2`, `minPlatformVersion: 1200`, `system.storage`)',
        '- `src/app.ux` — Vela OS Quick App entry lifecycle',
        '- `src/pages/index/index.ux` — Native Vela sprite renderer shell (native-size `<image>` sprites from `src/common/sprites` + pooled `<div>` blocks via `src/game/domView.js`, 18 FPS pacing; no `<canvas>`) and zero unsupported CSS',
        '- `src/game/map.js` — 4800x4800 multi-district island with bridges, canals, parks, fountain, and traffic lights',
        '- `src/game/sprites.js` — Procedural offscreen pixel-art sprite cache',
        '- `src/game/entities.js` — Pooled entities, vehicle classes, and 6 weapons',
        '- `src/game/missions.js` — 15-mission progressive story campaign',
        '- `src/game/engine.js` — 30 FPS 2D physics engine, intersection traffic AI, deadlock resolver, and police LOS',
        '- `src/game/renderer.js` — Viewport-culled 2D canvas renderer with pseudo-3D extrusion, radar minimap, and full map',
        '- `src/game/save.js` — `@system.storage` persistent save profile',
        '- `.github/workflows/build.yml` — Automated Node 18 + `aiot-toolkit` `.rpk` build & artifact upload',
        '',
        '## Build .rpk',
        '```bash',
        'npm install -g aiot-toolkit',
        'npm install',
        'npm run build',
        '```',
      ].join('\n'),
    });

    const blob = buildZipBlob(entries);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vela-vice-watch-s5-vela-os.zip';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  return (
    <div className="min-h-screen bg-[#0B0D10] text-[#E6E9EF]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-white/10 bg-[#0B0D10]/95">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-8 px-6 py-4">
          <a
            href="#simulator"
            className="font-display text-2xl font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Vela Vice
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
            <a href="#simulator" className="transition-colors hover:text-white whitespace-nowrap shrink-0">
              Simulator
            </a>
            <a href="#controls" className="transition-colors hover:text-white whitespace-nowrap shrink-0">
              Controls
            </a>
            <a href="#campaign" className="transition-colors hover:text-white whitespace-nowrap shrink-0">
              15 Missions
            </a>
            <a href="#vela-project" className="transition-colors hover:text-white whitespace-nowrap shrink-0">
              Vela Source
            </a>
          </nav>

          <button
            type="button"
            onClick={handleDownloadProject}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#0B0D10] transition-colors hover:bg-amber-400 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export .rpk Project</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-6 py-12 lg:py-16">
        {/* Dominant Focal Section: Live 466x466 Watch S5 Simulator + Live Telemetry & Controls */}
        <section id="simulator" className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12">
          <div className="flex flex-col items-center lg:col-span-7">
            <WatchSimulator onHudChange={handleHudChange} />
          </div>

          <div className="flex flex-col gap-8 lg:col-span-5">
            <div>
              <h1 className="font-display text-4xl font-bold leading-[1.04] tracking-tight text-white text-balance">
                Open-World Action Engine for Xiaomi Watch S5
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-slate-400">
                4800×4800 multi-district island with continuous coastal ring road, 35° Smart Aim Assist, 5 vehicle
                classes, 6 weapons, 15 story missions, fair police chases, and{' '}
                <span className="font-mono text-slate-300">@system.storage</span> persistence.
              </p>
            </div>

            {/* Live Watch Telemetry */}
            <div className="rounded-xl border border-white/10 bg-[#14181F] p-5">
              <div className="flex items-baseline justify-between border-b border-white/8 pb-3">
                <span className="text-xs font-medium text-slate-400">{hud.district}</span>
                <span className="font-mono text-xs font-semibold text-amber-400 tabular-nums">
                  Missions {hud.completedCount}/{hud.totalMissions}
                </span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 font-mono tabular-nums">
                <div>
                  <p className="font-sans text-xs text-slate-400">Cash</p>
                  <p className="mt-0.5 text-lg font-semibold text-emerald-400">${hud.cash.toLocaleString()}</p>
                </div>
                <div>
                  <p className="font-sans text-xs text-slate-400">Wanted Level</p>
                  <p className="mt-0.5 text-lg font-semibold tracking-wider text-amber-400">
                    {'★'.repeat(hud.wantedStars)}
                    <span className="text-slate-600">{'★'.repeat(5 - hud.wantedStars)}</span>
                  </p>
                </div>
                <div>
                  <p className="font-sans text-xs text-slate-400">Health &amp; Armor</p>
                  <p className="mt-0.5 text-sm font-semibold text-white">
                    HP {hud.health}% <span className="text-slate-500">/</span> AR {hud.armor}%
                  </p>
                </div>
                <div>
                  <p className="font-sans text-xs text-slate-400">Loadout / Ride</p>
                  <p className="mt-0.5 truncate text-sm font-semibold text-white">
                    {hud.inVehicle
                      ? `${hud.vehicleName} · ${hud.speedKmh} km/h`
                      : hud.weaponAmmo >= 0
                      ? `${hud.weaponName} (${hud.weaponAmmo})`
                      : hud.weaponName}
                  </p>
                </div>
              </div>

              {/* Active or Next Mission Readout */}
              <div className="mt-4 border-t border-white/8 pt-3 text-xs">
                {hud.activeMission ? (
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-semibold text-emerald-400">
                      M{hud.activeMission.id}: {hud.activeMission.objectiveText}
                    </span>
                    {hud.activeMission.timer > 0 && (
                      <span className="font-mono text-amber-400 tabular-nums">{hud.activeMission.timer}s</span>
                    )}
                    {hud.activeMission.surviveTimer > 0 && (
                      <span className="font-mono text-amber-400 tabular-nums">{hud.activeMission.surviveTimer}s</span>
                    )}
                  </div>
                ) : hud.nextMission ? (
                  <p className="text-slate-400">
                    Next Beacon: <span className="font-medium text-amber-300">M{hud.nextMission.id} {hud.nextMission.title}</span> — follow the yellow arrow.
                  </p>
                ) : (
                  <p className="font-semibold text-emerald-400">All 15 story missions completed — King of the City!</p>
                )}
              </div>

              {hud.wantedStars > 0 && (
                <div className="mt-3 border-t border-white/8 pt-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">
                      {hud.escapeProgress > 0.05 ? 'Out of police sight (14s cooldown)' : 'Police pursuing (420px+ fair spawns)'}
                    </span>
                    <span className="font-mono text-slate-300 tabular-nums">
                      {Math.round(hud.escapeProgress * 100)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full origin-left bg-emerald-400 transition-transform duration-150"
                      style={{ transform: `scaleX(${hud.escapeProgress})` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Watch Touch Controls */}
            <div id="controls" className="space-y-3">
              <h2 className="font-display text-xl font-bold tracking-tight text-white">Watch Touch Controls</h2>
              <dl className="divide-y divide-white/8 border-y border-white/8 text-sm">
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="font-medium text-white whitespace-nowrap">Drag Center</dt>
                  <dd className="text-right text-slate-400">360° analog walk or steer &amp; drift vehicle</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="font-medium text-white whitespace-nowrap">Single Tap</dt>
                  <dd className="text-right text-slate-400">Melee / fire with 35° Smart Aim Assist</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="font-medium text-white whitespace-nowrap">Double Tap</dt>
                  <dd className="text-right text-slate-400">Hijack nearest car or exit onto foot</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="font-medium text-white whitespace-nowrap">Top Arc HUD</dt>
                  <dd className="text-right text-slate-400">Left pill switches weapon · Right opens MAP &amp; Save</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="font-medium text-slate-300 whitespace-nowrap">Desktop Keys</dt>
                  <dd className="text-right font-mono text-xs text-slate-400">WASD · Space Fire · E Car · Q Weapon · M Map</dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        {/* 15-Mission Story Campaign & World Systems Summary */}
        <section id="campaign" className="mt-16 border-t border-white/10 pt-14">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <h2 className="font-display text-3xl font-bold tracking-tight text-white">
                15-Mission Story Campaign
              </h2>
              <p className="mt-2 text-sm text-slate-400">
                Follow the yellow mission arrow to each payphone beacon. Progress auto-saves on mission completion,
                Ammu-Shop purchases, and hospital respawns.
              </p>
              <ol className="mt-6 grid grid-cols-1 gap-x-8 gap-y-2 text-sm text-slate-300 sm:grid-cols-2">
                {CAMPAIGN_OVERVIEW.map((line, i) => {
                  const done = i < hud.completedCount;
                  const current = i === hud.currentMissionIndex;
                  return (
                    <li
                      key={line}
                      className={`border-b border-white/6 py-1.5 font-mono text-xs ${
                        done ? 'text-emerald-400' : current ? 'text-amber-300 font-semibold' : 'text-slate-400'
                      }`}
                    >
                      {line}
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="space-y-8 lg:col-span-5">
              <div>
                <h3 className="font-display text-xl font-bold tracking-tight text-white">Island POIs &amp; Services</h3>
                <ul className="mt-3 space-y-2 text-sm text-slate-400">
                  <li>
                    <span className="font-medium text-sky-400">VPD Precinct</span> — Active dispatch hub for fair
                    off-screen police cruisers and officers.
                  </li>
                  <li>
                    <span className="font-medium text-red-400">City Hospital</span> — Wasted respawn point (-$100 fee,
                    keeps weapons &amp; mission progress).
                  </li>
                  <li>
                    <span className="font-medium text-amber-400">Ammu-Shop (×2)</span> — 6 weapons from Fists to
                    Assault Rifle, plus Body Armor ($500) &amp; Ammo ($200).
                  </li>
                  <li>
                    <span className="font-medium text-emerald-400">Pay &amp; Spray (×2)</span> — Drive in to restore
                    vehicle durability to 100% and clear Wanted Stars.
                  </li>
                </ul>
              </div>

              <div>
                <h3 className="font-display text-xl font-bold tracking-tight text-white">5 Vehicle Classes</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">
                  Compact Sedan, agile Yellow Taxi, drifting Sports Supercar (345 top speed to outrun police), high-HP
                  Armored Van for ramming roadblocks, and Police Cruiser / SWAT Interceptors with realistic turning and
                  zero rubber-banding.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Below-the-Fold Modular Vela OS Source & CI Inspector */}
        <div className="mt-16">
          <VelaProjectInspector onDownloadZip={handleDownloadProject} />
        </div>
      </main>

      <footer className="mt-16 border-t border-white/10 py-8">
        <div className="mx-auto flex max-w-[1200px] flex-col items-center justify-between gap-4 px-6 text-xs text-slate-500 sm:flex-row">
          <span>Vela Vice · Xiaomi Watch S5 (466×466 Circular AMOLED)</span>
          <span>Modular Vela OS Quick App · @system.storage · Node 18 + aiot-toolkit</span>
        </div>
      </footer>
    </div>
  );
}
