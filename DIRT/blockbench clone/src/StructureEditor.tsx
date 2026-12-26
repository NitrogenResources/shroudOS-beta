import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  Box,
  Compass,
  Copy,
  Crosshair,
  Download,
  Eraser,
  Layers,
  LayoutGrid,
  LogOut,
  Maximize2,
  MousePointerClick,
  Pipette,
  Plus,
  Redo2,
  RotateCw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { BUILTIN_BIOMES, BUILTIN_DIMENSIONS } from './builtinPresets';
import { downloadJsonFile } from './fileIO';
import { ensureEditableGeo, getBedrockGeoBody } from './gameEngine';
import { createInGameMaterial, createMissingCheckerTexture } from './InGameMaterial';
import {
  CLASSIC_CAR_COLORS,
  CLASSIC_CAR_STYLES,
  MAIL_TRUCK_SPEC,
  UTILITY_TRUCK_SPEC,
  buildClassicCarMesh,
  buildMailTruckMesh,
  buildUtilityTruckMesh,
  getClassicCarBodyStyle,
} from '../../scripts/car_mesh.js';
import {
  isProceduralStructure,
  materializeProceduralStructure,
  type MaterializedVoxel,
} from './proceduralStructures';
import { StructureBlockStatePanel } from './StructureBlockStatePanel';
import {
  FACING_LABELS,
  MAX_BOX_VOLUME,
  MAX_UNDO_HISTORY,
  bakeVoxelMapToStructure,
  buildDefaultHotbar,
  canCombineSameSlab,
  chunkCoordKey,
  computeBoxBounds,
  computeSmartPlacementMeta,
  coordKey,
  formatMetaBadge,
  formatShortMetaTag,
  getLowTwoBits,
  getPairedBlockOffset,
  isBit4Active,
  isBit8TopHead,
  isMultiBlockPair,
  isPipeOrAxisBlock,
  isSlabBlock,
  isTallTwoBlock,
  packVoxelPos,
  resolveBlockPrimaryTex,
  setLowTwoBits,
  type HistoryBatch,
  type HotbarSlot,
  type VoxelDelta,
  type VoxelEntry,
} from './structureBuildHelpers';
import {
  addCulledCubeFaces,
  buildMergedModelParts,
  finalizeCubeFaceBucketGeometry,
  getModelCacheKey,
  isOpaqueUnitCubeBlock,
  raycastVoxelGrid,
  type CubeFaceBucket,
  type MergedModelPart,
} from './structureMeshBuilder';
import type {
  BedrockGeometryFile,
  GameBlockDef,
  GameCatalog,
  ModCatalog,
  StructureDef,
} from './types';

interface StructureEditorProps {
  catalog: GameCatalog | null;
  modCatalog: ModCatalog | null;
  hasGameFolder?: boolean;
  externalSelectedFile?: string | null;
  onShowToast: (text: string, isError?: boolean) => void;
  onRefreshModCatalog: () => Promise<void>;
  onSaveLocalStructure?: (file: string, data: StructureDef) => void;
}

type VoxelTool = 'place' | 'erase' | 'pick';

interface TargetReadout {
  bx: number;
  by: number;
  bz: number;
  nx: number;
  ny: number;
  nz: number;
  blockId: string;
  meta: number;
  playerPos: [number, number, number];
}

const DEG_TO_RAD = Math.PI / 180;

function resolveBlockColorHex(b?: GameBlockDef | null): string {
  const col = b?.faces?.all?.color || b?.faces?.side?.color || b?.faces?.top?.color || b?.color;
  if (Array.isArray(col) && col.length >= 3) {
    const r = Math.max(0, Math.min(255, Math.round(col[0] * 255)));
    const g = Math.max(0, Math.min(255, Math.round(col[1] * 255)));
    const bl = Math.max(0, Math.min(255, Math.round(col[2] * 255)));
    return `rgb(${r},${g},${bl})`;
  }
  return '#7c8598';
}

function makeEmptyStructure(id = 'custom_structure'): StructureDef {
  return {
    id,
    size: [7, 6, 7],
    palette: {
      F: { id: 'yellow_floor', meta: 0 },
      W: { id: 'yellow_wall', meta: 0 },
    },
    blocks: [
      { pos: [3, 0, 3], key: 'F' },
      { pos: [3, 1, 3], key: 'W' },
    ],
    placement: {
      enabled: false,
      biomes: ['default'],
      chance: 0.04,
      yOffset: 0,
    },
  };
}

function disposeObjectSubtree(obj: THREE.Object3D) {
  obj.traverse((child) => {
    if (child instanceof THREE.InstancedMesh && typeof child.dispose === 'function') {
      child.dispose();
    }
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
      if (!child.userData.__sharedGeo) {
        child.geometry.dispose();
      }
      if (!child.userData.__sharedMat) {
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    }
  });
}

export const StructureEditor: React.FC<StructureEditorProps> = ({
  catalog,
  modCatalog,
  hasGameFolder = true,
  externalSelectedFile,
  onShowToast,
  onRefreshModCatalog,
  onSaveLocalStructure,
}) => {
  const structures = useMemo(() => modCatalog?.structures || [], [modCatalog]);
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [draft, setDraft] = useState<StructureDef>(() => makeEmptyStructure());
  const [dirty, setDirty] = useState(false);

  const [tool, setTool] = useState<VoxelTool>('place');
  const [brushBlockId, setBrushBlockId] = useState<string>('yellow_wall');
  const [brushMeta, setBrushMeta] = useState<number>(0);
  const [smartPlace, setSmartPlace] = useState<boolean>(true);
  const [showFacing, setShowFacing] = useState<boolean>(true);
  const [ySlice, setYSlice] = useState<number>(-1); // -1 = show all layers
  const [structSearch, setStructSearch] = useState('');
  const [blockSearch, setBlockSearch] = useState('');
  const [saving, setSaving] = useState(false);

  // FPS Build Mode state
  const [fpsMode, setFpsMode] = useState(false);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [fpsDrawerOpen, setFpsDrawerOpen] = useState(false);
  const [fpsCatalogOpen, setFpsCatalogOpen] = useState(false);
  const [fpsBlockCat, setFpsBlockCat] = useState<'all' | 'blocks' | 'slabs_stairs' | 'props' | 'vehicles'>('all');
  const [flySpeed, setFlySpeed] = useState(12);
  const [targetReadout, setTargetReadout] = useState<TargetReadout | null>(null);

  // Hotbar (1–9 slots)
  const [hotbar, setHotbar] = useState<HotbarSlot[]>(() =>
    buildDefaultHotbar(makeEmptyStructure(), [], 'yellow_wall')
  );
  const [activeSlot, setActiveSlot] = useState<number>(0);

  // Box Fill / Box Erase selection
  const [pos1, setPos1] = useState<[number, number, number] | null>(null);
  const [pos2, setPos2] = useState<[number, number, number] | null>(null);

  // Delta-based Undo / Redo history
  const undoStackRef = useRef<HistoryBatch[]>([]);
  const redoStackRef = useRef<HistoryBatch[]>([]);
  const [historyMeta, setHistoryMeta] = useState({ undo: 0, redo: 0 });

  // Live voxel count & revision (avoids re-baking entire StructureDef on every single click)
  const [voxelCount, setVoxelCount] = useState(0);
  const [structureRev, setStructureRev] = useState(0);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const blocksById = useMemo(() => {
    const map = new Map<string, GameBlockDef>();
    for (const b of catalog?.blocks || []) map.set(b.id, b);
    return map;
  }, [catalog]);
  const blocksByIdRef = useRef(blocksById);
  blocksByIdRef.current = blocksById;

  const allBiomes = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const b of BUILTIN_BIOMES) map.set(b.id, { id: b.id, name: b.name });
    for (const b of modCatalog?.biomes || []) map.set(b.data.id, { id: b.data.id, name: b.data.name || b.data.id });
    return Array.from(map.values());
  }, [modCatalog]);

  const allDimensions = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const d of BUILTIN_DIMENSIONS) map.set(d.id, { id: d.id, name: d.name });
    for (const d of modCatalog?.dimensions || []) {
      map.set(d.data.id, { id: d.data.id, name: d.data.name || d.data.id });
    }
    return Array.from(map.values());
  }, [modCatalog]);

  const clearHistory = useCallback(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    setHistoryMeta({ undo: 0, redo: 0 });
  }, []);

  const loadStructure = useCallback(
    (file: string, data: StructureDef) => {
      const cloned = structuredClone(data);
      setSelectedFile(file);
      setDraft(cloned);
      setDirty(false);
      setYSlice(-1);
      setPos1(null);
      setPos2(null);
      clearHistory();
      const nextBar = buildDefaultHotbar(cloned, catalog?.blocks || [], brushBlockId);
      setHotbar(nextBar);
      setActiveSlot(0);
      if (nextBar[0]) {
        setBrushBlockId(nextBar[0].blockId);
        setBrushMeta(nextBar[0].meta);
      }
    },
    [catalog, brushBlockId, clearHistory]
  );

  // Select first structure on load or react to newly imported structure
  useEffect(() => {
    if (externalSelectedFile) {
      const ext = structures.find((s) => s.file === externalSelectedFile);
      if (ext) {
        loadStructure(ext.file, ext.data);
        return;
      }
    }
    if (!selectedFile && structures.length > 0) {
      const first = structures[0];
      loadStructure(first.file, first.data);
    }
  }, [structures, selectedFile, externalSelectedFile, loadStructure]);

  // Keep active hotbar slot in sync with brush edits
  const selectBrushBlock = useCallback(
    (blockId: string, meta = 0, syncSlot = true) => {
      setBrushBlockId(blockId);
      setBrushMeta(meta);
      setTool('place');
      if (syncSlot) {
        setHotbar((prev) => {
          const next = [...prev];
          next[activeSlot] = { blockId, meta };
          return next;
        });
      }
    },
    [activeSlot]
  );

  const handleSetBrushMeta = useCallback(
    (nextMeta: number) => {
      const clamped = Math.max(0, Math.min(255, nextMeta));
      setBrushMeta(clamped);
      setHotbar((prev) => {
        const next = [...prev];
        if (next[activeSlot]) {
          next[activeSlot] = { ...next[activeSlot], meta: clamped };
        }
        return next;
      });
    },
    [activeSlot]
  );

  const selectHotbarSlot = useCallback(
    (idx: number) => {
      const safeIdx = ((idx % 9) + 9) % 9;
      setActiveSlot(safeIdx);
      const slot = hotbar[safeIdx];
      if (slot) {
        setBrushBlockId(slot.blockId);
        setBrushMeta(slot.meta);
        setTool('place');
      }
    },
    [hotbar]
  );

  const filteredStructures = useMemo(() => {
    const q = structSearch.trim().toLowerCase();
    return structures.filter((s) => !q || s.file.toLowerCase().includes(q) || s.data.id.toLowerCase().includes(q));
  }, [structures, structSearch]);

  const filteredBlocks = useMemo(() => {
    const q = blockSearch.trim().toLowerCase();
    return (catalog?.blocks || []).filter(
      (b) => b.id !== 'air' && (!q || b.id.toLowerCase().includes(q) || b.name.toLowerCase().includes(q))
    );
  }, [catalog, blockSearch]);

  const fpsCatalogBlocks = useMemo(() => {
    if (fpsBlockCat === 'all') return filteredBlocks;
    return filteredBlocks.filter((b) => {
      const isVehicle =
        b.customMesh === 'classic_car' ||
        b.customMesh === 'mail_truck' ||
        b.customMesh === 'velum_utility_truck';
      const isSlabOrStair =
        b.shape === 'slab' ||
        b.shape === 'stairs' ||
        b.id.endsWith('_slab') ||
        b.id.endsWith('_stairs');
      const isProp =
        !isVehicle &&
        !isSlabOrStair &&
        (Boolean(b.model) ||
          Boolean(b.entityRender) ||
          b.shape === 'door' ||
          b.shape === 'cross' ||
          b.shape === 'pipe');
      if (fpsBlockCat === 'vehicles') return isVehicle;
      if (fpsBlockCat === 'slabs_stairs') return isSlabOrStair;
      if (fpsBlockCat === 'props') return isProp;
      return !isVehicle && !isSlabOrStair && !isProp;
    });
  }, [filteredBlocks, fpsBlockCat]);

  const allStructureDefs = useMemo(() => structures.map((s) => s.data), [structures]);
  const isProcedural = useMemo(() => isProceduralStructure(draft), [draft]);

  // Indexed voxel structures kept live in refs so single-block edits NEVER re-bake the full StructureDef
  const voxelMapRef = useRef<Map<string, VoxelEntry>>(new Map());
  const voxelGridRef = useRef<(VoxelEntry | null)[] | null>(null);
  const chunkBucketsRef = useRef<Map<number, Map<number, VoxelEntry>>>(new Map());
  const usedBlockIdsRef = useRef<Set<string>>(new Set());
  const liveSizeRef = useRef<[number, number, number]>(draft.size);
  const liveDirtyBakeRef = useRef(false);
  const lastIndexedRef = useRef<{
    blocks: StructureDef['blocks'];
    palette: StructureDef['palette'];
    size: StructureDef['size'];
    isProcedural: boolean;
  } | null>(null);
  const loadedModelVerRef = useRef(0);
  const [modelPreloadTick, setModelPreloadTick] = useState(0);

  const displaySize = liveSizeRef.current;

  const rebuildVoxelIndexes = useCallback((voxels: MaterializedVoxel[], size: [number, number, number]) => {
    const [W, H, D] = size;
    const map = new Map<string, VoxelEntry>();
    const totalVol = W * H * D;
    const useFlat = totalVol > 0 && totalVol <= 2_500_000;
    const grid: (VoxelEntry | null)[] | null = useFlat ? new Array(totalVol).fill(null) : null;
    const chunks = new Map<number, Map<number, VoxelEntry>>();
    const usedIds = new Set<string>();

    for (let i = 0; i < voxels.length; i++) {
      const v = voxels[i];
      const bid = v.blockId;
      if (!bid || bid === 'air') continue;
      const [x, y, z] = v.pos;
      if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) continue;
      const entry: VoxelEntry = { blockId: bid, meta: Number(v.meta || 0) };
      map.set(coordKey(x, y, z), entry);
      if (grid) grid[(y * D + z) * W + x] = entry;
      const ck = chunkCoordKey(x >> 4, z >> 4);
      let bucket = chunks.get(ck);
      if (!bucket) {
        bucket = new Map();
        chunks.set(ck, bucket);
      }
      bucket.set(packVoxelPos(x, y, z), entry);
      usedIds.add(bid);
    }

    voxelMapRef.current = map;
    voxelGridRef.current = grid;
    chunkBucketsRef.current = chunks;
    usedBlockIdsRef.current = usedIds;
    liveSizeRef.current = [W, H, D];
    liveDirtyBakeRef.current = false;
    setVoxelCount(map.size);
    setStructureRev((r) => r + 1);
  }, []);

  // Re-index voxels only when structural data changes (never on id/placement edits or live voxel edits)
  useEffect(() => {
    const prev = lastIndexedRef.current;
    if (
      prev &&
      prev.blocks === draft.blocks &&
      prev.palette === draft.palette &&
      prev.size === draft.size &&
      prev.isProcedural === isProcedural
    ) {
      return;
    }
    lastIndexedRef.current = {
      blocks: draft.blocks,
      palette: draft.palette,
      size: draft.size,
      isProcedural,
    };

    if (isProcedural) {
      const mat = materializeProceduralStructure(draft, allStructureDefs, blocksById);
      rebuildVoxelIndexes(mat.voxels, mat.size);
      return;
    }

    const voxels: MaterializedVoxel[] = [];
    for (let i = 0; i < draft.blocks.length; i++) {
      const blk = draft.blocks[i];
      const spec = draft.palette[blk.key];
      const bid = spec?.id || spec?.block || 'air';
      if (!bid || bid === 'air') continue;
      voxels.push({
        pos: blk.pos,
        blockId: bid,
        meta: Number(spec?.meta ?? spec?.facing ?? 0),
      });
    }
    rebuildVoxelIndexes(voxels, draft.size);
  }, [draft, isProcedural, allStructureDefs, blocksById, rebuildVoxelIndexes]);

  const boxBounds = useMemo(() => computeBoxBounds(pos1, pos2), [pos1, pos2]);

  // Refs for hot event callbacks
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const brushRef = useRef({
    blockId: brushBlockId,
    meta: brushMeta,
    ySlice,
    showFacing,
    smartPlace,
    flySpeed,
  });
  brushRef.current = {
    blockId: brushBlockId,
    meta: brushMeta,
    ySlice,
    showFacing,
    smartPlace,
    flySpeed,
  };
  const fpsModeRef = useRef(fpsMode);
  fpsModeRef.current = fpsMode;
  const pointerLockedRef = useRef(pointerLocked);
  pointerLockedRef.current = pointerLocked;
  const isProceduralRef = useRef(isProcedural);
  isProceduralRef.current = isProcedural;
  const displaySizeRef = liveSizeRef;
  const boxBoundsRef = useRef(boxBounds);
  boxBoundsRef.current = boxBounds;
  const pos1Ref = useRef(pos1);
  pos1Ref.current = pos1;
  const pos2Ref = useRef(pos2);
  pos2Ref.current = pos2;
  const hotbarRef = useRef(hotbar);
  hotbarRef.current = hotbar;
  const activeSlotRef = useRef(activeSlot);
  activeSlotRef.current = activeSlot;

  const modelCacheRef = useRef<Map<string, BedrockGeometryFile | null>>(new Map());
  const modelPendingRef = useRef<Set<string>>(new Set());

  // FPS camera orientation & target raycast state
  const fpsStateRef = useRef({
    yaw: 0,
    pitch: 0,
    keys: new Set<string>(),
    needsUpdate: true,
    lastTargetKey: '',
    target: null as {
      bx: number;
      by: number;
      bz: number;
      nx: number;
      ny: number;
      nz: number;
      blockId: string;
      meta: number;
      hitPoint: THREE.Vector3;
      isFloorPlane: boolean;
    } | null,
    lastReadoutKey: '',
  });

  const threeRef = useRef<{
    renderer?: THREE.WebGLRenderer;
    scene?: THREE.Scene;
    camera?: THREE.PerspectiveCamera;
    orbit?: OrbitControls;
    voxGroup?: THREE.Group;
    boundsHelper?: THREE.LineSegments;
    floorPlane?: THREE.Mesh;
    gridHelper?: THREE.GridHelper;
    targetHighlight?: THREE.LineSegments;
    placePreview?: THREE.LineSegments;
    boxOverlayGroup?: THREE.Group;
    boxTextures: Map<string, THREE.Texture>;
    geoTextures: Map<string, THREE.Texture>;
    rebuild: () => void;
    rebuildChunks: (chunkKeys: Iterable<number>) => void;
    updateBoxOverlay: () => void;
    frameCamera: (sz: [number, number, number]) => void;
    requestRender: () => void;
    markFpsDirty: () => void;
    enterFpsCamera: () => void;
    exitFpsCamera: () => void;
    clearModelGeoCache: () => void;
  }>({
    boxTextures: new Map(),
    geoTextures: new Map(),
    rebuild: () => {},
    rebuildChunks: () => {},
    updateBoxOverlay: () => {},
    frameCamera: () => {},
    requestRender: () => {},
    markFpsDirty: () => {},
    enterFpsCamera: () => {},
    exitFpsCamera: () => {},
    clearModelGeoCache: () => {},
  });

  /** Applies live voxel deltas directly to voxelMapRef/voxelGridRef/chunkBucketsRef and rebuilds only touched chunks. */
  const applyLiveDeltasToIndexes = useCallback(
    (deltas: VoxelDelta[], direction: 'undo' | 'redo' | 'apply') => {
      const [W, H, D] = liveSizeRef.current;
      const map = voxelMapRef.current;
      const grid = voxelGridRef.current;
      const chunks = chunkBucketsRef.current;
      const usedIds = usedBlockIdsRef.current;
      const touchedChunks = new Set<number>();
      let addedNewBlockId = false;

      for (let i = 0; i < deltas.length; i++) {
        const d = deltas[direction === 'undo' ? deltas.length - 1 - i : i];
        const target = direction === 'undo' ? d.before : d.after;
        const { x, y, z } = d;
        if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) continue;

        const ck = coordKey(x, y, z);
        const pk = packVoxelPos(x, y, z);
        const chx = x >> 4;
        const chz = z >> 4;
        const chKey = chunkCoordKey(chx, chz);

        if (!target || !target.blockId || target.blockId === 'air') {
          map.delete(ck);
          if (grid) grid[(y * D + z) * W + x] = null;
          const bucket = chunks.get(chKey);
          if (bucket) {
            bucket.delete(pk);
            if (bucket.size === 0) chunks.delete(chKey);
          }
        } else {
          const entry: VoxelEntry = { blockId: target.blockId, meta: Number(target.meta || 0) };
          map.set(ck, entry);
          if (grid) grid[(y * D + z) * W + x] = entry;
          let bucket = chunks.get(chKey);
          if (!bucket) {
            bucket = new Map();
            chunks.set(chKey, bucket);
          }
          bucket.set(pk, entry);
          if (!usedIds.has(entry.blockId)) {
            usedIds.add(entry.blockId);
            addedNewBlockId = true;
          }
        }

        // Rebuild owning chunk + neighbor chunk if edit touches a chunk border (for face culling!)
        touchedChunks.add(chKey);
        const lx = x & 15;
        const lz = z & 15;
        if (lx === 0 && chx > 0) touchedChunks.add(chunkCoordKey(chx - 1, chz));
        if (lx === 15 && x + 1 < W) touchedChunks.add(chunkCoordKey(chx + 1, chz));
        if (lz === 0 && chz > 0) touchedChunks.add(chunkCoordKey(chx, chz - 1));
        if (lz === 15 && z + 1 < D) touchedChunks.add(chunkCoordKey(chx, chz + 1));
      }

      liveDirtyBakeRef.current = true;
      setVoxelCount(map.size);
      if (addedNewBlockId) {
        setModelPreloadTick((t) => t + 1);
      }

      if (touchedChunks.size > 48) {
        threeRef.current.rebuild();
      } else {
        threeRef.current.rebuildChunks(touchedChunks);
      }
      threeRef.current.markFpsDirty();
    },
    []
  );

  /** Lazily bakes voxelMapRef back into StructureDef only on Save / Export / Rotate / Bake / Exit FPS. */
  const ensureBakedDraft = useCallback((): StructureDef => {
    const cur = draftRef.current;
    if (!liveDirtyBakeRef.current && !isProceduralRef.current) {
      return cur;
    }
    const baked = bakeVoxelMapToStructure(cur, voxelMapRef.current, liveSizeRef.current);
    lastIndexedRef.current = {
      blocks: baked.blocks,
      palette: baked.palette,
      size: baked.size,
      isProcedural: false,
    };
    liveDirtyBakeRef.current = false;
    isProceduralRef.current = false;
    draftRef.current = baked;
    setDraft(baked);
    return baked;
  }, []);

  // Commit a batch of voxel deltas (single placement, erase, slab combine, or box fill/erase)
  const commitVoxelDeltas = useCallback(
    (label: string, edits: Array<{ x: number; y: number; z: number; entry: VoxelEntry | null }>) => {
      if (edits.length === 0) return;
      const wasProc = isProceduralRef.current;
      const [W, H, D] = liveSizeRef.current;
      const map = voxelMapRef.current;
      const deltas: VoxelDelta[] = [];

      for (let i = 0; i < edits.length; i++) {
        const { x, y, z, entry } = edits[i];
        if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) continue;
        const ck = coordKey(x, y, z);
        const before = map.get(ck) || null;
        const nextEntry =
          entry && entry.blockId && entry.blockId !== 'air'
            ? { blockId: entry.blockId, meta: Number(entry.meta || 0) }
            : null;
        if (
          before?.blockId === nextEntry?.blockId &&
          Number(before?.meta || 0) === Number(nextEntry?.meta || 0)
        ) {
          continue;
        }
        deltas.push({ x, y, z, before, after: nextEntry });
      }

      if (deltas.length === 0) return;

      undoStackRef.current.push({ label, deltas });
      if (undoStackRef.current.length > MAX_UNDO_HISTORY) {
        undoStackRef.current.shift();
      }
      redoStackRef.current = [];
      setHistoryMeta({ undo: undoStackRef.current.length, redo: 0 });
      setDirty(true);

      applyLiveDeltasToIndexes(deltas, 'apply');

      if (wasProc) {
        ensureBakedDraft();
        onShowToast('Baked procedural preview to editable voxels');
      }
    },
    [applyLiveDeltasToIndexes, ensureBakedDraft, onShowToast]
  );

  const handleUndo = useCallback(() => {
    const batch = undoStackRef.current.pop();
    if (!batch) return;
    redoStackRef.current.push(batch);
    setHistoryMeta({ undo: undoStackRef.current.length, redo: redoStackRef.current.length });
    applyLiveDeltasToIndexes(batch.deltas, 'undo');
    setDirty(true);
    onShowToast(`Undo: ${batch.label}`);
  }, [applyLiveDeltasToIndexes, onShowToast]);

  const handleRedo = useCallback(() => {
    const batch = redoStackRef.current.pop();
    if (!batch) return;
    undoStackRef.current.push(batch);
    setHistoryMeta({ undo: undoStackRef.current.length, redo: redoStackRef.current.length });
    applyLiveDeltasToIndexes(batch.deltas, 'redo');
    setDirty(true);
    onShowToast(`Redo: ${batch.label}`);
  }, [applyLiveDeltasToIndexes, onShowToast]);

  const placeVoxelWithSmartRules = useCallback(
    (
      placeX: number,
      placeY: number,
      placeZ: number,
      blockId: string,
      baseMeta: number,
      ctx?: {
        hitPos?: [number, number, number];
        hitNormal?: { x: number; y: number; z: number };
        hitPoint?: { x: number; y: number; z: number };
        useSmart?: boolean;
      }
    ) => {
      const incomingDef = blocksById.get(blockId);
      const useSmart = ctx?.useSmart ?? brushRef.current.smartPlace;

      // In smart mode, check slab combining onto the hit block first (matches index.js:15071)
      if (useSmart && ctx?.hitPos && ctx?.hitNormal && isSlabBlock(incomingDef)) {
        const [hx, hy, hz] = ctx.hitPos;
        const existingHit = voxelMapRef.current.get(coordKey(hx, hy, hz));
        const existingDef = existingHit ? blocksById.get(existingHit.blockId) : undefined;
        if (canCombineSameSlab(existingHit, existingDef, blockId, incomingDef, ctx.hitNormal.y)) {
          const combinedMeta = setLowTwoBits(existingHit!.meta, 2);
          commitVoxelDeltas('Double Slab', [
            { x: hx, y: hy, z: hz, entry: { blockId, meta: combinedMeta } },
          ]);
          return;
        }
      }

      // Check combining onto an existing half-slab at the destination cell too
      if (useSmart && isSlabBlock(incomingDef)) {
        const existingAtDest = voxelMapRef.current.get(coordKey(placeX, placeY, placeZ));
        const existingDestDef = existingAtDest ? blocksById.get(existingAtDest.blockId) : undefined;
        if (existingAtDest && existingAtDest.blockId === blockId && isSlabBlock(existingDestDef) && (existingAtDest.meta & 3) < 2) {
          commitVoxelDeltas('Double Slab', [
            { x: placeX, y: placeY, z: placeZ, entry: { blockId, meta: setLowTwoBits(existingAtDest.meta, 2) } },
          ]);
          return;
        }
      }

      let finalMeta = baseMeta;
      if (useSmart && threeRef.current.camera) {
        const fwd = new THREE.Vector3();
        threeRef.current.camera.getWorldDirection(fwd);
        finalMeta = computeSmartPlacementMeta({
          blockDef: incomingDef,
          cameraForward: { x: fwd.x, z: fwd.z },
          hitNormal: ctx?.hitNormal || null,
          hitPoint: ctx?.hitPoint || null,
          placePos: [placeX, placeY, placeZ],
          baseMeta,
          applyOnPlaceMask: true,
        });
        if (incomingDef?.customMesh === 'classic_car') {
          const randStyle = Math.floor(Math.random() * CLASSIC_CAR_STYLES.length);
          const randColor = Math.floor(Math.random() * CLASSIC_CAR_COLORS.length);
          finalMeta = (finalMeta & 3) | ((randStyle & 3) << 2) | (randColor << 4);
        }
      }

      if (isMultiBlockPair(incomingDef)) {
        finalMeta = finalMeta & ~8;
        const pairOff = getPairedBlockOffset(incomingDef, finalMeta);
        if (pairOff) {
          const [W, H, D] = liveSizeRef.current;
          const px = placeX + pairOff[0];
          const py = placeY + pairOff[1];
          const pz = placeZ + pairOff[2];
          if (px < 0 || py < 0 || pz < 0 || px >= W || py >= H || pz >= D) {
            onShowToast(
              isTallTwoBlock(incomingDef)
                ? `Not enough vertical room for ${blockId}`
                : `Not enough horizontal room for ${blockId}`,
              true
            );
            return;
          }
          const existingPartner = voxelMapRef.current.get(coordKey(px, py, pz));
          if (existingPartner && existingPartner.blockId && existingPartner.blockId !== 'air') {
            onShowToast(
              isTallTwoBlock(incomingDef)
                ? `Space above is blocked for ${blockId}`
                : `Head space is blocked for ${blockId}`,
              true
            );
            return;
          }
          commitVoxelDeltas(`Place ${blockId}`, [
            { x: placeX, y: placeY, z: placeZ, entry: { blockId, meta: finalMeta } },
            { x: px, y: py, z: pz, entry: { blockId, meta: finalMeta | 8 } },
          ]);
          return;
        }
      }

      commitVoxelDeltas(`Place ${blockId}`, [
        { x: placeX, y: placeY, z: placeZ, entry: { blockId, meta: finalMeta } },
      ]);
    },
    [blocksById, commitVoxelDeltas, onShowToast]
  );

  const removeVoxelAt = useCallback(
    (x: number, y: number, z: number) => {
      const edits: Array<{ x: number; y: number; z: number; entry: null }> = [{ x, y, z, entry: null }];
      const existing = voxelMapRef.current.get(coordKey(x, y, z));
      if (existing) {
        const bDef = blocksById.get(existing.blockId);
        const pairOff = getPairedBlockOffset(bDef, existing.meta);
        if (pairOff) {
          const px = x + pairOff[0];
          const py = y + pairOff[1];
          const pz = z + pairOff[2];
          const partner = voxelMapRef.current.get(coordKey(px, py, pz));
          if (
            partner &&
            partner.blockId === existing.blockId &&
            isBit8TopHead(partner.meta) !== isBit8TopHead(existing.meta)
          ) {
            edits.push({ x: px, y: py, z: pz, entry: null });
          }
        }
      }
      commitVoxelDeltas('Erase Voxel', edits);
    },
    [blocksById, commitVoxelDeltas]
  );

  const pickBlockAt = useCallback(
    (blockId: string, meta: number) => {
      const bDef = blocksById.get(blockId);
      const m = isMultiBlockPair(bDef) ? Number(meta || 0) & ~8 : Number(meta || 0);
      setBrushBlockId(blockId);
      setBrushMeta(m);
      setTool('place');
      setHotbar((prev) => {
        const next = [...prev];
        next[activeSlotRef.current] = { blockId, meta: m };
        return next;
      });
      onShowToast(`Picked ${blockId} (${formatMetaBadge(m, bDef)}, meta ${m})`);
    },
    [blocksById, onShowToast]
  );

  const handleSetPosFromAimOrCamera = useCallback(
    (which: 1 | 2) => {
      const t = fpsStateRef.current.target;
      let coords: [number, number, number];
      if (fpsModeRef.current && t && !t.isFloorPlane) {
        coords = [t.bx, t.by, t.bz];
      } else if (threeRef.current.camera) {
        const p = threeRef.current.camera.position;
        const [W, H, D] = displaySizeRef.current;
        coords = [
          Math.max(0, Math.min(W - 1, Math.floor(p.x))),
          Math.max(0, Math.min(H - 1, Math.floor(p.y))),
          Math.max(0, Math.min(D - 1, Math.floor(p.z))),
        ];
      } else {
        coords = [0, 0, 0];
      }
      if (which === 1) setPos1(coords);
      else setPos2(coords);
      onShowToast(`Pos${which} set to (${coords.join(', ')})`);
    },
    [onShowToast]
  );

  const handleBoxFill = useCallback(() => {
    const bounds = boxBoundsRef.current;
    if (!bounds) {
      onShowToast('Set both Pos1 and Pos2 first', true);
      return;
    }
    if (bounds.volume > MAX_BOX_VOLUME) {
      onShowToast(`Box too large (${bounds.volume.toLocaleString()} > ${MAX_BOX_VOLUME.toLocaleString()} limit)`, true);
      return;
    }
    const { blockId, meta } = brushRef.current;
    const edits: Array<{ x: number; y: number; z: number; entry: VoxelEntry }> = [];
    for (let y = bounds.minY; y <= bounds.maxY; y++) {
      for (let z = bounds.minZ; z <= bounds.maxZ; z++) {
        for (let x = bounds.minX; x <= bounds.maxX; x++) {
          edits.push({ x, y, z, entry: { blockId, meta } });
        }
      }
    }
    commitVoxelDeltas(`Box Fill ${blockId} (${bounds.volume})`, edits);
    onShowToast(`Filled ${bounds.volume.toLocaleString()} voxels with ${blockId}`);
  }, [commitVoxelDeltas, onShowToast]);

  const handleBoxErase = useCallback(() => {
    const bounds = boxBoundsRef.current;
    if (!bounds) {
      onShowToast('Set both Pos1 and Pos2 first', true);
      return;
    }
    if (bounds.volume > MAX_BOX_VOLUME) {
      onShowToast(`Box too large (${bounds.volume.toLocaleString()} > ${MAX_BOX_VOLUME.toLocaleString()} limit)`, true);
      return;
    }
    const edits: Array<{ x: number; y: number; z: number; entry: null }> = [];
    for (let y = bounds.minY; y <= bounds.maxY; y++) {
      for (let z = bounds.minZ; z <= bounds.maxZ; z++) {
        for (let x = bounds.minX; x <= bounds.maxX; x++) {
          edits.push({ x, y, z, entry: null });
        }
      }
    }
    commitVoxelDeltas(`Box Erase (${bounds.volume})`, edits);
    onShowToast(`Erased box region (${bounds.volume.toLocaleString()} cells)`);
  }, [commitVoxelDeltas, onShowToast]);

  const handleExportStructure = useCallback(() => {
    const baked = ensureBakedDraft();
    const cleanId = baked.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom_structure';
    const file = `${cleanId}.json`;
    const payload = { ...baked, id: cleanId };
    downloadJsonFile(file, payload);
    onShowToast(`Exported ${file}`);
  }, [ensureBakedDraft, onShowToast]);

  const handleSave = useCallback(async () => {
    const cur = ensureBakedDraft();
    const cleanId = cur.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) {
      onShowToast('Structure ID cannot be empty', true);
      return;
    }
    const file = `${cleanId}.json`;
    const payload = { ...cur, id: cleanId };
    if (!hasGameFolder) {
      downloadJsonFile(file, payload);
      setSelectedFile(file);
      lastIndexedRef.current = {
        blocks: payload.blocks,
        palette: payload.palette,
        size: payload.size,
        isProcedural: false,
      };
      setDraft(payload);
      setDirty(false);
      onSaveLocalStructure?.(file, payload);
      onShowToast(`Exported ${file}`);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/save-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'structure', file, data: payload }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to save structure');
      }
      setSelectedFile(file);
      lastIndexedRef.current = {
        blocks: payload.blocks,
        palette: payload.palette,
        size: payload.size,
        isProcedural: false,
      };
      setDraft(payload);
      setDirty(false);
      await onRefreshModCatalog();
      onShowToast(`Saved data/structures/${file}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  }, [ensureBakedDraft, hasGameFolder, onRefreshModCatalog, onSaveLocalStructure, onShowToast]);

  const toggleFpsMode = useCallback(() => {
    setFpsMode((prev) => {
      const next = !prev;
      if (next) {
        threeRef.current.enterFpsCamera();
        setFpsDrawerOpen(false);
        setFpsCatalogOpen(false);
        onShowToast('FPS Build Mode: Click viewport to lock mouse (Tab tools · B blocks · Esc unlock)');
      } else {
        setFpsCatalogOpen(false);
        setFpsDrawerOpen(false);
        if (document.pointerLockElement) {
          try {
            document.exitPointerLock?.();
          } catch {
            // ignore pointer lock exit denial
          }
        }
        fpsStateRef.current.keys.clear();
        if (liveDirtyBakeRef.current) {
          ensureBakedDraft();
        }
        threeRef.current.exitFpsCamera();
      }
      return next;
    });
  }, [ensureBakedDraft, onShowToast]);

  const placeRef = useRef(placeVoxelWithSmartRules);
  placeRef.current = placeVoxelWithSmartRules;
  const removeRef = useRef(removeVoxelAt);
  removeRef.current = removeVoxelAt;
  const pickRef = useRef(pickBlockAt);
  pickRef.current = pickBlockAt;
  const undoRef = useRef(handleUndo);
  undoRef.current = handleUndo;
  const redoRef = useRef(handleRedo);
  redoRef.current = handleRedo;
  const saveRef = useRef(handleSave);
  saveRef.current = handleSave;

  // Global keyboard shortcuts (scoped safely so typing in inputs never triggers tools)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      // Ctrl/Cmd shortcuts work anytime except Undo/Redo inside text fields
      if (e.ctrlKey || e.metaKey) {
        const lk = e.key.toLowerCase();
        if (lk === 's') {
          e.preventDefault();
          saveRef.current();
          return;
        }
        if (lk === 'z' && !isTyping) {
          e.preventDefault();
          if (e.shiftKey) redoRef.current();
          else undoRef.current();
          return;
        }
        if (lk === 'y' && !isTyping) {
          e.preventDefault();
          redoRef.current();
          return;
        }
      }

      if (isTyping) return;

      // Track movement keys for FPS fly controls
      if (fpsModeRef.current) {
        if (
          e.code === 'KeyW' ||
          e.code === 'KeyA' ||
          e.code === 'KeyS' ||
          e.code === 'KeyD' ||
          e.code === 'Space' ||
          e.code === 'ShiftLeft' ||
          e.code === 'ShiftRight' ||
          e.code === 'ControlLeft' ||
          e.code === 'ControlRight'
        ) {
          if (e.code === 'Space') e.preventDefault();
          fpsStateRef.current.keys.add(e.code);
        }
        if (e.code === 'Tab') {
          e.preventDefault();
          setFpsDrawerOpen((v) => {
            const next = !v;
            if (next) {
              setFpsCatalogOpen(false);
              if (document.pointerLockElement) {
                try {
                  document.exitPointerLock?.();
                } catch {
                  // ignore pointer lock exit denial
                }
              }
            }
            return next;
          });
          return;
        }
        if (e.code === 'KeyB' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          setFpsCatalogOpen((v) => {
            const next = !v;
            if (next && document.pointerLockElement) {
              try {
                document.exitPointerLock?.();
              } catch {
                // ignore pointer lock exit denial
              }
            }
            return next;
          });
          return;
        }
        if (e.code === 'Escape') {
          setFpsCatalogOpen(false);
        }
      }

      // 1–9 hotbar slots
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key >= '1' && e.key <= '9') {
        const idx = Number(e.key) - 1;
        setActiveSlot(idx);
        const slot = hotbarRef.current[idx];
        if (slot) {
          setBrushBlockId(slot.blockId);
          setBrushMeta(slot.meta);
          setTool('place');
        }
        return;
      }

      // [ and ] set Box Pos1 / Pos2
      if (!e.ctrlKey && !e.metaKey && e.key === '[') {
        handleSetPosFromAimOrCamera(1);
        return;
      }
      if (!e.ctrlKey && !e.metaKey && e.key === ']') {
        handleSetPosFromAimOrCamera(2);
        return;
      }

      // R cycles facing (0..3) OR slab state (0..2) OR pipe axis (0..2) while preserving high bits
      if (!e.ctrlKey && !e.metaKey && (e.key === 'r' || e.key === 'R')) {
        setBrushMeta((m) => {
          const bDef = blocksById.get(brushRef.current.blockId);
          let nextLow: number;
          if (isSlabBlock(bDef) || isPipeOrAxisBlock(bDef)) {
            nextLow = (getLowTwoBits(m) + 1) % 3;
          } else {
            nextLow = (getLowTwoBits(m) + 1) & 3;
          }
          const nextMeta = setLowTwoBits(m, nextLow);
          setHotbar((prev) => {
            const copy = [...prev];
            if (copy[activeSlotRef.current]) {
              copy[activeSlotRef.current] = { ...copy[activeSlotRef.current], meta: nextMeta };
            }
            return copy;
          });
          return nextMeta;
        });
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      fpsStateRef.current.keys.delete(e.code);
    };

    const onBlur = () => {
      fpsStateRef.current.keys.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [blocksById, handleSetPosFromAimOrCamera]);

  // Component-level mount guard & coalesced model-load rebuild so changing structureRev never drops in-flight .geo.json fetches
  const isMountedRef = useRef(true);
  const modelRebuildRafRef = useRef(0);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (modelRebuildRafRef.current) {
        cancelAnimationFrame(modelRebuildRafRef.current);
        modelRebuildRafRef.current = 0;
      }
    };
  }, []);

  const scheduleModelRebuild = useCallback(() => {
    if (!isMountedRef.current || modelRebuildRafRef.current) return;
    modelRebuildRafRef.current = requestAnimationFrame(() => {
      modelRebuildRafRef.current = 0;
      if (!isMountedRef.current) return;
      threeRef.current.clearModelGeoCache();
      threeRef.current.rebuild();
    });
  }, []);

  // Preload custom .geo.json block models needed by current structure (scans unique block IDs only)
  useEffect(() => {
    if (!hasGameFolder) return;
    const neededModels = new Set<string>();
    for (const entry of Object.values(draft.palette)) {
      const bid = entry.id || entry.block;
      if (!bid || bid === 'air') continue;
      const bDef = blocksById.get(bid);
      if (bDef?.model) neededModels.add(bDef.model);
    }
    for (const bid of usedBlockIdsRef.current) {
      const bDef = blocksById.get(bid);
      if (bDef?.model) neededModels.add(bDef.model);
    }

    for (const modelFile of neededModels) {
      if (modelCacheRef.current.has(modelFile) || modelPendingRef.current.has(modelFile)) continue;
      modelPendingRef.current.add(modelFile);
      fetch(`/api/model?file=${encodeURIComponent(modelFile)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((payload) => {
          modelPendingRef.current.delete(modelFile);
          const geoPayload = payload?.data || payload;
          if (geoPayload && typeof geoPayload === 'object') {
            modelCacheRef.current.set(modelFile, ensureEditableGeo(geoPayload));
          } else {
            modelCacheRef.current.set(modelFile, null);
          }
          loadedModelVerRef.current += 1;
          scheduleModelRebuild();
        })
        .catch(() => {
          modelPendingRef.current.delete(modelFile);
          modelCacheRef.current.set(modelFile, null);
        });
    }
  }, [draft.palette, structureRev, modelPreloadTick, blocksById, hasGameFolder, scheduleModelRebuild]);

  // Initialize Three.js 3D Structure Viewport (supports Orbit + FPS Build Mode)
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL context failed');
      return;
    }
    setWebglError(null);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 700, container.clientHeight || 500);
    renderer.setClearColor(0x0d0f13, 1);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d0f13);
    scene.add(new THREE.AmbientLight(0xdbe4f0, 0.9));
    const sun = new THREE.DirectionalLight(0xfff5e0, 0.85);
    sun.position.set(14, 24, 16);
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0x6085a8, 0.35);
    fill.position.set(-12, 8, -14);
    scene.add(fill);

    const camera = new THREE.PerspectiveCamera(
      52,
      (container.clientWidth || 700) / Math.max(1, container.clientHeight || 500),
      0.1,
      2500
    );
    camera.position.set(11, 10, 12);

    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.target.set(3.5, 2, 3.5);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.update();

    const voxGroup = new THREE.Group();
    scene.add(voxGroup);

    const floorGeo = new THREE.PlaneGeometry(1, 1);
    floorGeo.rotateX(-Math.PI / 2);
    const floorPlane = new THREE.Mesh(
      floorGeo,
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.06, side: THREE.DoubleSide })
    );
    scene.add(floorPlane);

    const gridHelper = new THREE.GridHelper(128, 128, 0x334155, 0x1e2532);
    gridHelper.position.y = -0.002;
    scene.add(gridHelper);

    // FPS Target Highlight & Placement Ghost Wireframes (zero rebuild cost!)
    const unitEdgesGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.012, 1.012, 1.012));
    const targetHighlight = new THREE.LineSegments(
      unitEdgesGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.95 })
    );
    targetHighlight.visible = false;
    scene.add(targetHighlight);

    const placeEdgesGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.98, 0.98, 0.98));
    const placePreview = new THREE.LineSegments(
      placeEdgesGeo,
      new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.72 })
    );
    placePreview.visible = false;
    scene.add(placePreview);

    const boxOverlayGroup = new THREE.Group();
    scene.add(boxOverlayGroup);

    const fallbackGeoTex = createMissingCheckerTexture();

    const refs = threeRef.current;
    refs.renderer = renderer;
    refs.scene = scene;
    refs.camera = camera;
    refs.orbit = orbit;
    refs.voxGroup = voxGroup;
    refs.floorPlane = floorPlane;
    refs.gridHelper = gridHelper;
    refs.targetHighlight = targetHighlight;
    refs.placePreview = placePreview;
    refs.boxOverlayGroup = boxOverlayGroup;

    let disposed = false;
    let contextLost = false;
    let rafId = 0;
    let fpsLoopId = 0;
    let lastTime = performance.now();

    const requestRender = () => {
      if (disposed || contextLost || fpsModeRef.current || rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (disposed || contextLost || fpsModeRef.current) return;
        orbit.update();
        renderer.render(scene, camera);
      });
    };
    refs.requestRender = requestRender;

    const markFpsDirty = () => {
      fpsStateRef.current.needsUpdate = true;
    };
    refs.markFpsDirty = markFpsDirty;

    const getBoxTexture = (url: string): THREE.Texture => {
      if (refs.boxTextures.has(url)) return refs.boxTextures.get(url)!;
      const tex = new THREE.Texture();
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.colorSpace = THREE.SRGBColorSpace;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        tex.image = img;
        tex.needsUpdate = true;
        if (fpsModeRef.current) markFpsDirty();
        else requestRender();
      };
      img.src = url;
      refs.boxTextures.set(url, tex);
      return tex;
    };

    const getGeoTexture = (url: string): THREE.Texture => {
      if (refs.geoTextures.has(url)) return refs.geoTextures.get(url)!;
      const tex = new THREE.Texture();
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.flipY = false;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        tex.image = img;
        tex.needsUpdate = true;
        if (fpsModeRef.current) markFpsDirty();
        else requestRender();
      };
      img.src = url;
      refs.geoTextures.set(url, tex);
      return tex;
    };

    const sharedGeos = {
      unitBox: new THREE.BoxGeometry(1, 1, 1),
      slabBox: new THREE.BoxGeometry(1, 0.5, 1),
      stairStepBox: new THREE.BoxGeometry(1, 0.5, 0.5),
      doorBox: new THREE.BoxGeometry(1, 1, 0.18),
      fluidBox: new THREE.BoxGeometry(1, 0.88, 1),
      pipeCyl: new THREE.CylinderGeometry(0.18, 0.18, 1, 10),
      crossPlane: new THREE.PlaneGeometry(0.95, 0.95),
      arrowStem: new THREE.BoxGeometry(0.08, 0.04, 0.34),
      arrowTip: (() => {
        const g = new THREE.ConeGeometry(0.11, 0.22, 4);
        g.rotateX(Math.PI * 0.5);
        return g;
      })(),
    };
    const sharedArrowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const sharedBoxMatCache = new Map<string, THREE.Material | THREE.Material[]>();
    const sharedSingleMatCache = new Map<string, THREE.Material>();
    const sharedGeoMatCache = new Map<string, THREE.ShaderMaterial>();
    const mergedModelCache = new Map<string, MergedModelPart[]>();
    const chunkGroups = new Map<number, THREE.Group>();

    refs.clearModelGeoCache = () => {
      for (const parts of mergedModelCache.values()) {
        for (const p of parts) p.geometry.dispose();
      }
      mergedModelCache.clear();
    };

    const getCachedGeoMat = (url: string, isDimmedLayer: boolean): THREE.ShaderMaterial => {
      const ck = `${url || '__fallback__'}::${isDimmedLayer ? 'dim' : 'full'}`;
      const existing = sharedGeoMatCache.get(ck);
      if (existing) return existing;
      const tex = getGeoTexture(url || '');
      const mat = createInGameMaterial(tex || fallbackGeoTex);
      mat.uniforms.uHasTex.value = 1.0;
      mat.uniforms.uAmbientColor.value.set(0.85, 0.85, 0.88);
      mat.uniforms.uWorldLightColor.value.set(0.38, 0.38, 0.4);
      mat.uniforms.uDimmed.value = isDimmedLayer ? 1.0 : 0.0;
      sharedGeoMatCache.set(ck, mat);
      return mat;
    };

    type VehicleMeshData = {
      positions: Float32Array;
      normals: Float32Array;
      uvs: Float32Array;
      flags: Float32Array;
      indices: Uint32Array;
      vertexCount: number;
      indexCount: number;
    };
    const buildVehicleGeoPair = (m: VehicleMeshData) => {
      const opIdx: number[] = [];
      const glIdx: number[] = [];
      for (let i = 0; i < m.indexCount; i += 3) {
        const a = m.indices[i];
        const b = m.indices[i + 1];
        const c = m.indices[i + 2];
        if (m.flags[a * 3 + 2] > 0.5 || m.flags[b * 3 + 2] > 0.5 || m.flags[c * 3 + 2] > 0.5) {
          glIdx.push(a, b, c);
        } else {
          opIdx.push(a, b, c);
        }
      }
      const makeGeo = (idxArr: number[]) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
        g.setAttribute('uv', new THREE.BufferAttribute(m.uvs, 2));
        g.setAttribute('aFlags', new THREE.BufferAttribute(m.flags, 3));
        g.setIndex(idxArr);
        g.computeBoundingSphere();
        return g;
      };
      return { opaque: makeGeo(opIdx), glass: makeGeo(glIdx) };
    };

    const classicCarGeosByStyle: Array<{ opaque: THREE.BufferGeometry; glass: THREE.BufferGeometry } | null> = CLASSIC_CAR_STYLES.map(() => null);
    const extraVehicleGeos = new Map<string, { opaque: THREE.BufferGeometry; glass: THREE.BufferGeometry }>();
    const classicCarMatCache = new Map<string, THREE.ShaderMaterial>();
    const ensureVehicleGeos = (vehicleType: string, styleIdx = 0) => {
      if (vehicleType === 'mail_truck' || vehicleType === 'velum_utility_truck') {
        const existing = extraVehicleGeos.get(vehicleType);
        if (existing) return existing;
        const m = (vehicleType === 'mail_truck'
          ? buildMailTruckMesh()
          : buildUtilityTruckMesh()) as unknown as VehicleMeshData;
        const pair = buildVehicleGeoPair(m);
        extraVehicleGeos.set(vehicleType, pair);
        return pair;
      }
      const si = ((styleIdx | 0) % CLASSIC_CAR_STYLES.length + CLASSIC_CAR_STYLES.length) % CLASSIC_CAR_STYLES.length;
      const existing = classicCarGeosByStyle[si];
      if (existing) return existing;
      const m = buildClassicCarMesh(si) as unknown as VehicleMeshData;
      const pair = buildVehicleGeoPair(m);
      classicCarGeosByStyle[si] = pair;
      return pair;
    };

    const getVehicleMat = (
      vehicleType: string,
      colorIdx: number,
      isGlass: boolean,
      isDimmedLayer: boolean
    ): THREE.ShaderMaterial => {
      const isMail = vehicleType === 'mail_truck';
      const isUtil = vehicleType === 'velum_utility_truck';
      const ci = isMail || isUtil
        ? 0
        : ((colorIdx | 0) % CLASSIC_CAR_COLORS.length + CLASSIC_CAR_COLORS.length) % CLASSIC_CAR_COLORS.length;
      const key = `${vehicleType}::${ci}::${isGlass ? 'g' : 'o'}::${isDimmedLayer ? 'd' : 'f'}`;
      const existing = classicCarMatCache.get(key);
      if (existing) return existing;
      const paintRgb: [number, number, number] = isMail
        ? MAIL_TRUCK_SPEC.paintRgb
        : isUtil
          ? UTILITY_TRUCK_SPEC.paintRgb
          : CLASSIC_CAR_COLORS[ci].rgb;
      const texUrl = isMail
        ? '/assets/textures/entities/mail_truck.png'
        : isUtil
          ? '/assets/textures/entities/velum_utility_truck.png'
          : '/assets/textures/entities/classic_car.png';
      const tex = getGeoTexture(texUrl) || fallbackGeoTex;
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTex: { value: tex },
          uPaintColor: { value: new THREE.Vector3(paintRgb[0], paintRgb[1], paintRgb[2]) },
          uDimmed: { value: isDimmedLayer ? 1.0 : 0.0 },
        },
        vertexShader: /* glsl */ `
          attribute vec3 aFlags;
          varying vec2 vUV;
          varying vec3 vWorldNormal;
          varying vec3 vWorldPos;
          varying vec3 vFlags;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * viewMatrix * wp;
            vUV = uv;
            vWorldNormal = normalize(mat3(modelMatrix) * normal);
            vWorldPos = wp.xyz;
            vFlags = aFlags;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uTex;
          uniform vec3 uPaintColor;
          uniform float uDimmed;
          varying vec2 vUV;
          varying vec3 vWorldNormal;
          varying vec3 vWorldPos;
          varying vec3 vFlags;
          void main() {
            vec4 tex = texture2D(uTex, vUV);
            float paintMask = vFlags.x;
            float isEmit = vFlags.y;
            float isGlass = vFlags.z;
            vec3 baseCol = mix(tex.rgb, tex.rgb * uPaintColor, step(0.5, paintMask));
            vec3 N = normalize(vWorldNormal);
            vec3 V = normalize(cameraPosition - vWorldPos);
            if (dot(N, V) < 0.0) N = -N;
            vec3 keyDir = normalize(vec3(0.42, 0.78, 0.45));
            float ndl = max(0.0, dot(N, keyDir));
            float hemi = 0.5 + 0.5 * N.y;
            float smoothShade = mix(0.66, 1.06, hemi) + ndl * 0.22;
            vec3 lit;
            float outAlpha = 1.0;
            if (isEmit > 0.5) {
              lit = baseCol * 1.12;
            } else if (isGlass > 0.5) {
              float fres = pow(1.0 - max(0.0, dot(N, V)), 3.0);
              vec3 skyRefl = mix(vec3(0.24, 0.30, 0.38), vec3(0.76, 0.84, 0.94), hemi);
              vec3 H = normalize(keyDir + V);
              float spec = pow(max(0.0, dot(N, H)), 64.0) * 0.55;
              lit = mix(baseCol * smoothShade, skyRefl, 0.24 + fres * 0.52) + vec3(spec);
              outAlpha = clamp(mix(tex.a, 0.94, fres * 0.72), 0.56, 0.96);
            } else {
              vec3 H = normalize(keyDir + V);
              float fres = pow(1.0 - max(0.0, dot(N, V)), 3.5);
              float isShiny = step(0.5, paintMask);
              float spec = pow(max(0.0, dot(N, H)), mix(18.0, 44.0, isShiny)) * mix(0.05, 0.28, isShiny);
              vec3 sheen = vec3(0.78, 0.82, 0.88) * fres * mix(0.04, 0.22, isShiny);
              lit = baseCol * smoothShade + vec3(spec) + sheen;
            }
            if (uDimmed > 0.5) {
              lit *= 0.45;
              outAlpha *= 0.75;
            }
            gl_FragColor = vec4(lit, outAlpha);
          }
        `,
        side: THREE.DoubleSide,
        transparent: isGlass || isDimmedLayer,
        depthWrite: !isGlass,
      });
      classicCarMatCache.set(key, mat);
      return mat;
    };

    const getSingleFaceMat = (
      texFile: string | null,
      colorHex: string,
      isDimmedLayer: boolean,
      isLit: boolean
    ): THREE.Material => {
      const key = `${texFile ?? `__col_${colorHex}`}::${isDimmedLayer ? '1' : '0'}::${isLit ? '1' : '0'}`;
      const existing = sharedSingleMatCache.get(key);
      if (existing) return existing;
      const tex = texFile ? getBoxTexture(`/assets/textures/blocks/${texFile}`) : undefined;
      const mat = isLit
        ? new THREE.MeshBasicMaterial({
            map: tex,
            color: tex ? 0xffffff : new THREE.Color(colorHex),
            transparent: isDimmedLayer,
            opacity: isDimmedLayer ? 0.55 : 1.0,
          })
        : new THREE.MeshLambertMaterial({
            map: tex,
            color: tex ? 0xffffff : new THREE.Color(colorHex),
            transparent: isDimmedLayer,
            opacity: isDimmedLayer ? 0.55 : 1.0,
          });
      sharedSingleMatCache.set(key, mat);
      return mat;
    };

    const getCachedUnitBoxMat = (
      bid: string,
      bDef: GameBlockDef | undefined,
      isDimmedLayer: boolean,
      meta: number
    ): THREE.Material => {
      const isLit = Boolean(bDef?.emissive || (isBit4Active(meta) && Boolean(bDef?.faces?.on?.texture)));
      const tf = resolveBlockPrimaryTex(bDef, meta);
      const colorHex = resolveBlockColorHex(bDef);
      const ck = `single::${bid}::${tf ?? colorHex}::${isDimmedLayer ? '1' : '0'}::${isLit ? '1' : '0'}`;
      const existing = sharedBoxMatCache.get(ck);
      if (existing && !Array.isArray(existing)) return existing;
      const mat = getSingleFaceMat(tf, colorHex, isDimmedLayer, isLit);
      sharedBoxMatCache.set(ck, mat);
      return mat;
    };

    const updateBoxOverlay = () => {
      while (boxOverlayGroup.children.length > 0) {
        const ch = boxOverlayGroup.children[0];
        boxOverlayGroup.remove(ch);
        disposeObjectSubtree(ch);
      }
      const p1 = pos1Ref.current;
      const p2 = pos2Ref.current;
      const markerGeo = new THREE.BoxGeometry(1.03, 1.03, 1.03);
      if (p1) {
        const e1 = new THREE.EdgesGeometry(markerGeo);
        const m1 = new THREE.LineSegments(e1, new THREE.LineBasicMaterial({ color: 0x22d3ee }));
        m1.position.set(p1[0] + 0.5, p1[1] + 0.5, p1[2] + 0.5);
        boxOverlayGroup.add(m1);
      }
      if (p2) {
        const e2 = new THREE.EdgesGeometry(markerGeo);
        const m2 = new THREE.LineSegments(e2, new THREE.LineBasicMaterial({ color: 0xf43f5e }));
        m2.position.set(p2[0] + 0.5, p2[1] + 0.5, p2[2] + 0.5);
        boxOverlayGroup.add(m2);
      }
      markerGeo.dispose();

      const bounds = boxBoundsRef.current;
      if (bounds) {
        const g = new THREE.BoxGeometry(bounds.sizeX + 0.04, bounds.sizeY + 0.04, bounds.sizeZ + 0.04);
        const edges = new THREE.EdgesGeometry(g);
        const line = new THREE.LineSegments(
          edges,
          new THREE.LineBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.9 })
        );
        const fillMesh = new THREE.Mesh(
          g,
          new THREE.MeshBasicMaterial({
            color: 0x10b981,
            transparent: true,
            opacity: 0.08,
            depthWrite: false,
            side: THREE.DoubleSide,
          })
        );
        const cx = bounds.minX + bounds.sizeX / 2;
        const cy = bounds.minY + bounds.sizeY / 2;
        const cz = bounds.minZ + bounds.sizeZ / 2;
        line.position.set(cx, cy, cz);
        fillMesh.position.set(cx, cy, cz);
        boxOverlayGroup.add(line);
        boxOverlayGroup.add(fillMesh);
      }
      if (fpsModeRef.current) markFpsDirty();
      else requestRender();
    };
    refs.updateBoxOverlay = updateBoxOverlay;

    const frameCamera = (sz: [number, number, number]) => {
      const [W, H, D] = sz;
      const span = Math.max(W, Math.min(D, 110), H, 6);
      orbit.target.set(W / 2, Math.min(H * 0.35, 14), D / 2);
      camera.position.set(
        W / 2 + span * 0.85,
        Math.max(H * 0.9, span * 0.55),
        D / 2 + span * 0.95
      );
      orbit.update();
      requestRender();
    };
    refs.frameCamera = frameCamera;

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const tmpFwd = new THREE.Vector3();
    const tmpRight = new THREE.Vector3();
    const tmpMove = new THREE.Vector3();
    const worldUp = new THREE.Vector3(0, 1, 0);
    const tmpHitPoint = new THREE.Vector3();
    const tmpRayDir = new THREE.Vector3();
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpQuat2 = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3(1, 1, 1);
    const tmpMat = new THREE.Matrix4();
    const tmpLocalMat = new THREE.Matrix4();
    const xAxis = new THREE.Vector3(1, 0, 0);
    const yAxis = new THREE.Vector3(0, 1, 0);
    const zAxis = new THREE.Vector3(0, 0, 1);
    const arrowStemOffset = new THREE.Matrix4().makeTranslation(0, 1.04, 0.08);
    const arrowTipOffset = new THREE.Matrix4().makeTranslation(0, 1.04, 0.32);
    const crossOffsetA = new THREE.Matrix4().compose(
      new THREE.Vector3(0, 0.48, 0),
      new THREE.Quaternion().setFromAxisAngle(yAxis, Math.PI * 0.25),
      tmpScale
    );
    const crossOffsetB = new THREE.Matrix4().compose(
      new THREE.Vector3(0, 0.48, 0),
      new THREE.Quaternion().setFromAxisAngle(yAxis, -Math.PI * 0.25),
      tmpScale
    );
    const doorClosedOffset = new THREE.Matrix4().makeTranslation(0, 0.5, -0.41);
    const doorOpenOffset = new THREE.Matrix4().compose(
      new THREE.Vector3(-0.41, 0.5, 0),
      new THREE.Quaternion().setFromAxisAngle(yAxis, Math.PI * 0.5),
      tmpScale
    );

    const getVoxelFast = (x: number, y: number, z: number): VoxelEntry | null => {
      const [W, H, D] = displaySizeRef.current;
      if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) return null;
      const grid = voxelGridRef.current;
      if (grid) return grid[(y * D + z) * W + x];
      return voxelMapRef.current.get(coordKey(x, y, z)) || null;
    };

    const updateFpsRaycast = () => {
      if (!fpsModeRef.current) {
        targetHighlight.visible = false;
        placePreview.visible = false;
        return;
      }
      camera.getWorldDirection(tmpRayDir);
      const hit = raycastVoxelGrid({
        origin: camera.position,
        direction: tmpRayDir,
        maxDist: 42,
        size: displaySizeRef.current,
        ySlice: brushRef.current.ySlice,
        getVoxelAt: getVoxelFast,
        blocksById: blocksByIdRef.current,
        includeFloorPlane: true,
        outHitPoint: tmpHitPoint,
      });

      const eyeX = Math.floor(camera.position.x);
      const eyeY = Math.floor(camera.position.y);
      const eyeZ = Math.floor(camera.position.z);

      if (hit && !hit.isFloorPlane) {
        fpsStateRef.current.target = {
          bx: hit.bx,
          by: hit.by,
          bz: hit.bz,
          nx: hit.nx,
          ny: hit.ny,
          nz: hit.nz,
          blockId: hit.blockId,
          meta: hit.meta,
          hitPoint: hit.hitPoint.clone(),
          isFloorPlane: false,
        };
        const bMap = blocksByIdRef.current;
        const hitDef = bMap.get(hit.blockId);
        const hitIsHalfSlab = isSlabBlock(hitDef) && (hit.meta & 3) < 2;
        if (hitIsHalfSlab) {
          targetHighlight.scale.set(1, 0.5, 1);
          targetHighlight.position.set(
            hit.bx + 0.5,
            hit.by + ((hit.meta & 3) === 1 ? 0.75 : 0.25),
            hit.bz + 0.5
          );
        } else {
          targetHighlight.scale.set(1, 1, 1);
          targetHighlight.position.set(hit.bx + 0.5, hit.by + 0.5, hit.bz + 0.5);
        }
        targetHighlight.visible = true;

        // Placement preview box on adjacent face
        const placeX = hit.bx + hit.nx;
        const placeY = hit.by + hit.ny;
        const placeZ = hit.bz + hit.nz;
        const [W, H, D] = displaySizeRef.current;
        const brushDef = bMap.get(brushRef.current.blockId);
        const brushSlab = isSlabBlock(brushDef);
        const canCombine =
          brushRef.current.smartPlace &&
          canCombineSameSlab(
            { blockId: hit.blockId, meta: hit.meta },
            hitDef,
            brushRef.current.blockId,
            brushDef,
            hit.ny
          );
        if (canCombine) {
          placePreview.scale.set(1.01, 1.01, 1.01);
          placePreview.position.set(hit.bx + 0.5, hit.by + 0.5, hit.bz + 0.5);
          placePreview.visible = true;
        } else if (
          placeX >= 0 && placeY >= 0 && placeZ >= 0 &&
          placeX < W && placeY < H && placeZ < D
        ) {
          if (brushSlab) {
            let st = brushRef.current.meta & 3;
            if (brushRef.current.smartPlace) {
              if (hit.ny === -1) st = 1;
              else if (hit.ny === 1) st = 0;
              else st = hit.hitPoint.y - placeY >= 0.5 ? 1 : 0;
            }
            if (st === 2) {
              placePreview.scale.set(1, 1, 1);
              placePreview.position.set(placeX + 0.5, placeY + 0.5, placeZ + 0.5);
            } else {
              placePreview.scale.set(1, 0.5, 1);
              placePreview.position.set(placeX + 0.5, placeY + (st === 1 ? 0.75 : 0.25), placeZ + 0.5);
            }
          } else {
            placePreview.scale.set(1, 1, 1);
            placePreview.position.set(placeX + 0.5, placeY + 0.5, placeZ + 0.5);
          }
          placePreview.visible = true;
        } else {
          placePreview.visible = false;
        }

        const rKey = `${hit.bx},${hit.by},${hit.bz},${hit.nx},${hit.ny},${hit.nz},${hit.blockId},${hit.meta},${eyeX},${eyeY},${eyeZ}`;
        if (rKey !== fpsStateRef.current.lastReadoutKey) {
          fpsStateRef.current.lastReadoutKey = rKey;
          setTargetReadout({
            bx: hit.bx,
            by: hit.by,
            bz: hit.bz,
            nx: hit.nx,
            ny: hit.ny,
            nz: hit.nz,
            blockId: hit.blockId,
            meta: hit.meta,
            playerPos: [eyeX, eyeY, eyeZ],
          });
        }
        return;
      }

      if (hit && hit.isFloorPlane) {
        const gy = brushRef.current.ySlice >= 0 ? brushRef.current.ySlice : 0;
        fpsStateRef.current.target = {
          bx: hit.bx,
          by: hit.by,
          bz: hit.bz,
          nx: 0,
          ny: 1,
          nz: 0,
          blockId: 'floor_plane',
          meta: 0,
          hitPoint: hit.hitPoint.clone(),
          isFloorPlane: true,
        };
        targetHighlight.visible = false;
        placePreview.scale.set(1, 1, 1);
        placePreview.position.set(hit.bx + 0.5, gy + 0.5, hit.bz + 0.5);
        placePreview.visible = true;
        const rKey = `floor,${hit.bx},${gy},${hit.bz},${eyeX},${eyeY},${eyeZ}`;
        if (rKey !== fpsStateRef.current.lastReadoutKey) {
          fpsStateRef.current.lastReadoutKey = rKey;
          setTargetReadout({
            bx: hit.bx,
            by: gy,
            bz: hit.bz,
            nx: 0,
            ny: 1,
            nz: 0,
            blockId: 'floor',
            meta: 0,
            playerPos: [eyeX, eyeY, eyeZ],
          });
        }
        return;
      }

      fpsStateRef.current.target = null;
      targetHighlight.visible = false;
      placePreview.visible = false;
      if (fpsStateRef.current.lastReadoutKey !== '') {
        fpsStateRef.current.lastReadoutKey = '';
        setTargetReadout(null);
      }
    };

    const runFpsFrame = (now: number) => {
      if (disposed || !fpsModeRef.current) {
        fpsLoopId = 0;
        return;
      }
      fpsLoopId = requestAnimationFrame(runFpsFrame);
      if (contextLost) return;
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const keys = fpsStateRef.current.keys;
      const hasMoveInput =
        keys.has('KeyW') ||
        keys.has('KeyS') ||
        keys.has('KeyA') ||
        keys.has('KeyD') ||
        keys.has('Space') ||
        keys.has('ShiftLeft') ||
        keys.has('ShiftRight');

      // Idle-gate: skip raycast & GPU render completely when camera is stationary & scene unchanged
      if (!hasMoveInput && !fpsStateRef.current.needsUpdate) {
        return;
      }
      fpsStateRef.current.needsUpdate = false;

      // Apply camera orientation
      camera.rotation.order = 'YXZ';
      camera.rotation.y = fpsStateRef.current.yaw;
      camera.rotation.x = fpsStateRef.current.pitch;
      camera.rotation.z = 0;

      if (hasMoveInput) {
        const boost = keys.has('ControlLeft') || keys.has('ControlRight') ? 3.2 : 1.0;
        const speed = brushRef.current.flySpeed * boost;
        tmpFwd.set(-Math.sin(fpsStateRef.current.yaw), 0, -Math.cos(fpsStateRef.current.yaw)).normalize();
        tmpRight.crossVectors(tmpFwd, worldUp).normalize();
        tmpMove.set(0, 0, 0);
        if (keys.has('KeyW')) tmpMove.add(tmpFwd);
        if (keys.has('KeyS')) tmpMove.sub(tmpFwd);
        if (keys.has('KeyD')) tmpMove.add(tmpRight);
        if (keys.has('KeyA')) tmpMove.sub(tmpRight);
        if (keys.has('Space')) tmpMove.y += 1;
        if (keys.has('ShiftLeft') || keys.has('ShiftRight')) tmpMove.y -= 1;
        if (tmpMove.lengthSq() > 0) {
          tmpMove.normalize().multiplyScalar(speed * dt);
          camera.position.add(tmpMove);
        }
      }

      updateFpsRaycast();
      renderer.render(scene, camera);
    };

    refs.enterFpsCamera = () => {
      orbit.enabled = false;
      camera.getWorldDirection(tmpRayDir);
      fpsStateRef.current.pitch = Math.asin(THREE.MathUtils.clamp(tmpRayDir.y, -0.99, 0.99));
      fpsStateRef.current.yaw = Math.atan2(-tmpRayDir.x, -tmpRayDir.z);
      camera.fov = 68;
      camera.updateProjectionMatrix();
      fpsStateRef.current.keys.clear();
      fpsStateRef.current.lastReadoutKey = '__force__';
      fpsStateRef.current.needsUpdate = true;
      lastTime = performance.now();
      if (!fpsLoopId) {
        fpsLoopId = requestAnimationFrame(runFpsFrame);
      }
    };

    refs.exitFpsCamera = () => {
      if (fpsLoopId) {
        cancelAnimationFrame(fpsLoopId);
        fpsLoopId = 0;
      }
      targetHighlight.visible = false;
      placePreview.visible = false;
      camera.fov = 52;
      camera.updateProjectionMatrix();
      camera.rotation.order = 'XYZ';
      camera.getWorldDirection(tmpRayDir);
      orbit.target.copy(camera.position).addScaledVector(tmpRayDir, 8);
      orbit.enabled = true;
      orbit.update();
      requestRender();
    };

    /** Builds or replaces a single 16×H×16 chunk using face-culled cubes and instanced models/props. */
    const buildSingleChunk = (chKey: number) => {
      const prev = chunkGroups.get(chKey);
      if (prev) {
        voxGroup.remove(prev);
        disposeObjectSubtree(prev);
        chunkGroups.delete(chKey);
      }

      const bucket = chunkBucketsRef.current.get(chKey);
      if (!bucket || bucket.size === 0) return;

      const { ySlice: sliceY, showFacing: drawFacing } = brushRef.current;
      const bMap = blocksByIdRef.current;
      const mCache = modelCacheRef.current;

      const hasOpaqueAt = (x: number, y: number, z: number): boolean => {
        if (sliceY >= 0 && y > sliceY) return false;
        const entry = getVoxelFast(x, y, z);
        if (!entry) return false;
        return isOpaqueUnitCubeBlock(entry.blockId, bMap.get(entry.blockId), entry.meta, mCache);
      };

      const getSameBlockAt = (x: number, y: number, z: number): string | null => {
        if (sliceY >= 0 && y > sliceY) return null;
        return getVoxelFast(x, y, z)?.blockId || null;
      };

      const cubeFaceBuckets = new Map<string, CubeFaceBucket>();
      const modelInstBatches = new Map<string, { geom: THREE.BufferGeometry; texUrl: string; isDimmed: boolean; matrices: number[] }>();
      const simpleInstBatches = new Map<string, { geo: THREE.BufferGeometry; mat: THREE.Material; matrices: number[] }>();
      const classicCarEntries: Array<{
        vehicleType: string;
        x: number;
        y: number;
        z: number;
        facing: number;
        styleIdx: number;
        colorIdx: number;
        isDimmed: boolean;
      }> = [];
      const arrowMatrices: number[] = [];

      const pushMat = (arr: number[], m: THREE.Matrix4) => {
        const e = m.elements;
        for (let i = 0; i < 16; i++) arr.push(e[i]);
      };

      for (const [packed, entry] of bucket.entries()) {
        const by = (packed >> 20) & 1023;
        if (sliceY >= 0 && by > sliceY) continue;
        const bid = entry.blockId;
        if (!bid || bid === 'air') continue;

        const bx = packed & 1023;
        const bz = (packed >> 10) & 1023;
        const meta = Number(entry.meta || 0);
        const facing = meta & 3;
        const bDef = bMap.get(bid);
        const isSlab = bDef?.shape === 'slab';
        const slabState = isSlab ? meta & 3 : 0;
        const isDoubleSlab = isSlab && slabState >= 2;
        const isDimmedLayer = sliceY >= 0 && by < sliceY;

        if (
          bDef?.customMesh === 'classic_car' ||
          bDef?.customMesh === 'mail_truck' ||
          bDef?.customMesh === 'velum_utility_truck'
        ) {
          classicCarEntries.push({
            vehicleType: bDef.customMesh,
            x: bx + 0.5,
            y: by,
            z: bz + 0.5,
            facing,
            styleIdx: bDef.customMesh === 'classic_car' ? getClassicCarBodyStyle(meta) : 0,
            colorIdx: bDef.customMesh === 'classic_car' ? (meta >> 4) & 15 : 0,
            isDimmed: isDimmedLayer,
          });
          if (drawFacing) {
            tmpPos.set(bx + 0.5, by, bz + 0.5);
            tmpQuat.setFromAxisAngle(yAxis, -facing * Math.PI * 0.5);
            tmpMat.compose(tmpPos, tmpQuat, tmpScale);
            pushMat(arrowMatrices, tmpMat);
          }
          continue;
        }

        const loadedModel = bDef?.model ? mCache.get(bDef.model) : null;
        const body = loadedModel ? getBedrockGeoBody(loadedModel) : null;
        const hasModelBody = Boolean(
          !isDoubleSlab &&
          body &&
          Array.isArray(body.bones) &&
          body.bones.length > 0 &&
          bDef?.shape !== 'pipe'
        );

        const isUnitCube =
          isDoubleSlab ||
          (!hasModelBody &&
            bDef?.shape !== 'pipe' &&
            bDef?.shape !== 'cross' &&
            bDef?.shape !== 'fluid' &&
            !isSlab &&
            bDef?.shape !== 'stairs' &&
            bDef?.shape !== 'door');

        if (isUnitCube) {
          const isOpaqueSelf = isOpaqueUnitCubeBlock(bid, bDef, meta, mCache);
          addCulledCubeFaces(
            cubeFaceBuckets,
            bx,
            by,
            bz,
            bid,
            bDef,
            meta,
            isDimmedLayer,
            resolveBlockColorHex(bDef),
            isOpaqueSelf,
            hasOpaqueAt,
            getSameBlockAt
          );
          if (drawFacing && !isSlab && (bDef?.directional || bDef?.model || meta !== 0)) {
            tmpPos.set(bx + 0.5, by, bz + 0.5);
            tmpQuat.setFromAxisAngle(yAxis, -facing * Math.PI * 0.5);
            tmpMat.compose(tmpPos, tmpQuat, tmpScale);
            pushMat(arrowMatrices, tmpMat);
          }
          continue;
        }

        const slabYOffset = isSlab && slabState === 1 ? 0.5 : 0;

        if (hasModelBody && bDef && loadedModel) {
          // Match scripts/mesher.js:3603-3608 — entityRender 2-block models (doors, beds,
          // vending/arcade machines) draw their full 2-block geometry from the base voxel
          // (meta & 8 === 0). Skip rendering the paired top/head voxel when its base exists
          // so it does not double-render stacked on top (orphans still draw visibly).
          if (bDef.entityRender && isBit8TopHead(meta) && isMultiBlockPair(bDef)) {
            const baseOff = getPairedBlockOffset(bDef, meta);
            if (baseOff) {
              const baseEntry = getVoxelFast(bx + baseOff[0], by + baseOff[1], bz + baseOff[2]);
              if (baseEntry && baseEntry.blockId === bid && !isBit8TopHead(baseEntry.meta)) {
                continue;
              }
            }
          }
          const mKey = getModelCacheKey(bid, bDef, meta);
          let parts = mergedModelCache.get(mKey);
          if (!parts) {
            parts = buildMergedModelParts(bDef, loadedModel, meta);
            mergedModelCache.set(mKey, parts);
          }
          tmpPos.set(bx + 0.5, by + slabYOffset, bz + 0.5);
          tmpQuat.setFromAxisAngle(yAxis, isSlab ? 0 : -facing * Math.PI * 0.5);
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          for (let p = 0; p < parts.length; p++) {
            const part = parts[p];
            const bKey = `${mKey}::${p}::${isDimmedLayer ? '1' : '0'}`;
            let batch = modelInstBatches.get(bKey);
            if (!batch) {
              batch = { geom: part.geometry, texUrl: part.texUrl, isDimmed: isDimmedLayer, matrices: [] };
              modelInstBatches.set(bKey, batch);
            }
            pushMat(batch.matrices, tmpMat);
          }
        } else if (bDef?.shape === 'pipe') {
          const pipeKey = `pipe::${bid}::${isDimmedLayer ? 'dim' : 'full'}`;
          let mat = sharedBoxMatCache.get(pipeKey) as THREE.MeshLambertMaterial | undefined;
          if (!mat) {
            const texFile = resolveBlockPrimaryTex(bDef, meta);
            const tex = texFile ? getBoxTexture(`/assets/textures/blocks/${texFile}`) : undefined;
            mat = new THREE.MeshLambertMaterial({
              map: tex,
              color: tex ? 0xffffff : new THREE.Color(resolveBlockColorHex(bDef)),
              transparent: isDimmedLayer,
              opacity: isDimmedLayer ? 0.55 : 1.0,
            });
            sharedBoxMatCache.set(pipeKey, mat);
          }
          tmpPos.set(bx + 0.5, by + 0.5, bz + 0.5);
          if (facing === 1) tmpQuat.setFromAxisAngle(zAxis, Math.PI * 0.5);
          else if (facing === 2) tmpQuat.setFromAxisAngle(xAxis, Math.PI * 0.5);
          else tmpQuat.identity();
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          let batch = simpleInstBatches.get(pipeKey);
          if (!batch) {
            batch = { geo: sharedGeos.pipeCyl, mat, matrices: [] };
            simpleInstBatches.set(pipeKey, batch);
          }
          pushMat(batch.matrices, tmpMat);
        } else if (bDef?.shape === 'cross') {
          const crossKey = `cross::${bid}::${isDimmedLayer ? 'dim' : 'full'}`;
          let mat = sharedBoxMatCache.get(crossKey) as THREE.MeshLambertMaterial | undefined;
          if (!mat) {
            const texFile = resolveBlockPrimaryTex(bDef, meta);
            const tex = texFile ? getBoxTexture(`/assets/textures/blocks/${texFile}`) : undefined;
            mat = new THREE.MeshLambertMaterial({
              map: tex,
              color: tex ? 0xffffff : 0x52a84b,
              transparent: true,
              alphaTest: 0.35,
              side: THREE.DoubleSide,
              opacity: isDimmedLayer ? 0.55 : 1.0,
            });
            sharedBoxMatCache.set(crossKey, mat);
          }
          tmpPos.set(bx + 0.5, by, bz + 0.5);
          tmpQuat.setFromAxisAngle(yAxis, -facing * Math.PI * 0.5);
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          let batch = simpleInstBatches.get(crossKey);
          if (!batch) {
            batch = { geo: sharedGeos.crossPlane, mat, matrices: [] };
            simpleInstBatches.set(crossKey, batch);
          }
          tmpLocalMat.multiplyMatrices(tmpMat, crossOffsetA);
          pushMat(batch.matrices, tmpLocalMat);
          tmpLocalMat.multiplyMatrices(tmpMat, crossOffsetB);
          pushMat(batch.matrices, tmpLocalMat);
        } else if (bDef?.shape === 'fluid') {
          const fluidKey = `fluid::${bid}::${isDimmedLayer ? 'dim' : 'full'}`;
          let mat = sharedBoxMatCache.get(fluidKey) as THREE.MeshLambertMaterial | undefined;
          if (!mat) {
            const texFile = resolveBlockPrimaryTex(bDef, meta);
            const tex = texFile ? getBoxTexture(`/assets/textures/blocks/${texFile}`) : undefined;
            mat = new THREE.MeshLambertMaterial({
              map: tex,
              color: tex ? 0x67e8f9 : 0x06b6d4,
              transparent: true,
              opacity: isDimmedLayer ? 0.4 : 0.72,
            });
            sharedBoxMatCache.set(fluidKey, mat);
          }
          tmpPos.set(bx + 0.5, by + 0.44, bz + 0.5);
          tmpQuat.identity();
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          let batch = simpleInstBatches.get(fluidKey);
          if (!batch) {
            batch = { geo: sharedGeos.fluidBox, mat, matrices: [] };
            simpleInstBatches.set(fluidKey, batch);
          }
          pushMat(batch.matrices, tmpMat);
        } else if (bDef?.shape === 'stairs') {
          const mat = getCachedUnitBoxMat(bid, bDef, isDimmedLayer, meta);
          const upsideDown = isBit4Active(meta);
          const baseKey = `stairBase::${bid}::${isDimmedLayer ? '1' : '0'}`;
          let baseBatch = simpleInstBatches.get(baseKey);
          if (!baseBatch) {
            baseBatch = { geo: sharedGeos.slabBox, mat, matrices: [] };
            simpleInstBatches.set(baseKey, baseBatch);
          }
          tmpPos.set(bx + 0.5, by + (upsideDown ? 0.75 : 0.25), bz + 0.5);
          tmpQuat2.identity();
          tmpMat.compose(tmpPos, tmpQuat2, tmpScale);
          pushMat(baseBatch.matrices, tmpMat);

          const stepKey = `stairStep::${bid}::${isDimmedLayer ? '1' : '0'}`;
          let stepBatch = simpleInstBatches.get(stepKey);
          if (!stepBatch) {
            stepBatch = { geo: sharedGeos.stairStepBox, mat, matrices: [] };
            simpleInstBatches.set(stepKey, stepBatch);
          }
          tmpQuat.setFromAxisAngle(yAxis, -facing * Math.PI * 0.5);
          tmpPos.set(0, 0, 0.25).applyQuaternion(tmpQuat);
          tmpPos.x += bx + 0.5;
          tmpPos.y = by + (upsideDown ? 0.25 : 0.75);
          tmpPos.z += bz + 0.5;
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          pushMat(stepBatch.matrices, tmpMat);
        } else {
          const isDoor = bDef?.shape === 'door';
          const geo = isSlab ? sharedGeos.slabBox : isDoor ? sharedGeos.doorBox : sharedGeos.unitBox;
          const mat = getCachedUnitBoxMat(bid, bDef, isDimmedLayer, meta);
          const sKey = `${isSlab ? 'slab' : isDoor ? 'door' : 'box'}::${bid}::${isDimmedLayer ? '1' : '0'}::${meta & 4}`;
          let batch = simpleInstBatches.get(sKey);
          if (!batch) {
            batch = { geo, mat, matrices: [] };
            simpleInstBatches.set(sKey, batch);
          }
          if (isDoor) {
            tmpPos.set(bx + 0.5, by, bz + 0.5);
            tmpQuat.setFromAxisAngle(yAxis, -facing * Math.PI * 0.5);
            tmpMat.compose(tmpPos, tmpQuat, tmpScale);
            tmpLocalMat.multiplyMatrices(tmpMat, isBit4Active(meta) ? doorOpenOffset : doorClosedOffset);
            pushMat(batch.matrices, tmpLocalMat);
          } else {
            tmpPos.set(bx + 0.5, by + slabYOffset + (isSlab ? 0.25 : 0.5), bz + 0.5);
            tmpQuat2.setFromAxisAngle(yAxis, isSlab ? 0 : -facing * Math.PI * 0.5);
            tmpMat.compose(tmpPos, tmpQuat2, tmpScale);
            pushMat(batch.matrices, tmpMat);
          }
        }

        if (drawFacing && !isSlab && (bDef?.directional || bDef?.model || meta !== 0) && bDef?.shape !== 'pipe') {
          tmpPos.set(bx + 0.5, by, bz + 0.5);
          tmpQuat.setFromAxisAngle(yAxis, -facing * Math.PI * 0.5);
          tmpMat.compose(tmpPos, tmpQuat, tmpScale);
          pushMat(arrowMatrices, tmpMat);
        }
      }

      if (
        cubeFaceBuckets.size === 0 &&
        modelInstBatches.size === 0 &&
        simpleInstBatches.size === 0 &&
        classicCarEntries.length === 0 &&
        arrowMatrices.length === 0
      ) {
        return;
      }

      const group = new THREE.Group();

      // 1. Face-culled cube meshes (1 draw call per unique texture per chunk!)
      for (const cb of cubeFaceBuckets.values()) {
        if (cb.positions.length === 0) continue;
        const geo = finalizeCubeFaceBucketGeometry(cb);
        const mat = getSingleFaceMat(cb.texFile, cb.colorHex, cb.isDimmed, cb.isLit);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData = { __sharedMat: true };
        group.add(mesh);
      }

      // 2. Instanced .geo.json models (shared cached BufferGeometry + single InstancedMesh per texture!)
      for (const batch of modelInstBatches.values()) {
        const count = Math.floor(batch.matrices.length / 16);
        if (count === 0) continue;
        const mat = getCachedGeoMat(batch.texUrl, batch.isDimmed);
        const inst = new THREE.InstancedMesh(batch.geom, mat, count);
        const arr = inst.instanceMatrix.array as Float32Array;
        const copyLen = Math.min(arr.length, count * 16);
        for (let i = 0; i < copyLen; i++) arr[i] = batch.matrices[i];
        inst.instanceMatrix.needsUpdate = true;
        inst.computeBoundingSphere();
        inst.userData = { __sharedGeo: true, __sharedMat: true };
        group.add(inst);
      }

      // 3. Instanced simple shapes (pipes, crosses, fluids, slabs, stairs, doors)
      for (const batch of simpleInstBatches.values()) {
        const count = Math.floor(batch.matrices.length / 16);
        if (count === 0) continue;
        const inst = new THREE.InstancedMesh(batch.geo, batch.mat, count);
        const arr = inst.instanceMatrix.array as Float32Array;
        const copyLen = Math.min(arr.length, count * 16);
        for (let i = 0; i < copyLen; i++) arr[i] = batch.matrices[i];
        inst.instanceMatrix.needsUpdate = true;
        inst.computeBoundingSphere();
        inst.userData = { __sharedGeo: true, __sharedMat: true };
        group.add(inst);
      }

      // 3b. Smooth procedural vehicles (classic_car, mail_truck, velum_utility_truck)
      if (classicCarEntries.length > 0) {
        for (const car of classicCarEntries) {
          const carGeos = ensureVehicleGeos(car.vehicleType, car.styleIdx);
          const opMesh = new THREE.Mesh(
            carGeos.opaque,
            getVehicleMat(car.vehicleType, car.colorIdx, false, car.isDimmed)
          );
          opMesh.position.set(car.x, car.y, car.z);
          opMesh.rotation.y = -car.facing * Math.PI * 0.5;
          opMesh.userData = { __sharedGeo: true, __sharedMat: true };
          group.add(opMesh);

          const glMesh = new THREE.Mesh(
            carGeos.glass,
            getVehicleMat(car.vehicleType, car.colorIdx, true, car.isDimmed)
          );
          glMesh.position.set(car.x, car.y, car.z);
          glMesh.rotation.y = -car.facing * Math.PI * 0.5;
          glMesh.renderOrder = 2;
          glMesh.userData = { __sharedGeo: true, __sharedMat: true };
          group.add(glMesh);
        }
      }

      // 4. Instanced facing arrows
      if (arrowMatrices.length > 0) {
        const count = arrowMatrices.length / 16;
        const stemInst = new THREE.InstancedMesh(sharedGeos.arrowStem, sharedArrowMat, count);
        const tipInst = new THREE.InstancedMesh(sharedGeos.arrowTip, sharedArrowMat, count);
        for (let i = 0; i < count; i++) {
          tmpMat.fromArray(arrowMatrices, i * 16);
          tmpLocalMat.multiplyMatrices(tmpMat, arrowStemOffset);
          stemInst.setMatrixAt(i, tmpLocalMat);
          tmpLocalMat.multiplyMatrices(tmpMat, arrowTipOffset);
          tipInst.setMatrixAt(i, tmpLocalMat);
        }
        stemInst.instanceMatrix.needsUpdate = true;
        tipInst.instanceMatrix.needsUpdate = true;
        stemInst.computeBoundingSphere();
        tipInst.computeBoundingSphere();
        stemInst.userData = { __sharedGeo: true, __sharedMat: true };
        tipInst.userData = { __sharedGeo: true, __sharedMat: true };
        group.add(stemInst);
        group.add(tipInst);
      }

      chunkGroups.set(chKey, group);
      voxGroup.add(group);
    };

    const rebuildChunks = (chunkKeys: Iterable<number>) => {
      for (const ck of chunkKeys) {
        buildSingleChunk(ck);
      }
      if (fpsModeRef.current) markFpsDirty();
      else requestRender();
    };
    refs.rebuildChunks = rebuildChunks;

    const rebuild = () => {
      if (disposed || contextLost) return;
      const [W, H, D] = displaySizeRef.current;
      const { ySlice: sliceY } = brushRef.current;

      for (const grp of chunkGroups.values()) {
        voxGroup.remove(grp);
        disposeObjectSubtree(grp);
      }
      chunkGroups.clear();

      if (refs.boundsHelper) {
        scene.remove(refs.boundsHelper);
        refs.boundsHelper.geometry.dispose();
        (refs.boundsHelper.material as THREE.Material).dispose();
      }
      const bGeo = new THREE.BoxGeometry(W, H, D);
      const bEdges = new THREE.EdgesGeometry(bGeo);
      bGeo.dispose();
      const bHelper = new THREE.LineSegments(
        bEdges,
        new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.45 })
      );
      bHelper.position.set(W / 2, H / 2, D / 2);
      scene.add(bHelper);
      refs.boundsHelper = bHelper;

      const activePlaneY = sliceY >= 0 ? sliceY : 0;
      floorPlane.scale.set(W, 1, D);
      floorPlane.position.set(W / 2, activePlaneY + 0.002, D / 2);
      gridHelper.position.set(W / 2, activePlaneY - 0.002, D / 2);

      for (const ck of chunkBucketsRef.current.keys()) {
        buildSingleChunk(ck);
      }

      if (fpsModeRef.current) markFpsDirty();
      else requestRender();
    };
    refs.rebuild = rebuild;

    const onOrbitChange = () => {
      if (!fpsModeRef.current) requestRender();
    };
    orbit.addEventListener('change', onOrbitChange);

    // Pointer lock listeners
    const onPointerLockChange = () => {
      const locked = document.pointerLockElement === renderer.domElement;
      pointerLockedRef.current = locked;
      setPointerLocked(locked);
      if (!locked) {
        fpsStateRef.current.keys.clear();
      }
    };
    const onPointerLockError = () => {
      setPointerLocked(false);
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!fpsModeRef.current || document.pointerLockElement !== renderer.domElement) return;
      // Guard against browser first-frame pointer lock spikes
      if (Math.abs(e.movementX) > 250 || Math.abs(e.movementY) > 250) return;
      const sensitivity = 0.0022;
      fpsStateRef.current.yaw -= e.movementX * sensitivity;
      fpsStateRef.current.pitch = THREE.MathUtils.clamp(
        fpsStateRef.current.pitch - e.movementY * sensitivity,
        -Math.PI / 2 + 0.02,
        Math.PI / 2 - 0.02
      );
      markFpsDirty();
    };

    const onWheel = (e: WheelEvent) => {
      if (!fpsModeRef.current) return;
      e.preventDefault();
      const dir = e.deltaY > 0 ? 1 : -1;
      const nextSlot = ((activeSlotRef.current + dir) % 9 + 9) % 9;
      activeSlotRef.current = nextSlot;
      setActiveSlot(nextSlot);
      const slot = hotbarRef.current[nextSlot];
      if (slot) {
        setBrushBlockId(slot.blockId);
        setBrushMeta(slot.meta);
        setTool('place');
        markFpsDirty();
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      if (fpsModeRef.current) {
        e.preventDefault();
      }
    };

    // Mouse down/up handling for both FPS Build Mode and Orbit Mode
    let downX = 0;
    let downY = 0;
    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;

      if (fpsModeRef.current) {
        // Middle-click auto-scroll suppression
        if (e.button === 1) e.preventDefault();

        if (document.pointerLockElement !== renderer.domElement) {
          if (e.button === 0) {
            try {
              renderer.domElement.requestPointerLock?.();
            } catch {
              // ignore pointer lock denial in restricted iframes
            }
          }
          return;
        }

        const t = fpsStateRef.current.target;
        if (!t) return;

        if (e.button === 0) {
          // Left-click: Erase targeted block
          if (!t.isFloorPlane) {
            removeRef.current(t.bx, t.by, t.bz);
          }
          return;
        }
        if (e.button === 2) {
          // Right-click: Place active hotbar block with smart rules
          const px = t.isFloorPlane ? t.bx : t.bx + t.nx;
          const py = t.isFloorPlane ? t.by + 1 : t.by + t.ny;
          const pz = t.isFloorPlane ? t.bz : t.bz + t.nz;
          placeRef.current(px, py, pz, brushRef.current.blockId, brushRef.current.meta, {
            hitPos: t.isFloorPlane ? undefined : [t.bx, t.by, t.bz],
            hitNormal: { x: t.nx, y: t.ny, z: t.nz },
            hitPoint: { x: t.hitPoint.x, y: t.hitPoint.y, z: t.hitPoint.z },
            useSmart: brushRef.current.smartPlace,
          });
          return;
        }
        if (e.button === 1) {
          // Middle-click: Pick block + exact state
          if (!t.isFloorPlane) {
            pickRef.current(t.blockId, t.meta);
          }
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (fpsModeRef.current) return;
      if (e.button !== 0 && e.button !== 1) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);

      const curTool = toolRef.current;
      const hit = raycastVoxelGrid({
        origin: raycaster.ray.origin,
        direction: raycaster.ray.direction,
        maxDist: 2500,
        size: displaySizeRef.current,
        ySlice: brushRef.current.ySlice,
        getVoxelAt: getVoxelFast,
        blocksById: blocksByIdRef.current,
        includeFloorPlane: curTool === 'place' && e.button === 0,
        outHitPoint: tmpHitPoint,
      });

      if (!hit) return;

      if (!hit.isFloorPlane) {
        const { bx, by, bz, blockId, meta, nx, ny, nz, hitPoint } = hit;
        if (e.button === 1 || curTool === 'pick') {
          pickRef.current(blockId, meta);
          return;
        }
        if (curTool === 'erase') {
          removeRef.current(bx, by, bz);
          return;
        }
        if (curTool === 'place') {
          placeRef.current(bx + nx, by + ny, bz + nz, brushRef.current.blockId, brushRef.current.meta, {
            hitPos: [bx, by, bz],
            hitNormal: { x: nx, y: ny, z: nz },
            hitPoint: { x: hitPoint.x, y: hitPoint.y, z: hitPoint.z },
            useSmart: brushRef.current.smartPlace,
          });
          return;
        }
      } else if (curTool === 'place' && e.button === 0) {
        const gy = brushRef.current.ySlice >= 0 ? brushRef.current.ySlice : 0;
        placeRef.current(hit.bx, gy, hit.bz, brushRef.current.blockId, brushRef.current.meta, {
          hitNormal: { x: 0, y: 1, z: 0 },
          hitPoint: { x: hit.hitPoint.x, y: hit.hitPoint.y, z: hit.hitPoint.z },
          useSmart: false,
        });
      }
    };

    document.addEventListener('pointerlockchange', onPointerLockChange);
    document.addEventListener('pointerlockerror', onPointerLockError);
    document.addEventListener('mousemove', onMouseMove);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    renderer.domElement.addEventListener('contextmenu', onContextMenu);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const resizeObs = new ResizeObserver(() => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (fpsModeRef.current) markFpsDirty();
      else requestRender();
    });
    resizeObs.observe(container);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      setWebglError('WebGL context lost — waiting to restore...');
    };
    const onContextRestored = () => {
      contextLost = false;
      setWebglError(null);
      rebuild();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    rebuild();
    updateBoxOverlay();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(fpsLoopId);
      if (document.pointerLockElement === renderer.domElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore pointer lock exit denial
        }
      }
      resizeObs.disconnect();
      orbit.removeEventListener('change', onOrbitChange);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      document.removeEventListener('pointerlockerror', onPointerLockError);
      document.removeEventListener('mousemove', onMouseMove);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      while (voxGroup.children.length > 0) {
        const ch = voxGroup.children[0];
        voxGroup.remove(ch);
        disposeObjectSubtree(ch);
      }
      while (boxOverlayGroup.children.length > 0) {
        const ch = boxOverlayGroup.children[0];
        boxOverlayGroup.remove(ch);
        disposeObjectSubtree(ch);
      }
      unitEdgesGeo.dispose();
      placeEdgesGeo.dispose();
      (targetHighlight.material as THREE.Material).dispose();
      (placePreview.material as THREE.Material).dispose();
      for (const g of Object.values(sharedGeos)) g.dispose();
      sharedArrowMat.dispose();
      for (const m of sharedBoxMatCache.values()) {
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else m.dispose();
      }
      sharedBoxMatCache.clear();
      for (const m of sharedSingleMatCache.values()) m.dispose();
      sharedSingleMatCache.clear();
      for (const m of sharedGeoMatCache.values()) m.dispose();
      sharedGeoMatCache.clear();
      for (const pair of classicCarGeosByStyle) {
        if (pair) {
          pair.opaque.dispose();
          pair.glass.dispose();
        }
      }
      for (const pair of extraVehicleGeos.values()) {
        pair.opaque.dispose();
        pair.glass.dispose();
      }
      extraVehicleGeos.clear();
      for (const m of classicCarMatCache.values()) m.dispose();
      classicCarMatCache.clear();
      refs.clearModelGeoCache();
      chunkGroups.clear();
      for (const t of refs.boxTextures.values()) t.dispose();
      refs.boxTextures.clear();
      for (const t of refs.geoTextures.values()) t.dispose();
      refs.geoTextures.clear();
      fallbackGeoTex.dispose();
      floorGeo.dispose();
      gridHelper.geometry.dispose();
      orbit.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, []);

  useEffect(() => {
    threeRef.current.rebuild();
  }, [structureRev, ySlice, showFacing, blocksById]);

  useEffect(() => {
    threeRef.current.markFpsDirty();
  }, [brushBlockId, brushMeta, smartPlace]);

  useEffect(() => {
    threeRef.current.updateBoxOverlay();
  }, [pos1, pos2, boxBounds]);

  useEffect(() => {
    if (!selectedFile) return;
    threeRef.current.frameCamera(displaySizeRef.current);
  }, [selectedFile]);

  const handleDelete = async () => {
    if (!selectedFile) return;
    try {
      const res = await fetch('/api/delete-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'structure', file: selectedFile }),
      });
      if (!res.ok) throw new Error('Delete failed');
      onShowToast(`Deleted ${selectedFile}`);
      setSelectedFile('');
      setDraft(makeEmptyStructure());
      setDirty(false);
      clearHistory();
      await onRefreshModCatalog();
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Delete failed', true);
    }
  };

  const handleBakeProcedural = () => {
    if (!isProcedural) return;
    const baked = ensureBakedDraft();
    clearHistory();
    setDirty(true);
    onShowToast(`Baked ${baked.blocks.length} procedural voxels to static structure`);
  };

  const handleRotate90 = () => {
    const cur = ensureBakedDraft();
    const [W, H, D] = cur.size;
    const next = structuredClone(cur);
    next.size = [D, H, W];
    for (const spec of Object.values(next.palette)) {
      const bid = spec.id || spec.block || '';
      const bDef = blocksById.get(bid);
      if (bDef?.directional || spec.meta !== undefined) {
        const curMeta = Number(spec.meta ?? spec.facing ?? 0);
        spec.meta = (curMeta & ~3) | ((curMeta + 1) & 3);
      }
    }
    next.blocks = next.blocks.map((b) => ({
      pos: [D - 1 - b.pos[2], b.pos[1], b.pos[0]],
      key: b.key,
    }));
    clearHistory();
    setDirty(true);
    setDraft(next);
  };

  const handleFillFloorLayer = () => {
    const targetY = ySlice >= 0 ? ySlice : 0;
    const [W, , D] = displaySizeRef.current;
    const edits: Array<{ x: number; y: number; z: number; entry: VoxelEntry }> = [];
    for (let x = 0; x < W; x++) {
      for (let z = 0; z < D; z++) {
        edits.push({ x, y: targetY, z, entry: { blockId: brushBlockId, meta: brushMeta } });
      }
    }
    commitVoxelDeltas(`Fill Layer Y=${targetY}`, edits);
  };

  const rawPlacement = draft.placement;
  const placement = {
    ...(rawPlacement || {}),
    enabled: Boolean(rawPlacement?.enabled),
    biomes: Array.isArray(rawPlacement?.biomes)
      ? rawPlacement.biomes
      : rawPlacement
        ? []
        : ['default'],
    chance:
      typeof rawPlacement?.chance === 'number' && Number.isFinite(rawPlacement.chance)
        ? rawPlacement.chance
        : 0.04,
    yOffset:
      typeof rawPlacement?.yOffset === 'number' && Number.isFinite(rawPlacement.yOffset)
        ? rawPlacement.yOffset
        : 0,
  };
  const targetDimensions = Array.isArray(rawPlacement?.dimensions)
    ? rawPlacement.dimensions.filter((d): d is string => typeof d === 'string' && d.length > 0)
    : typeof rawPlacement?.dimension === 'string' && rawPlacement.dimension
      ? [rawPlacement.dimension]
      : [];
  const activeBlockDef = blocksById.get(brushBlockId);

  const renderCoordInputs = (label: string, pos: [number, number, number] | null, onChange: (next: [number, number, number]) => void, onAimSet: () => void, accent: string) => {
    const val = pos || [0, 0, 0];
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className={`text-[10px] font-semibold ${accent}`}>{label}</span>
          <button
            type="button"
            onClick={onAimSet}
            className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200 font-mono"
          >
            Set {label === 'Pos1' ? '[' : ']'}
          </button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(['X', 'Y', 'Z'] as const).map((axis, i) => (
            <label key={axis} className="relative">
              <span className="absolute left-1.5 top-1 text-[9px] text-slate-500 font-mono">{axis}</span>
              <input
                type="number"
                value={pos ? val[i] : ''}
                placeholder="—"
                onChange={(e) => {
                  const next: [number, number, number] = [...val] as [number, number, number];
                  next[i] = Math.floor(Number(e.target.value) || 0);
                  onChange(next);
                }}
                className="w-full pl-4 pr-1 py-0.5 rounded bg-[#0d0f13] border border-white/10 font-mono text-[10px] text-slate-100"
              />
            </label>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[#0d0f13]">
      {/* Left Structure List + Palette Picker (hidden in FPS Build Mode for clean workspace) */}
      {!fpsMode && (
        <aside className="w-72 bg-[#14171e] border-r border-white/10 flex flex-col shrink-0 overflow-hidden">
          <div className="p-3 border-b border-white/10 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Structures ({structures.length})
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const nextId = `custom_struct_${structures.length + 1}`;
                    loadStructure('', makeEmptyStructure(nextId));
                  }}
                  title="New Structure"
                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-400"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    loadStructure('', { ...structuredClone(draft), id: `${draft.id}_copy` });
                    setDirty(true);
                  }}
                  title="Duplicate"
                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                {selectedFile && (
                  <button
                    type="button"
                    onClick={handleDelete}
                    title="Delete Structure"
                    className="p-1 rounded bg-slate-800 hover:bg-rose-900/60 text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
              <input
                value={structSearch}
                onChange={(e) => setStructSearch(e.target.value)}
                placeholder="Filter structures..."
                className="w-full pl-8 pr-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-amber-500/60"
              />
            </div>
            <div className="max-h-36 overflow-y-auto space-y-0.5 pr-0.5">
              {filteredStructures.map((s) => {
                const proc = isProceduralStructure(s.data);
                return (
                  <button
                    key={s.file}
                    type="button"
                    onClick={() => loadStructure(s.file, s.data)}
                    className={`w-full text-left px-2.5 py-1.5 rounded text-xs flex items-center justify-between transition-colors ${
                      selectedFile === s.file
                        ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                        : 'text-slate-300 hover:bg-white/5 border border-transparent'
                    }`}
                  >
                    <span className="truncate font-mono text-[11px]">{s.data.id || s.file}</span>
                    <span className="flex items-center gap-1.5 shrink-0 ml-2">
                      {proc && (
                        <span className="px-1 py-0.2 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono text-[9px] uppercase">
                          proc
                        </span>
                      )}
                      <span className="text-[10px] text-slate-500">{s.data.size.join('×')}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Block Brush Picker */}
          <div className="flex-1 flex flex-col min-h-0 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Block Brush
              </span>
              <span className="text-[11px] font-mono text-amber-300 truncate max-w-[140px]">
                {brushBlockId}
              </span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
              <input
                value={blockSearch}
                onChange={(e) => setBlockSearch(e.target.value)}
                placeholder="Search blocks..."
                className="w-full pl-8 pr-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-amber-500/60"
              />
            </div>
            <div className="flex-1 overflow-y-auto grid grid-cols-2 gap-1.5 pr-0.5 content-start">
              {filteredBlocks.map((b) => {
                const tex = resolveBlockPrimaryTex(b, 0);
                const folder = b.entityRender ? 'entities' : 'blocks';
                const active = brushBlockId === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => selectBrushBlock(b.id, 0, true)}
                    className={`flex items-center gap-2 p-1.5 rounded border text-left transition-colors ${
                      active
                        ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
                        : 'bg-[#0d0f13]/80 border-white/5 hover:border-white/20 text-slate-300'
                    }`}
                  >
                    {tex ? (
                      <img
                        src={`/assets/textures/${folder}/${tex}`}
                        alt={b.id}
                        className="w-5 h-5 rounded-sm shrink-0 bg-slate-900 object-cover"
                      />
                    ) : (
                      <span
                        className="w-5 h-5 rounded-sm shrink-0 border border-white/10"
                        style={{ backgroundColor: resolveBlockColorHex(b) }}
                      />
                    )}
                    <span className="text-[10px] font-mono truncate">{b.id}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      )}

      {/* Center 3D Voxel Canvas */}
      <main className="flex-1 flex flex-col min-w-0 relative">
        {/* Top Toolbar (adapts cleanly for FPS Build Mode vs Orbit Mode) */}
        <div className="h-10 px-3 bg-[#12151c] border-b border-white/10 flex items-center justify-between gap-2 text-xs shrink-0 overflow-x-auto">
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleFpsMode}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold transition-colors ${
                fpsMode
                  ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                  : 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40 hover:bg-cyan-500/30'
              }`}
              title="Toggle First-Person Fly Build Mode"
            >
              {fpsMode ? <LogOut className="w-3.5 h-3.5" /> : <Crosshair className="w-3.5 h-3.5" />}
              <span>{fpsMode ? 'Exit FPS' : 'FPS Build'}</span>
            </button>

            <span className="h-4 w-px bg-white/10 mx-0.5" />

            {!fpsMode && (
              <>
                {(
                  [
                    ['place', Box, 'Place Voxel (Left Click)'],
                    ['erase', Eraser, 'Erase Voxel'],
                    ['pick', Pipette, 'Eyedropper (or Middle Click)'],
                  ] as const
                ).map(([tId, Icon, label]) => (
                  <button
                    key={tId}
                    type="button"
                    onClick={() => setTool(tId)}
                    title={label}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors ${
                      tool === tId
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span className="capitalize">{tId}</span>
                  </button>
                ))}
                <span className="h-4 w-px bg-white/10 mx-0.5" />
              </>
            )}

            <button
              type="button"
              onClick={handleUndo}
              disabled={historyMeta.undo === 0}
              title="Undo (Ctrl+Z)"
              className="flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 disabled:opacity-35 text-slate-300"
            >
              <Undo2 className="w-3.5 h-3.5" />
              {historyMeta.undo > 0 && <span className="font-mono text-[10px]">{historyMeta.undo}</span>}
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={historyMeta.redo === 0}
              title="Redo (Ctrl+Y)"
              className="flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 disabled:opacity-35 text-slate-300"
            >
              <Redo2 className="w-3.5 h-3.5" />
              {historyMeta.redo > 0 && <span className="font-mono text-[10px]">{historyMeta.redo}</span>}
            </button>

            <span className="h-4 w-px bg-white/10 mx-0.5" />

            {fpsMode ? (
              <>
                <button
                  type="button"
                  onClick={() => setSmartPlace((v) => !v)}
                  className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                    smartPlace
                      ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                      : 'bg-slate-900 border-white/10 text-slate-400 hover:text-white'
                  }`}
                >
                  Smart Place: {smartPlace ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => handleSetPosFromAimOrCamera(1)}
                  className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-cyan-300 font-mono text-[11px]"
                  title="Set Box Corner 1 ([)"
                >
                  Pos1{pos1 ? ` (${pos1.join(',')})` : ''}
                </button>
                <button
                  type="button"
                  onClick={() => handleSetPosFromAimOrCamera(2)}
                  className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-rose-300 font-mono text-[11px]"
                  title="Set Box Corner 2 (])"
                >
                  Pos2{pos2 ? ` (${pos2.join(',')})` : ''}
                </button>
                {boxBounds && (
                  <>
                    <button
                      type="button"
                      onClick={handleBoxFill}
                      className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px]"
                    >
                      Fill ({boxBounds.volume})
                    </button>
                    <button
                      type="button"
                      onClick={handleBoxErase}
                      className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold text-[11px]"
                    >
                      Erase
                    </button>
                  </>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleRotate90}
                  title="Rotate whole structure & directional facings 90° clockwise"
                  className="flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-slate-300"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  Rotate 90°
                </button>
                <button
                  type="button"
                  onClick={handleFillFloorLayer}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-slate-300"
                >
                  <Layers className="w-3.5 h-3.5 text-cyan-400" />
                  Fill Y={ySlice >= 0 ? ySlice : 0}
                </button>
                <button
                  type="button"
                  onClick={() => setShowFacing((v) => !v)}
                  className={`flex items-center gap-1 px-2 py-1 rounded transition-colors ${
                    showFacing
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                      : 'bg-slate-900 text-slate-400 hover:bg-slate-800 border border-transparent'
                  }`}
                >
                  <Compass className="w-3.5 h-3.5" />
                  Facing
                </button>
                {isProcedural && (
                  <button
                    type="button"
                    onClick={handleBakeProcedural}
                    title="Convert procedural preview into editable static voxel blocks"
                    className="flex items-center gap-1 px-2 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-500/40"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Bake
                  </button>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {fpsMode ? (
              <>
                <span className="font-mono text-[11px] text-slate-300">
                  {draft.id}
                  {dirty && <span className="ml-1.5 text-amber-400">● Unsaved</span>}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setFpsCatalogOpen((v) => {
                      const next = !v;
                      if (next && document.pointerLockElement) {
                        try {
                          document.exitPointerLock?.();
                        } catch {
                          // ignore pointer lock exit denial
                        }
                      }
                      return next;
                    });
                  }}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
                    fpsCatalogOpen
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                  title="Browse All Available Blocks (B)"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Blocks
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFpsCatalogOpen(false);
                    setFpsDrawerOpen((v) => !v);
                  }}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
                    fpsDrawerOpen
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                  title="Toggle Block State & Tools Drawer (Tab)"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  State & Tools
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSave}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs"
                >
                  {hasGameFolder ? <Save className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                  {saving ? 'Saving...' : hasGameFolder ? 'Save JSON' : 'Export JSON'}
                </button>
              </>
            ) : (
              <>
                <label className="flex items-center gap-1.5 text-slate-300">
                  <span className="text-[11px] text-slate-400">Y-Slice:</span>
                  <select
                    value={ySlice}
                    onChange={(e) => setYSlice(Number(e.target.value))}
                    className="bg-slate-900 border border-white/10 rounded px-2 py-0.5 text-xs text-slate-200"
                  >
                    <option value={-1}>All Layers ({displaySize[1]})</option>
                    {Array.from({ length: displaySize[1] }, (_, i) => (
                      <option key={i} value={i}>
                        Layer Y = {i}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="text-[11px] font-mono text-slate-400">
                  {voxelCount.toLocaleString()} vox{isProcedural ? ' (proc)' : ''}
                  {dirty && <span className="ml-1 text-amber-400">●</span>}
                </span>
              </>
            )}
          </div>
        </div>

        {/* 3D Viewport */}
        <div ref={viewportRef} className="flex-1 relative min-h-0 overflow-hidden">
          {webglError && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0d0f13] text-xs text-amber-300">
              WebGL Error: {webglError}
            </div>
          )}

          {/* FPS Center Crosshair */}
          {fpsMode && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative w-5 h-5 opacity-85">
                <div className="absolute left-1/2 top-0 bottom-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_2px_rgba(0,0,0,0.9)]" />
                <div className="absolute top-1/2 left-0 right-0 h-0.5 -translate-y-1/2 bg-white shadow-[0_0_2px_rgba(0,0,0,0.9)]" />
              </div>
            </div>
          )}

          {/* Click-to-lock prompt when FPS mode is active & mouse unlocked */}
          {fpsMode && !pointerLocked && !fpsDrawerOpen && !fpsCatalogOpen && (
            <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 bg-[#0d0f13]/85 border border-cyan-500/40 rounded px-3 py-1.5 text-[11px] text-cyan-200 flex items-center gap-2 shadow-lg">
              <MousePointerClick className="w-3.5 h-3.5" />
              <span>Click viewport to lock mouse · WASD + Space/Shift · Ctrl boost · B blocks · Esc unlock</span>
            </div>
          )}

          {/* FPS Aimed Block / Player Readout */}
          {fpsMode && targetReadout && (
            <div className="pointer-events-none absolute top-3 left-3 bg-[#12151c]/80 border border-white/10 rounded px-2.5 py-1 text-[10px] font-mono text-slate-200 space-y-0.5">
              <div>
                Aim: <span className="text-cyan-300">({targetReadout.bx}, {targetReadout.by}, {targetReadout.bz})</span>{' '}
                <span className="text-amber-300">{targetReadout.blockId}</span>
                {targetReadout.blockId !== 'floor' && (
                  <span className="text-slate-400">
                    {' '}
                    [{formatMetaBadge(targetReadout.meta, blocksById.get(targetReadout.blockId))} · m{targetReadout.meta}]
                  </span>
                )}
              </div>
              <div className="text-slate-400">
                Eye: ({targetReadout.playerPos.join(', ')}) · Reach 42
              </div>
            </div>
          )}

          {/* Orbit Mode Footer Hint */}
          {!fpsMode && (
            <div className="absolute bottom-3 left-3 bg-[#12151c]/85 border border-white/10 rounded px-2.5 py-1 text-[10px] font-mono text-slate-300 pointer-events-none">
              R: Rotate ({FACING_LABELS[brushMeta & 3]}) · Click: {tool} · Middle-Click: Pick · 1–9: Hotbar · Ctrl+Z/Y
            </div>
          )}

          {/* FPS Mode Floating Block State & Tools Drawer */}
          {fpsMode && fpsDrawerOpen && (
            <aside className="absolute top-3 right-3 bottom-24 w-72 bg-[#14171e]/95 backdrop-blur-sm border border-white/15 rounded-md shadow-2xl flex flex-col overflow-hidden z-20">
              <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                  Block State & Tools
                </span>
                <button
                  type="button"
                  onClick={() => setFpsDrawerOpen(false)}
                  className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
                <StructureBlockStatePanel
                  blockId={brushBlockId}
                  blockDef={activeBlockDef}
                  meta={brushMeta}
                  onChangeMeta={handleSetBrushMeta}
                  smartPlace={smartPlace}
                  onToggleSmartPlace={setSmartPlace}
                  compact
                />

                {/* Fly Speed */}
                <div className="border-t border-white/10 pt-2.5 space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Fly Speed (Ctrl = 3.2×)</span>
                    <span className="font-mono text-cyan-300">{flySpeed} blk/s</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={40}
                    step={1}
                    value={flySpeed}
                    onChange={(e) => setFlySpeed(Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                {/* Box Fill / Erase */}
                <div className="border-t border-white/10 pt-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                      Box Fill / Erase
                    </span>
                    {(pos1 || pos2) && (
                      <button
                        type="button"
                        onClick={() => {
                          setPos1(null);
                          setPos2(null);
                        }}
                        className="text-[10px] text-slate-400 hover:text-white"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {renderCoordInputs('Pos1', pos1, setPos1, () => handleSetPosFromAimOrCamera(1), 'text-cyan-300')}
                  {renderCoordInputs('Pos2', pos2, setPos2, () => handleSetPosFromAimOrCamera(2), 'text-rose-300')}
                  {boxBounds && (
                    <div className="text-[10px] font-mono text-slate-400">
                      {boxBounds.sizeX}×{boxBounds.sizeY}×{boxBounds.sizeZ} = {boxBounds.volume.toLocaleString()} cells
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={!boxBounds}
                      onClick={handleBoxFill}
                      className="py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold text-[11px]"
                    >
                      Box Fill
                    </button>
                    <button
                      type="button"
                      disabled={!boxBounds}
                      onClick={handleBoxErase}
                      className="py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-semibold text-[11px]"
                    >
                      Box Erase
                    </button>
                  </div>
                </div>

                {/* Quick Block Swap for active hotbar slot */}
                <div className="border-t border-white/10 pt-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Swap Slot {activeSlot + 1} ({filteredBlocks.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setFpsCatalogOpen(true)}
                      className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[9px] text-cyan-200 font-medium"
                      title="Expand full block browser (B)"
                    >
                      <Maximize2 className="w-2.5 h-2.5" />
                      Expand
                    </button>
                  </div>
                  <div className="relative">
                    <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1.5" />
                    <input
                      value={blockSearch}
                      onChange={(e) => setBlockSearch(e.target.value)}
                      placeholder="Search blocks..."
                      className="w-full pl-6 pr-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-[11px] text-slate-200"
                    />
                  </div>
                  <div className="max-h-52 overflow-y-auto grid grid-cols-2 gap-1 content-start">
                    {filteredBlocks.map((b) => {
                      const tex = resolveBlockPrimaryTex(b, 0);
                      const folder = b.entityRender ? 'entities' : 'blocks';
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => selectBrushBlock(b.id, 0, true)}
                          className={`flex items-center gap-1.5 p-1 rounded border text-left ${
                            brushBlockId === b.id
                              ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                              : 'bg-[#0d0f13] border-white/5 hover:border-white/20 text-slate-300'
                          }`}
                        >
                          {tex ? (
                            <img
                              src={`/assets/textures/${folder}/${tex}`}
                              alt={b.id}
                              className="w-4 h-4 rounded-sm shrink-0 object-cover"
                            />
                          ) : (
                            <span
                              className="w-4 h-4 rounded-sm shrink-0"
                              style={{ backgroundColor: resolveBlockColorHex(b) }}
                            />
                          )}
                          <span className="text-[9px] font-mono truncate">{b.id}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </aside>
          )}

          {/* FPS Mode Expandable Full Block Catalog Browser */}
          {fpsMode && fpsCatalogOpen && (
            <div className="absolute inset-x-4 top-3 bottom-24 bg-[#12151c]/95 backdrop-blur-md border border-white/15 rounded-lg shadow-2xl flex flex-col overflow-hidden z-30">
              <div className="px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <LayoutGrid className="w-4 h-4 text-cyan-300" />
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-100">
                    All Blocks — Slot {activeSlot + 1}
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/5 text-slate-400">
                    {fpsCatalogBlocks.length} shown
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-1 max-w-md justify-end">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      value={blockSearch}
                      onChange={(e) => setBlockSearch(e.target.value)}
                      placeholder="Filter by name or ID..."
                      autoFocus
                      className="w-full pl-8 pr-7 py-1.5 rounded bg-[#0b0d12] border border-white/10 text-xs text-slate-100 placeholder:text-slate-500"
                    />
                    {blockSearch && (
                      <button
                        type="button"
                        onClick={() => setBlockSearch('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setFpsCatalogOpen(false)}
                    className="p-1.5 rounded bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white"
                    title="Close Block Browser (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="px-4 py-2 border-b border-white/10 flex flex-wrap items-center gap-1.5 bg-[#0f1218]">
                {(
                  [
                    ['all', 'All'],
                    ['blocks', 'Blocks'],
                    ['slabs_stairs', 'Slabs & Stairs'],
                    ['props', 'Props'],
                    ['vehicles', 'Vehicles'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFpsBlockCat(key)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors border ${
                      fpsBlockCat === key
                        ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                        : 'bg-[#141821] border-white/10 text-slate-400 hover:text-slate-200 hover:border-white/25'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <span className="ml-auto text-[10px] text-slate-500">
                  Click a block to assign to Hotbar Slot {activeSlot + 1}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-3">
                {fpsCatalogBlocks.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500">
                    No blocks match this filter.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 gap-1.5 content-start">
                    {fpsCatalogBlocks.map((b) => {
                      const tex = resolveBlockPrimaryTex(b, 0);
                      const folder = b.entityRender ? 'entities' : 'blocks';
                      const isSelected = brushBlockId === b.id;
                      const badge =
                        b.shape === 'stairs'
                          ? 'STAIR'
                          : b.shape === 'slab'
                            ? 'SLAB'
                            : b.customMesh === 'classic_car' ||
                                b.customMesh === 'mail_truck' ||
                                b.customMesh === 'velum_utility_truck'
                              ? 'VEH'
                              : null;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => {
                            selectBrushBlock(b.id, 0, true);
                            setFpsCatalogOpen(false);
                          }}
                          title={`${b.name || b.id} (${b.id})`}
                          className={`group flex flex-col items-center gap-1.5 p-2 rounded border text-center transition-colors ${
                            isSelected
                              ? 'bg-amber-500/20 border-amber-400 text-amber-100'
                              : 'bg-[#0d0f13] border-white/10 hover:border-cyan-400/50 hover:bg-[#171b24] text-slate-200'
                          }`}
                        >
                          <div className="relative w-10 h-10 flex items-center justify-center rounded bg-[#14171e] border border-white/5 overflow-hidden">
                            {tex ? (
                              <img
                                src={`/assets/textures/${folder}/${tex}`}
                                alt={b.id}
                                loading="lazy"
                                className="w-8 h-8 object-cover rounded-sm"
                              />
                            ) : (
                              <span
                                className="w-8 h-8 rounded-sm border border-white/10"
                                style={{ backgroundColor: resolveBlockColorHex(b) }}
                              />
                            )}
                            {badge && (
                              <span className="absolute bottom-0 right-0 px-1 py-px rounded-tl bg-slate-950/90 text-[7px] font-mono text-cyan-300 leading-none">
                                {badge}
                              </span>
                            )}
                          </div>
                          <div className="w-full min-w-0">
                            <div className="text-[10px] font-medium truncate leading-tight">
                              {b.name || b.id}
                            </div>
                            <div className="text-[9px] font-mono text-slate-500 truncate leading-tight">
                              {b.id}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 1–9 Hotbar (always shown in FPS mode; sleek compact dock) */}
          {fpsMode && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 z-10">
              <div className="bg-[#12151c]/85 border border-white/10 rounded px-2.5 py-0.5 text-[10px] font-mono text-amber-200 pointer-events-none">
                {brushBlockId} · {formatMetaBadge(brushMeta, activeBlockDef)} (meta {brushMeta}) · LMB erase · RMB place · MMB pick
              </div>
              <div className="flex items-center gap-1 bg-[#12151c]/90 border border-white/15 p-1 rounded-md shadow-xl">
                {hotbar.map((slot, idx) => {
                  const bDef = blocksById.get(slot.blockId);
                  const tex = resolveBlockPrimaryTex(bDef, slot.meta);
                  const folder = bDef?.entityRender ? 'entities' : 'blocks';
                  const tag = formatShortMetaTag(slot.meta, bDef);
                  const isActive = idx === activeSlot;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => selectHotbarSlot(idx)}
                      title={`${idx + 1}: ${slot.blockId} (meta ${slot.meta})`}
                      className={`relative w-12 h-12 rounded flex flex-col items-center justify-center border transition-all ${
                        isActive
                          ? 'bg-amber-500/20 border-amber-400 scale-105 shadow-[0_0_8px_rgba(245,158,11,0.35)]'
                          : 'bg-[#0d0f13]/90 border-white/10 hover:border-white/30'
                      }`}
                    >
                      <span className="absolute top-0.5 left-1 text-[9px] font-mono text-slate-400 leading-none">
                        {idx + 1}
                      </span>
                      {tag && (
                        <span className="absolute top-0.5 right-0.5 px-0.5 rounded bg-cyan-500/25 text-cyan-200 text-[8px] font-mono leading-tight">
                          {tag}
                        </span>
                      )}
                      {tex ? (
                        <img
                          src={`/assets/textures/${folder}/${tex}`}
                          alt={slot.blockId}
                          className="w-7 h-7 rounded-sm object-cover mt-1"
                        />
                      ) : (
                        <span
                          className="w-7 h-7 rounded-sm mt-1 border border-white/10"
                          style={{ backgroundColor: resolveBlockColorHex(bDef) }}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Right Structure, Block State, Box Tools & World-Gen Placement Inspector */}
      {!fpsMode && (
        <aside className="w-72 bg-[#14171e] border-l border-white/10 flex flex-col shrink-0 overflow-y-auto p-3 space-y-4 text-xs">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Properties
            </span>
            <div className="flex items-center gap-1">
              {hasGameFolder && (
                <button
                  type="button"
                  onClick={handleExportStructure}
                  title="Download Structure JSON"
                  className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="flex items-center gap-1.5 px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs"
              >
                {hasGameFolder ? <Save className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                {saving ? 'Saving...' : hasGameFolder ? 'Save JSON' : 'Export JSON'}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">Structure ID (filename)</span>
              <input
                value={draft.id}
                onChange={(e) => {
                  setDirty(true);
                  setDraft({ ...draft, id: e.target.value });
                }}
                className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs text-slate-100"
              />
            </label>

            <div className="grid grid-cols-3 gap-2">
              {(['W (X)', 'H (Y)', 'D (Z)'] as const).map((lbl, idx) => (
                <label key={lbl} className="space-y-1">
                  <span className="text-[10px] text-slate-400">{lbl}</span>
                  <input
                    type="number"
                    min={1}
                    max={512}
                    value={draft.size[idx]}
                    onChange={(e) => {
                      const cur = ensureBakedDraft();
                      const v = Math.max(1, Math.min(512, Number(e.target.value) || 1));
                      const nextSize: [number, number, number] = [...cur.size] as [number, number, number];
                      nextSize[idx] = v;
                      setDirty(true);
                      setDraft({ ...cur, size: nextSize });
                    }}
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs text-slate-100"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Explicit Block State Panel */}
          <div className="border-t border-white/10 pt-3 space-y-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              Block State
            </span>
            <StructureBlockStatePanel
              blockId={brushBlockId}
              blockDef={activeBlockDef}
              meta={brushMeta}
              onChangeMeta={handleSetBrushMeta}
              smartPlace={smartPlace}
              onToggleSmartPlace={setSmartPlace}
            />
          </div>

          {/* Box Fill / Box Erase Tool */}
          <div className="border-t border-white/10 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                Box Fill / Erase
              </span>
              {(pos1 || pos2) && (
                <button
                  type="button"
                  onClick={() => {
                    setPos1(null);
                    setPos2(null);
                  }}
                  className="text-[10px] text-slate-400 hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>
            {renderCoordInputs('Pos1', pos1, setPos1, () => handleSetPosFromAimOrCamera(1), 'text-cyan-300')}
            {renderCoordInputs('Pos2', pos2, setPos2, () => handleSetPosFromAimOrCamera(2), 'text-rose-300')}
            {boxBounds && (
              <div className="text-[10px] font-mono text-slate-400">
                {boxBounds.sizeX}×{boxBounds.sizeY}×{boxBounds.sizeZ} = {boxBounds.volume.toLocaleString()} cells
              </div>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={!boxBounds}
                onClick={handleBoxFill}
                className="py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold text-xs"
              >
                Box Fill
              </button>
              <button
                type="button"
                disabled={!boxBounds}
                onClick={handleBoxErase}
                className="py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-semibold text-xs"
              >
                Box Erase
              </button>
            </div>
          </div>

          {/* World Generation Auto-Spawn Placement */}
          <div className="border-t border-white/10 pt-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                World-Gen Placement
              </span>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={placement.enabled}
                  onChange={(e) => {
                    setDirty(true);
                    setDraft({
                      ...draft,
                      placement: { ...placement, enabled: e.target.checked },
                    });
                  }}
                  className="accent-amber-500"
                />
                <span className="text-[11px] text-slate-300">Spawn in World</span>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Chunk Chance (0..1)</span>
                <input
                  type="number"
                  step={0.01}
                  min={0}
                  max={1}
                  value={placement.chance}
                  onChange={(e) => {
                    setDirty(true);
                    setDraft({
                      ...draft,
                      placement: { ...placement, chance: Math.max(0, Math.min(1, Number(e.target.value) || 0)) },
                    });
                  }}
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Floor Y Offset</span>
                <input
                  type="number"
                  min={-16}
                  max={16}
                  value={placement.yOffset ?? 0}
                  onChange={(e) => {
                    setDirty(true);
                    setDraft({
                      ...draft,
                      placement: { ...placement, yOffset: Number(e.target.value) || 0 },
                    });
                  }}
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs text-slate-100"
                />
              </label>
            </div>

            <div className="space-y-1">
              <span className="text-[10px] text-slate-400 block">Allowed Biomes</span>
              <div className="max-h-36 overflow-y-auto space-y-1 bg-[#0d0f13] border border-white/10 rounded p-2">
                {allBiomes.map((b) => {
                  const checked = placement.biomes.includes(b.id);
                  return (
                    <label key={b.id} className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const nextBiomes = e.target.checked
                            ? [...placement.biomes, b.id]
                            : placement.biomes.filter((x) => x !== b.id);
                          setDirty(true);
                          setDraft({
                            ...draft,
                            placement: { ...placement, biomes: nextBiomes },
                          });
                        }}
                        className="accent-cyan-400"
                      />
                      <span className="font-mono truncate">{b.id}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[10px] text-slate-400 block">Allowed Dimensions</span>
              <div className="max-h-32 overflow-y-auto space-y-1 bg-[#0d0f13] border border-white/10 rounded p-2">
                {allDimensions.map((d) => {
                  const checked = targetDimensions.includes(d.id);
                  return (
                    <label key={d.id} className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const nextDims = e.target.checked
                            ? [...targetDimensions, d.id]
                            : targetDimensions.filter((x) => x !== d.id);
                          const nextPlacement = { ...placement };
                          if (
                            typeof rawPlacement?.dimension === 'string' &&
                            !Array.isArray(rawPlacement?.dimensions) &&
                            nextDims.length === 1
                          ) {
                            nextPlacement.dimension = nextDims[0];
                          } else {
                            delete nextPlacement.dimension;
                            nextPlacement.dimensions = nextDims;
                          }
                          setDirty(true);
                          setDraft({
                            ...draft,
                            placement: nextPlacement,
                          });
                        }}
                        className="accent-amber-400"
                      />
                      <span className="font-mono truncate">{d.id}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Interactive Palette Legend */}
          <div className="border-t border-white/10 pt-3 space-y-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Palette ({Object.keys(draft.palette).length})
            </span>
            <div className="space-y-1 max-h-48 overflow-y-auto">
              {Object.entries(draft.palette).map(([k, spec]) => {
                const bid = spec.id || spec.block || '';
                const m = Number(spec.meta ?? spec.facing ?? 0);
                const bDef = blocksById.get(bid);
                return (
                  <div
                    key={k}
                    className="flex items-center justify-between px-2 py-1 rounded bg-[#0d0f13] border border-white/5 text-[11px] gap-1"
                  >
                    <span className="font-mono text-amber-300 font-semibold shrink-0">{k}</span>
                    <button
                      type="button"
                      onClick={() => pickBlockAt(bid, m)}
                      title="Load palette entry into brush"
                      className="font-mono text-slate-300 hover:text-amber-200 truncate flex-1 text-left"
                    >
                      {bid}
                    </button>
                    <button
                      type="button"
                      title="Click to rotate palette entry facing/state (meta & 3)"
                      onClick={() => {
                        const cur = ensureBakedDraft();
                        const next = structuredClone(cur);
                        const entry = next.palette[k];
                        if (!entry) return;
                        const curM = Number(entry.meta ?? entry.facing ?? 0);
                        entry.meta = (curM & ~3) | ((curM + 1) & 3);
                        setDirty(true);
                        setDraft(next);
                      }}
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 font-mono text-[10px] text-cyan-300 shrink-0"
                    >
                      {formatMetaBadge(m, bDef)}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>
      )}
    </div>
  );
};
