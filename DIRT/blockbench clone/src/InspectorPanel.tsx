import React, { useEffect, useRef, useState } from 'react';
import { Copy, Plus, Sparkles, Trash2 } from 'lucide-react';
import { FACE_DIRS, getBedrockGeoBody, getFaceUVRect, getTextureSize } from './gameEngine';
import type {
  AnimationClip,
  AnimationFile,
  BedrockGeometryFile,
  EditorMode,
  FaceDir,
  GameCatalog,
  GeoBone,
  GeoCube,
  GeoFaceUV,
  GeoUVMap,
  KeyframeObject,
  MolangContext,
  RenderPipelineMode,
  TrackValue,
  Vec3Descriptor,
} from './types';

interface InspectorPanelProps {
  editorMode: EditorMode;
  geo: BedrockGeometryFile;
  renderMode: RenderPipelineMode;
  selectedBoneUid: string | null;
  selectedCubeUid: string | null;
  onUpdateBone: (boneUid: string, patch: Partial<GeoBone>, renameFrom?: string) => void;
  onUpdateCube: (boneUid: string, cubeUid: string, patch: Partial<GeoCube>) => void;
  // Texture
  textureUrls: Record<string, string>;
  catalog: GameCatalog | null;
  onSelectTextureOverride: (url: string, label: string) => void;
  // Animation props
  animFile: AnimationFile;
  activeAnimName: string | null;
  blendFromAnimName: string | null;
  blendAlpha: number;
  animTime: number;
  molangCtx: MolangContext;
  onSelectAnim: (name: string) => void;
  onSetBlendFrom: (name: string | null) => void;
  onSetBlendAlpha: (alpha: number) => void;
  onUpdateMolangCtx: (patch: Partial<MolangContext>) => void;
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
}

const KNOWN_FACES = ['', 'all', 'front', 'on', 'shade', 'variant', 'frame', 'panel', 'screen', 'mattress_side', 'mattress_top', 'indicator', 'blade', 'hilt'];
const KNOWN_STATES = ['', 'open', 'closed', 'top', 'bottom', 'head', 'foot', 'has_blade', 'top_open', 'top_closed', 'bottom_open', 'bottom_closed'];

const Vec3Inputs: React.FC<{
  label: string;
  value: [number, number, number];
  step?: number;
  onChange: (next: [number, number, number]) => void;
}> = ({ label, value, step = 0.5, onChange }) => {
  const axes: ['X' | 'Y' | 'Z', number, string][] = [
    ['X', 0, 'text-rose-400'],
    ['Y', 1, 'text-emerald-400'],
    ['Z', 2, 'text-sky-400'],
  ];
  return (
    <div className="space-y-1">
      <div className="text-[11px] text-slate-400">{label}</div>
      <div className="grid grid-cols-3 gap-1.5">
        {axes.map(([axis, idx, color]) => (
          <label
            key={axis}
            className="flex items-center bg-slate-900/90 border border-white/10 rounded px-1.5 py-1 focus-within:border-amber-500"
          >
            <span className={`text-[10px] font-mono font-semibold mr-1 ${color}`}>{axis}</span>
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
              className="w-full bg-transparent text-xs font-mono tabular-nums text-slate-100 text-right focus:outline-none"
            />
          </label>
        ))}
      </div>
    </div>
  );
};

const UVCanvasPreview: React.FC<{
  textureUrl: string;
  texW: number;
  texH: number;
  cube: GeoCube | null;
  bedrock: boolean;
}> = ({ textureUrl, texW, texH, cube, bedrock }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const drawOverlay = (img: HTMLImageElement | null) => {
      const safeW = Math.max(1, texW || 16);
      const safeH = Math.max(1, texH || 16);
      const maxDim = 224;
      const scaleFit = maxDim / Math.max(safeW, safeH);
      const canvasW = Math.max(64, Math.round(safeW * scaleFit));
      const canvasH = Math.max(64, Math.round(safeH * scaleFit));
      canvas.width = canvasW;
      canvas.height = canvasH;
      ctx.clearRect(0, 0, canvasW, canvasH);
      ctx.imageSmoothingEnabled = false;

      // Subtle checkerboard background
      const step = 14;
      for (let y = 0; y < canvasH; y += step) {
        for (let x = 0; x < canvasW; x += step) {
          ctx.fillStyle = ((x / step + y / step) & 1) === 0 ? '#181b22' : '#12151b';
          ctx.fillRect(x, y, step, step);
        }
      }

      if (img) {
        ctx.drawImage(img, 0, 0, canvasW, canvasH);
      }

      if (cube) {
        const sx = canvasW / safeW;
        const sy = canvasH / safeH;
        const colors: Record<FaceDir, string> = {
          north: '#38bdf8',
          south: '#22d3ee',
          east: '#f59e0b',
          west: '#fb7185',
          up: '#34d399',
          down: '#a78bfa',
        };
        for (const face of FACE_DIRS) {
          let uvRot = 0;
          if (cube.uv && !Array.isArray(cube.uv)) {
            const lookup = bedrock
              ? face === 'east'
                ? 'west'
                : face === 'west'
                  ? 'east'
                  : face
              : face;
            const uvSpec = (cube.uv as GeoUVMap)[lookup];
            if (!uvSpec) continue;
            uvRot = (((Math.round((Number(uvSpec.uv_rotation) || 0) / 90) * 90) % 360) + 360) % 360;
          }
          const [px, py, pw, ph] = getFaceUVRect(cube, face, safeW, safeH, bedrock);
          const rx = (pw >= 0 ? px : px + pw) * sx;
          const ry = (ph >= 0 ? py : py + ph) * sy;
          const rw = Math.abs(pw) * sx;
          const rh = Math.abs(ph) * sy;
          ctx.fillStyle = `${colors[face]}33`;
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeStyle = colors[face];
          ctx.lineWidth = 1.5;
          ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));
          if (uvRot !== 0 && rw >= 6 && rh >= 6) {
            const mx = rx + rw * 0.5;
            const my = ry + rh * 0.5;
            const rLen = Math.min(rw, rh) * 0.34;
            const ang = (uvRot - 90) * (Math.PI / 180);
            ctx.beginPath();
            ctx.moveTo(mx, my);
            ctx.lineTo(mx + Math.cos(ang) * rLen, my + Math.sin(ang) * rLen);
            ctx.stroke();
          }
        }
      }
    };

    if (!textureUrl) {
      drawOverlay(null);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => drawOverlay(img);
    img.onerror = () => drawOverlay(null);
    img.src = textureUrl;
  }, [textureUrl, texW, texH, cube, bedrock]);

  return (
    <canvas
      ref={canvasRef}
      style={{ aspectRatio: `${Math.max(1, texW || 16)} / ${Math.max(1, texH || 16)}` }}
      className="w-full max-w-[224px] max-h-[224px] rounded border border-white/10 pixelated mx-auto block"
    />
  );
};

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  editorMode,
  geo,
  renderMode,
  selectedBoneUid,
  selectedCubeUid,
  onUpdateBone,
  onUpdateCube,
  textureUrls,
  catalog,
  onSelectTextureOverride,
  animFile,
  activeAnimName,
  blendFromAnimName,
  blendAlpha,
  animTime,
  molangCtx,
  onSelectAnim,
  onSetBlendFrom,
  onSetBlendAlpha,
  onUpdateMolangCtx,
  onCreateAnim,
  onDuplicateAnim,
  onDeleteAnim,
  onUpdateAnimClip,
  onUpdateBoneTrack,
}) => {
  const [selectedFace, setSelectedFace] = useState<FaceDir>('north');
  const [animChannel, setAnimChannel] = useState<'rotation' | 'position' | 'scale'>('rotation');
  const [customTexGroup, setCustomTexGroup] = useState<'entities' | 'blocks' | 'items'>('entities');

  const body = getBedrockGeoBody(geo);
  const bones = body?.bones || [];
  const selectedBone = bones.find((b) => (b._uid || b.name) === selectedBoneUid) || null;
  const selectedCube =
    selectedBone?.cubes?.find((c) => c._uid === selectedCubeUid) || null;
  const [texW, texH] = getTextureSize(geo);
  const bedrock = renderMode === 'entity_bedrock';

  const convertToPerFaceUV = (cube: GeoCube) => {
    const uvMap: GeoUVMap = {};
    for (const face of FACE_DIRS) {
      const [px, py, pw, ph] = getFaceUVRect(cube, face, texW, texH, false);
      uvMap[face] = {
        uv: [Math.round(px * 100) / 100, Math.round(py * 100) / 100],
        uv_size: [Math.round(pw * 100) / 100, Math.round(ph * 100) / 100],
      };
    }
    onUpdateCube(selectedBone!._uid || selectedBone!.name, cube._uid!, { uv: uvMap });
  };

  const convertToBoxUV = (cube: GeoCube) => {
    onUpdateCube(selectedBone!._uid || selectedBone!.name, cube._uid!, { uv: [0, 0] });
  };

  if (editorMode === 'animation') {
    const animNames = Object.keys(animFile.animations || {});
    const activeClip = activeAnimName ? animFile.animations[activeAnimName] : null;
    const boneName = selectedBone?.name || bones[0]?.name || 'root';
    const boneTracks = activeClip?.bones?.[boneName];
    const activeTrack: TrackValue | undefined = boneTracks?.[animChannel];
    const defaultVec: [number, number, number] = animChannel === 'scale' ? [1, 1, 1] : [0, 0, 0];

    const isKeyframeObjectMap =
      activeTrack !== undefined &&
      typeof activeTrack === 'object' &&
      !Array.isArray(activeTrack);

    const staticExprArr: [string | number, string | number, string | number] = Array.isArray(activeTrack)
      ? [activeTrack[0] ?? defaultVec[0], activeTrack[1] ?? defaultVec[1], activeTrack[2] ?? defaultVec[2]]
      : typeof activeTrack === 'string' || typeof activeTrack === 'number'
        ? [activeTrack, activeTrack, activeTrack]
        : defaultVec;

    const keyframeEntries: [string, Vec3Descriptor | KeyframeObject][] = isKeyframeObjectMap
      ? Object.entries(activeTrack as Record<string, Vec3Descriptor | KeyframeObject>).sort(
          (a, b) => Number.parseFloat(a[0]) - Number.parseFloat(b[0])
        )
      : [];

    const addKeyframeAtCurrentTime = () => {
      if (!activeAnimName) return;
      const tKey = animTime.toFixed(2);
      const baseMap = isKeyframeObjectMap
        ? { ...(activeTrack as Record<string, Vec3Descriptor | KeyframeObject>) }
        : {};
      if (!baseMap[tKey]) {
        baseMap[tKey] = [...defaultVec];
      }
      onUpdateBoneTrack(activeAnimName, boneName, animChannel, baseMap);
    };

    const setMolangVecTrack = () => {
      if (!activeAnimName) return;
      onUpdateBoneTrack(activeAnimName, boneName, animChannel, [...defaultVec]);
    };

    return (
      <aside className="w-84 shrink-0 bg-[#14171e] border-l border-white/10 flex flex-col h-full overflow-y-auto select-none">
        {/* Animation Clips Section */}
        <div className="p-3 border-b border-white/10 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">Animation Clips</span>
            <button
              type="button"
              onClick={onCreateAnim}
              className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 transition-colors"
            >
              <Plus className="w-3 h-3" />
              New Clip
            </button>
          </div>

          <div className="max-h-36 overflow-y-auto space-y-1">
            {animNames.map((name) => {
              const clip = animFile.animations[name];
              const isSelected = name === activeAnimName;
              return (
                <div
                  key={name}
                  onClick={() => onSelectAnim(name)}
                  className={`group flex items-center justify-between px-2 py-1.5 rounded text-xs cursor-pointer ${
                    isSelected
                      ? 'bg-amber-500/20 text-amber-100'
                      : 'bg-slate-900/50 text-slate-300 hover:bg-slate-800/60'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-[11px]">{name}</div>
                    <div className="text-[10px] text-slate-500 font-mono tabular-nums">
                      {Number(clip.animation_length ?? 1).toFixed(2)}s · {clip.loop ? 'loop' : 'once'}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateAnim(name);
                      }}
                      className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-slate-100"
                      title="Duplicate clip"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                    {animNames.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteAnim(name);
                        }}
                        className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
                        title="Delete clip"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {activeClip && activeAnimName && (
            <div className="pt-2 border-t border-white/5 space-y-2">
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-400">Clip Identifier</span>
                <input
                  type="text"
                  defaultValue={activeAnimName}
                  key={activeAnimName}
                  onBlur={(e) => {
                    const next = e.target.value.trim();
                    if (next && next !== activeAnimName) {
                      onUpdateAnimClip(activeAnimName, {}, next);
                    }
                  }}
                  className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-xs font-mono text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">Length (s)</span>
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
                    className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </label>
                <div className="flex flex-col justify-end gap-1.5 pb-0.5">
                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(activeClip.loop)}
                      onChange={(e) => onUpdateAnimClip(activeAnimName, { loop: e.target.checked })}
                      className="accent-amber-500"
                    />
                    Loop Clip
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(activeClip.override_previous_animation)}
                      onChange={(e) =>
                        onUpdateAnimClip(activeAnimName, {
                          override_previous_animation: e.target.checked,
                        })
                      }
                      className="accent-amber-500"
                    />
                    Override Prev
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Selected Bone Track Editor */}
        {activeClip && activeAnimName && (
          <div className="p-3 border-b border-white/10 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200 truncate">
                Track · {boneName}
              </span>
              {activeTrack !== undefined && (
                <button
                  type="button"
                  onClick={() => onUpdateBoneTrack(activeAnimName, boneName, animChannel, undefined)}
                  className="text-[11px] text-rose-400 hover:text-rose-300"
                >
                  Clear Track
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-900 rounded">
              {(['rotation', 'position', 'scale'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setAnimChannel(ch)}
                  className={`py-1 text-[11px] font-medium rounded capitalize transition-colors ${
                    animChannel === ch
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={setMolangVecTrack}
                className={`flex-1 py-1 text-[11px] rounded border transition-colors ${
                  Array.isArray(activeTrack)
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                    : 'border-white/10 bg-slate-900 text-slate-300 hover:bg-slate-800'
                }`}
              >
                Molang / Static
              </button>
              <button
                type="button"
                onClick={addKeyframeAtCurrentTime}
                className="flex-1 py-1 text-[11px] rounded border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-200 transition-colors"
              >
                + Key @ {animTime.toFixed(2)}s
              </button>
            </div>

            {Array.isArray(activeTrack) && (
              <div className="space-y-1.5">
                <div className="text-[10px] text-slate-400">
                  Accepts numbers or Molang (e.g. math.sin(q.anim_time * 180) * 15)
                </div>
                {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                  <label key={axis} className="flex items-center gap-1.5">
                    <span className="w-4 text-[10px] font-mono text-slate-400">{axis}</span>
                    <input
                      type="text"
                      value={String(staticExprArr[idx])}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const parsed = /^[+-]?(\d+\.?\d*|\.\d+)$/.test(raw.trim()) ? Number(raw.trim()) : raw;
                        const next: [number | string, number | string, number | string] = [
                          staticExprArr[0],
                          staticExprArr[1],
                          staticExprArr[2],
                        ];
                        next[idx] = parsed;
                        onUpdateBoneTrack(activeAnimName, boneName, animChannel, next);
                      }}
                      className="flex-1 px-2 py-1 rounded bg-slate-900 border border-white/10 text-[11px] font-mono text-slate-100 focus:outline-none focus:border-amber-500"
                    />
                  </label>
                ))}
              </div>
            )}

            {isKeyframeObjectMap && (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                {keyframeEntries.map(([tStr, val]) => {
                  const isObj = !Array.isArray(val) && typeof val === 'object' && val !== null;
                  const kfObj = isObj ? (val as KeyframeObject) : null;
                  const vecRaw = kfObj
                    ? (kfObj.post ?? kfObj.vector ?? kfObj.pre ?? defaultVec)
                    : (val as Vec3Descriptor);
                  const vecArr: [string | number, string | number, string | number] = Array.isArray(vecRaw)
                    ? [
                        vecRaw[0] ?? defaultVec[0],
                        vecRaw[1] ?? defaultVec[1],
                        vecRaw[2] ?? defaultVec[2],
                      ]
                    : [
                        vecRaw ?? defaultVec[0],
                        vecRaw ?? defaultVec[1],
                        vecRaw ?? defaultVec[2],
                      ];

                  return (
                    <div
                      key={tStr}
                      className="p-2 rounded bg-slate-900/90 border border-white/10 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono tabular-nums text-amber-300">
                          t = {tStr}s
                        </span>
                        <div className="flex items-center gap-1.5">
                          <select
                            value={kfObj?.lerp_mode || 'linear'}
                            onChange={(e) => {
                              const mode = e.target.value as 'linear' | 'catmullrom' | 'step';
                              const mapCopy = {
                                ...(activeTrack as Record<string, Vec3Descriptor | KeyframeObject>),
                              };
                              mapCopy[tStr] =
                                mode === 'linear' && !kfObj?.pre
                                  ? (vecArr as [number | string, number | string, number | string])
                                  : { ...(kfObj || {}), post: vecArr as Vec3Descriptor, lerp_mode: mode };
                              onUpdateBoneTrack(activeAnimName, boneName, animChannel, mapCopy);
                            }}
                            className="bg-slate-800 text-[10px] text-slate-200 rounded px-1 py-0.5 border border-white/10"
                          >
                            <option value="linear">linear</option>
                            <option value="catmullrom">catmullrom</option>
                            <option value="step">step</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              const mapCopy = {
                                ...(activeTrack as Record<string, Vec3Descriptor | KeyframeObject>),
                              };
                              delete mapCopy[tStr];
                              onUpdateBoneTrack(
                                activeAnimName,
                                boneName,
                                animChannel,
                                Object.keys(mapCopy).length > 0 ? mapCopy : undefined
                              );
                            }}
                            className="text-slate-500 hover:text-rose-400"
                            title="Delete keyframe"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {[0, 1, 2].map((idx) => (
                          <input
                            key={idx}
                            type="text"
                            value={String(vecArr[idx] ?? 0)}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const parsed = /^[+-]?(\d+\.?\d*|\.\d+)$/.test(raw.trim())
                                ? Number(raw.trim())
                                : raw;
                              const nextVec: [number | string, number | string, number | string] = [
                                vecArr[0] ?? 0,
                                vecArr[1] ?? 0,
                                vecArr[2] ?? 0,
                              ];
                              nextVec[idx] = parsed;
                              const mapCopy = {
                                ...(activeTrack as Record<string, Vec3Descriptor | KeyframeObject>),
                              };
                              mapCopy[tStr] = kfObj ? { ...kfObj, post: nextVec } : nextVec;
                              onUpdateBoneTrack(activeAnimName, boneName, animChannel, mapCopy);
                            }}
                            className="px-1.5 py-0.5 rounded bg-slate-950 border border-white/10 text-[11px] font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-500"
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Molang Context & Crossfade Simulator */}
        <div className="p-3 space-y-3">
          <span className="text-xs font-semibold text-slate-200 block">Molang & Crossfade</span>

          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-400 font-mono">q.ground_speed</span>
              <span className="text-slate-200 font-mono tabular-nums">{molangCtx.groundSpeed.toFixed(1)}</span>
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
              className="w-full accent-amber-500"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-400 font-mono">q.yaw_speed</span>
              <span className="text-slate-200 font-mono tabular-nums">{molangCtx.yawSpeed.toFixed(0)}</span>
            </div>
            <input
              type="range"
              min={-180}
              max={180}
              step={5}
              value={molangCtx.yawSpeed}
              onChange={(e) => onUpdateMolangCtx({ yawSpeed: Number(e.target.value) })}
              className="w-full accent-amber-500"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-400 font-mono">q.aim_pitch</span>
              <span className="text-slate-200 font-mono tabular-nums">{(molangCtx.aimPitch ?? 0).toFixed(0)}°</span>
            </div>
            <input
              type="range"
              min={-75}
              max={75}
              step={1}
              value={molangCtx.aimPitch ?? 0}
              onChange={(e) => onUpdateMolangCtx({ aimPitch: Number(e.target.value) })}
              className="w-full accent-amber-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            {(
              [
                ['isOnGround', 'q.is_on_ground'],
                ['isMoving', 'q.is_moving'],
                ['isInWater', 'q.is_in_water'],
                ['isFrozen', 'q.is_frozen'],
                ['isAggro', 'q.is_aggro'],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex items-center gap-1.5 text-slate-300 cursor-pointer font-mono">
                <input
                  type="checkbox"
                  checked={Boolean(molangCtx[k])}
                  onChange={(e) => onUpdateMolangCtx({ [k]: e.target.checked })}
                  className="accent-amber-500"
                />
                {label}
              </label>
            ))}
          </div>

          <div className="pt-2 border-t border-white/10 space-y-2">
            <div className="text-[11px] text-slate-400">Controller Crossfade Preview</div>
            <select
              value={blendFromAnimName || ''}
              onChange={(e) => onSetBlendFrom(e.target.value || null)}
              className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-xs font-mono text-slate-200"
            >
              <option value="">None (100% primary clip)</option>
              {animNames.map((n) => (
                <option key={n} value={n}>
                  Blend from: {n}
                </option>
              ))}
            </select>
            {blendFromAnimName && (
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] font-mono">
                  <span className="text-slate-400">Blend Weight</span>
                  <span className="text-amber-300 tabular-nums">{(blendAlpha * 100).toFixed(0)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={blendAlpha}
                  onChange={(e) => onSetBlendAlpha(Number(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </div>
            )}
          </div>
        </div>
      </aside>
    );
  }

  // GEOMETRY MODE INSPECTOR
  const cubeUvObj: GeoUVMap | null =
    selectedCube?.uv && typeof selectedCube.uv === 'object' && !Array.isArray(selectedCube.uv)
      ? (selectedCube.uv as GeoUVMap)
      : null;

  const activeFaceUV: GeoFaceUV | undefined = cubeUvObj?.[selectedFace];

  return (
    <aside className="w-84 shrink-0 bg-[#14171e] border-l border-white/10 flex flex-col h-full overflow-y-auto select-none">
      {/* Selected Cube Inspector */}
      {selectedBone && selectedCube ? (
        <div className="p-3 border-b border-white/10 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-100">Cube Properties</span>
            <span className="text-[10px] font-mono text-slate-400 truncate max-w-[140px]">
              in {selectedBone.name}
            </span>
          </div>

          <Vec3Inputs
            label="Origin (px)"
            value={selectedCube.origin || [0, 0, 0]}
            onChange={(origin) =>
              onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, { origin })
            }
          />

          <Vec3Inputs
            label="Size (px)"
            value={selectedCube.size || [1, 1, 1]}
            onChange={(size) =>
              onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                size: [Math.max(0, size[0]), Math.max(0, size[1]), Math.max(0, size[2])],
              })
            }
          />

          <Vec3Inputs
            label="Cube Pivot (px)"
            value={selectedCube.pivot || [0, 0, 0]}
            onChange={(pivot) =>
              onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, { pivot })
            }
          />

          <Vec3Inputs
            label="Cube Rotation (°)"
            value={selectedCube.rotation || [0, 0, 0]}
            step={1}
            onChange={(rotation) =>
              onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, { rotation })
            }
          />

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">Inflate</span>
              <input
                type="number"
                step={0.05}
                value={Number(selectedCube.inflate ?? 0)}
                onChange={(e) =>
                  onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                    inflate: Number(e.target.value) || 0,
                  })
                }
                className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </label>
            <label className="flex items-center gap-2 pt-5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(selectedCube.mirror)}
                onChange={(e) =>
                  onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                    mirror: e.target.checked,
                  })
                }
                className="accent-amber-500"
              />
              Mirror Box UV
            </label>
          </div>

          {/* Custom Game Properties on Cube */}
          <div className="p-2.5 rounded bg-[#0f1218] border border-cyan-500/25 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
              <Sparkles className="w-3.5 h-3.5" />
              Game Custom Attributes
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(selectedCube.emissive)}
                  onChange={(e) =>
                    onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                      emissive: e.target.checked ? true : undefined,
                    })
                  }
                  className="accent-cyan-400"
                />
                emissive
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(selectedCube.useOnTexture)}
                  onChange={(e) =>
                    onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                      useOnTexture: e.target.checked ? true : undefined,
                    })
                  }
                  className="accent-cyan-400"
                />
                useOnTexture
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] font-mono text-slate-400">face tag</span>
                <input
                  list="game-face-tags"
                  value={selectedCube.face || ''}
                  placeholder="none"
                  onChange={(e) =>
                    onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                      face: e.target.value.trim() || undefined,
                    })
                  }
                  className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-[11px] font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-mono text-slate-400">state tag</span>
                <input
                  list="game-state-tags"
                  value={selectedCube.state || ''}
                  placeholder="none"
                  onChange={(e) =>
                    onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                      state: e.target.value.trim() || undefined,
                    })
                  }
                  className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-[11px] font-mono text-slate-100 focus:outline-none focus:border-cyan-400"
                />
              </label>
            </div>
          </div>

          {/* Cube UV Editor */}
          <div className="space-y-2 pt-1 border-t border-white/10">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">UV Mapping</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => (cubeUvObj ? convertToBoxUV(selectedCube) : undefined)}
                  className={`px-2 py-0.5 text-[10px] rounded font-medium ${
                    !cubeUvObj
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Box UV
                </button>
                <button
                  type="button"
                  onClick={() => (!cubeUvObj ? convertToPerFaceUV(selectedCube) : undefined)}
                  className={`px-2 py-0.5 text-[10px] rounded font-medium ${
                    cubeUvObj
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Per-Face
                </button>
              </div>
            </div>

            {!cubeUvObj ? (
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">Box U</span>
                  <input
                    type="number"
                    value={Array.isArray(selectedCube.uv) ? selectedCube.uv[0] : 0}
                    onChange={(e) => {
                      const u = Number(e.target.value) || 0;
                      const v = Array.isArray(selectedCube.uv) ? selectedCube.uv[1] : 0;
                      onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                        uv: [u, v],
                      });
                    }}
                    className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-xs font-mono tabular-nums text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">Box V</span>
                  <input
                    type="number"
                    value={Array.isArray(selectedCube.uv) ? selectedCube.uv[1] : 0}
                    onChange={(e) => {
                      const u = Array.isArray(selectedCube.uv) ? selectedCube.uv[0] : 0;
                      const v = Number(e.target.value) || 0;
                      onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                        uv: [u, v],
                      });
                    }}
                    className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-xs font-mono tabular-nums text-slate-100"
                  />
                </label>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-6 gap-1">
                  {FACE_DIRS.map((f) => {
                    const enabled = Boolean(cubeUvObj[f]);
                    const hasEmit = Boolean(cubeUvObj[f]?.emissive);
                    return (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setSelectedFace(f)}
                        className={`py-1 rounded text-[10px] font-mono uppercase transition-colors ${
                          selectedFace === f
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : enabled
                              ? hasEmit
                                ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/30'
                                : 'bg-slate-800 text-slate-200'
                              : 'bg-slate-900 text-slate-600'
                        }`}
                      >
                        {f.slice(0, 1)}
                      </button>
                    );
                  })}
                </div>

                <div className="p-2 rounded bg-slate-900/80 border border-white/10 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono capitalize text-slate-200">
                      {selectedFace} face
                    </span>
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(activeFaceUV)}
                        onChange={(e) => {
                          const nextMap: GeoUVMap = { ...cubeUvObj };
                          if (e.target.checked) {
                            nextMap[selectedFace] = { uv: [0, 0], uv_size: [16, 16] };
                          } else {
                            delete nextMap[selectedFace];
                          }
                          onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                            uv: nextMap,
                          });
                        }}
                        className="accent-amber-500"
                      />
                      Enabled
                    </label>
                  </div>

                  {activeFaceUV && (
                    <>
                      <div className="grid grid-cols-2 gap-1.5">
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">U / V</span>
                          <div className="grid grid-cols-2 gap-1">
                            {[0, 1].map((idx) => (
                              <input
                                key={idx}
                                type="number"
                                step={0.5}
                                value={activeFaceUV.uv?.[idx] ?? 0}
                                onChange={(e) => {
                                  const nextUV: [number, number] = [...(activeFaceUV.uv || [0, 0])];
                                  nextUV[idx] = Number(e.target.value) || 0;
                                  onUpdateCube(
                                    selectedBone._uid || selectedBone.name,
                                    selectedCube._uid!,
                                    {
                                      uv: {
                                        ...cubeUvObj,
                                        [selectedFace]: { ...activeFaceUV, uv: nextUV },
                                      },
                                    }
                                  );
                                }}
                                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-white/10 text-[11px] font-mono tabular-nums text-slate-100"
                              />
                            ))}
                          </div>
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Size W / H</span>
                          <div className="grid grid-cols-2 gap-1">
                            {[0, 1].map((idx) => (
                              <input
                                key={idx}
                                type="number"
                                step={0.5}
                                value={activeFaceUV.uv_size?.[idx] ?? 16}
                                onChange={(e) => {
                                  const nextSz: [number, number] = [
                                    ...(activeFaceUV.uv_size || [16, 16]),
                                  ];
                                  nextSz[idx] = Number(e.target.value) || 0;
                                  onUpdateCube(
                                    selectedBone._uid || selectedBone.name,
                                    selectedCube._uid!,
                                    {
                                      uv: {
                                        ...cubeUvObj,
                                        [selectedFace]: { ...activeFaceUV, uv_size: nextSz },
                                      },
                                    }
                                  );
                                }}
                                className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-white/10 text-[11px] font-mono tabular-nums text-slate-100"
                              />
                            ))}
                          </div>
                        </label>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] text-slate-400">UV Rotation</span>
                          <span className="text-[10px] font-mono text-slate-300 tabular-nums">
                            {(((Math.round((Number(activeFaceUV.uv_rotation) || 0) / 90) * 90) % 360) + 360) % 360}°
                          </span>
                        </div>
                        <div className="grid grid-cols-4 gap-1">
                          {[0, 90, 180, 270].map((deg) => {
                            const curRot = (((Math.round((Number(activeFaceUV.uv_rotation) || 0) / 90) * 90) % 360) + 360) % 360;
                            const nextFace = { ...activeFaceUV };
                            if (deg === 0) delete nextFace.uv_rotation;
                            else nextFace.uv_rotation = deg;
                            return (
                              <button
                                key={deg}
                                type="button"
                                onClick={() =>
                                  onUpdateCube(
                                    selectedBone._uid || selectedBone.name,
                                    selectedCube._uid!,
                                    {
                                      uv: {
                                        ...cubeUvObj,
                                        [selectedFace]: nextFace,
                                      },
                                    }
                                  )
                                }
                                className={`py-0.5 rounded text-[10px] font-mono transition-colors ${
                                  curRot === deg
                                    ? 'bg-amber-500 text-slate-950 font-semibold'
                                    : 'bg-slate-950 text-slate-300 border border-white/10 hover:bg-slate-800'
                                }`}
                              >
                                {deg}°
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <label className="flex items-center gap-1.5 text-[11px] text-cyan-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(activeFaceUV.emissive)}
                            onChange={(e) =>
                              onUpdateCube(
                                selectedBone._uid || selectedBone.name,
                                selectedCube._uid!,
                                {
                                  uv: {
                                    ...cubeUvObj,
                                    [selectedFace]: {
                                      ...activeFaceUV,
                                      emissive: e.target.checked ? true : undefined,
                                    },
                                  },
                                }
                              )
                            }
                            className="accent-cyan-400"
                          />
                          emissive
                        </label>
                        <label className="flex items-center gap-1.5 text-[11px] text-cyan-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(activeFaceUV.useOnTexture)}
                            onChange={(e) =>
                              onUpdateCube(
                                selectedBone._uid || selectedBone.name,
                                selectedCube._uid!,
                                {
                                  uv: {
                                    ...cubeUvObj,
                                    [selectedFace]: {
                                      ...activeFaceUV,
                                      useOnTexture: e.target.checked ? true : undefined,
                                    },
                                  },
                                }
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
                          value={activeFaceUV.face || ''}
                          onChange={(e) =>
                            onUpdateCube(
                              selectedBone._uid || selectedBone.name,
                              selectedCube._uid!,
                              {
                                uv: {
                                  ...cubeUvObj,
                                  [selectedFace]: {
                                    ...activeFaceUV,
                                    face: e.target.value.trim() || undefined,
                                  },
                                },
                              }
                            )
                          }
                          className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-white/10 text-[10px] font-mono text-slate-200"
                        />
                        <input
                          list="game-state-tags"
                          placeholder="state tag"
                          value={activeFaceUV.state || ''}
                          onChange={(e) =>
                            onUpdateCube(
                              selectedBone._uid || selectedBone.name,
                              selectedCube._uid!,
                              {
                                uv: {
                                  ...cubeUvObj,
                                  [selectedFace]: {
                                    ...activeFaceUV,
                                    state: e.target.value.trim() || undefined,
                                  },
                                },
                              }
                            )
                          }
                          className="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-white/10 text-[10px] font-mono text-slate-200"
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : selectedBone ? (
        <div className="p-3 border-b border-white/10 space-y-3">
          <span className="text-xs font-semibold text-slate-100 block">Bone Properties</span>

          <label className="block space-y-1">
            <span className="text-[11px] text-slate-400">Bone Name</span>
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
              className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-xs font-mono text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-slate-400">Parent Bone</span>
            <select
              value={selectedBone.parent || ''}
              onChange={(e) =>
                onUpdateBone(selectedBone._uid || selectedBone.name, {
                  parent: e.target.value || undefined,
                })
              }
              className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-xs font-mono text-slate-200"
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

          <Vec3Inputs
            label="Bone Pivot (px)"
            value={selectedBone.pivot || [0, 0, 0]}
            onChange={(pivot) =>
              onUpdateBone(selectedBone._uid || selectedBone.name, { pivot })
            }
          />

          <Vec3Inputs
            label="Bind Rotation (°)"
            value={selectedBone.rotation || selectedBone.bind_pose_rotation || [0, 0, 0]}
            step={1}
            onChange={(rotation) =>
              onUpdateBone(selectedBone._uid || selectedBone.name, { rotation })
            }
          />

          {/* Bone-level custom game tags */}
          <div className="p-2.5 rounded bg-[#0f1218] border border-cyan-500/25 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
              <Sparkles className="w-3.5 h-3.5" />
              Bone Custom Attributes
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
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
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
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
            <div className="grid grid-cols-2 gap-2">
              <input
                list="game-face-tags"
                placeholder="face tag"
                value={selectedBone.face || ''}
                onChange={(e) =>
                  onUpdateBone(selectedBone._uid || selectedBone.name, {
                    face: e.target.value.trim() || undefined,
                  })
                }
                className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-[11px] font-mono text-slate-100"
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
                className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-[11px] font-mono text-slate-100"
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="p-4 text-xs text-slate-500 border-b border-white/10">
          Select a bone or cube in the viewport or outliner to edit properties.
        </div>
      )}

      {/* Texture & UV Atlas Preview */}
      <div className="p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-200">Texture & UV Map</span>
          <span className="text-[10px] font-mono text-slate-500 tabular-nums">
            {texW}×{texH}
          </span>
        </div>

        <UVCanvasPreview
          textureUrl={textureUrls.__primary__ || ''}
          texW={texW}
          texH={texH}
          cube={selectedCube}
          bedrock={bedrock}
        />

        {catalog && (
          <div className="space-y-1.5 pt-1">
            <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-900 rounded text-[10px]">
              {(['entities', 'blocks', 'items'] as const).map((grp) => (
                <button
                  key={grp}
                  type="button"
                  onClick={() => setCustomTexGroup(grp)}
                  className={`py-0.5 rounded capitalize ${
                    customTexGroup === grp
                      ? 'bg-slate-700 text-slate-100 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {grp}
                </button>
              ))}
            </div>
            <select
              value=""
              onChange={(e) => {
                if (!e.target.value) return;
                onSelectTextureOverride(
                  `/assets/textures/${customTexGroup}/${e.target.value}`,
                  e.target.value
                );
              }}
              className="w-full px-2 py-1 rounded bg-slate-900 border border-white/10 text-[11px] font-mono text-slate-200"
            >
              <option value="">Swap {customTexGroup} texture...</option>
              {catalog.textures[customTexGroup].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <datalist id="game-face-tags">
        {KNOWN_FACES.filter(Boolean).map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      <datalist id="game-state-tags">
        {KNOWN_STATES.filter(Boolean).map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </aside>
  );
};
