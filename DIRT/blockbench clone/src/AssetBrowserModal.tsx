import React, { useEffect, useMemo, useState } from 'react';
import { Box, FileCode2, FolderInput, Ghost, Search, Upload, X } from 'lucide-react';
import type { GameBlockDef, GameCatalog, GameConfigInfo, GameEntityDef, GameItemDef } from './types';

export interface AssetLoadRequest {
  label: string;
  modelFile: string;
  animFile?: string;
  entityDef?: GameEntityDef;
  blockDef?: GameBlockDef;
  itemDef?: GameItemDef;
  variantTexture?: string;
}

interface AssetBrowserModalProps {
  open: boolean;
  catalog: GameCatalog | null;
  configInfo: GameConfigInfo | null;
  onClose: () => void;
  onSelectAsset: (req: AssetLoadRequest) => void;
  onCreateBlank: (preset: 'entity' | 'block') => void;
  onImportFiles: (files: FileList) => void;
  onSwitchGameFolder: (opts: { browse?: boolean; gameRoot?: string; clear?: boolean }) => Promise<void>;
}

export const AssetBrowserModal: React.FC<AssetBrowserModalProps> = ({
  open,
  catalog,
  configInfo,
  onClose,
  onSelectAsset,
  onCreateBlank,
  onImportFiles,
  onSwitchGameFolder,
}) => {
  const [tab, setTab] = useState<'entities' | 'blocks' | 'files'>('entities');
  const [query, setQuery] = useState('');
  const [folderDraft, setFolderDraft] = useState('');

  useEffect(() => {
    if (configInfo?.gameRoot) setFolderDraft(configInfo.gameRoot);
  }, [configInfo?.gameRoot]);

  const filteredEntities = useMemo(() => {
    if (!catalog) return [];
    const q = query.trim().toLowerCase();
    return catalog.entities.filter(
      (e) =>
        !q ||
        e.id.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        (e.model || '').toLowerCase().includes(q)
    );
  }, [catalog, query]);

  const filteredBlocks = useMemo(() => {
    if (!catalog) return [];
    const q = query.trim().toLowerCase();
    return catalog.blocks
      .filter((b) => Boolean(b.model))
      .filter(
        (b) =>
          !q ||
          b.id.toLowerCase().includes(q) ||
          b.name.toLowerCase().includes(q) ||
          (b.model || '').toLowerCase().includes(q)
      );
  }, [catalog, query]);

  const filteredModels = useMemo(() => {
    if (!catalog) return [];
    const q = query.trim().toLowerCase();
    return catalog.modelFiles.filter((m) => !q || m.toLowerCase().includes(q));
  }, [catalog, query]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-3xl bg-[#161922] border border-white/12 rounded-xl shadow-2xl flex flex-col max-h-[82vh]">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-slate-100">Open Game Asset</h2>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer transition-colors">
              <Upload className="w-3.5 h-3.5" />
              Import Files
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
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {configInfo?.canSwitchRoot && (
          <div className="px-4 py-2 border-b border-white/10 bg-[#111319] flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-400 shrink-0 flex items-center gap-1.5">
              <FolderInput className="w-3.5 h-3.5 text-amber-400" />
              Game Folder:
            </span>
            <input
              type="text"
              value={folderDraft}
              onChange={(e) => setFolderDraft(e.target.value)}
              placeholder="Path to your game root folder..."
              className="flex-1 min-w-[200px] px-2 py-1 rounded bg-slate-900 border border-white/10 text-[11px] font-mono text-slate-200 focus:outline-none focus:border-amber-500"
            />
            <button
              type="button"
              onClick={() => onSwitchGameFolder({ gameRoot: folderDraft })}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-200 whitespace-nowrap"
            >
              Use Path
            </button>
            {configInfo.canBrowseNative && (
              <button
                type="button"
                onClick={() => onSwitchGameFolder({ browse: true })}
                className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-[11px] font-medium text-amber-300 whitespace-nowrap"
              >
                Browse...
              </button>
            )}
          </div>
        )}

        <div className="px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg">
            {(
              [
                ['entities', 'Entities & Mobs'],
                ['blocks', 'Custom Blocks'],
                ['files', 'All .geo.json'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === id
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter models..."
              className="w-full pl-8 pr-3 py-1.5 rounded bg-slate-900 border border-white/10 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'entities' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Built-in Player Rig & First-person hand */}
              {(!query || 'player'.includes(query.toLowerCase())) && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectAsset({
                        label: 'Player Rig',
                        modelFile: 'player.geo.json',
                        animFile: 'player.animation.json',
                        entityDef: {
                          id: 'player',
                          name: 'PLAYER',
                          model: 'player.geo.json',
                          animation: 'player.animation.json',
                          texture: 'player.png',
                        },
                      });
                      onClose();
                    }}
                    className="flex items-start gap-3 p-3 rounded-lg bg-slate-900/80 hover:bg-slate-800 border border-white/10 text-left transition-colors"
                  >
                    <Ghost className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-100">Player (3rd Person)</div>
                      <div className="text-[11px] font-mono text-slate-400 truncate">
                        player.geo.json · player.animation.json
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectAsset({
                        label: 'Player Hand',
                        modelFile: 'player_hand.geo.json',
                        animFile: 'player_hand.animation.json',
                        entityDef: {
                          id: 'player_hand',
                          name: 'PLAYER HAND',
                          model: 'player_hand.geo.json',
                          animation: 'player_hand.animation.json',
                          texture: 'player_arm.png',
                        },
                      });
                      onClose();
                    }}
                    className="flex items-start gap-3 p-3 rounded-lg bg-slate-900/80 hover:bg-slate-800 border border-white/10 text-left transition-colors"
                  >
                    <Ghost className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-100">Player Hand (1st Person)</div>
                      <div className="text-[11px] font-mono text-slate-400 truncate">
                        player_hand.geo.json · player_arm.png
                      </div>
                    </div>
                  </button>
                </>
              )}

              {filteredEntities.map((ent) => (
                <div
                  key={ent.id}
                  className="p-3 rounded-lg bg-slate-900/80 border border-white/10 flex flex-col gap-2"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectAsset({
                        label: ent.name,
                        modelFile: ent.model || `${ent.id}.geo.json`,
                        animFile: ent.animation || `${ent.id}.animation.json`,
                        entityDef: ent,
                      });
                      onClose();
                    }}
                    className="flex items-start gap-3 text-left group"
                  >
                    <Ghost className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-100 group-hover:text-amber-300 transition-colors">
                        {ent.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 truncate">
                        {ent.model || `${ent.id}.geo.json`} · {ent.animation || `${ent.id}.animation.json`}
                      </div>
                    </div>
                  </button>
                  {Array.isArray(ent.variants) && ent.variants.length > 1 && (
                    <div className="flex flex-wrap gap-1.5 pl-7">
                      {ent.variants.map((v, i) => {
                        const tex = typeof v === 'string' ? v : v.texture || ent.texture || `${ent.id}.png`;
                        return (
                          <button
                            key={tex + i}
                            type="button"
                            onClick={() => {
                              onSelectAsset({
                                label: `${ent.name} (${tex.replace('.png', '')})`,
                                modelFile: ent.model || `${ent.id}.geo.json`,
                                animFile: ent.animation || `${ent.id}.animation.json`,
                                entityDef: ent,
                                variantTexture: tex,
                              });
                              onClose();
                            }}
                            className="px-2 py-0.5 text-[10px] font-mono rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                          >
                            {tex.replace('.png', '')}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {tab === 'blocks' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {filteredBlocks.map((blk) => (
                <button
                  key={blk.id}
                  type="button"
                  onClick={() => {
                    onSelectAsset({
                      label: blk.name,
                      modelFile: blk.model!,
                      animFile: blk.animation,
                      blockDef: blk,
                    });
                    onClose();
                  }}
                  className="flex items-start gap-3 p-3 rounded-lg bg-slate-900/80 hover:bg-slate-800 border border-white/10 text-left transition-colors"
                >
                  <Box className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100">{blk.name}</div>
                    <div className="text-[11px] font-mono text-slate-400 truncate">
                      {blk.model} · {blk.entityRender ? 'entityRender' : blk.shape || 'model'}
                      {blk.emissive ? ' · emissive' : ''}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {tab === 'files' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {filteredModels.map((file) => {
                const baseName = file.split('/').pop() || file;
                const matchRef = (ref?: string) => {
                  if (!ref) return false;
                  const clean = ref.replace(/\\/g, '/').replace(/^\/+/, '');
                  const cleanBase = clean.split('/').pop() || clean;
                  return clean === file || cleanBase === baseName;
                };
                const matchedBlock = catalog?.blocks.find((b) => matchRef(b.model));
                const matchedEntity = catalog?.entities.find((e) => matchRef(e.model));
                const matchedItem = catalog?.items.find((it) => matchRef(it.model));
                const baseAnim = baseName.replace('.geo.json', '.animation.json');
                const relAnim = file.replace('.geo.json', '.animation.json');
                const matchedAnim =
                  matchedEntity?.animation ||
                  matchedBlock?.animation ||
                  catalog?.animFiles.find((af) => af === relAnim || (af.split('/').pop() || af) === baseAnim);

                return (
                  <button
                    key={file}
                    type="button"
                    onClick={() => {
                      onSelectAsset({
                        label: matchedEntity?.name || matchedBlock?.name || matchedItem?.name || file,
                        modelFile: file,
                        animFile: matchedAnim,
                        entityDef: matchedEntity,
                        blockDef: matchedBlock,
                        itemDef: matchedItem,
                      });
                      onClose();
                    }}
                    className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-900/80 hover:bg-slate-800 border border-white/10 text-left transition-colors"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="text-xs font-mono text-slate-200 truncate">{file}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-white/10 bg-[#111319] rounded-b-xl flex items-center justify-between">
          <span className="text-xs text-slate-400">Or start a fresh custom asset:</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onCreateBlank('entity');
                onClose();
              }}
              className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
            >
              New Entity Rig
            </button>
            <button
              type="button"
              onClick={() => {
                onCreateBlank('block');
                onClose();
              }}
              className="px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-xs font-medium text-slate-950"
            >
              New Block Model
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
