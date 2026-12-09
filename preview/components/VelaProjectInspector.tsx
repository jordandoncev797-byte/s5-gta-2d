import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';

import workflowYml from '../../.github/workflows/build.yml?raw';
import velaManifestJson from '../../src/manifest.json?raw';
import velaAppUx from '../../src/app.ux?raw';
import velaIndexUx from '../../src/pages/index/index.ux?raw';
import velaMapJs from '../../src/game/map.js?raw';
import velaSpritesJs from '../../src/game/sprites.js?raw';
import velaEntitiesJs from '../../src/game/entities.js?raw';
import velaMissionsJs from '../../src/game/missions.js?raw';
import velaEngineJs from '../../src/game/engine.js?raw';
import velaRendererJs from '../../src/game/renderer.js?raw';
import velaDomViewJs from '../../src/game/domView.js?raw';
import velaSaveJs from '../../src/game/save.js?raw';

const VELA_PACKAGE_JSON = JSON.stringify(
  {
    name: 'vela-vice-watch-s5',
    version: '2.0.0',
    description:
      'Lightweight 2D top-down classic GTA-style action game for Xiaomi Watch S5 (466x466 circular AMOLED, Xiaomi Vela OS)',
    scripts: {
      build: 'aiot build',
      release: 'aiot release',
      watch: 'aiot watch',
    },
    devDependencies: {
      'aiot-toolkit': 'latest',
    },
  },
  null,
  2,
) + '\n';

export interface VelaProjectFile {
  id: string;
  label: string;
  repoPath: string;
  content: string;
}

export const VELA_PROJECT_FILES: VelaProjectFile[] = [
  { id: 'build-yml', label: 'build.yml', repoPath: '.github/workflows/build.yml', content: workflowYml },
  { id: 'package-json', label: 'package.json', repoPath: 'package.json', content: VELA_PACKAGE_JSON },
  { id: 'manifest', label: 'manifest.json', repoPath: 'src/manifest.json', content: velaManifestJson },
  { id: 'app-ux', label: 'app.ux', repoPath: 'src/app.ux', content: velaAppUx },
  { id: 'index-ux', label: 'index.ux', repoPath: 'src/pages/index/index.ux', content: velaIndexUx },
  { id: 'map-js', label: 'map.js', repoPath: 'src/game/map.js', content: velaMapJs },
  { id: 'sprites-js', label: 'sprites.js', repoPath: 'src/game/sprites.js', content: velaSpritesJs },
  { id: 'entities-js', label: 'entities.js', repoPath: 'src/game/entities.js', content: velaEntitiesJs },
  { id: 'missions-js', label: 'missions.js', repoPath: 'src/game/missions.js', content: velaMissionsJs },
  { id: 'engine-js', label: 'engine.js', repoPath: 'src/game/engine.js', content: velaEngineJs },
  { id: 'renderer-js', label: 'renderer.js', repoPath: 'src/game/renderer.js', content: velaRendererJs },
  { id: 'domview-js', label: 'domView.js', repoPath: 'src/game/domView.js', content: velaDomViewJs },
  { id: 'save-js', label: 'save.js', repoPath: 'src/game/save.js', content: velaSaveJs },
];

interface VelaProjectInspectorProps {
  onDownloadZip: () => void;
}

export const VelaProjectInspector: React.FC<VelaProjectInspectorProps> = ({ onDownloadZip }) => {
  const [activeId, setActiveId] = useState<string>('index-ux');
  const [copied, setCopied] = useState(false);

  const activeFile = VELA_PROJECT_FILES.find((f) => f.id === activeId) ?? VELA_PROJECT_FILES[0];

  const handleCopy = () => {
    navigator.clipboard.writeText(activeFile.content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <section id="vela-project" className="border-t border-white/10 pt-14">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-3xl font-bold tracking-tight text-white">
            Modular Xiaomi Vela OS Source &amp; GitHub Actions .rpk Build
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">
            Split across seven focused engine modules plus a thin <span className="font-mono text-slate-300">index.ux</span>{' '}
            shell to avoid UxLoader bloat, with procedural pixel-art sprite caching, GTA 1 pseudo-3D buildings,{' '}
            <span className="font-mono text-slate-300">@system.storage</span> persistence, and Node 18 +{' '}
            <span className="font-mono text-slate-300">aiot-toolkit</span> builds.
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadZip}
          className="inline-flex items-center gap-2 self-start rounded-lg bg-[#14181F] border border-white/12 px-4 py-2 text-sm font-medium text-white transition-colors hover:border-amber-400/50 hover:text-amber-300 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-4 w-4" />
          <span>Download ZIP</span>
        </button>
      </div>

      {/* Embedded Architecture & Compiler Verification Summary */}
      <div className="mt-8 grid grid-cols-1 gap-6 border-y border-white/8 py-6 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="text-xs font-medium text-slate-400">Vela Compiler Rules</p>
          <p className="mt-1 text-sm font-semibold text-white">Zero CSS Pseudo-Classes</p>
          <p className="mt-1 text-xs text-slate-400">
            No :active, :hover, :focus, transform or box-shadow; zero canvas on the watch.
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-400">Persistence Layer</p>
          <p className="mt-1 text-sm font-semibold text-white">@system.storage Save</p>
          <p className="mt-1 text-xs text-slate-400">
            Auto-saves on mission pass, shop buy, and hospital respawn; manual SAVE in Map.
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-400">Solid OBB Physics</p>
          <p className="mt-1 text-sm font-semibold text-white">Zero Pass-Through</p>
          <p className="mt-1 text-xs text-slate-400">
            Multi-pass SAT OBB &amp; 3-circle wall collisions separate cars, player, and peds before render.
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-400">Rendering Engine</p>
          <p className="mt-1 text-sm font-semibold text-white">Native Vela DOM Renderer</p>
          <p className="mt-1 text-xs text-slate-400">
            Pooled, viewport-culled div/text world + HUD on the watch; canvas renderer only in this preview.
          </p>
        </div>
      </div>

      {/* Tabbed File Inspector */}
      <div className="mt-8 overflow-hidden rounded-xl border border-white/10 bg-[#10141B]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Vela OS modular source files">
            {VELA_PROJECT_FILES.map((file) => {
              const active = file.id === activeFile.id;
              return (
                <button
                  key={file.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveId(file.id)}
                  className={`rounded-md px-2.5 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'bg-amber-500 text-[#0B0D10]' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                  }`}
                >
                  {file.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-4">
            <span className="hidden font-mono text-xs text-slate-400 lg:inline">{activeFile.repoPath}</span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#181E27] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-white/20 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        <pre className="max-h-[460px] overflow-auto p-5 font-mono text-xs leading-relaxed text-slate-300">
          <code>{activeFile.content}</code>
        </pre>
      </div>
    </section>
  );
};
