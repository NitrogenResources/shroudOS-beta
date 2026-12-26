import React, { useState } from 'react';
import {
  Box,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { getBedrockGeoBody, getTextureSize } from './gameEngine';
import type { BedrockGeometryFile, GeoBone, GeoCube } from './types';

interface OutlinerPanelProps {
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
  onUpdateTexSize: (w: number, h: number) => void;
}

export const OutlinerPanel: React.FC<OutlinerPanelProps> = ({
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
  onUpdateTexSize,
}) => {
  const [collapsedUids, setCollapsedUids] = useState<Set<string>>(new Set());
  const body = getBedrockGeoBody(geo);
  const bones = body?.bones || [];
  const [texW, texH] = getTextureSize(geo);

  const toggleCollapse = (uid: string) => {
    setCollapsedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  // Build hierarchical tree order for display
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

  const renderBoneBranch = (bone: GeoBone, depth: number): React.ReactNode => {
    const boneUid = bone._uid || bone.name;
    const isBoneSelected = selectedBoneUid === boneUid;
    const isCollapsed = collapsedUids.has(boneUid);
    const isHidden = hiddenBoneUids.has(boneUid);
    const children = bonesByParent.get(bone.name) || [];
    const cubes = bone.cubes || [];
    const hasCustomTags = Boolean(bone.emissive || bone.face || bone.state || bone.useOnTexture);

    return (
      <div key={boneUid}>
        <div
          onClick={() => onSelect(boneUid, null)}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          className={`group flex items-center justify-between pr-2 py-1.5 text-xs cursor-pointer transition-colors border-b border-white/[0.03] ${
            isBoneSelected && !selectedCubeUid
              ? 'bg-amber-500/15 text-amber-200'
              : isBoneSelected
                ? 'bg-slate-800/70 text-slate-100'
                : 'text-slate-300 hover:bg-slate-800/40'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleCollapse(boneUid);
              }}
              className="p-0.5 text-slate-500 hover:text-slate-200 shrink-0"
              aria-label="Toggle group"
            >
              {isCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            <FolderOpen className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
            <span className="truncate font-medium">{bone.name}</span>
            {hasCustomTags && (
              <span title="Bone has custom game tags" className="shrink-0 flex items-center">
                <Sparkles className="w-3 h-3 text-cyan-400" />
              </span>
            )}
            <span className="text-[10px] text-slate-500 font-mono tabular-nums shrink-0">
              {cubes.length}
            </span>
          </div>

          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAddCube(boneUid);
              }}
              title="Add cube to bone"
              className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-slate-100"
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleBoneVisibility(boneUid);
              }}
              title={isHidden ? 'Show bone' : 'Hide bone'}
              className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-slate-100"
            >
              {isHidden ? <EyeOff className="w-3 h-3 text-slate-500" /> : <Eye className="w-3 h-3" />}
            </button>
            {bones.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteBone(boneUid);
                }}
                title="Delete bone"
                className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {!isCollapsed && (
          <div>
            {cubes.map((cube, idx) => {
              const cubeUid = cube._uid || `${boneUid}_c_${idx}`;
              const isCubeSelected = selectedCubeUid === cubeUid;
              const isEmissive = cubeHasEmissive(cube);
              const sizeStr = cube.size
                ? `${Number(cube.size[0]).toFixed(1)}×${Number(cube.size[1]).toFixed(1)}×${Number(cube.size[2]).toFixed(1)}`
                : '1×1×1';
              const tagNotes: string[] = [];
              if (isEmissive) tagNotes.push('emit');
              if (cube.face) tagNotes.push(cube.face);
              if (cube.state) tagNotes.push(cube.state);

              return (
                <div
                  key={cubeUid}
                  onClick={() => onSelect(boneUid, cubeUid)}
                  style={{ paddingLeft: `${26 + depth * 14}px` }}
                  className={`group flex items-center justify-between pr-2 py-1 text-xs cursor-pointer transition-colors ${
                    isCubeSelected
                      ? 'bg-amber-500/20 text-amber-100'
                      : 'text-slate-400 hover:bg-slate-800/35 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Box
                      className={`w-3 h-3 shrink-0 ${
                        isEmissive ? 'text-cyan-400' : isCubeSelected ? 'text-amber-400' : 'text-slate-500'
                      }`}
                    />
                    <span className="truncate font-mono text-[11px] tabular-nums">
                      cube_{idx + 1} · {sizeStr}
                    </span>
                    {tagNotes.length > 0 && (
                      <span className="text-[10px] text-cyan-400/90 font-mono truncate">
                        [{tagNotes.join(' ')}]
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateCube(boneUid, cubeUid);
                      }}
                      title="Duplicate cube"
                      className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-slate-100"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCube(boneUid, cubeUid);
                      }}
                      title="Delete cube"
                      className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-3 h-3" />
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

  const selectedBone = bones.find((b) => (b._uid || b.name) === selectedBoneUid) || bones[0];

  return (
    <aside className="w-68 shrink-0 bg-[#14171e] border-r border-white/10 flex flex-col h-full select-none">
      {/* Header & Quick Add */}
      <div className="px-3 py-2.5 border-b border-white/10 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-200 tracking-wide">Outliner</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onAddBone(selectedBone?.name)}
            className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors whitespace-nowrap shrink-0"
            title="Add new bone"
          >
            <Plus className="w-3 h-3" />
            Bone
          </button>
          {selectedBone && (
            <button
              type="button"
              onClick={() => onAddCube(selectedBone._uid || selectedBone.name)}
              className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 transition-colors whitespace-nowrap shrink-0"
              title="Add cube to selected bone"
            >
              <Plus className="w-3 h-3" />
              Cube
            </button>
          )}
        </div>
      </div>

      {/* Bone / Cube Tree */}
      <div className="flex-1 overflow-y-auto py-1">
        {(bonesByParent.get('__root__') || []).map((rootBone) => renderBoneBranch(rootBone, 0))}
        {bones.length === 0 && (
          <div className="p-4 text-xs text-slate-500 text-center">
            No bones in geometry. Click + Bone to start.
          </div>
        )}
      </div>

      {/* Texture Resolution Footer */}
      <div className="px-3 py-2.5 border-t border-white/10 bg-[#111319] flex items-center justify-between gap-2 text-xs">
        <span className="text-slate-400 whitespace-nowrap">UV Space</span>
        <div className="flex items-center gap-1 font-mono tabular-nums">
          <input
            type="number"
            min={1}
            max={512}
            value={texW}
            onChange={(e) => onUpdateTexSize(Math.max(1, Number(e.target.value) || 16), texH)}
            className="w-12 px-1.5 py-0.5 rounded bg-slate-900 border border-white/10 text-slate-200 text-right text-[11px] focus:outline-none focus:border-amber-500"
          />
          <span className="text-slate-500">×</span>
          <input
            type="number"
            min={1}
            max={512}
            value={texH}
            onChange={(e) => onUpdateTexSize(texW, Math.max(1, Number(e.target.value) || 16))}
            className="w-12 px-1.5 py-0.5 rounded bg-slate-900 border border-white/10 text-slate-200 text-right text-[11px] focus:outline-none focus:border-amber-500"
          />
        </div>
      </div>
    </aside>
  );
};
