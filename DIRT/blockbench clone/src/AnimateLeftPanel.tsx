import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Film,
  Pause,
  Play,
  Plus,
  Search,
  Trash2,
  Waves,
} from 'lucide-react';
import type {
  AnimationClip,
  AnimationFile,
  KeyframeObject,
  MolangContext,
  TrackValue,
  Vec3Descriptor,
} from './types';

export interface SelectedKeyframeRef {
  boneName: string;
  channel: 'rotation' | 'position' | 'scale';
  timeKey: string;
}

interface AnimateLeftPanelProps {
  animFile: AnimationFile;
  activeAnimName: string | null;
  isPlaying: boolean;
  selectedBoneName: string;
  selectedKeyframe: SelectedKeyframeRef | null;
  animTime: number;
  blendFromAnimName: string | null;
  blendAlpha: number;
  molangCtx: MolangContext;
  onSelectAnim: (name: string) => void;
  onTogglePlayAnim: (name: string) => void;
  onCreateAnim: () => void;
  onDuplicateAnim: (name: string) => void;
  onDeleteAnim: (name: string) => void;
  onUpdateAnimClip: (name: string, patch: Partial<AnimationClip>, newName?: string) => void;
  onUpdateBoneTrack: (
    animName: string,
    boneName: string,
    channel: 'rotation' | 'position' | 'scale',
    value: TrackValue | undefined
  ) => void;
  onRenameKeyframe: (
    animName: string,
    boneName: string,
    channel: 'rotation' | 'position' | 'scale',
    oldTimeKey: string,
    newTimeKey: string
  ) => void;
  onSelectKeyframe: (ref: SelectedKeyframeRef | null) => void;
  onSetBlendFrom: (name: string | null) => void;
  onSetBlendAlpha: (alpha: number) => void;
  onUpdateMolangCtx: (patch: Partial<MolangContext>) => void;
}

export const AnimateLeftPanel: React.FC<AnimateLeftPanelProps> = ({
  animFile,
  activeAnimName,
  isPlaying,
  selectedBoneName,
  selectedKeyframe,
  animTime,
  blendFromAnimName,
  blendAlpha,
  molangCtx,
  onSelectAnim,
  onTogglePlayAnim,
  onCreateAnim,
  onDuplicateAnim,
  onDeleteAnim,
  onUpdateAnimClip,
  onUpdateBoneTrack,
  onRenameKeyframe,
  onSelectKeyframe,
  onSetBlendFrom,
  onSetBlendAlpha,
  onUpdateMolangCtx,
}) => {
  const [search, setSearch] = useState('');
  const [clipSettingsOpen, setClipSettingsOpen] = useState(true);
  const [molangOpen, setMolangOpen] = useState(true);

  const allAnimNames = Object.keys(animFile.animations || {});
  const animNames = allAnimNames.filter((n) => n.toLowerCase().includes(search.trim().toLowerCase()));
  const activeClip = activeAnimName ? animFile.animations[activeAnimName] : null;

  // Resolve keyframe inspector target
  const kfBone = selectedKeyframe?.boneName || selectedBoneName;
  const kfChannel = selectedKeyframe?.channel || 'rotation';
  const kfTrack: TrackValue | undefined = activeClip?.bones?.[kfBone]?.[kfChannel];
  const defaultVec: [number, number, number] = kfChannel === 'scale' ? [1, 1, 1] : [0, 0, 0];

  const isKfMap =
    kfTrack !== undefined && typeof kfTrack === 'object' && !Array.isArray(kfTrack);
  const kfMapObj = isKfMap
    ? (kfTrack as Record<string, Vec3Descriptor | KeyframeObject>)
    : null;
  const activeKfVal =
    selectedKeyframe && kfMapObj && kfMapObj[selectedKeyframe.timeKey] !== undefined
      ? kfMapObj[selectedKeyframe.timeKey]
      : undefined;

  const isStaticMolang =
    Array.isArray(kfTrack) || typeof kfTrack === 'string' || typeof kfTrack === 'number';
  const staticArr: [string | number, string | number, string | number] = Array.isArray(kfTrack)
    ? [kfTrack[0] ?? defaultVec[0], kfTrack[1] ?? defaultVec[1], kfTrack[2] ?? defaultVec[2]]
    : typeof kfTrack === 'string' || typeof kfTrack === 'number'
      ? [kfTrack, kfTrack, kfTrack]
      : [...defaultVec];

  const activeKfIsObj =
    activeKfVal !== undefined && !Array.isArray(activeKfVal) && typeof activeKfVal === 'object';
  const activeKfObj = activeKfIsObj ? (activeKfVal as KeyframeObject) : null;
  const activeKfRawVec = activeKfObj
    ? (activeKfObj.post ?? activeKfObj.vector ?? activeKfObj.pre ?? defaultVec)
    : (activeKfVal ?? defaultVec);
  const activeKfVec: [string | number, string | number, string | number] = Array.isArray(
    activeKfRawVec
  )
    ? [
        activeKfRawVec[0] ?? defaultVec[0],
        activeKfRawVec[1] ?? defaultVec[1],
        activeKfRawVec[2] ?? defaultVec[2],
      ]
    : typeof activeKfRawVec === 'string' || typeof activeKfRawVec === 'number'
      ? [activeKfRawVec, activeKfRawVec, activeKfRawVec]
      : [...defaultVec];

  const axisColors = ['text-rose-400', 'text-emerald-400', 'text-sky-400'];

  const shortClipName = (full: string) => {
    const parts = full.split('.');
    return parts.length >= 3 ? parts.slice(2).join('.') : full;
  };

  return (
    <aside className="w-72 shrink-0 bg-[#1a1c22] border-r border-white/10 flex flex-col h-full min-h-0 select-none overflow-hidden">
      {/* ANIMATIONS Section */}
      <div className="flex flex-col border-b border-white/10 max-h-[42%] min-h-[140px] shrink-0">
        <div className="px-2.5 py-1.5 bg-[#15171c] border-b border-white/10 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            Animations
          </span>
          <button
            type="button"
            onClick={onCreateAnim}
            title="Add new animation clip"
            className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#3e90ff]/20 hover:bg-[#3e90ff]/35 text-sky-200 text-[10px] font-medium transition-colors"
          >
            <Plus className="w-3 h-3" />
            New
          </button>
        </div>

        <div className="px-2 py-1.5 border-b border-white/5 shrink-0">
          <div className="relative">
            <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter clips..."
              className="w-full pl-6 pr-2 py-1 rounded bg-[#12141a] border border-white/10 text-[11px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-[#3e90ff]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto py-1">
          {animNames.map((name) => {
            const clip = animFile.animations[name];
            const isActive = name === activeAnimName;
            return (
              <div
                key={name}
                onClick={() => onSelectAnim(name)}
                className={`group flex items-center justify-between gap-1.5 px-2.5 py-1.5 text-[11px] cursor-pointer transition-colors ${
                  isActive
                    ? 'bg-[#3e90ff]/20 text-white'
                    : 'text-slate-300 hover:bg-white/[0.05]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Film className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-[#3e90ff]' : 'text-slate-500'}`} />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[11px] leading-tight">
                      {shortClipName(name)}
                    </div>
                    <div className="truncate font-mono text-[9px] text-slate-500 tabular-nums">
                      {Number(clip.animation_length ?? 1).toFixed(2)}s · {clip.loop ? 'loop' : 'once'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDuplicateAnim(name);
                    }}
                    title="Duplicate clip"
                    className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-white/10 text-slate-400 hover:text-white"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                  {allAnimNames.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteAnim(name);
                      }}
                      title="Delete clip"
                      className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePlayAnim(name);
                    }}
                    title={isActive && isPlaying ? 'Pause' : 'Play clip'}
                    className={`p-1 rounded transition-colors ${
                      isActive && isPlaying
                        ? 'bg-[#3e90ff] text-white'
                        : 'text-slate-400 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {isActive && isPlaying ? (
                      <Pause className="w-3 h-3" />
                    ) : (
                      <Play className="w-3 h-3" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Active Clip Settings */}
        {activeClip && activeAnimName && (
          <div className="border-t border-white/10 bg-[#17191f] shrink-0">
            <button
              type="button"
              onClick={() => setClipSettingsOpen((v) => !v)}
              className="w-full px-2.5 py-1 flex items-center justify-between text-[10px] text-slate-400 hover:text-slate-200"
            >
              <span>Clip Settings</span>
              {clipSettingsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            </button>
            {clipSettingsOpen && (
              <div className="px-2.5 pb-2 space-y-1.5 text-[11px]">
                <input
                  type="text"
                  key={activeAnimName}
                  defaultValue={activeAnimName}
                  onBlur={(e) => {
                    const next = e.target.value.trim();
                    if (next && next !== activeAnimName) {
                      onUpdateAnimClip(activeAnimName, {}, next);
                    }
                  }}
                  title="Animation identifier (blur to rename)"
                  className="w-full px-2 py-1 rounded bg-[#12141a] border border-white/10 font-mono text-[10px] text-slate-200 focus:outline-none focus:border-[#3e90ff]"
                />
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1 bg-[#12141a] border border-white/10 rounded px-1.5 py-0.5 text-[10px] font-mono tabular-nums">
                    <span className="text-slate-500">Len</span>
                    <input
                      type="number"
                      min={0.05}
                      step={0.05}
                      value={Number(activeClip.animation_length ?? 1.0)}
                      onChange={(e) =>
                        onUpdateAnimClip(activeAnimName, {
                          animation_length: Math.max(0.05, Number(e.target.value) || 0.25),
                        })
                      }
                      className="w-12 bg-transparent text-right text-slate-100 focus:outline-none"
                    />
                    <span className="text-slate-500">s</span>
                  </label>
                  <label className="flex items-center gap-1 text-[10px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(activeClip.loop)}
                      onChange={(e) => onUpdateAnimClip(activeAnimName, { loop: e.target.checked })}
                      className="accent-[#3e90ff]"
                    />
                    Loop
                  </label>
                  <label className="flex items-center gap-1 text-[10px] text-slate-300 cursor-pointer" title="Override previous animations">
                    <input
                      type="checkbox"
                      checked={Boolean(activeClip.override_previous_animation)}
                      onChange={(e) =>
                        onUpdateAnimClip(activeAnimName, {
                          override_previous_animation: e.target.checked,
                        })
                      }
                      className="accent-[#3e90ff]"
                    />
                    Override
                  </label>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* KEYFRAME Inspector Section */}
      <div className="border-b border-white/10 flex flex-col shrink-0">
        <div className="px-2.5 py-1.5 bg-[#15171c] border-b border-white/10 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            Keyframe
          </span>
          {activeAnimName && (
            <span className="text-[10px] font-mono text-sky-300 truncate max-w-[140px]">
              {kfBone} · {kfChannel}
            </span>
          )}
        </div>

        <div className="p-2.5 space-y-2 text-[11px]">
          {activeAnimName && selectedKeyframe && activeKfVal !== undefined && kfMapObj ? (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                <label className="flex items-center bg-[#12141a] border border-white/10 rounded px-1.5 py-1 focus-within:border-[#3e90ff]">
                  <span className="text-[10px] font-mono text-slate-500 mr-1">Time</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    key={`${kfBone}_${kfChannel}_${selectedKeyframe.timeKey}`}
                    defaultValue={Number.parseFloat(selectedKeyframe.timeKey) || 0}
                    onBlur={(e) => {
                      const nextNum = Math.max(0, Number(e.target.value) || 0);
                      const nextKey = nextNum.toFixed(2);
                      if (nextKey !== selectedKeyframe.timeKey) {
                        onRenameKeyframe(
                          activeAnimName,
                          kfBone,
                          kfChannel,
                          selectedKeyframe.timeKey,
                          nextKey
                        );
                      }
                    }}
                    className="w-full bg-transparent text-right font-mono tabular-nums text-slate-100 focus:outline-none"
                  />
                </label>

                <select
                  value={activeKfObj?.lerp_mode || 'linear'}
                  onChange={(e) => {
                    const mode = e.target.value as 'linear' | 'catmullrom' | 'step';
                    const mapCopy = { ...kfMapObj };
                    mapCopy[selectedKeyframe.timeKey] =
                      mode === 'linear' && !activeKfObj?.pre
                        ? (activeKfVec as [number | string, number | string, number | string])
                        : {
                            ...(activeKfObj || {}),
                            post: activeKfVec as Vec3Descriptor,
                            lerp_mode: mode,
                          };
                    onUpdateBoneTrack(activeAnimName, kfBone, kfChannel, mapCopy);
                  }}
                  className="bg-[#12141a] border border-white/10 rounded px-1.5 py-1 text-[10px] text-slate-200 focus:outline-none focus:border-[#3e90ff]"
                >
                  <option value="linear">Linear</option>
                  <option value="catmullrom">Smooth (Catmull)</option>
                  <option value="step">Step</option>
                </select>
              </div>

              <div className="space-y-1">
                {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                  <label
                    key={axis}
                    className="flex items-center bg-[#12141a] border border-white/10 rounded px-1.5 py-1 focus-within:border-[#3e90ff]"
                  >
                    <span className={`text-[10px] font-mono font-bold mr-2 w-3 ${axisColors[idx]}`}>
                      {axis}
                    </span>
                    <input
                      type="text"
                      value={String(activeKfVec[idx] ?? 0)}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const parsed = /^[+-]?(\d+\.?\d*|\.\d+)$/.test(raw.trim())
                          ? Number(raw.trim())
                          : raw;
                        const nextVec: [number | string, number | string, number | string] = [
                          activeKfVec[0] ?? 0,
                          activeKfVec[1] ?? 0,
                          activeKfVec[2] ?? 0,
                        ];
                        nextVec[idx] = parsed;
                        const mapCopy = { ...kfMapObj };
                        mapCopy[selectedKeyframe.timeKey] = activeKfObj
                          ? { ...activeKfObj, post: nextVec }
                          : nextVec;
                        onUpdateBoneTrack(activeAnimName, kfBone, kfChannel, mapCopy);
                      }}
                      className="w-full bg-transparent font-mono text-[11px] tabular-nums text-slate-100 focus:outline-none"
                    />
                  </label>
                ))}
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <button
                  type="button"
                  onClick={() => onUpdateBoneTrack(activeAnimName, kfBone, kfChannel, [...defaultVec])}
                  className="text-[10px] text-amber-300/90 hover:text-amber-200 flex items-center gap-1"
                  title="Convert this channel to a continuous Molang expression"
                >
                  <Waves className="w-3 h-3" />
                  To Molang
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const mapCopy = { ...kfMapObj };
                    delete mapCopy[selectedKeyframe.timeKey];
                    onUpdateBoneTrack(
                      activeAnimName,
                      kfBone,
                      kfChannel,
                      Object.keys(mapCopy).length > 0 ? mapCopy : undefined
                    );
                    onSelectKeyframe(null);
                  }}
                  className="text-[10px] text-rose-400 hover:text-rose-300 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  Delete
                </button>
              </div>
            </>
          ) : activeAnimName && isStaticMolang ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px]">
                <span className="flex items-center gap-1 text-amber-300">
                  <Waves className="w-3 h-3" />
                  Molang / Static Expression
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const tKey = animTime.toFixed(2);
                    onUpdateBoneTrack(activeAnimName, kfBone, kfChannel, {
                      [tKey]: [...staticArr] as Vec3Descriptor,
                    });
                    onSelectKeyframe({ boneName: kfBone, channel: kfChannel, timeKey: tKey });
                  }}
                  className="text-sky-300 hover:text-sky-200"
                >
                  To Keyframes
                </button>
              </div>
              {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                <label
                  key={axis}
                  className="flex items-center bg-[#12141a] border border-white/10 rounded px-1.5 py-1 focus-within:border-[#3e90ff]"
                >
                  <span className={`text-[10px] font-mono font-bold mr-2 w-3 ${axisColors[idx]}`}>
                    {axis}
                  </span>
                  <input
                    type="text"
                    value={String(staticArr[idx])}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const parsed = /^[+-]?(\d+\.?\d*|\.\d+)$/.test(raw.trim())
                        ? Number(raw.trim())
                        : raw;
                      const next: [number | string, number | string, number | string] = [
                        staticArr[0],
                        staticArr[1],
                        staticArr[2],
                      ];
                      next[idx] = parsed;
                      onUpdateBoneTrack(activeAnimName, kfBone, kfChannel, next);
                    }}
                    className="w-full bg-transparent font-mono text-[10px] text-slate-100 focus:outline-none"
                  />
                </label>
              ))}
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span>e.g. math.sin(q.anim_time*180)*15</span>
                <button
                  type="button"
                  onClick={() => onUpdateBoneTrack(activeAnimName, kfBone, kfChannel, undefined)}
                  className="text-rose-400 hover:text-rose-300 shrink-0 ml-1"
                >
                  Clear
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2 py-1 text-center">
              <div className="text-[11px] text-slate-500">
                Click a diamond on the timeline, or add a keyframe / Molang expression.
              </div>
              {activeAnimName && (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const tKey = animTime.toFixed(2);
                      const baseMap = kfMapObj ? { ...kfMapObj } : {};
                      if (!baseMap[tKey]) baseMap[tKey] = [...defaultVec];
                      onUpdateBoneTrack(activeAnimName, kfBone, kfChannel, baseMap);
                      onSelectKeyframe({ boneName: kfBone, channel: kfChannel, timeKey: tKey });
                    }}
                    className="flex-1 py-1 rounded text-[10px] bg-[#3e90ff]/20 hover:bg-[#3e90ff]/35 text-sky-200 border border-[#3e90ff]/30"
                  >
                    + Key @ {animTime.toFixed(2)}s
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateBoneTrack(activeAnimName, kfBone, kfChannel, [...defaultVec])
                    }
                    className="flex-1 py-1 rounded text-[10px] bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/30"
                  >
                    Molang Track
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* VARIABLE PLACEHOLDERS (Molang Variables & Crossfade) */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <button
          type="button"
          onClick={() => setMolangOpen((o) => !o)}
          className="px-2.5 py-1.5 bg-[#15171c] border-b border-white/10 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-300 shrink-0"
        >
          <span>Molang Variables</span>
          {molangOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>

        {molangOpen && (
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 text-[11px]">
            <div className="space-y-1">
              <div className="flex justify-between font-mono text-[10px]">
                <span className="text-slate-400">q.ground_speed</span>
                <span className="text-slate-200 tabular-nums">{molangCtx.groundSpeed.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={10}
                step={0.1}
                value={molangCtx.groundSpeed}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  onUpdateMolangCtx({
                    groundSpeed: v,
                    movementSpeed: v,
                    modifiedMoveSpeed: Math.min(1.5, v / 4.2),
                    isMoving: v > 0.1,
                  });
                }}
                className="w-full accent-[#3e90ff]"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between font-mono text-[10px]">
                <span className="text-slate-400">q.yaw_speed</span>
                <span className="text-slate-200 tabular-nums">{molangCtx.yawSpeed.toFixed(0)}</span>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                step={5}
                value={molangCtx.yawSpeed}
                onChange={(e) => onUpdateMolangCtx({ yawSpeed: Number(e.target.value) })}
                className="w-full accent-[#3e90ff]"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between font-mono text-[10px]">
                <span className="text-slate-400">q.aim_pitch</span>
                <span className="text-slate-200 tabular-nums">{(molangCtx.aimPitch ?? 0).toFixed(0)}°</span>
              </div>
              <input
                type="range"
                min={-75}
                max={75}
                step={1}
                value={molangCtx.aimPitch ?? 0}
                onChange={(e) => onUpdateMolangCtx({ aimPitch: Number(e.target.value) })}
                className="w-full accent-[#3e90ff]"
              />
            </div>

            <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
              {(
                [
                  ['isOnGround', 'is_on_ground'],
                  ['isMoving', 'is_moving'],
                  ['isInWater', 'is_in_water'],
                  ['isFrozen', 'is_frozen'],
                  ['isAggro', 'is_aggro'],
                ] as const
              ).map(([k, label]) => (
                <label key={k} className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(molangCtx[k])}
                    onChange={(e) => onUpdateMolangCtx({ [k]: e.target.checked })}
                    className="accent-[#3e90ff]"
                  />
                  {label}
                </label>
              ))}
            </div>

            <div className="pt-2 border-t border-white/10 space-y-1.5">
              <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                Crossfade Blend
              </span>
              <select
                value={blendFromAnimName || ''}
                onChange={(e) => onSetBlendFrom(e.target.value || null)}
                className="w-full px-1.5 py-1 rounded bg-[#12141a] border border-white/10 text-[10px] font-mono text-slate-200"
              >
                <option value="">None (100% active clip)</option>
                {allAnimNames.map((n) => (
                  <option key={n} value={n}>
                    From: {shortClipName(n)}
                  </option>
                ))}
              </select>
              {blendFromAnimName && (
                <div className="space-y-0.5">
                  <div className="flex justify-between font-mono text-[10px]">
                    <span className="text-slate-400">Weight</span>
                    <span className="text-sky-300 tabular-nums">{(blendAlpha * 100).toFixed(0)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={blendAlpha}
                    onChange={(e) => onSetBlendAlpha(Number(e.target.value))}
                    className="w-full accent-[#3e90ff]"
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
