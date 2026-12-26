import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FolderOpen,
  HardDrive,
  History,
  Layers,
  Link2Off,
  Upload,
  X,
} from 'lucide-react';
import type { GameCatalog, GameConfigInfo, ModCatalog } from './types';

interface WorkspaceSetupModalProps {
  open: boolean;
  configInfo: GameConfigInfo | null;
  catalog: GameCatalog | null;
  modCatalog: ModCatalog | null;
  onClose: () => void;
  onSwitchGameFolder: (opts: { browse?: boolean; gameRoot?: string; clear?: boolean }) => Promise<void>;
  onImportFiles: (files: FileList) => void;
  onCreateBlank: (preset: 'entity' | 'block') => void;
}

export const WorkspaceSetupModal: React.FC<WorkspaceSetupModalProps> = ({
  open,
  configInfo,
  catalog,
  modCatalog,
  onClose,
  onSwitchGameFolder,
  onImportFiles,
  onCreateBlank,
}) => {
  const [folderDraft, setFolderDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    setFolderDraft(configInfo?.gameRoot || '');
  }, [configInfo?.gameRoot]);

  if (!open) return null;

  const isConnected = Boolean(configInfo?.hasModels && configInfo?.gameRoot);
  const recentRoots = configInfo?.recentRoots || [];

  const runFolderAction = async (opts: { browse?: boolean; gameRoot?: string; clear?: boolean }) => {
    setBusy(true);
    try {
      await onSwitchGameFolder(opts);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl bg-[#161922] border border-white/12 rounded-xl shadow-2xl flex flex-col overflow-hidden max-h-[88vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/10 bg-[#12151c] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
              <img
                src="/reality-forge-icon.png"
                alt="Reality Forge"
                className="w-5 h-5 [image-rendering:pixelated]"
              />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-100 tracking-tight">
                Reality Forge · Pick Game Folder or Import Files
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Connect directly to your game folder or work standalone with individual files.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
            aria-label="Close workspace setup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Two Workflow Cards */}
        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4 overflow-y-auto">
          {/* Option 1: Game Folder Mode */}
          <div className="rounded-lg bg-[#11141b] border border-white/10 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-100">
                  1. Pick Game Folder
                </h3>
              </div>
              {isConnected ? (
                <span className="flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  <CheckCircle2 className="w-3 h-3" />
                  Connected
                </span>
              ) : (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-400">
                  Not Linked
                </span>
              )}
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              Select the root folder of your game (the folder containing{' '}
              <code className="text-slate-300">assets/</code> and{' '}
              <code className="text-slate-300">data/</code>). Reality Forge loads all entities, blocks, items, particles, recipes, textures, structures, biomes, UI screens, events, and sounds automatically and saves changes directly to disk.
            </p>

            {configInfo?.canSwitchRoot ? (
              <div className="space-y-2.5">
                {configInfo.canBrowseNative && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runFolderAction({ browse: true })}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-xs transition-colors"
                  >
                    <HardDrive className="w-4 h-4" />
                    {busy ? 'Opening Folder Picker...' : 'Browse Game Folder...'}
                  </button>
                )}

                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={folderDraft}
                    onChange={(e) => setFolderDraft(e.target.value)}
                    placeholder="C:\Games\MyVoxelGame"
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-[#0a0c10] border border-white/10 font-mono text-[11px] text-slate-200 focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    disabled={busy || !folderDraft.trim()}
                    onClick={() => runFolderAction({ gameRoot: folderDraft })}
                    className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-medium text-slate-200 shrink-0"
                  >
                    Connect
                  </button>
                </div>

                {recentRoots.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <History className="w-3 h-3" />
                      Recent Folders
                    </span>
                    <div className="max-h-24 overflow-y-auto space-y-1">
                      {recentRoots.map((rootPath) => (
                        <button
                          key={rootPath}
                          type="button"
                          onClick={() => runFolderAction({ gameRoot: rootPath })}
                          className={`w-full text-left px-2 py-1 rounded text-[11px] font-mono truncate border transition-colors ${
                            configInfo.gameRoot === rootPath
                              ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                              : 'bg-[#0a0c10] border-white/5 hover:border-white/20 text-slate-300'
                          }`}
                        >
                          {rootPath}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {configInfo.gameRoot && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runFolderAction({ clear: true })}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded bg-slate-900 hover:bg-slate-800 border border-white/10 text-[11px] text-slate-300"
                  >
                    <Link2Off className="w-3.5 h-3.5 text-slate-400" />
                    Disconnect Folder (Use File-Only Mode)
                  </button>
                )}
              </div>
            ) : (
              <div className="p-3 rounded bg-slate-900/80 border border-white/10 text-[11px] text-slate-400">
                Native OS folder switching is active when running the installed{' '}
                <strong className="text-slate-200">Reality Forge</strong> desktop program or{' '}
                <code className="text-amber-300">VoxelForge.bat</code>.
              </div>
            )}

            {isConnected && (
              <div className="mt-auto pt-2 border-t border-white/10 grid grid-cols-3 gap-1.5 text-center font-mono text-[10px]">
                <div className="p-1.5 rounded bg-[#0a0c10]">
                  <div className="text-amber-300 font-bold">{catalog?.entities.length ?? 0}</div>
                  <div className="text-slate-500">Entities</div>
                </div>
                <div className="p-1.5 rounded bg-[#0a0c10]">
                  <div className="text-cyan-300 font-bold">{catalog?.blocks.length ?? 0}</div>
                  <div className="text-slate-500">Blocks</div>
                </div>
                <div className="p-1.5 rounded bg-[#0a0c10]">
                  <div className="text-emerald-300 font-bold">{modCatalog?.structures.length ?? 0}</div>
                  <div className="text-slate-500">Structures</div>
                </div>
              </div>
            )}
          </div>

          {/* Option 2: Individual File Import & Export */}
          <div className="rounded-lg bg-[#11141b] border border-white/10 p-4 flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Upload className="w-4 h-4 text-cyan-400 shrink-0" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-100">
                2. Import Individual Files
              </h3>
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              Edit standalone files directly without linking a full game folder. Drop any supported file here—or anywhere on the Reality Forge window—to open and export it cleanly.
            </p>

            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  onImportFiles(e.dataTransfer.files);
                  onClose();
                }
              }}
              className={`flex-1 min-h-[140px] rounded-lg border-2 border-dashed flex flex-col items-center justify-center p-4 text-center cursor-pointer transition-colors ${
                dragOver
                  ? 'border-cyan-400 bg-cyan-500/10'
                  : 'border-white/15 hover:border-cyan-400/60 bg-[#0b0d12]'
              }`}
            >
              <Upload className="w-7 h-7 text-cyan-400 mb-2" />
              <div className="text-xs font-semibold text-slate-200">
                Drop files here or click to browse
              </div>
              <div className="text-[10px] font-mono text-slate-500 mt-1.5 leading-relaxed">
                .geo.json · .animation.json · .png · .wav · .ogg · .lang
                <br />
                structures / biomes / dimensions / ui / events / sys_logs / achievements .json
              </div>
              <input
                type="file"
                multiple
                accept=".json,.png,.wav,.ogg,.lang"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    onImportFiles(e.target.files);
                    onClose();
                  }
                }}
              />
            </label>

            <div className="pt-2 border-t border-white/10 space-y-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                <Layers className="w-3 h-3" />
                Or Start Fresh in Standalone Mode
              </span>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onCreateBlank('entity');
                    onClose();
                  }}
                  className="py-1.5 px-2 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-200"
                >
                  New Entity
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onCreateBlank('block');
                    onClose();
                  }}
                  className="py-1.5 px-2 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-200"
                >
                  New Block
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="py-1.5 px-2 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/30 text-[11px] font-medium text-cyan-200"
                >
                  Continue
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
