import React, { useEffect, useRef, useState } from 'react';
import { Map, Play, Save, ShoppingBag, Volume2, VolumeX } from 'lucide-react';
// Directly execute the exact modular Xiaomi Vela OS game engine & renderer
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore JS module inside Vela OS src/
import { SCREEN_SIZE, createVelaGameEngine } from '../../src/game/engine.js';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore JS module inside Vela OS src/
import { SHOP_ITEMS } from '../../src/game/entities.js';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore JS module inside Vela OS src/ (browser-only canvas renderer; the watch uses domView.js)
import { renderGameFrame } from '../../src/game/renderer.js';
import { soundFX } from '../game/sound';
import { ShopItem, VelaEngineHandle, VelaUiSnapshot } from '../types/velaGame';

interface WatchSimulatorProps {
  onHudChange: (snapshot: VelaUiSnapshot) => void;
}

const MINUTE_TICKS = Array.from({ length: 60 }, (_, i) => i);
const TYPED_SHOP_ITEMS = SHOP_ITEMS as ShopItem[];

export const WatchSimulator: React.FC<WatchSimulatorProps> = ({ onHudChange }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<VelaEngineHandle | null>(null);
  const [soundOn, setSoundOn] = useState(true);
  const [saveToast, setSaveToast] = useState('');
  const [ui, setUi] = useState<VelaUiSnapshot | null>(null);
  const [runtimeError, setRuntimeError] = useState<string>('');
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    setRuntimeError('');
    let rafId = 0;
    let engine: VelaEngineHandle | null = null;
    let ctx: CanvasRenderingContext2D | null = null;

    const reportError = (stage: string, err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      setRuntimeError(`${stage}: ${msg}`);
    };

    try {
      const canvas = canvasRef.current;
      if (!canvas) {
        reportError('onReady', 'Canvas element missing');
        return;
      }

      ctx = canvas.getContext('2d');
      if (!ctx) {
        reportError('onReady', 'canvas.getContext("2d") returned null');
        return;
      }

      // Guarantee immediate visible Frame 1 background (#12263a) + center marker before engine boot
      ctx.fillStyle = '#12263a';
      ctx.fillRect(0, 0, SCREEN_SIZE, SCREEN_SIZE);

      engine = createVelaGameEngine({
        renderFrame: renderGameFrame,
        sound: (type: string) => {
          if (type === 'shoot') soundFX.shoot(false);
          else if (type === 'smg') soundFX.shoot(true);
          else if (type === 'shotgun') soundFX.shotgun();
          else if (type === 'melee') soundFX.melee();
          else if (type === 'horn') soundFX.horn();
          else if (type === 'hijack') soundFX.hijack();
          else if (type === 'explosion') soundFX.explosion();
          else if (type === 'pickup') soundFX.pickup();
          else if (type === 'hit') soundFX.hit();
          else if (type === 'mission') soundFX.mission();
          else if (type === 'wasted') soundFX.gameOver(false);
          else if (type === 'busted') soundFX.gameOver(true);
        },
        onStateChange: (snap: VelaUiSnapshot) => {
          setUi(snap);
          onHudChange(snap);
          if (ctx && engine) {
            try {
              const res = engine.render(ctx);
              if (res && !res.ok && res.error) reportError('render', res.error);
            } catch (renderErr) {
              reportError('render', renderErr);
            }
          }
        },
        onError: (stage: string, err: unknown) => {
          reportError(stage, err);
        },
      }) as unknown as VelaEngineHandle;

      engineRef.current = engine;
      const initSnap = engine.getUiSnapshot();
      setUi(initSnap);
      onHudChange(initSnap);

      // Frame 1 immediate render
      try {
        const res = engine.render(ctx);
        if (res && !res.ok && res.error) reportError('render', res.error);
      } catch (renderErr) {
        reportError('render', renderErr);
      }

      // Safely load saved state inside try/catch
      try {
        engine.loadSavedState((loadErr) => {
          if (loadErr) reportError('loadSavedState', loadErr);
        });
      } catch (loadErr) {
        reportError('loadSavedState', loadErr);
      }
    } catch (initErr) {
      reportError('onReady', initErr);
      return;
    }

    // Fixed ~30 FPS loop matching Xiaomi Watch S5 33ms Vela cadence
    let lastTime = performance.now();
    let acc = 0;
    let hudTick = 0;
    const STEP = 1 / 30;

    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      acc += dt;

      if (engine && ctx) {
        let stepped = false;
        try {
          while (acc >= STEP) {
            if (engine.state.mode === 'PLAYING') {
              engine.update(STEP);
              stepped = true;
              hudTick += STEP;
            }
            acc -= STEP;
          }
        } catch (updErr) {
          reportError('update', updErr);
          return;
        }

        if (stepped || engine.state.mode === 'TITLE' || engine.state.mode === 'MAP') {
          try {
            const res = engine.render(ctx);
            if (res && !res.ok && res.error) {
              reportError('render', res.error);
              return;
            }
          } catch (renErr) {
            reportError('render', renErr);
            return;
          }
        }

        if (hudTick >= 0.16) {
          hudTick = 0;
          const snap = engine.getUiSnapshot();
          setUi(snap);
          onHudChange(snap);
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);

    // Optional desktop keyboard shortcuts alongside full pointer/touch watch controls
    const pressed = new Set<string>();
    const syncKeys = () => {
      if (!engine) return;
      let kx = 0;
      let ky = 0;
      if (pressed.has('ArrowLeft') || pressed.has('KeyA')) kx -= 1;
      if (pressed.has('ArrowRight') || pressed.has('KeyD')) kx += 1;
      if (pressed.has('ArrowUp') || pressed.has('KeyW')) ky -= 1;
      if (pressed.has('ArrowDown') || pressed.has('KeyS')) ky += 1;
      if (kx !== 0 && ky !== 0) {
        kx *= 0.7071;
        ky *= 0.7071;
      }
      engine.setKeyboardVector(kx, ky);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!engine) return;
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (e.code === 'Space') {
        if (engine.state.mode === 'TITLE' || engine.state.mode === 'GAME_OVER') engine.startGame();
        else engine.triggerShoot();
        return;
      }
      if (e.code === 'KeyE' || e.code === 'KeyF') {
        engine.triggerVehicle();
        return;
      }
      if (e.code === 'KeyQ') {
        engine.cycleWeapon();
        return;
      }
      if (e.code === 'KeyM') {
        if (engine.state.mode === 'MAP') engine.dismissOverlay();
        else if (engine.state.mode === 'PLAYING') engine.openMap();
        return;
      }
      pressed.add(e.code);
      syncKeys();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      pressed.delete(e.code);
      syncKeys();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [onHudChange, retryTick]);

  const mapPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 233, y: 233 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * SCREEN_SIZE) / rect.width,
      y: ((e.clientY - rect.top) * SCREEN_SIZE) / rect.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = mapPointer(e);
      engineRef.current?.handleTouchStart(pt.x, pt.y);
    } catch (err) {
      setRuntimeError(`touchStart: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      const pt = mapPointer(e);
      engineRef.current?.handleTouchMove(pt.x, pt.y);
    } catch (err) {
      setRuntimeError(`touchMove: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      engineRef.current?.handleTouchEnd();
    } catch (err) {
      setRuntimeError(`touchEnd: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleToggleSound = () => {
    const next = !soundOn;
    soundFX.enabled = next;
    setSoundOn(next);
  };

  const handleManualSave = () => {
    engineRef.current?.manualSave();
    setSaveToast('SAVED!');
    setTimeout(() => setSaveToast(''), 1800);
  };

  const handleResetSave = () => {
    engineRef.current?.resetSave();
    setSaveToast('SAVE RESET');
    setTimeout(() => setSaveToast(''), 1600);
  };

  const mode = ui?.mode ?? 'TITLE';

  return (
    <div className="flex flex-col items-center">
      {/* Xiaomi Watch S5 Machined Circular Hardware Frame */}
      <div className="relative flex items-center justify-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-9 h-14 w-44 rounded-t-2xl bg-gradient-to-b from-[#171B22] to-[#0E1116] border-x border-t border-white/5"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-9 h-14 w-44 rounded-b-2xl bg-gradient-to-t from-[#171B22] to-[#0E1116] border-x border-b border-white/5"
        />

        <div className="watch-bezel relative flex items-center justify-center rounded-full p-5 sm:p-6">
          <svg aria-hidden="true" viewBox="0 0 516 516" className="pointer-events-none absolute inset-0 h-full w-full">
            {MINUTE_TICKS.map((tick) => {
              const angle = (tick * 6 - 90) * (Math.PI / 180);
              const major = tick % 5 === 0;
              const r1 = major ? 243 : 247;
              const r2 = 252;
              return (
                <line
                  key={tick}
                  x1={258 + Math.cos(angle) * r1}
                  y1={258 + Math.sin(angle) * r1}
                  x2={258 + Math.cos(angle) * r2}
                  y2={258 + Math.sin(angle) * r2}
                  stroke={major ? 'rgba(226, 232, 240, 0.34)' : 'rgba(148, 163, 184, 0.16)'}
                  strokeWidth={major ? 1.8 : 1}
                />
              );
            })}
          </svg>

          {/* 466x466 Circular AMOLED Display + Authentic Vela Touch Overlays */}
          <div className="watch-screen-rim relative overflow-hidden rounded-full bg-[#12263a] w-[min(84vw,466px)] h-[min(84vw,466px)]">
            <canvas
              ref={canvasRef}
              width={SCREEN_SIZE}
              height={SCREEN_SIZE}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="block h-full w-full cursor-crosshair rounded-full"
              aria-label="Vela Vice 466 by 466 circular Xiaomi Watch S5 game canvas"
            />

            {/* Full-Screen Map Controls Overlay */}
            {mode === 'MAP' && !runtimeError && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-end pb-7">
                {saveToast && (
                  <span className="mb-1.5 font-mono text-xs font-bold text-emerald-400">{saveToast}</span>
                )}
                <div className="pointer-events-auto flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleManualSave}
                    className="rounded-full bg-amber-500 px-5 py-2 text-xs font-bold text-[#0B0D10] hover:bg-amber-400 cursor-pointer"
                  >
                    SAVE
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.dismissOverlay()}
                    className="rounded-full border border-slate-400 bg-slate-800 px-5 py-2 text-xs font-bold text-white hover:bg-slate-700 cursor-pointer"
                  >
                    BACK
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleResetSave}
                  className="pointer-events-auto mt-1.5 text-[11px] font-medium text-slate-400 hover:text-red-400 cursor-pointer"
                >
                  RESET SAVE
                </button>
              </div>
            )}

            {/* Interactive Weapon Shop Overlay */}
            {mode === 'SHOP' && ui && !runtimeError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D14]/95 px-12 py-11">
                <p className="font-display text-2xl font-bold tracking-wide text-amber-400">AMMU-SHOP</p>
                <p className="font-mono text-sm font-bold text-emerald-400 tabular-nums">${ui.cash.toLocaleString()}</p>

                <div className="my-2.5 flex w-full max-w-[332px] flex-1 flex-col gap-1.5 overflow-y-auto pr-1">
                  {(ui.shopItems && ui.shopItems.length > 0 ? ui.shopItems : TYPED_SHOP_ITEMS).map((item) => {
                    const permList = ui.boughtWeapons || ui.ownedWeapons;
                    const bought = item.type === 'WEAPON' && permList.includes(item.id);
                    const equipped = item.type === 'WEAPON' && bought && ui.equippedWeapon === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => engineRef.current?.buyShopItem(item.id)}
                        className="flex w-full items-center justify-between rounded-lg bg-[#161D28] px-3.5 py-2 text-left transition-colors hover:bg-[#1E2736] cursor-pointer"
                      >
                        <div className="min-w-0 pr-2">
                          <p className="truncate text-xs font-bold text-white">{item.name}</p>
                          <p className="truncate text-[11px] text-slate-400">{item.desc}</p>
                        </div>
                        <span
                          className={`font-mono text-xs font-bold whitespace-nowrap shrink-0 tabular-nums ${
                            equipped ? 'text-emerald-400' : bought ? 'text-sky-400' : 'text-amber-400'
                          }`}
                        >
                          {equipped ? 'EQUIP' : bought ? 'OWNED' : `$${item.price}`}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => engineRef.current?.dismissOverlay()}
                  className="rounded-full border border-slate-500 bg-slate-800 px-6 py-2 text-xs font-bold text-white hover:bg-slate-700 cursor-pointer"
                >
                  BACK
                </button>
              </div>
            )}

            {/* Mission Briefing Overlay */}
            {mode === 'BRIEFING' && ui?.pendingBriefing && !runtimeError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090D14]/94 px-12 text-center">
                <p className="font-display text-2xl font-bold text-amber-400">
                  M{ui.pendingBriefing.id}: {ui.pendingBriefing.title}
                </p>
                <p className="mt-3 text-sm leading-snug text-slate-200">{ui.pendingBriefing.brief}</p>
                <p className="mt-3 font-mono text-sm font-bold text-emerald-400 tabular-nums">
                  REWARD ${ui.pendingBriefing.reward.toLocaleString()}
                </p>
                <div className="mt-5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => engineRef.current?.acceptBriefing()}
                    className="rounded-full bg-amber-500 px-5 py-2 text-xs font-bold text-[#0B0D10] hover:bg-amber-400 cursor-pointer"
                  >
                    ACCEPT
                  </button>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.dismissOverlay()}
                    className="rounded-full border border-slate-500 bg-slate-800 px-5 py-2 text-xs font-bold text-white hover:bg-slate-700 cursor-pointer"
                  >
                    LATER
                  </button>
                </div>
              </div>
            )}

            {/* Wasted / Busted Screen */}
            {mode === 'GAME_OVER' && ui && !runtimeError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#080A0E]/90 px-12 text-center">
                <p
                  className={`font-display text-5xl font-bold tracking-tight ${
                    ui.endReason === 'BUSTED' ? 'text-sky-400' : 'text-red-500'
                  }`}
                >
                  {ui.endReason}
                </p>
                <p className="mt-2 text-xs text-slate-300">
                  {ui.endReason === 'BUSTED'
                    ? `Released from VPD Precinct (-$${ui.respawnFee ?? 80} bail)`
                    : `Respawn at City Hospital (-$${ui.respawnFee ?? 60} fee)`}
                </p>
                <p className="mt-2 font-mono text-sm font-bold text-emerald-400 tabular-nums">
                  CASH ${ui.cash.toLocaleString()}
                </p>
                <button
                  type="button"
                  onClick={() => engineRef.current?.respawn()}
                  className="mt-5 rounded-full bg-amber-500 px-8 py-3.5 font-display text-xl font-bold tracking-wide text-[#0B0D10] hover:bg-amber-400 cursor-pointer"
                >
                  PLAY AGAIN
                </button>
              </div>
            )}

            {/* Visible Runtime Error Overlay (guarantees zero silent black screens) */}
            {runtimeError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#181014]/95 px-12 text-center">
                <p className="font-display text-2xl font-bold text-red-400">VELA ENGINE ERROR</p>
                <p className="mt-2 break-words font-mono text-xs text-red-200">{runtimeError}</p>
                <button
                  type="button"
                  onClick={() => setRetryTick((n) => n + 1)}
                  className="mt-5 rounded-full bg-amber-500 px-6 py-2 text-xs font-bold text-[#0B0D10] hover:bg-amber-400 cursor-pointer"
                >
                  RETRY
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Functional Simulator Controls Below Watch */}
      <div className="mt-12 flex flex-wrap items-center justify-center gap-2.5">
        {mode === 'TITLE' && (
          <button
            type="button"
            onClick={() => engineRef.current?.startGame()}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-[#0B0D10] hover:bg-amber-400 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="h-4 w-4" />
            <span>{ui?.hasSavedGame ? 'Continue Save' : 'Start Game'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            if (mode === 'MAP') engineRef.current?.dismissOverlay();
            else engineRef.current?.openMap();
          }}
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#14181F] px-3.5 py-2 text-sm font-medium text-[#E6E9EF] hover:border-white/20 hover:bg-[#1B212B] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Map className="h-4 w-4 text-sky-400" />
          <span>{mode === 'MAP' ? 'Close Map' : 'Full Map'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (mode === 'SHOP') engineRef.current?.dismissOverlay();
            else engineRef.current?.openShop();
          }}
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#14181F] px-3.5 py-2 text-sm font-medium text-[#E6E9EF] hover:border-white/20 hover:bg-[#1B212B] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ShoppingBag className="h-4 w-4 text-amber-400" />
          <span>{mode === 'SHOP' ? 'Close Shop' : 'Ammu-Shop'}</span>
        </button>

        <button
          type="button"
          onClick={handleManualSave}
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#14181F] px-3.5 py-2 text-sm font-medium text-[#E6E9EF] hover:border-white/20 hover:bg-[#1B212B] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Save className="h-4 w-4 text-emerald-400" />
          <span>{saveToast || 'Save'}</span>
        </button>

        <button
          type="button"
          onClick={handleToggleSound}
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#14181F] px-3.5 py-2 text-sm font-medium text-[#E6E9EF] hover:border-white/20 hover:bg-[#1B212B] whitespace-nowrap shrink-0 cursor-pointer"
        >
          {soundOn ? <Volume2 className="h-4 w-4 text-amber-400" /> : <VolumeX className="h-4 w-4 text-slate-400" />}
          <span>{soundOn ? 'Sound' : 'Muted'}</span>
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-xs text-slate-400 font-mono tabular-nums">
        <span>466×466 AMOLED</span>
        <span aria-hidden="true">·</span>
        <span>4800×4800 Island</span>
        <span aria-hidden="true">·</span>
        <span>30 FPS Culled Canvas</span>
      </div>
    </div>
  );
};
