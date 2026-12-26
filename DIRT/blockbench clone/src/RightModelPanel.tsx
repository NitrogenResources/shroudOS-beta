import React, { useRef, useState } from 'react';
import {
  Box,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  FolderOpen,
  FolderPlus,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { getBedrockGeoBody, getTextureSize } from './gameEngine';
import type { BedrockGeometryFile, EditorMode, GeoBone, GeoCube } from './types';

interface RightModelPanelProps {
  editorMode: EditorMode;
  geo: BedrockGeometryFile;
  selectedBoneUid: string | null;
  selectedCubeUid: string | null;
  hiddenBoneUids: Set<string>;
  onSelect: (boneUid: string | null, cubeUid: string | null) => void;
  onToggleBoneVisibility: (boneUid: string) => void;
  onAddBone: (parentName?: string) => void;
  onDeleteBone: (boneUid: string) => void;
  onAddCube: (boneUid: string) => void;
  onDuplicateCube: (boneUid: string, cubeUid: string) => void;
  onDeleteCube: (boneUid: string, cubeUid: string) => void;
  onUpdateBone: (boneUid: string, patch: Partial<GeoBone>, renameFrom?: string) => void;
  onUpdateCube: (boneUid: string, cubeUid: string, patch: Partial<GeoCube>) => void;
  onUpdateTexSize: (w: number, h: number) => void;
}

const KNOWN_FACES = [
  'all',
  'front',
  'on',
  'shade',
  'variant',
  'frame',
  'panel',
  'screen',
  'mattress_side',
  'mattress_top',
  'indicator',
  'blade',
  'hilt',
];

const KNOWN_STATES = [
  'open',
  'closed',
  'top',
  'bottom',
  'head',
  'foot',
  'has_blade',
  'top_open',
  'top_closed',
  'bottom_open',
  'bottom_closed',
];

/** Blockbench-style compact Vec3 row with drag-scrubbable colored X/Y/Z axis strips */
const ScrubVec3Row: React.FC<{
  label: string;
  value: [number, number, number];
  step?: number;
  onChange: (next: [number, number, number]) => void;
  extra?: React.ReactNode;
}> = ({ label, value, step = 0.5, onChange, extra }) => {
  const dragRef = useRef<{ idx: number; startX: number; startVal: number } | null>(null);
  const axes: Array<{ axis: 'X' | 'Y' | 'Z'; idx: number; bar: string }> = [
    { axis: 'X', idx: 0, bar: 'bg-[#e05252]' },
    { axis: 'Y', idx: 1, bar: 'bg-[#4cc462]' },
    { axis: 'Z', idx: 2, bar: 'bg-[#4f8ef7]' },
  ];

  const startScrub = (e: React.PointerEvent<HTMLSpanElement>, idx: number) => {
    dragRef.current = { idx, startX: e.clientX, startVal: Number(value[idx] ?? 0) };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const moveScrub = (e: React.PointerEvent<HTMLSpanElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const fine = e.shiftKey ? 0.1 : 1;
    const delta = ((e.clientX - d.startX) / 8) * step * fine;
    const snapped = Math.round((d.startVal + delta) * 100) / 100;
    const next: [number, number, number] = [...value];
    next[d.idx] = snapped;
    onChange(next);
  };

  const endScrub = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-slate-400">{label}</span>
      </div>
      <div className="flex items-center gap-1">
        <div className="grid grid-cols-3 gap-1 flex-1 min-w-0">
          {axes.map(({ axis, idx, bar }) => (
            <div
              key={axis}
              className="relative flex items-center bg-[#12141a] border border-white/10 rounded overflow-hidden focus-within:border-[#3e90ff]"
            >
              <span
                onPointerDown={(e) => startScrub(e, idx)}
                onPointerMove={moveScrub}
                onPointerUp={endScrub}
                onPointerCancel={endScrub}
                title={`Drag horizontally to scrub ${axis} (Shift = fine)`}
                className={`w-1.5 self-stretch cursor-ew-resize shrink-0 ${bar}`}
              />
              <input
                type="number"
                step={step}
                value={Number(value[idx] ?? 0)}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  const next: [number, number, number] = [...value];
                  next[idx] = Number.isFinite(n) ? n : 0;
                  onChange(next);
                }}
                className="w-full px-1 py-1 bg-transparent text-[11px] font-mono tabular-nums text-slate-100 text-center focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
            </div>
          ))}
        </div>
        {extra}
      </div>
    </div>
  );
};

export const RightModelPanel: React.FC<RightModelPanelProps> = ({
  editorMode,
  geo,
  selectedBoneUid,
  selectedCubeUid,
  hiddenBoneUids,
  onSelect,
  onToggleBoneVisibility,
  onAddBone,
  onDeleteBone,
  onAddCube,
  onDuplicateCube,
  onDeleteCube,
  onUpdateBone,
  onUpdateCube,
  onUpdateTexSize,
}) => {
  const [collapsedUids, setCollapsedUids] = useState<Set<string>>(new Set());
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [transformOpen, setTransformOpen] = useState(true);
  const [gameTagsOpen, setGameTagsOpen] = useState(false);

  const body = getBedrockGeoBody(geo);
  const bones = body?.bones || [];
  const [texW, texH] = getTextureSize(geo);
  const selectedBone = bones.find((b) => (b._uid || b.name) === selectedBoneUid) || null;
  const selectedCube = selectedBone?.cubes?.find((c) => c._uid === selectedCubeUid) || null;
  const totalCubes = bones.reduce((sum, b) => sum + (b.cubes?.length || 0), 0);

  const toggleCollapse = (uid: string) => {
    setCollapsedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const bonesByParent = new Map<string, GeoBone[]>();
  const boneNames = new Set(bones.map((b) => b.name));
  for (const b of bones) {
    const pKey = b.parent && boneNames.has(b.parent) ? b.parent : '__root__';
    if (!bonesByParent.has(pKey)) bonesByParent.set(pKey, []);
    bonesByParent.get(pKey)!.push(b);
  }

  const cubeHasEmissive = (c: GeoCube) => {
    if (c.emissive) return true;
    if (c.uv && !Array.isArray(c.uv)) {
      return Object.values(c.uv).some((f) => f?.emissive);
    }
    return false;
  };

  const q = searchQuery.trim().toLowerCase();

  const renderBoneBranch = (bone: GeoBone, depth: number): React.ReactNode => {
    const boneUid = bone._uid || bone.name;
    const isBoneSelected = selectedBoneUid === boneUid;
    const isCollapsed = collapsedUids.has(boneUid);
    const isHidden = hiddenBoneUids.has(boneUid);
    const children = bonesByParent.get(bone.name) || [];
    const cubes = bone.cubes || [];
    const hasCustomTags = Boolean(bone.emissive || bone.face || bone.state || bone.useOnTexture);

    const matchingCubes = q
      ? cubes.filter((c, i) => `cube_${i + 1}`.includes(q) || (c.face || '').toLowerCase().includes(q) || (c.state || '').toLowerCase().includes(q))
      : cubes;

    if (q && !bone.name.toLowerCase().includes(q) && matchingCubes.length === 0 && children.length === 0) {
      return null;
    }

    return (
      <div key={boneUid}>
        <div
          onClick={() => onSelect(boneUid, null)}
          style={{ paddingLeft: `${6 + depth * 12}px` }}
          className={`group flex items-center justify-between pr-1.5 py-1 text-[11px] cursor-pointer transition-colors ${
            isBoneSelected && !selectedCubeUid
              ? 'bg-[#3e90ff]/25 text-white'
              : isBoneSelected
                ? 'bg-white/[0.06] text-slate-100'
                : 'text-slate-300 hover:bg-white/[0.04]'
          }`}
        >
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleCollapse(boneUid);
              }}
              className="p-0.5 text-slate-500 hover:text-slate-200 shrink-0"
              aria-label="Toggle group"
            >
              {isCollapsed ? (
                <ChevronRight className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
            <FolderOpen className={`w-3.5 h-3.5 shrink-0 ${isBoneSelected ? 'text-[#3e90ff]' : 'text-slate-400'}`} />
            <span className="truncate font-medium">{bone.name}</span>
            {hasCustomTags && (
              <span title="Bone has custom game tags" className="shrink-0">
                <Sparkles className="w-2.5 h-2.5 text-cyan-400" />
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAddCube(boneUid);
              }}
              title="Add cube to bone"
              className="p-0.5 rounded opacity-0 group-hover:opacity-100 hover:bg-white/10 text-slate-400 hover:text-white"
            >
              <Plus className="w-3 h-3" />
            </button>
            {bones.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteBone(boneUid);
                }}
                title="Delete bone"
                className="p-0.5 rounded opacity-0 group-hover:opacity-100 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleBoneVisibility(boneUid);
              }}
              title={isHidden ? 'Show bone' : 'Hide bone'}
              className={`p-0.5 rounded hover:bg-white/10 ${
                isHidden ? 'text-slate-600' : 'text-slate-400 hover:text-white'
              }`}
            >
              {isHidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
            </button>
          </div>
        </div>

        {!isCollapsed && (
          <div>
            {matchingCubes.map((cube) => {
              const idx = cubes.indexOf(cube);
              const cubeUid = cube._uid || `${boneUid}_c_${idx}`;
              const isCubeSelected = selectedCubeUid === cubeUid;
              const isEmissive = cubeHasEmissive(cube);
              const tagNotes: string[] = [];
              if (isEmissive) tagNotes.push('emit');
              if (cube.face) tagNotes.push(cube.face);
              if (cube.state) tagNotes.push(cube.state);

              return (
                <div
                  key={cubeUid}
                  onClick={() => onSelect(boneUid, cubeUid)}
                  style={{ paddingLeft: `${22 + depth * 12}px` }}
                  className={`group flex items-center justify-between pr-1.5 py-0.5 text-[11px] cursor-pointer transition-colors ${
                    isCubeSelected
                      ? 'bg-[#3e90ff]/25 text-white'
                      : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Box
                      className={`w-3 h-3 shrink-0 ${
                        isEmissive
                          ? 'text-cyan-400'
                          : isCubeSelected
                            ? 'text-[#3e90ff]'
                            : 'text-slate-500'
                      }`}
                    />
                    <span className="truncate font-mono text-[10px]">
                      cube_{idx + 1}
                    </span>
                    {tagNotes.length > 0 && (
                      <span className="text-[9px] text-cyan-400/90 font-mono truncate">
                        [{tagNotes.join(' ')}]
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateCube(boneUid, cubeUid);
                      }}
                      title="Duplicate cube"
                      className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-white"
                    >
                      <Copy className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCube(boneUid, cubeUid);
                      }}
                      title="Delete cube"
                      className="p-0.5 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
              );
            })}
            {children.map((child) => renderBoneBranch(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  const activeBoneForAdd = selectedBone || bones[0];
  const cubeCenterPivot = (cube: GeoCube): [number, number, number] => [
    Math.round(((cube.origin?.[0] || 0) + (cube.size?.[0] || 1) * 0.5) * 4) / 4,
    Math.round(((cube.origin?.[1] || 0) + (cube.size?.[1] || 1) * 0.5) * 4) / 4,
    Math.round(((cube.origin?.[2] || 0) + (cube.size?.[2] || 1) * 0.5) * 4) / 4,
  ];

  return (
    <aside className="w-72 shrink-0 bg-[#1a1c22] border-l border-white/10 flex flex-col h-full min-h-0 select-none overflow-hidden">
      {/* Top Half: TRANSFORM / ELEMENT (Edit mode) or BONE (Animate mode) */}
      <div className="flex flex-col border-b border-white/10 shrink-0 max-h-[55%] overflow-y-auto">
        <button
          type="button"
          onClick={() => setTransformOpen((v) => !v)}
          className="px-2.5 py-1.5 bg-[#15171c] border-b border-white/10 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-300 shrink-0"
        >
          <span>{editorMode === 'animation' ? 'Bone' : 'Transform'}</span>
          {transformOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>

        {transformOpen && (
          <div className="p-2.5 space-y-2.5 text-xs">
            {editorMode === 'animation' ? (
              selectedBone ? (
                <div className="space-y-2">
                  <div className="text-[10px] font-mono text-sky-300 truncate">
                    {selectedBone.name}
                  </div>
                  <ScrubVec3Row
                    label="Pivot Point"
                    value={selectedBone.pivot || [0, 0, 0]}
                    onChange={(pivot) =>
                      onUpdateBone(selectedBone._uid || selectedBone.name, { pivot })
                    }
                  />
                </div>
              ) : (
                <div className="text-[11px] text-slate-500">Select a bone in the outliner.</div>
              )
            ) : selectedBone && selectedCube ? (
              <>
                <ScrubVec3Row
                  label="Position"
                  value={selectedCube.origin || [0, 0, 0]}
                  onChange={(origin) =>
                    onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                      origin,
                    })
                  }
                />

                <ScrubVec3Row
                  label="Size  /  Inflate"
                  value={selectedCube.size || [1, 1, 1]}
                  onChange={(size) =>
                    onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                      size: [Math.max(0, size[0]), Math.max(0, size[1]), Math.max(0, size[2])],
                    })
                  }
                  extra={
                    <input
                      type="number"
                      step={0.05}
                      value={Number(selectedCube.inflate ?? 0)}
                      onChange={(e) =>
                        onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                          inflate: Number(e.target.value) || 0,
                        })
                      }
                      title="Inflate"
                      className="w-11 px-1 py-1 rounded bg-[#12141a] border border-white/10 text-[11px] font-mono tabular-nums text-slate-200 text-center focus:outline-none focus:border-[#3e90ff] shrink-0"
                    />
                  }
                />

                <ScrubVec3Row
                  label="Pivot Point"
                  value={selectedCube.pivot || cubeCenterPivot(selectedCube)}
                  onChange={(pivot) =>
                    onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                      pivot,
                    })
                  }
                  extra={
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                          pivot: cubeCenterPivot(selectedCube),
                        })
                      }
                      title="Center Pivot on Cube"
                      className="p-1.5 rounded bg-[#12141a] border border-white/10 text-slate-400 hover:text-white hover:border-[#3e90ff] shrink-0"
                    >
                      <Crosshair className="w-3 h-3" />
                    </button>
                  }
                />

                <ScrubVec3Row
                  label="Rotation (°)"
                  value={selectedCube.rotation || [0, 0, 0]}
                  step={1}
                  onChange={(rotation) =>
                    onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                      rotation,
                    })
                  }
                />

                {/* Collapsible Cube Game Tags */}
                <div className="pt-1 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => setGameTagsOpen((v) => !v)}
                    className="w-full flex items-center justify-between text-[11px] text-cyan-300/90 hover:text-cyan-200"
                  >
                    <span className="flex items-center gap-1.5 font-medium">
                      <Sparkles className="w-3 h-3" />
                      Game Tags
                      {(selectedCube.emissive ||
                        selectedCube.useOnTexture ||
                        selectedCube.face ||
                        selectedCube.state) && (
                        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
                      )}
                    </span>
                    {gameTagsOpen ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronRight className="w-3 h-3" />
                    )}
                  </button>

                  {gameTagsOpen && (
                    <div className="mt-2 p-2 rounded bg-[#12141a] border border-cyan-500/20 space-y-2">
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <label className="flex items-center gap-1.5 text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedCube.emissive)}
                            onChange={(e) =>
                              onUpdateCube(
                                selectedBone._uid || selectedBone.name,
                                selectedCube._uid!,
                                { emissive: e.target.checked ? true : undefined }
                              )
                            }
                            className="accent-cyan-400"
                          />
                          emissive
                        </label>
                        <label className="flex items-center gap-1.5 text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedCube.useOnTexture)}
                            onChange={(e) =>
                              onUpdateCube(
                                selectedBone._uid || selectedBone.name,
                                selectedCube._uid!,
                                { useOnTexture: e.target.checked ? true : undefined }
                              )
                            }
                            className="accent-cyan-400"
                          />
                          useOnTexture
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          list="game-face-tags"
                          placeholder="face tag"
                          value={selectedCube.face || ''}
                          onChange={(e) =>
                            onUpdateCube(
                              selectedBone._uid || selectedBone.name,
                              selectedCube._uid!,
                              { face: e.target.value.trim() || undefined }
                            )
                          }
                          className="w-full px-1.5 py-1 rounded bg-[#181a20] border border-white/10 text-[10px] font-mono text-slate-100"
                        />
                        <input
                          list="game-state-tags"
                          placeholder="state tag"
                          value={selectedCube.state || ''}
                          onChange={(e) =>
                            onUpdateCube(
                              selectedBone._uid || selectedBone.name,
                              selectedCube._uid!,
                              { state: e.target.value.trim() || undefined }
                            )
                          }
                          className="w-full px-1.5 py-1 rounded bg-[#181a20] border border-white/10 text-[10px] font-mono text-slate-100"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : selectedBone ? (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-400">Bone Name</span>
                    <input
                      type="text"
                      key={selectedBone._uid || selectedBone.name}
                      defaultValue={selectedBone.name}
                      onBlur={(e) => {
                        const next = e.target.value.trim();
                        if (next && next !== selectedBone.name) {
                          onUpdateBone(
                            selectedBone._uid || selectedBone.name,
                            { name: next },
                            selectedBone.name
                          );
                        }
                      }}
                      className="w-full px-1.5 py-1 rounded bg-[#12141a] border border-white/10 text-[11px] font-mono text-slate-100 focus:outline-none focus:border-[#3e90ff]"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-slate-400">Parent</span>
                    <select
                      value={selectedBone.parent || ''}
                      onChange={(e) =>
                        onUpdateBone(selectedBone._uid || selectedBone.name, {
                          parent: e.target.value || undefined,
                        })
                      }
                      className="w-full px-1.5 py-1 rounded bg-[#12141a] border border-white/10 text-[11px] font-mono text-slate-200"
                    >
                      <option value="">(root)</option>
                      {bones
                        .filter((b) => (b._uid || b.name) !== (selectedBone._uid || selectedBone.name))
                        .map((b) => (
                          <option key={b._uid || b.name} value={b.name}>
                            {b.name}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>

                <ScrubVec3Row
                  label="Pivot Point"
                  value={selectedBone.pivot || [0, 0, 0]}
                  onChange={(pivot) =>
                    onUpdateBone(selectedBone._uid || selectedBone.name, { pivot })
                  }
                />

                <ScrubVec3Row
                  label="Bind Rotation (°)"
                  value={selectedBone.rotation || selectedBone.bind_pose_rotation || [0, 0, 0]}
                  step={1}
                  onChange={(rotation) =>
                    onUpdateBone(selectedBone._uid || selectedBone.name, { rotation })
                  }
                />

                <div className="pt-1 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => setGameTagsOpen((v) => !v)}
                    className="w-full flex items-center justify-between text-[11px] text-cyan-300/90 hover:text-cyan-200"
                  >
                    <span className="flex items-center gap-1.5 font-medium">
                      <Sparkles className="w-3 h-3" />
                      Bone Game Tags
                    </span>
                    {gameTagsOpen ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronRight className="w-3 h-3" />
                    )}
                  </button>
                  {gameTagsOpen && (
                    <div className="mt-2 p-2 rounded bg-[#12141a] border border-cyan-500/20 space-y-2">
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <label className="flex items-center gap-1.5 text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedBone.emissive)}
                            onChange={(e) =>
                              onUpdateBone(selectedBone._uid || selectedBone.name, {
                                emissive: e.target.checked ? true : undefined,
                              })
                            }
                            className="accent-cyan-400"
                          />
                          emissive
                        </label>
                        <label className="flex items-center gap-1.5 text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedBone.useOnTexture)}
                            onChange={(e) =>
                              onUpdateBone(selectedBone._uid || selectedBone.name, {
                                useOnTexture: e.target.checked ? true : undefined,
                              })
                            }
                            className="accent-cyan-400"
                          />
                          useOnTexture
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          list="game-face-tags"
                          placeholder="face tag"
                          value={selectedBone.face || ''}
                          onChange={(e) =>
                            onUpdateBone(selectedBone._uid || selectedBone.name, {
                              face: e.target.value.trim() || undefined,
                            })
                          }
                          className="w-full px-1.5 py-1 rounded bg-[#181a20] border border-white/10 text-[10px] font-mono text-slate-100"
                        />
                        <input
                          list="game-state-tags"
                          placeholder="state tag"
                          value={selectedBone.state || ''}
                          onChange={(e) =>
                            onUpdateBone(selectedBone._uid || selectedBone.name, {
                              state: e.target.value.trim() || undefined,
                            })
                          }
                          className="w-full px-1.5 py-1 rounded bg-[#181a20] border border-white/10 text-[10px] font-mono text-slate-100"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="text-[11px] text-slate-500">
                Select a bone or cube to edit properties.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Half: OUTLINER (matches Blockbench Outliner right below Transform/Bone) */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="px-2.5 py-1.5 bg-[#15171c] border-b border-white/10 flex items-center justify-between shrink-0">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            Outliner
          </span>
          <span className="text-[10px] font-mono tabular-nums text-slate-500">
            {totalCubes} / {bones.length}
          </span>
        </div>

        {/* Outliner Quick Action Bar */}
        <div className="px-2 py-1 border-b border-white/5 flex items-center justify-between gap-1 shrink-0">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => onAddBone(activeBoneForAdd?.name)}
              title="Add Group / Bone"
              className="p-1 rounded hover:bg-white/10 text-slate-300 hover:text-white"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
            {activeBoneForAdd && (
              <button
                type="button"
                onClick={() => onAddCube(activeBoneForAdd._uid || activeBoneForAdd.name)}
                title="Add Cube to Selected Bone"
                className="p-1 rounded hover:bg-white/10 text-slate-300 hover:text-white"
              >
                <Box className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setSearchQuery('');
            }}
            title="Search Outliner"
            className={`p-1 rounded hover:bg-white/10 ${
              searchOpen ? 'text-[#3e90ff]' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>
        </div>

        {searchOpen && (
          <div className="px-2 py-1 border-b border-white/5 shrink-0">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter bones / cubes / tags..."
              autoFocus
              className="w-full px-2 py-1 rounded bg-[#12141a] border border-white/10 text-[11px] text-slate-200 focus:outline-none focus:border-[#3e90ff]"
            />
          </div>
        )}

        {/* Tree */}
        <div className="flex-1 overflow-y-auto py-1">
          {(bonesByParent.get('__root__') || []).map((rootBone) => renderBoneBranch(rootBone, 0))}
          {bones.length === 0 && (
            <div className="p-3 text-[11px] text-slate-500 text-center">
              No bones yet. Click + Group to start.
            </div>
          )}
        </div>

        {/* UV Resolution Footer */}
        <div className="px-2.5 py-1.5 border-t border-white/10 bg-[#15171c] flex items-center justify-between text-[10px] shrink-0">
          <span className="text-slate-400">UV Size</span>
          <div className="flex items-center gap-1 font-mono tabular-nums text-slate-200">
            <input
              type="number"
              min={1}
              max={512}
              value={texW}
              onChange={(e) => onUpdateTexSize(Math.max(1, Number(e.target.value) || 16), texH)}
              className="w-10 px-1 py-0.5 rounded bg-[#111318] border border-white/10 text-right focus:outline-none focus:border-[#3e90ff]"
            />
            <span className="text-slate-500">×</span>
            <input
              type="number"
              min={1}
              max={512}
              value={texH}
              onChange={(e) => onUpdateTexSize(texW, Math.max(1, Number(e.target.value) || 16))}
              className="w-10 px-1 py-0.5 rounded bg-[#111318] border border-white/10 text-right focus:outline-none focus:border-[#3e90ff]"
            />
          </div>
        </div>
      </div>

      <datalist id="game-face-tags">
        {KNOWN_FACES.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      <datalist id="game-state-tags">
        {KNOWN_STATES.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </aside>
  );
};
