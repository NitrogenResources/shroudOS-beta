import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
  Waves,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { SelectedKeyframeRef } from './AnimateLeftPanel';
import { getBedrockGeoBody } from './gameEngine';
import type {
  AnimationClip,
  BedrockGeometryFile,
  KeyframeObject,
  TrackValue,
  Vec3Descriptor,
} from './types';

interface TimelineDockProps {
  geo: BedrockGeometryFile;
  activeAnimName: string | null;
  activeClip: AnimationClip | null;
  selectedBoneUid: string | null;
  selectedKeyframe: SelectedKeyframeRef | null;
  isPlaying: boolean;
  animTime: number;
  playbackSpeed: number;
  onTogglePlay: () => void;
  onScrubTime: (t: number) => void;
  onChangeSpeed: (s: number) => void;
  onSelectBone: (boneUid: string) => void;
  onSelectKeyframe: (ref: SelectedKeyframeRef | null) => void;
  onAddKeyframeAtTime: (boneName: string, channel: 'rotation' | 'position' | 'scale', t: number) => void;
  onMoveKeyframe: (
    boneName: string,
    channel: 'rotation' | 'position' | 'scale',
    oldTimeKey: string,
    newTimeKey: string
  ) => void;
}

const CHANNELS: ('rotation' | 'position' | 'scale')[] = ['rotation', 'position', 'scale'];
const CHANNEL_LABELS: Record<'rotation' | 'position' | 'scale', string> = {
  rotation: 'Rotation',
  position: 'Position',
  scale: 'Scale',
};

function formatTimecode(sec: number): string {
  const s = Math.max(0, sec);
  const whole = Math.floor(s);
  const frames = Math.round((s - whole) * 100);
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  return `${mins}:${String(rem).padStart(2, '0')}:${String(Math.min(99, frames)).padStart(2, '0')}`;
}

export const TimelineDock: React.FC<TimelineDockProps> = ({
  geo,
  activeAnimName,
  activeClip,
  selectedBoneUid,
  selectedKeyframe,
  isPlaying,
  animTime,
  playbackSpeed,
  onTogglePlay,
  onScrubTime,
  onChangeSpeed,
  onSelectBone,
  onSelectKeyframe,
  onAddKeyframeAtTime,
  onMoveKeyframe,
}) => {
  const [pxPerSec, setPxPerSec] = useState(140);
  const [expandedBones, setExpandedBones] = useState<Set<string>>(() => new Set());
  const laneScrollRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);
  const kfDragRef = useRef<{
    boneName: string;
    channel: 'rotation' | 'position' | 'scale';
    origKey: string;
    startClientX: number;
    startTime: number;
    previewTime: number;
  } | null>(null);
  const [dragPreview, setDragPreview] = useState<{
    boneName: string;
    channel: string;
    origKey: string;
    time: number;
  } | null>(null);

  const body = getBedrockGeoBody(geo);
  const bones = body?.bones || [];
  const clipLen = Math.max(0.25, Number(activeClip?.animation_length ?? 1.0));

  // Compute timeline span: show at least clipLen + 0.5s, and cover all keyframes
  let maxTime = Math.max(2.0, clipLen + 0.5);
  if (activeClip?.bones) {
    for (const tracks of Object.values(activeClip.bones)) {
      for (const ch of CHANNELS) {
        const val = tracks?.[ch];
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          for (const k of Object.keys(val)) {
            const t = Number.parseFloat(k);
            if (Number.isFinite(t) && t + 0.5 > maxTime) maxTime = t + 0.5;
          }
        }
      }
    }
  }
  const trackWidth = Math.max(600, Math.ceil(maxTime * pxPerSec));

  const isBoneExpanded = (boneName: string, boneUid: string) => {
    if (expandedBones.has(boneName)) return true;
    if (selectedBoneUid === boneUid) return true;
    const tr = activeClip?.bones?.[boneName];
    if (!tr) return false;
    return Boolean(tr.rotation || tr.position || tr.scale);
  };

  const toggleBoneExpand = (boneName: string) => {
    setExpandedBones((prev) => {
      const next = new Set(prev);
      if (next.has(boneName)) next.delete(boneName);
      else next.add(boneName);
      return next;
    });
  };

  const clientXToTime = (clientX: number, el: HTMLElement): number => {
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    return Math.max(0, Math.min(maxTime, x / pxPerSec));
  };

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    scrubbingRef.current = true;
    onScrubTime(Math.round(clientXToTime(e.clientX, e.currentTarget) * 100) / 100);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleRulerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    onScrubTime(Math.round(clientXToTime(e.clientX, e.currentTarget) * 100) / 100);
  };

  const handleRulerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleKfPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    boneName: string,
    channel: 'rotation' | 'position' | 'scale',
    timeKey: string
  ) => {
    e.stopPropagation();
    const t = Number.parseFloat(timeKey);
    const startTime = Number.isFinite(t) ? t : 0;
    onSelectKeyframe({ boneName, channel, timeKey });
    onScrubTime(startTime);
    kfDragRef.current = {
      boneName,
      channel,
      origKey: timeKey,
      startClientX: e.clientX,
      startTime,
      previewTime: startTime,
    };
    setDragPreview({ boneName, channel, origKey: timeKey, time: startTime });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleKfPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = kfDragRef.current;
    if (!drag) return;
    e.stopPropagation();
    const snap = e.shiftKey ? 0.01 : 0.05;
    const rawT = drag.startTime + (e.clientX - drag.startClientX) / pxPerSec;
    const clamped = Math.max(0, Math.round(rawT / snap) * snap);
    drag.previewTime = clamped;
    setDragPreview({
      boneName: drag.boneName,
      channel: drag.channel,
      origKey: drag.origKey,
      time: clamped,
    });
  };

  const handleKfPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = kfDragRef.current;
    if (!drag) return;
    e.stopPropagation();
    kfDragRef.current = null;
    setDragPreview(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    const newKey = drag.previewTime.toFixed(2);
    if (newKey !== drag.origKey) {
      onMoveKeyframe(drag.boneName, drag.channel, drag.origKey, newKey);
    }
  };

  // Build ruler tick marks
  const majorStep = pxPerSec >= 180 ? 0.25 : pxPerSec >= 90 ? 0.5 : 1.0;
  const ticks: number[] = [];
  for (let t = 0; t <= maxTime + 0.001; t += majorStep) {
    ticks.push(Math.round(t * 100) / 100);
  }

  return (
    <section className="h-52 shrink-0 bg-[#1a1c22] border-t border-white/10 flex flex-col select-none min-w-0">
      {/* Timeline Header & Transport Bar */}
      <div className="h-8 px-2.5 bg-[#15171c] border-b border-white/10 flex items-center justify-between gap-3 shrink-0 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold uppercase tracking-wider text-slate-300">Timeline</span>
          <span className="font-mono text-[10px] text-slate-500 truncate max-w-[180px]">
            {activeAnimName || 'No clip'}
          </span>
        </div>

        {/* Center Transport Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onScrubTime(0)}
            title="Jump to Start"
            className="p-1 rounded hover:bg-white/10 text-slate-300 hover:text-white transition-colors"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            className={`px-2 py-1 rounded transition-colors ${
              isPlaying
                ? 'bg-[#3e90ff] text-white'
                : 'bg-[#252830] hover:bg-[#3e90ff] text-slate-100 hover:text-white'
            }`}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => onScrubTime(clipLen)}
            title="Jump to End"
            className="p-1 rounded hover:bg-white/10 text-slate-300 hover:text-white transition-colors"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right Zoom + Speed + Time Readout */}
        <div className="flex items-center gap-2 shrink-0">
          <select
            value={playbackSpeed}
            onChange={(e) => onChangeSpeed(Number(e.target.value))}
            title="Playback Speed"
            className="bg-[#12141a] border border-white/10 rounded px-1.5 py-0.5 text-[10px] font-mono text-slate-200"
          >
            <option value={0.25}>0.25×</option>
            <option value={0.5}>0.5×</option>
            <option value={1}>1.0×</option>
            <option value={1.5}>1.5×</option>
            <option value={2}>2.0×</option>
          </select>

          <div className="hidden sm:flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPxPerSec((z) => Math.max(60, z - 25))}
              className="p-0.5 text-slate-400 hover:text-white"
              title="Zoom Out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={60}
              max={320}
              step={10}
              value={pxPerSec}
              onChange={(e) => setPxPerSec(Number(e.target.value))}
              className="w-16 accent-[#3e90ff]"
            />
            <button
              type="button"
              onClick={() => setPxPerSec((z) => Math.min(320, z + 25))}
              className="p-0.5 text-slate-400 hover:text-white"
              title="Zoom In"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <span className="font-mono text-[10px] tabular-nums text-sky-300 w-24 text-right">
            {animTime.toFixed(2)}s / {clipLen.toFixed(2)}s
          </span>
        </div>
      </div>

      {/* Scrollable Bone Rows + Synchronized Ruler & Lanes */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 overflow-y-auto flex min-w-0">
          {/* Fixed Left Bone / Channel Labels */}
          <div className="w-48 shrink-0 bg-[#17191f] border-r border-white/10 z-10">
            {/* Ruler corner */}
            <div className="h-6 px-2.5 border-b border-white/10 bg-[#14161b] flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-400 sticky top-0 z-20">
              <span>{formatTimecode(animTime)}</span>
              <span className="text-slate-600">/ {clipLen.toFixed(2)}s</span>
            </div>

            {bones.map((bone) => {
              const boneUid = bone._uid || bone.name;
              const isSelected = selectedBoneUid === boneUid;
              const expanded = isBoneExpanded(bone.name, boneUid);
              const boneTracks = activeClip?.bones?.[bone.name];

              return (
                <div key={boneUid}>
                  <div
                    onClick={() => onSelectBone(boneUid)}
                    className={`h-6 px-2 flex items-center gap-1 text-[11px] border-b border-white/[0.04] cursor-pointer ${
                      isSelected
                        ? 'bg-[#3e90ff]/20 text-white'
                        : 'text-slate-200 hover:bg-white/[0.04]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleBoneExpand(bone.name);
                      }}
                      className="p-0.5 text-slate-500 hover:text-white shrink-0"
                    >
                      {expanded ? (
                        <ChevronDown className="w-3 h-3" />
                      ) : (
                        <ChevronRight className="w-3 h-3" />
                      )}
                    </button>
                    <Folder className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className="truncate font-medium">{bone.name}</span>
                  </div>

                  {expanded &&
                    CHANNELS.map((ch) => {
                      const track: TrackValue | undefined = boneTracks?.[ch];
                      const isMolang =
                        Array.isArray(track) || typeof track === 'string' || typeof track === 'number';
                      const hasSelection =
                        selectedKeyframe?.boneName === bone.name && selectedKeyframe?.channel === ch;
                      return (
                        <div
                          key={ch}
                          className={`h-5 pl-7 pr-1.5 flex items-center justify-between text-[10px] border-b border-white/[0.03] ${
                            hasSelection ? 'bg-[#3e90ff]/10 text-sky-200' : 'text-slate-400'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 truncate">
                            <span>{CHANNEL_LABELS[ch]}</span>
                            {isMolang && (
                              <span title="Molang / Static expression track">
                                <Waves className="w-2.5 h-2.5 text-amber-400" />
                              </span>
                            )}
                          </span>
                          {activeAnimName && (
                            <button
                              type="button"
                              onClick={() => onAddKeyframeAtTime(bone.name, ch, animTime)}
                              title={`Add ${CHANNEL_LABELS[ch]} keyframe @ ${animTime.toFixed(2)}s`}
                              className="p-0.5 rounded hover:bg-[#3e90ff]/30 text-slate-500 hover:text-white transition-colors"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                </div>
              );
            })}
          </div>

          {/* Right Scrollable Time Ruler & Keyframe Lanes */}
          <div ref={laneScrollRef} className="flex-1 overflow-x-auto relative bg-[#1c1e24]">
            <div style={{ width: `${trackWidth}px` }} className="relative min-h-full">
              {/* Time Ruler */}
              <div
                onPointerDown={handleRulerPointerDown}
                onPointerMove={handleRulerPointerMove}
                onPointerUp={handleRulerPointerUp}
                onPointerCancel={handleRulerPointerUp}
                className="h-6 bg-[#14161b] border-b border-white/10 relative cursor-ew-resize sticky top-0 z-20"
              >
                {ticks.map((t) => (
                  <div
                    key={t}
                    style={{ left: `${t * pxPerSec}px` }}
                    className="absolute top-0 bottom-0 border-l border-white/15 pl-1 flex items-end pb-0.5 text-[9px] font-mono tabular-nums text-slate-400 pointer-events-none"
                  >
                    {t}
                  </div>
                ))}
                {/* Playhead handle cap */}
                <div
                  style={{ left: `${animTime * pxPerSec}px` }}
                  className="absolute top-0 bottom-0 -translate-x-1/2 w-2.5 flex flex-col items-center pointer-events-none"
                >
                  <div className="w-2.5 h-2.5 bg-[#3e90ff] rounded-b-sm shadow" />
                </div>
              </div>

              {/* Clip end shade */}
              <div
                style={{ left: `${clipLen * pxPerSec}px` }}
                className="absolute top-6 bottom-0 right-0 bg-black/25 border-l border-amber-500/35 pointer-events-none z-0"
              />

              {/* Subtle gridlines */}
              {ticks.map((t) => (
                <div
                  key={`grid_${t}`}
                  style={{ left: `${t * pxPerSec}px` }}
                  className="absolute top-6 bottom-0 border-l border-white/[0.04] pointer-events-none"
                />
              ))}

              {/* Bone & Channel Lanes */}
              {bones.map((bone) => {
                const boneUid = bone._uid || bone.name;
                const expanded = isBoneExpanded(bone.name, boneUid);
                const boneTracks = activeClip?.bones?.[bone.name];

                return (
                  <div key={boneUid}>
                    <div
                      onClick={() => onSelectBone(boneUid)}
                      className={`h-6 border-b border-white/[0.04] ${
                        selectedBoneUid === boneUid ? 'bg-[#3e90ff]/[0.06]' : ''
                      }`}
                    />

                    {expanded &&
                      CHANNELS.map((ch) => {
                        const track: TrackValue | undefined = boneTracks?.[ch];
                        const isMolang =
                          Array.isArray(track) ||
                          typeof track === 'string' ||
                          typeof track === 'number';
                        const isKfMap =
                          track !== undefined && typeof track === 'object' && !Array.isArray(track);
                        const entries: [string, Vec3Descriptor | KeyframeObject][] = isKfMap
                          ? Object.entries(track as Record<string, Vec3Descriptor | KeyframeObject>)
                          : [];

                        return (
                          <div
                            key={ch}
                            className="h-5 border-b border-white/[0.03] relative"
                          >
                            {isMolang && (
                              <div
                                style={{ width: `${clipLen * pxPerSec}px` }}
                                className="absolute inset-y-1.5 left-0 rounded-full bg-amber-500/20 border border-amber-500/40 pointer-events-none"
                              />
                            )}
                            {entries.map(([tKey, val]) => {
                              const isDraggingThis =
                                dragPreview &&
                                dragPreview.boneName === bone.name &&
                                dragPreview.channel === ch &&
                                dragPreview.origKey === tKey;
                              const tVal = isDraggingThis
                                ? dragPreview.time
                                : Number.parseFloat(tKey) || 0;
                              const isSelectedKf =
                                selectedKeyframe?.boneName === bone.name &&
                                selectedKeyframe?.channel === ch &&
                                selectedKeyframe?.timeKey === tKey;
                              const isObj = !Array.isArray(val) && typeof val === 'object' && val !== null;
                              const lerpMode = isObj ? (val as KeyframeObject).lerp_mode : 'linear';
                              const diamondColor = isSelectedKf
                                ? 'bg-amber-400 border-white scale-110'
                                : lerpMode === 'catmullrom'
                                  ? 'bg-violet-400 border-[#14161b]'
                                  : lerpMode === 'step'
                                    ? 'bg-emerald-400 border-[#14161b]'
                                    : 'bg-sky-400 border-[#14161b]';

                              return (
                                <button
                                  key={tKey}
                                  type="button"
                                  style={{ left: `${tVal * pxPerSec}px` }}
                                  onPointerDown={(e) => handleKfPointerDown(e, bone.name, ch, tKey)}
                                  onPointerMove={handleKfPointerMove}
                                  onPointerUp={handleKfPointerUp}
                                  onPointerCancel={handleKfPointerUp}
                                  title={`${bone.name} · ${CHANNEL_LABELS[ch]} @ ${tVal.toFixed(2)}s (${lerpMode || 'linear'}) — drag to retime (Shift = 0.01s)`}
                                  className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rotate-45 border transition-transform cursor-ew-resize z-10 hover:scale-125 ${diamondColor}`}
                                />
                              );
                            })}
                          </div>
                        );
                      })}
                  </div>
                );
              })}

              {/* Full-height Blue Playhead Line */}
              <div
                style={{ left: `${animTime * pxPerSec}px` }}
                className="absolute top-0 bottom-0 w-px bg-[#3e90ff] pointer-events-none z-20"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
