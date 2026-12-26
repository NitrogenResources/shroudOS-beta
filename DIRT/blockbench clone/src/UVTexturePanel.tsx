import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ImagePlus, Search, Sparkles } from 'lucide-react';
import { FACE_DIRS, getBedrockGeoBody, getFaceUVRect, getTextureSize } from './gameEngine';
import type {
  BedrockGeometryFile,
  FaceDir,
  GameCatalog,
  GeoCube,
  GeoFaceUV,
  GeoUVMap,
  RenderPipelineMode,
} from './types';

interface UVTexturePanelProps {
  geo: BedrockGeometryFile;
  renderMode: RenderPipelineMode;
  selectedBoneUid: string | null;
  selectedCubeUid: string | null;
  textureUrls: Record<string, string>;
  catalog: GameCatalog | null;
  onUpdateCube: (boneUid: string, cubeUid: string, patch: Partial<GeoCube>) => void;
  onUpdateTexSize: (w: number, h: number) => void;
  onSelectTextureOverride: (url: string, label: string) => void;
  onUploadLocalTexture: (file: File) => void;
}

const FACE_ORDER: FaceDir[] = ['north', 'east', 'south', 'west', 'up', 'down'];

const FACE_LABELS: Record<FaceDir, string> = {
  north: 'North',
  east: 'East',
  south: 'South',
  west: 'West',
  up: 'Up',
  down: 'Down',
};

const FACE_COLORS: Record<FaceDir, string> = {
  north: '#3e90ff',
  east: '#f59e0b',
  south: '#22d3ee',
  west: '#fb7185',
  up: '#34d399',
  down: '#a78bfa',
};

export const UVTexturePanel: React.FC<UVTexturePanelProps> = ({
  geo,
  renderMode,
  selectedBoneUid,
  selectedCubeUid,
  textureUrls,
  catalog,
  onUpdateCube,
  onUpdateTexSize,
  onSelectTextureOverride,
  onUploadLocalTexture,
}) => {
  const [selectedFace, setSelectedFace] = useState<FaceDir>('north');
  const [tagsOpen, setTagsOpen] = useState(false);
  const [texGroup, setTexGroup] = useState<'entities' | 'blocks' | 'items'>('entities');
  const [texSearch, setTexSearch] = useState('');
  const [isDraggingUV, setIsDraggingUV] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imgCacheRef = useRef<{ url: string; img: HTMLImageElement | null }>({ url: '', img: null });
  const dragRef = useRef<{
    face: FaceDir;
    startClientX: number;
    startClientY: number;
    startU: number;
    startV: number;
    scaleX: number;
    scaleY: number;
    isBox: boolean;
  } | null>(null);

  const body = getBedrockGeoBody(geo);
  const bones = body?.bones || [];
  const selectedBone = bones.find((b) => (b._uid || b.name) === selectedBoneUid) || null;
  const selectedCube = selectedBone?.cubes?.find((c) => c._uid === selectedCubeUid) || null;
  const [texW, texH] = getTextureSize(geo);
  const bedrock = renderMode === 'entity_bedrock';
  const primaryUrl = textureUrls.__primary__ || '';

  const cubeUvObj: GeoUVMap | null =
    selectedCube?.uv && typeof selectedCube.uv === 'object' && !Array.isArray(selectedCube.uv)
      ? (selectedCube.uv as GeoUVMap)
      : null;

  const activeFaceUV: GeoFaceUV | undefined = cubeUvObj?.[selectedFace];

  const convertToPerFaceUV = (cube: GeoCube) => {
    if (!selectedBone || !cube._uid) return;
    const uvMap: GeoUVMap = {};
    for (const face of FACE_DIRS) {
      const [px, py, pw, ph] = getFaceUVRect(cube, face, texW, texH, false);
      uvMap[face] = {
        uv: [Math.round(px * 100) / 100, Math.round(py * 100) / 100],
        uv_size: [Math.round(pw * 100) / 100, Math.round(ph * 100) / 100],
      };
    }
    onUpdateCube(selectedBone._uid || selectedBone.name, cube._uid, { uv: uvMap });
  };

  const convertToBoxUV = (cube: GeoCube) => {
    if (!selectedBone || !cube._uid) return;
    onUpdateCube(selectedBone._uid || selectedBone.name, cube._uid, { uv: [0, 0] });
  };

  // Draw interactive UV canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const draw = (img: HTMLImageElement | null) => {
      const safeW = Math.max(1, texW || 16);
      const safeH = Math.max(1, texH || 16);
      const maxDim = 256;
      const scaleFit = maxDim / Math.max(safeW, safeH);
      const canvasW = Math.max(80, Math.round(safeW * scaleFit));
      const canvasH = Math.max(80, Math.round(safeH * scaleFit));
      canvas.width = canvasW;
      canvas.height = canvasH;
      ctx.clearRect(0, 0, canvasW, canvasH);
      ctx.imageSmoothingEnabled = false;

      // Dark checkerboard matching Blockbench UV editor
      const step = 12;
      for (let y = 0; y < canvasH; y += step) {
        for (let x = 0; x < canvasW; x += step) {
          ctx.fillStyle = ((x / step + y / step) & 1) === 0 ? '#1b1d23' : '#15171c';
          ctx.fillRect(x, y, step, step);
        }
      }

      if (img) {
        ctx.drawImage(img, 0, 0, canvasW, canvasH);
      }

      const sx = canvasW / safeW;
      const sy = canvasH / safeH;

      // Draw faint outlines for all other cubes in the model (Blockbench style)
      for (const b of bones) {
        for (const c of b.cubes || []) {
          if (selectedCube && c._uid === selectedCube._uid) continue;
          for (const face of FACE_ORDER) {
            if (c.uv && !Array.isArray(c.uv)) {
              const lookup = bedrock
                ? face === 'east'
                  ? 'west'
                  : face === 'west'
                    ? 'east'
                    : face
                : face;
              if (!(c.uv as GeoUVMap)[lookup]) continue;
            }
            const [px, py, pw, ph] = getFaceUVRect(c, face, safeW, safeH, bedrock);
            const rx = (pw >= 0 ? px : px + pw) * sx;
            const ry = (ph >= 0 ? py : py + ph) * sy;
            const rw = Math.abs(pw) * sx;
            const rh = Math.abs(ph) * sy;
            ctx.strokeStyle = 'rgba(255,255,255,0.12)';
            ctx.lineWidth = 1;
            ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));
          }
        }
      }

      // Draw active cube face rects (highlighted blue on active face)
      if (selectedCube) {
        const orderedFaces = [...FACE_ORDER.filter((f) => f !== selectedFace), selectedFace];
        for (const face of orderedFaces) {
          let uvRot = 0;
          if (selectedCube.uv && !Array.isArray(selectedCube.uv)) {
            const lookup = bedrock
              ? face === 'east'
                ? 'west'
                : face === 'west'
                  ? 'east'
                  : face
              : face;
            const uvSpec = (selectedCube.uv as GeoUVMap)[lookup];
            if (!uvSpec) continue;
            uvRot = (((Math.round((Number(uvSpec.uv_rotation) || 0) / 90) * 90) % 360) + 360) % 360;
          }
          const [px, py, pw, ph] = getFaceUVRect(selectedCube, face, safeW, safeH, bedrock);
          const rx = (pw >= 0 ? px : px + pw) * sx;
          const ry = (ph >= 0 ? py : py + ph) * sy;
          const rw = Math.abs(pw) * sx;
          const rh = Math.abs(ph) * sy;
          const isActive = face === selectedFace;

          ctx.fillStyle = isActive ? 'rgba(62, 144, 255, 0.30)' : `${FACE_COLORS[face]}22`;
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeStyle = isActive ? '#3e90ff' : 'rgba(255,255,255,0.65)';
          ctx.lineWidth = isActive ? 2 : 1;
          ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));

          if (uvRot !== 0 && rw >= 8 && rh >= 8) {
            const mx = rx + rw * 0.5;
            const my = ry + rh * 0.5;
            const rLen = Math.min(rw, rh) * 0.35;
            const ang = (uvRot - 90) * (Math.PI / 180);
            ctx.beginPath();
            ctx.moveTo(mx, my);
            ctx.lineTo(mx + Math.cos(ang) * rLen, my + Math.sin(ang) * rLen);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }
      }
    };

    if (!primaryUrl) {
      imgCacheRef.current = { url: '', img: null };
      draw(null);
      return;
    }

    if (imgCacheRef.current.url === primaryUrl && imgCacheRef.current.img) {
      draw(imgCacheRef.current.img);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      imgCacheRef.current = { url: primaryUrl, img };
      draw(img);
    };
    img.onerror = () => {
      imgCacheRef.current = { url: primaryUrl, img: null };
      draw(null);
    };
    img.src = primaryUrl;
  }, [primaryUrl, texW, texH, bones, selectedCube, selectedFace, bedrock]);

  // Interactive click-to-select-face & drag-to-move UV rect
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!selectedCube || !selectedBone || !selectedCube._uid) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const uPx = ((e.clientX - rect.left) / rect.width) * texW;
    const vPx = ((e.clientY - rect.top) / rect.height) * texH;

    // Hit test faces (check selectedFace first for easy dragging)
    const testOrder = [selectedFace, ...FACE_ORDER.filter((f) => f !== selectedFace)];
    let hitFace: FaceDir | null = null;
    for (const face of testOrder) {
      if (cubeUvObj) {
        const lookup = bedrock
          ? face === 'east'
            ? 'west'
            : face === 'west'
              ? 'east'
              : face
          : face;
        if (!cubeUvObj[lookup]) continue;
      }
      const [px, py, pw, ph] = getFaceUVRect(selectedCube, face, texW, texH, bedrock);
      const minX = pw >= 0 ? px : px + pw;
      const maxX = pw >= 0 ? px + pw : px;
      const minY = ph >= 0 ? py : py + ph;
      const maxY = ph >= 0 ? py + ph : py;
      if (uPx >= minX && uPx <= maxX && vPx >= minY && vPx <= maxY) {
        hitFace = face;
        break;
      }
    }

    if (hitFace && hitFace !== selectedFace) {
      setSelectedFace(hitFace);
    }

    const activeDragFace = hitFace || selectedFace;
    const isBox = !cubeUvObj;
    if (isBox) {
      const startUv = Array.isArray(selectedCube.uv) ? selectedCube.uv : [0, 0];
      dragRef.current = {
        face: activeDragFace,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startU: startUv[0] || 0,
        startV: startUv[1] || 0,
        scaleX: texW / rect.width,
        scaleY: texH / rect.height,
        isBox: true,
      };
    } else {
      const spec = cubeUvObj[activeDragFace];
      if (!spec) return;
      dragRef.current = {
        face: activeDragFace,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startU: spec.uv?.[0] || 0,
        startV: spec.uv?.[1] || 0,
        scaleX: texW / rect.width,
        scaleY: texH / rect.height,
        isBox: false,
      };
    }
    setIsDraggingUV(true);
    canvas.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || !selectedCube || !selectedBone || !selectedCube._uid) return;
    const snap = e.shiftKey ? 0.5 : 1;
    const du = Math.round(((e.clientX - drag.startClientX) * drag.scaleX) / snap) * snap;
    const dv = Math.round(((e.clientY - drag.startClientY) * drag.scaleY) / snap) * snap;
    const nextU = Math.max(0, Math.round((drag.startU + du) * 100) / 100);
    const nextV = Math.max(0, Math.round((drag.startV + dv) * 100) / 100);

    if (drag.isBox) {
      onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid, {
        uv: [nextU, nextV],
      });
    } else if (cubeUvObj && cubeUvObj[drag.face]) {
      onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid, {
        uv: {
          ...cubeUvObj,
          [drag.face]: {
            ...cubeUvObj[drag.face]!,
            uv: [nextU, nextV],
          },
        },
      });
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setIsDraggingUV(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const textureList = (catalog?.textures?.[texGroup] || []).filter((t) =>
    t.toLowerCase().includes(texSearch.trim().toLowerCase())
  );

  return (
    <aside className="w-72 shrink-0 bg-[#1a1c22] border-r border-white/10 flex flex-col h-full min-h-0 select-none overflow-hidden">
      {/* Top Half: UV Editor */}
      <div className="flex flex-col border-b border-white/10 min-h-0 shrink-0 max-h-[64%] overflow-y-auto">
        {/* UV Header */}
        <div className="px-2.5 py-1.5 bg-[#15171c] border-b border-white/10 flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">UV</span>
          <div className="flex items-center gap-1 font-mono text-[10px] text-slate-300 tabular-nums">
            <input
              type="number"
              min={1}
              max={512}
              value={texW}
              onChange={(e) => onUpdateTexSize(Math.max(1, Number(e.target.value) || 16), texH)}
              className="w-10 px-1 py-0.5 rounded bg-[#111318] border border-white/10 text-right focus:outline-none focus:border-[#3e90ff]"
              title="Texture Width"
            />
            <span className="text-slate-500">×</span>
            <input
              type="number"
              min={1}
              max={512}
              value={texH}
              onChange={(e) => onUpdateTexSize(texW, Math.max(1, Number(e.target.value) || 16))}
              className="w-10 px-1 py-0.5 rounded bg-[#111318] border border-white/10 text-right focus:outline-none focus:border-[#3e90ff]"
              title="Texture Height"
            />
          </div>
          {selectedCube && (
            <div className="flex bg-[#111318] rounded p-0.5 border border-white/10 text-[10px]">
              <button
                type="button"
                onClick={() => (cubeUvObj ? convertToBoxUV(selectedCube) : undefined)}
                className={`px-1.5 py-0.5 rounded transition-colors ${
                  !cubeUvObj ? 'bg-[#3e90ff] text-white font-medium' : 'text-slate-400 hover:text-white'
                }`}
              >
                Box
              </button>
              <button
                type="button"
                onClick={() => (!cubeUvObj ? convertToPerFaceUV(selectedCube) : undefined)}
                className={`px-1.5 py-0.5 rounded transition-colors ${
                  cubeUvObj ? 'bg-[#3e90ff] text-white font-medium' : 'text-slate-400 hover:text-white'
                }`}
              >
                Face
              </button>
            </div>
          )}
        </div>

        {/* Face Tabs Row (matches Blockbench North/East/South/West/Up/Down) */}
        <div className="grid grid-cols-6 bg-[#17191f] border-b border-white/10 text-[10px]">
          {FACE_ORDER.map((face) => {
            const isEnabled = !cubeUvObj || Boolean(cubeUvObj[face]);
            const hasEmit = Boolean(cubeUvObj?.[face]?.emissive);
            const active = selectedFace === face;
            return (
              <button
                key={face}
                type="button"
                onClick={() => setSelectedFace(face)}
                className={`relative py-1.5 text-center transition-colors border-b-2 ${
                  active
                    ? 'border-[#3e90ff] text-white font-medium bg-white/[0.04]'
                    : isEnabled
                      ? 'border-transparent text-slate-400 hover:text-slate-200'
                      : 'border-transparent text-slate-600'
                }`}
              >
                {FACE_LABELS[face]}
                {hasEmit && (
                  <span
                    className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-cyan-400"
                    title="Emissive face"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Interactive 2D UV Canvas */}
        <div className="p-2 bg-[#14161b]">
          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            style={{ aspectRatio: `${Math.max(1, texW)} / ${Math.max(1, texH)}` }}
            title={
              selectedCube
                ? 'Click face to select · Drag to move UV (Shift = 0.5px snap)'
                : 'Select a cube to edit its UVs'
            }
            className={`w-full max-h-[224px] rounded border border-white/10 mx-auto block [image-rendering:pixelated] ${
              selectedCube ? (isDraggingUV ? 'cursor-grabbing' : 'cursor-move') : 'cursor-default'
            }`}
          />
        </div>

        {/* UV Numeric Controls */}
        {selectedBone && selectedCube ? (
          <div className="px-2.5 py-2 space-y-2 text-[11px] bg-[#1a1c22]">
            {!cubeUvObj ? (
              <div className="flex items-center gap-2">
                <label className="flex items-center flex-1 bg-[#12141a] border border-white/10 rounded px-1.5 py-1 focus-within:border-[#3e90ff]">
                  <span className="text-[10px] font-mono text-rose-400 mr-1.5">U</span>
                  <input
                    type="number"
                    step={1}
                    value={Array.isArray(selectedCube.uv) ? selectedCube.uv[0] : 0}
                    onChange={(e) => {
                      const u = Number(e.target.value) || 0;
                      const v = Array.isArray(selectedCube.uv) ? selectedCube.uv[1] : 0;
                      onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                        uv: [u, v],
                      });
                    }}
                    className="w-full bg-transparent font-mono tabular-nums text-slate-100 text-right focus:outline-none"
                  />
                </label>
                <label className="flex items-center flex-1 bg-[#12141a] border border-white/10 rounded px-1.5 py-1 focus-within:border-[#3e90ff]">
                  <span className="text-[10px] font-mono text-emerald-400 mr-1.5">V</span>
                  <input
                    type="number"
                    step={1}
                    value={Array.isArray(selectedCube.uv) ? selectedCube.uv[1] : 0}
                    onChange={(e) => {
                      const u = Array.isArray(selectedCube.uv) ? selectedCube.uv[0] : 0;
                      const v = Number(e.target.value) || 0;
                      onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                        uv: [u, v],
                      });
                    }}
                    className="w-full bg-transparent font-mono tabular-nums text-slate-100 text-right focus:outline-none"
                  />
                </label>
                <label className="flex items-center gap-1 text-[10px] text-slate-300 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedCube.mirror)}
                    onChange={(e) =>
                      onUpdateCube(selectedBone._uid || selectedBone.name, selectedCube._uid!, {
                        mirror: e.target.checked,
                      })
                    }
                    className="accent-[#3e90ff]"
                  />
                  Mirror
                </label>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-slate-400 uppercase tracking-wider">
                    {FACE_LABELS[selectedFace]} Face
                  </span>
                  <label className="flex items-center gap-1 text-[10px] text-slate-300 cursor-pointer">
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
                      className="accent-[#3e90ff]"
                    />
                    Enabled
                  </label>
                </div>

                {activeFaceUV && (
                  <>
                    <div className="grid grid-cols-4 gap-1">
                      {(
                        [
                          ['U', 'uv', 0],
                          ['V', 'uv', 1],
                          ['W', 'uv_size', 0],
                          ['H', 'uv_size', 1],
                        ] as const
                      ).map(([lbl, key, idx]) => (
                        <label
                          key={lbl}
                          className="flex flex-col bg-[#12141a] border border-white/10 rounded px-1 py-0.5 focus-within:border-[#3e90ff]"
                        >
                          <span className="text-[9px] font-mono text-slate-500">{lbl}</span>
                          <input
                            type="number"
                            step={0.5}
                            value={activeFaceUV[key]?.[idx] ?? (key === 'uv_size' ? 16 : 0)}
                            onChange={(e) => {
                              const base: [number, number] =
                                key === 'uv'
                                  ? [...(activeFaceUV.uv || [0, 0])]
                                  : [...(activeFaceUV.uv_size || [16, 16])];
                              base[idx] = Number(e.target.value) || 0;
                              onUpdateCube(
                                selectedBone._uid || selectedBone.name,
                                selectedCube._uid!,
                                {
                                  uv: {
                                    ...cubeUvObj,
                                    [selectedFace]: { ...activeFaceUV, [key]: base },
                                  },
                                }
                              );
                            }}
                            className="w-full bg-transparent text-[11px] font-mono tabular-nums text-slate-100 focus:outline-none"
                          />
                        </label>
                      ))}
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] text-slate-400">Rot</span>
                      <div className="grid grid-cols-4 gap-1 flex-1">
                        {[0, 90, 180, 270].map((deg) => {
                          const curRot =
                            (((Math.round((Number(activeFaceUV.uv_rotation) || 0) / 90) * 90) % 360) +
                              360) %
                            360;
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
                                  ? 'bg-[#3e90ff] text-white font-medium'
                                  : 'bg-[#12141a] text-slate-400 border border-white/10 hover:text-white'
                              }`}
                            >
                              {deg}°
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Collapsible Face Game Tags */}
                    <button
                      type="button"
                      onClick={() => setTagsOpen((o) => !o)}
                      className="w-full flex items-center justify-between pt-1 text-[10px] text-cyan-300/90 hover:text-cyan-200"
                    >
                      <span className="flex items-center gap-1">
                        <Sparkles className="w-3 h-3" />
                        Face Game Tags
                        {(activeFaceUV.emissive ||
                          activeFaceUV.useOnTexture ||
                          activeFaceUV.face ||
                          activeFaceUV.state) && (
                          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
                        )}
                      </span>
                      {tagsOpen ? (
                        <ChevronDown className="w-3 h-3" />
                      ) : (
                        <ChevronRight className="w-3 h-3" />
                      )}
                    </button>

                    {tagsOpen && (
                      <div className="p-1.5 rounded bg-[#12141a] border border-cyan-500/20 space-y-1.5">
                        <div className="grid grid-cols-2 gap-1.5">
                          <label className="flex items-center gap-1.5 text-[10px] text-slate-200 cursor-pointer">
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
                          <label className="flex items-center gap-1.5 text-[10px] text-slate-200 cursor-pointer">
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
                        <div className="grid grid-cols-2 gap-1">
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
                            className="w-full px-1.5 py-0.5 rounded bg-[#181a20] border border-white/10 text-[10px] font-mono text-slate-200"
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
                            className="w-full px-1.5 py-0.5 rounded bg-[#181a20] border border-white/10 text-[10px] font-mono text-slate-200"
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="px-2.5 py-2 text-[11px] text-slate-500 text-center">
            Select a cube to edit UV mapping.
          </div>
        )}
      </div>

      {/* Bottom Half: Textures Browser (matches Blockbench TEXTURES panel) */}
      <div className="flex-1 flex flex-col min-h-0">
        <div className="px-2.5 py-1.5 bg-[#15171c] border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            Textures
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Import local PNG texture"
              className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white transition-colors"
            >
              <ImagePlus className="w-3 h-3" />
              PNG
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".png,image/png"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onUploadLocalTexture(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {/* Category Filter + Search */}
        <div className="px-2 py-1.5 border-b border-white/5 space-y-1.5 shrink-0">
          <div className="grid grid-cols-3 gap-0.5 bg-[#12141a] rounded p-0.5 text-[10px]">
            {(['entities', 'blocks', 'items'] as const).map((grp) => (
              <button
                key={grp}
                type="button"
                onClick={() => setTexGroup(grp)}
                className={`py-0.5 rounded capitalize transition-colors ${
                  texGroup === grp
                    ? 'bg-[#2c313d] text-slate-100 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {grp}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={texSearch}
              onChange={(e) => setTexSearch(e.target.value)}
              placeholder={`Search ${texGroup}...`}
              className="w-full pl-6 pr-2 py-1 rounded bg-[#12141a] border border-white/10 text-[11px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-[#3e90ff]"
            />
          </div>
        </div>

        {/* Texture Rows */}
        <div className="flex-1 overflow-y-auto py-1">
          {textureList.map((file) => {
            const url = `/assets/textures/${texGroup}/${file}`;
            const active = primaryUrl === url;
            return (
              <button
                key={file}
                type="button"
                onClick={() => onSelectTextureOverride(url, file)}
                className={`w-full flex items-center gap-2 px-2.5 py-1 text-left text-[11px] transition-colors ${
                  active
                    ? 'bg-[#3e90ff]/20 text-sky-100'
                    : 'text-slate-300 hover:bg-white/[0.05]'
                }`}
              >
                <img
                  src={url}
                  alt=""
                  className="w-6 h-6 rounded-sm bg-[#12141a] border border-white/10 object-contain [image-rendering:pixelated] shrink-0"
                />
                <span className="truncate font-mono text-[10px] flex-1">{file}</span>
              </button>
            );
          })}
          {textureList.length === 0 && (
            <div className="p-3 text-[11px] text-slate-500 text-center">
              {catalog ? 'No matching textures.' : 'Connect a game folder or import a PNG.'}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
