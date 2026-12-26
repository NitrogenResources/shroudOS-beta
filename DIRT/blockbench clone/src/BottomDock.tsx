import React, { useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Eye,
  Flashlight,
  Hand,
  Layers,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import type { ParsedAnimationClip } from './gameEngine';
import type {
  AmbientPreset,
  EditorMode,
  GameBlockDef,
  GameCatalog,
  GeoBone,
  RenderPipelineMode,
  SimSettings,
} from './types';

interface BottomDockProps {
  editorMode: EditorMode;
  sim: SimSettings;
  blockDef: GameBlockDef | null;
  catalog: GameCatalog | null;
  onUpdateSim: (patch: Partial<SimSettings>) => void;
  // Animation playback
  activeClip: ParsedAnimationClip | null;
  selectedBone: GeoBone | null;
  isPlaying: boolean;
  animTime: number;
  playbackSpeed: number;
  onTogglePlay: () => void;
  onScrubTime: (t: number) => void;
  onChangeSpeed: (s: number) => void;
}

export const BottomDock: React.FC<BottomDockProps> = ({
  editorMode,
  sim,
  blockDef,
  catalog,
  onUpdateSim,
  activeClip,
  selectedBone,
  isPlaying,
  animTime,
  playbackSpeed,
  onTogglePlay,
  onScrubTime,
  onChangeSpeed,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [showStateDrawer, setShowStateDrawer] = useState(false);

  const clipLen = Math.max(0.05, activeClip?.length || 1.0);
  const boneName = selectedBone?.name || '';
  const boneTrackSet = boneName && activeClip ? activeClip.bones.get(boneName) : null;
  const keyTimes = new Set<number>();
  if (boneTrackSet) {
    for (const tl of [boneTrackSet.rotation, boneTrackSet.position, boneTrackSet.scale]) {
      if (tl) {
        for (const kf of tl) keyTimes.add(kf.t);
      }
    }
  }

  const toolItems = (catalog?.items || []).filter((it) => it.category === 'tool');
  const otherItems = (catalog?.items || []).filter((it) => it.category !== 'tool');
  const heldBlocks = catalog?.blocks || [];

  return (
    <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center max-w-[96%] w-max">
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        className="pointer-events-auto mb-1 flex items-center gap-1 px-2.5 py-0.5 rounded-t bg-[#161922] border border-b-0 border-white/10 text-[11px] text-slate-300 hover:text-white transition-colors whitespace-nowrap"
      >
        {collapsed ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        {collapsed ? 'Show Simulation & Timeline' : 'Hide Dock'}
      </button>

      {!collapsed && (
        <div className="pointer-events-auto bg-[#14171e]/95 border border-white/12 rounded-lg shadow-2xl px-3 py-2 flex flex-col gap-2">
          {/* Animation Scrubber Row */}
          {editorMode === 'animation' && (
            <div className="flex items-center gap-3 pb-1.5 border-b border-white/10">
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={onTogglePlay}
                  className="p-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors"
                  title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => onScrubTime(0)}
                  className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                  title="Reset to 0.00s"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="relative flex-1 min-w-[240px] sm:min-w-[340px] flex items-center">
                <input
                  type="range"
                  min={0}
                  max={clipLen}
                  step={0.01}
                  value={Math.min(clipLen, animTime)}
                  onChange={(e) => onScrubTime(Number(e.target.value))}
                  className="w-full accent-amber-500 cursor-pointer relative z-10"
                />
                {/* Keyframe diamond markers */}
                <div className="pointer-events-none absolute inset-x-2 top-1/2 -translate-y-1/2 h-3">
                  {Array.from(keyTimes).map((t) => {
                    const pct = Math.max(0, Math.min(100, (t / clipLen) * 100));
                    return (
                      <span
                        key={t}
                        style={{ left: `${pct}%` }}
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rotate-45 bg-cyan-400/90 border border-slate-950"
                      />
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs font-mono tabular-nums text-slate-200 w-24 text-right">
                  {animTime.toFixed(2)}s / {clipLen.toFixed(2)}s
                </span>
                <select
                  value={playbackSpeed}
                  onChange={(e) => onChangeSpeed(Number(e.target.value))}
                  className="bg-slate-900 border border-white/10 rounded px-1.5 py-0.5 text-[11px] font-mono text-slate-200"
                >
                  <option value={0.25}>0.25×</option>
                  <option value={0.5}>0.5×</option>
                  <option value={1}>1.0×</option>
                  <option value={1.5}>1.5×</option>
                  <option value={2}>2.0×</option>
                </select>
              </div>
            </div>
          )}

          {/* In-Game 1st-Person Viewmodel Preview Controls */}
          {sim.viewmodelPreview && (
            <div className="flex flex-wrap items-center gap-2 pb-1.5 border-b border-white/10 text-xs">
              <button
                type="button"
                onClick={() => onUpdateSim({ firstPersonCamera: !sim.firstPersonCamera })}
                title="Lock camera to exact in-game 65° FOV 1st-person perspective (or uncheck for Free Orbit)"
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  sim.firstPersonCamera
                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                    : 'bg-slate-900 border-white/10 text-slate-300 hover:text-white'
                }`}
              >
                <Eye className="w-3 h-3" />
                {sim.firstPersonCamera ? '1st-Person Cam (65°)' : 'Free Orbit Cam'}
              </button>

              <button
                type="button"
                onClick={() => onUpdateSim({ viewmodelLayerIdle: !sim.viewmodelLayerIdle })}
                title="Layer animation.hand.idle underneath swing/shoot/reload additive clips just like in-game"
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  sim.viewmodelLayerIdle
                    ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                    : 'bg-slate-900 border-white/10 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Layers className="w-3 h-3" />
                Layer hand.idle
              </button>

              <button
                type="button"
                onClick={() => onUpdateSim({ viewmodelWalkBob: !sim.viewmodelWalkBob })}
                title="Simulate procedural walk-cycle viewmodel sway"
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  sim.viewmodelWalkBob
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                    : 'bg-slate-900 border-white/10 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Activity className="w-3 h-3" />
                Walk Bob
              </button>

              <label className="flex items-center gap-1.5 text-slate-300 ml-auto">
                <span className="text-[11px] text-slate-400 whitespace-nowrap">Held Item</span>
                <select
                  value={sim.heldItemId}
                  onChange={(e) => onUpdateSim({ heldItemId: e.target.value })}
                  className="bg-slate-900 border border-white/10 rounded px-2 py-1 text-[11px] font-medium text-slate-200 max-w-[190px]"
                >
                  <option value="">Empty Hand</option>
                  {toolItems.length > 0 && (
                    <optgroup label="Weapons & Tools">
                      {toolItems.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name || it.id}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {otherItems.length > 0 && (
                    <optgroup label="Other Items">
                      {otherItems.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name || it.id}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {heldBlocks.length > 0 && (
                    <optgroup label="Blocks">
                      {heldBlocks.map((b) => (
                        <option key={`block:${b.id}`} value={`block:${b.id}`}>
                          {b.name || b.id}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
            </div>
          )}

          {/* Optional Block State / Meta Popover Strip */}
          {showStateDrawer && (
            <div className="flex flex-wrap items-center gap-3 pb-1.5 border-b border-white/10 text-xs">
              <label className="flex items-center gap-1.5 text-slate-300">
                <span className="text-[11px] text-slate-400">Facing</span>
                <select
                  value={sim.facing}
                  onChange={(e) => onUpdateSim({ facing: Number(e.target.value) })}
                  className="bg-slate-900 border border-white/10 rounded px-1.5 py-0.5 text-[11px] font-mono text-slate-200"
                >
                  <option value={0}>0 (South)</option>
                  <option value={1}>1 (West)</option>
                  <option value={2}>2 (North)</option>
                  <option value={3}>3 (East)</option>
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sim.isOpen}
                  onChange={(e) => onUpdateSim({ isOpen: e.target.checked })}
                  className="accent-amber-500"
                />
                state:open
              </label>

              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sim.isTopPart}
                  onChange={(e) => onUpdateSim({ isTopPart: e.target.checked })}
                  className="accent-amber-500"
                />
                state:top/head
              </label>

              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sim.isPoweredOn}
                  onChange={(e) => onUpdateSim({ isPoweredOn: e.target.checked })}
                  className="accent-amber-500"
                />
                useOnTexture (on)
              </label>

              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sim.hasBlade}
                  onChange={(e) => onUpdateSim({ hasBlade: e.target.checked })}
                  className="accent-amber-500"
                />
                has_blade
              </label>

              {blockDef?.shape === 'painting' && (
                <label className="flex items-center gap-1.5 text-slate-300">
                  <span className="text-[11px] text-slate-400">Variant</span>
                  <select
                    value={sim.variantIndex}
                    onChange={(e) => onUpdateSim({ variantIndex: Number(e.target.value) })}
                    className="bg-slate-900 border border-white/10 rounded px-1.5 py-0.5 text-[11px] font-mono text-slate-200"
                  >
                    <option value={0}>0</option>
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                    <option value={3}>3</option>
                  </select>
                </label>
              )}
            </div>
          )}

          {/* Main Game Shader & Pipeline Simulation Strip */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={sim.renderMode}
              onChange={(e) =>
                onUpdateSim({ renderMode: e.target.value as RenderPipelineMode })
              }
              title="Game Rendering Pipeline"
              className="bg-slate-900 border border-white/10 rounded px-2 py-1 text-[11px] font-medium text-slate-200 whitespace-nowrap"
            >
              <option value="entity_bedrock">Entity (Bedrock UV/Flip)</option>
              <option value="block_entity">Block Entity (Unified)</option>
              <option value="block_model">Block Model (Quads/Faces)</option>
            </select>

            <select
              value={sim.ambientPreset}
              onChange={(e) => {
                const preset = e.target.value as AmbientPreset;
                onUpdateSim({
                  ambientPreset: preset,
                  lightsOut: preset === 'lights_out',
                });
              }}
              title="In-Game Environment Lighting"
              className="bg-slate-900 border border-white/10 rounded px-2 py-1 text-[11px] font-medium text-slate-200 whitespace-nowrap"
            >
              <option value="studio">Env: Studio</option>
              <option value="backrooms">Env: Backrooms</option>
              <option value="dream">Env: Dream</option>
              <option value="lights_out">Env: Lights Out</option>
            </select>

            <button
              type="button"
              onClick={() => onUpdateSim({ lightsOut: !sim.lightsOut })}
              className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                sim.lightsOut
                  ? 'bg-rose-500/20 border-rose-500/50 text-rose-200'
                  : 'bg-slate-900 border-white/10 text-slate-300 hover:text-white'
              }`}
            >
              Lights Out
            </button>

            <button
              type="button"
              onClick={() => onUpdateSim({ retroPosterize: !sim.retroPosterize })}
              className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                sim.retroPosterize
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                  : 'bg-slate-900 border-white/10 text-slate-300 hover:text-white'
              }`}
            >
              Retro 32-Step
            </button>

            <button
              type="button"
              onClick={() => onUpdateSim({ flashlightOn: !sim.flashlightOn })}
              className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                sim.flashlightOn
                  ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                  : 'bg-slate-900 border-white/10 text-slate-300 hover:text-white'
              }`}
            >
              <Flashlight className="w-3 h-3" />
              Flashlight
            </button>

            <span className="h-4 w-px bg-white/10" aria-hidden="true" />

            <button
              type="button"
              onClick={() => onUpdateSim({ showWireframe: !sim.showWireframe })}
              className={`px-2 py-1 rounded text-[11px] border transition-colors whitespace-nowrap shrink-0 ${
                sim.showWireframe
                  ? 'bg-slate-700 border-white/25 text-white'
                  : 'bg-slate-900 border-white/10 text-slate-400 hover:text-slate-200'
              }`}
            >
              Wire
            </button>

            <button
              type="button"
              onClick={() => onUpdateSim({ showPivots: !sim.showPivots })}
              className={`px-2 py-1 rounded text-[11px] border transition-colors whitespace-nowrap shrink-0 ${
                sim.showPivots
                  ? 'bg-slate-700 border-white/25 text-white'
                  : 'bg-slate-900 border-white/10 text-slate-400 hover:text-slate-200'
              }`}
            >
              Pivots
            </button>

            <button
              type="button"
              onClick={() => onUpdateSim({ showBlockBounds: !sim.showBlockBounds })}
              className={`px-2 py-1 rounded text-[11px] border transition-colors whitespace-nowrap shrink-0 ${
                sim.showBlockBounds
                  ? 'bg-sky-500/20 border-sky-500/40 text-sky-200'
                  : 'bg-slate-900 border-white/10 text-slate-400 hover:text-slate-200'
              }`}
            >
              1×1 Cage
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !sim.viewmodelPreview;
                onUpdateSim(
                  next
                    ? {
                        viewmodelPreview: true,
                        firstPersonCamera: true,
                        renderMode: 'block_entity',
                        showBlockBounds: false,
                      }
                    : {
                        viewmodelPreview: false,
                        firstPersonCamera: false,
                      }
                );
              }}
              title="Preview rig at exact in-game 1st-person viewmodel offset, camera FOV, additive idle layering, and held item"
              className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                sim.viewmodelPreview
                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                  : 'bg-slate-900 border-white/10 text-slate-300 hover:text-white'
              }`}
            >
              <Hand className="w-3 h-3" />
              1st-Person Hand
            </button>

            <button
              type="button"
              onClick={() => setShowStateDrawer((s) => !s)}
              className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] border transition-colors whitespace-nowrap shrink-0 ${
                showStateDrawer
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                  : 'bg-slate-900 border-white/10 text-slate-300 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" />
              State/Meta
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
