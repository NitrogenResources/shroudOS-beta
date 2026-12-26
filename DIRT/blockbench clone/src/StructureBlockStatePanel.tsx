import React from 'react';
import {
  FACING_NAMES,
  PIPE_AXIS_LABELS,
  SLAB_STATE_LABELS,
  formatMetaBadge,
  getLowTwoBits,
  getOnPlaceMetaMask,
  getRandomVariantShift,
  getVariantBits45,
  getVariantBits47,
  isBit4Active,
  isBit8TopHead,
  isPipeOrAxisBlock,
  isSlabBlock,
  resolveBlockPrimaryTex,
  setBit4Active,
  setBit8TopHead,
  setLowTwoBits,
  setVariantBits45,
  setVariantBits47,
} from './structureBuildHelpers';
import { CLASSIC_CAR_COLORS, CLASSIC_CAR_STYLES, getClassicCarBodyStyle } from '../../scripts/car_mesh.js';
import type { GameBlockDef } from './types';

interface StructureBlockStatePanelProps {
  blockId: string;
  blockDef?: GameBlockDef | null;
  meta: number;
  onChangeMeta: (nextMeta: number) => void;
  smartPlace?: boolean;
  onToggleSmartPlace?: (next: boolean) => void;
  compact?: boolean;
}

function resolveColorHex(b?: GameBlockDef | null): string {
  const col = b?.faces?.all?.color || b?.faces?.side?.color || b?.faces?.top?.color || b?.color;
  if (Array.isArray(col) && col.length >= 3) {
    const r = Math.max(0, Math.min(255, Math.round(col[0] * 255)));
    const g = Math.max(0, Math.min(255, Math.round(col[1] * 255)));
    const bl = Math.max(0, Math.min(255, Math.round(col[2] * 255)));
    return `rgb(${r},${g},${bl})`;
  }
  return '#7c8598';
}

export const StructureBlockStatePanel: React.FC<StructureBlockStatePanelProps> = ({
  blockId,
  blockDef,
  meta,
  onChangeMeta,
  smartPlace,
  onToggleSmartPlace,
  compact = false,
}) => {
  const isSlab = isSlabBlock(blockDef);
  const isPipe = isPipeOrAxisBlock(blockDef);
  const low2 = getLowTwoBits(meta);
  const bit4 = isBit4Active(meta);
  const bit8 = isBit8TopHead(meta);
  const var45 = getVariantBits45(meta);
  const onPlaceMask = getOnPlaceMetaMask(blockDef);
  const randVarShift = getRandomVariantShift(blockDef);
  const tex = resolveBlockPrimaryTex(blockDef, meta);
  const folder = blockDef?.entityRender ? 'entities' : 'blocks';
  const badge = formatMetaBadge(meta, blockDef);

  return (
    <div className={`space-y-2.5 ${compact ? 'text-[11px]' : 'text-xs'}`}>
      {/* Header */}
      <div className="flex items-center gap-2 rounded bg-[#0d0f13] border border-white/10 p-2">
        {tex ? (
          <img
            src={`/assets/textures/${folder}/${tex}`}
            alt={blockId}
            className="w-7 h-7 rounded-sm shrink-0 bg-slate-900 object-cover border border-white/10"
          />
        ) : (
          <span
            className="w-7 h-7 rounded-sm shrink-0 border border-white/10"
            style={{ backgroundColor: resolveColorHex(blockDef) }}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <span className="font-mono text-[11px] font-semibold text-amber-300 truncate">
              {blockId}
            </span>
            <span className="font-mono text-[10px] text-slate-400 shrink-0">
              meta {meta}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
            <span className="font-mono text-cyan-300">{badge}</span>
            {blockDef?.shape && (
              <span className="px-1 rounded bg-white/5 text-slate-400 font-mono">
                {blockDef.shape}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Facing N/E/S/W OR Pipe Axis Y/X/Z */}
      {!isSlab && !isPipe && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>Facing (R to cycle)</span>
            <span className="font-mono text-slate-500">bits 0–1</span>
          </div>
          <div className="grid grid-cols-4 gap-1 bg-[#0d0f13] p-0.5 rounded border border-white/10">
            {FACING_NAMES.map((dir, idx) => (
              <button
                key={dir}
                type="button"
                onClick={() => onChangeMeta(setLowTwoBits(meta, idx))}
                className={`py-1 rounded font-mono text-[10px] transition-colors ${
                  low2 === idx
                    ? 'bg-cyan-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                {idx}·{dir}
              </button>
            ))}
          </div>
        </div>
      )}

      {isPipe && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>Pipe Axis (R to cycle)</span>
            <span className="font-mono text-slate-500">bits 0–1</span>
          </div>
          <div className="grid grid-cols-3 gap-1 bg-[#0d0f13] p-0.5 rounded border border-white/10">
            {PIPE_AXIS_LABELS.map((lbl, idx) => (
              <button
                key={lbl}
                type="button"
                onClick={() => onChangeMeta(setLowTwoBits(meta, idx))}
                className={`py-1 rounded font-mono text-[10px] transition-colors ${
                  low2 === idx
                    ? 'bg-cyan-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Slab Bottom / Top / Double */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px] text-slate-400">
          <span className={isSlab ? 'text-amber-300 font-medium' : ''}>
            Slab Position{isSlab ? ' (R to cycle)' : ''}
          </span>
          <span className="font-mono text-slate-500">bits 0–1</span>
        </div>
        <div className="grid grid-cols-3 gap-1 bg-[#0d0f13] p-0.5 rounded border border-white/10">
          {SLAB_STATE_LABELS.map((lbl, idx) => (
            <button
              key={lbl}
              type="button"
              onClick={() => onChangeMeta(setLowTwoBits(meta, idx))}
              className={`py-1 rounded font-mono text-[10px] transition-colors ${
                low2 === idx
                  ? isSlab
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'bg-slate-700 text-slate-100 font-semibold'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              {lbl.split(' · ')[1]}
            </button>
          ))}
        </div>
      </div>

      {/* Bit 4 & Bit 8 Toggles (hidden for classic_car since bits 2–3 are body style and bits 4–7 are paint) */}
      {blockDef?.customMesh !== 'classic_car' && (
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onChangeMeta(setBit4Active(meta, !bit4))}
          className={`px-2 py-1.5 rounded border text-left transition-colors ${
            bit4
              ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
              : 'bg-[#0d0f13] border-white/10 text-slate-400 hover:border-white/25'
          }`}
        >
          <div className="text-[10px] font-semibold leading-tight">Open / Powered / Lit</div>
          <div className="font-mono text-[9px] opacity-75">bit 4 · {bit4 ? 'ON' : 'OFF'}</div>
        </button>

        <button
          type="button"
          onClick={() => onChangeMeta(setBit8TopHead(meta, !bit8))}
          className={`px-2 py-1.5 rounded border text-left transition-colors ${
            bit8
              ? 'bg-violet-500/20 border-violet-400/50 text-violet-200'
              : 'bg-[#0d0f13] border-white/10 text-slate-400 hover:border-white/25'
          }`}
        >
          <div className="text-[10px] font-semibold leading-tight">Top / Head</div>
          <div className="font-mono text-[9px] opacity-75">bit 8 · {bit8 ? 'ON' : 'OFF'}</div>
        </button>
      </div>
      )}

      {/* Classic 90s Car Body Style + 16-Color Factory Paint Picker OR standard Variant 0–3 */}
      {blockDef?.customMesh === 'classic_car' ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>
              Style: <span className="text-amber-300 font-medium">{CLASSIC_CAR_STYLES[getClassicCarBodyStyle(meta)]?.name}</span>
            </span>
            <span className="font-mono text-slate-500">bits 2–3</span>
          </div>
          <div className="grid grid-cols-4 gap-1 bg-[#0d0f13] p-0.5 rounded border border-white/10">
            {CLASSIC_CAR_STYLES.map((st: { id: string; name: string }, idx: number) => {
              const active = getClassicCarBodyStyle(meta) === idx;
              return (
                <button
                  key={st.id}
                  type="button"
                  title={st.name}
                  onClick={() => onChangeMeta((meta & ~12) | ((idx & 3) << 2))}
                  className={`py-1 rounded font-mono text-[10px] capitalize transition-colors ${
                    active
                      ? 'bg-amber-500 text-slate-950 font-bold'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {st.id}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>
              Paint: <span className="text-amber-300 font-medium">{CLASSIC_CAR_COLORS[getVariantBits47(meta)]?.name}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                const randStyle = Math.floor(Math.random() * CLASSIC_CAR_STYLES.length);
                const randColor = Math.floor(Math.random() * CLASSIC_CAR_COLORS.length);
                onChangeMeta((meta & 3) | ((randStyle & 3) << 2) | (randColor << 4));
              }}
              className="px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 hover:bg-cyan-500/30 font-mono text-[9px]"
            >
              Random
            </button>
          </div>
          <div className="grid grid-cols-8 gap-1 bg-[#0d0f13] p-1 rounded border border-white/10">
            {CLASSIC_CAR_COLORS.map((c: { name: string; hex: string }, idx: number) => {
              const active = getVariantBits47(meta) === idx;
              return (
                <button
                  key={c.name}
                  type="button"
                  title={`${c.name} (${c.hex})`}
                  onClick={() => onChangeMeta(setVariantBits47(meta, idx))}
                  className={`h-5 rounded-sm border transition-transform ${
                    active
                      ? 'border-amber-300 scale-110 ring-1 ring-amber-300/60'
                      : 'border-white/20 hover:border-white/60'
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>Variant 0–3</span>
            <span className="font-mono text-slate-500">bits 4–5 ({var45 << 4})</span>
          </div>
          <div className="grid grid-cols-4 gap-1 bg-[#0d0f13] p-0.5 rounded border border-white/10">
            {[0, 1, 2, 3].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => onChangeMeta(setVariantBits45(meta, v))}
                className={`py-1 rounded font-mono text-[10px] transition-colors ${
                  var45 === v
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                V{v}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Raw Meta + Smart Place toggle */}
      <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
        <label className="flex items-center gap-1.5 text-[10px] text-slate-400">
          <span>Raw meta</span>
          <input
            type="number"
            min={0}
            max={255}
            value={meta}
            onChange={(e) =>
              onChangeMeta(Math.max(0, Math.min(255, Math.floor(Number(e.target.value) || 0))))
            }
            className="w-14 px-1.5 py-0.5 rounded bg-[#0d0f13] border border-white/10 font-mono text-[11px] text-slate-100"
          />
        </label>

        {onToggleSmartPlace && typeof smartPlace === 'boolean' && (
          <label className="flex items-center gap-1.5 cursor-pointer text-[10px] text-slate-300">
            <input
              type="checkbox"
              checked={smartPlace}
              onChange={(e) => onToggleSmartPlace(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Smart Place</span>
          </label>
        )}
      </div>

      {/* Game-quirk hints */}
      {(onPlaceMask > 0 || randVarShift !== null || isSlab) && (
        <div className="rounded bg-cyan-500/10 border border-cyan-500/20 px-2 py-1.5 text-[10px] text-cyan-200/90 leading-snug space-y-0.5">
          {isSlab && (
            <div>Slabs support Bottom (0), Top (1), and Double same-type (2).</div>
          )}
          {onPlaceMask > 0 && (
            <div>
              In-game default sets mask <span className="font-mono">+{onPlaceMask}</span> on place.
            </div>
          )}
          {randVarShift !== null && randVarShift !== 4 && (
            <div>
              This block shifts variants by <span className="font-mono">&lt;&lt;{randVarShift}</span> (use Raw meta for full range).
            </div>
          )}
        </div>
      )}
    </div>
  );
};
