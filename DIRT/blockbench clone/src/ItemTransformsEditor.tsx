import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import {
  ArrowLeftRight,
  ArrowUpCircle,
  Camera,
  Copy,
  Download,
  FolderPlus,
  Layers,
  Lock,
  Move,
  MousePointer2,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  Scaling,
  Search,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  buildClassicCarHeldMeshes,
  buildCubeGeometryBuckets,
  buildExtrudedSpriteGeometry,
  buildFlatSpriteGeometry,
  buildHeldItem3DModelGeometry,
  buildHeldItemBlockBuckets,
  evaluateBoneTransform,
  getBedrockGeoBody,
  getTextureSize,
  parseAnimationsMap,
  type ParsedAnimationClip,
} from './gameEngine';
import { createInGameMaterial } from './InGameMaterial';
import {
  buildHoldableAssets,
  cloneEntry,
  createDefaultItemTransformsConfig,
  DEFAULT_HOLD_POSES,
  FP_PREVIEW_ANIMS,
  normalizeTransformsConfig,
  resolveTransformInfo,
  roundNum,
  roundVec3,
  sanitizeGroupKey,
  TP_PREVIEW_ANIMS,
  type HoldableAsset,
  type PerspectiveKey,
} from './itemTransformHelpers';
import { downloadJsonFile } from './fileIO';
import type {
  AnimationFile,
  BedrockGeometryFile,
  GameCatalog,
  GeoBone,
  ItemTransformEntry,
  ItemTransformsConfig,
  MolangContext,
  SimSettings,
} from './types';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const PROTECTED_GROUPS = new Set(['default', 'block', 'model3d']);

type TransformTool = 'select' | 'translate' | 'rotate' | 'scale';
type FilterMode = 'all' | 'items' | 'models3d' | 'tools' | 'blocks' | 'entity_blocks' | 'overridden';
type RigModelKind = 'classic' | 'female';
type EditScope = 'auto' | 'group' | 'override';

interface RigBoneNode {
  bone: GeoBone;
  boneGroup: THREE.Group;
  pivotOffsetGroup: THREE.Group;
}

const DEFAULT_MOLANG: MolangContext = {
  animTime: 0,
  lifeTime: 0,
  groundSpeed: 0,
  movementSpeed: 0,
  modifiedMoveSpeed: 0,
  walkDistance: 0,
  verticalSpeed: 0,
  isOnGround: true,
  isMoving: false,
  isInWater: false,
  isFrozen: false,
  isAggro: false,
  hurtTime: 0,
  yawSpeed: 0,
  aimPitch: 0,
};

const RIG_SIM: SimSettings = {
  renderMode: 'entity_bedrock',
  ambientPreset: 'studio',
  ambientBrightness: 0.72,
  lightsOut: false,
  retroPosterize: false,
  flashlightOn: false,
  facing: 0,
  isOpen: false,
  isTopPart: false,
  isPoweredOn: false,
  hasBlade: true,
  variantIndex: 0,
  showWireframe: false,
  showPivots: false,
  showGrid: false,
  showBlockBounds: false,
  viewmodelPreview: false,
  firstPersonCamera: false,
  viewmodelLayerIdle: false,
  viewmodelWalkBob: false,
  heldItemId: '',
};

interface Vec3ScrubRowProps {
  label: string;
  values: [number, number, number];
  step: number;
  decimals?: number;
  onChange: (next: [number, number, number]) => void;
  onReset?: () => void;
}

const AXIS_META: Array<{ label: string; idx: 0 | 1 | 2; color: string }> = [
  { label: 'X', idx: 0, color: '#e04f5f' },
  { label: 'Y', idx: 1, color: '#68c24e' },
  { label: 'Z', idx: 2, color: '#3e90ff' },
];

const Vec3ScrubRow: React.FC<Vec3ScrubRowProps> = ({
  label,
  values,
  step,
  decimals = 3,
  onChange,
  onReset,
}) => {
  const handleScrubStart = (axisIdx: 0 | 1 | 2, e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startVal = values[axisIdx];
    const onMove = (ev: MouseEvent) => {
      const mult = ev.shiftKey ? 0.1 : ev.ctrlKey ? 5 : 1;
      const dx = ev.clientX - startX;
      const nextVal = roundNum(startVal + dx * step * mult, decimals);
      const next: [number, number, number] = [values[0], values[1], values[2]];
      next[axisIdx] = nextVal;
      onChange(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = 'ew-resize';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-slate-300">{label}</span>
        {onReset && (
          <button
            type="button"
            onClick={onReset}
            title={`Reset ${label}`}
            className="text-[10px] text-slate-500 hover:text-slate-200 transition-colors"
          >
            Reset
          </button>
        )}
      </div>
      <div className="grid grid-cols-3 gap-1">
        {AXIS_META.map((axis) => (
          <div
            key={axis.label}
            className="flex items-stretch rounded overflow-hidden border border-white/10 bg-[#12141a]"
          >
            <div
              onMouseDown={(e) => handleScrubStart(axis.idx, e)}
              title={`Drag to scrub ${axis.label} (Shift = fine, Ctrl = fast)`}
              style={{ backgroundColor: axis.color }}
              className="w-4 flex items-center justify-center text-[9px] font-bold text-slate-950 select-none cursor-ew-resize shrink-0"
            >
              {axis.label}
            </div>
            <input
              type="number"
              step={step}
              value={values[axis.idx]}
              onChange={(e) => {
                const parsed = parseFloat(e.target.value);
                if (!Number.isFinite(parsed)) return;
                const next: [number, number, number] = [values[0], values[1], values[2]];
                next[axis.idx] = roundNum(parsed, decimals);
                onChange(next);
              }}
              className="w-full min-w-0 px-1 py-1 bg-transparent text-[11px] font-mono text-slate-100 focus:outline-none focus:bg-white/5"
            />
          </div>
        ))}
      </div>
    </div>
  );
};

export interface ItemTransformsEditorProps {
  catalog: GameCatalog | null;
  hasGameFolder: boolean;
  importedTransforms: { id: number; data: ItemTransformsConfig } | null;
  onShowToast: (text: string, isError?: boolean) => void;
  onRefreshCatalog: () => Promise<void>;
}

export const ItemTransformsEditor: React.FC<ItemTransformsEditorProps> = ({
  catalog,
  hasGameFolder,
  importedTransforms,
  onShowToast,
  onRefreshCatalog,
}) => {
  const [config, setConfig] = useState<ItemTransformsConfig>(() => createDefaultItemTransformsConfig());
  const [undoStack, setUndoStack] = useState<ItemTransformsConfig[]>([]);
  const [redoStack, setRedoStack] = useState<ItemTransformsConfig[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [configFileExists, setConfigFileExists] = useState(false);

  const [perspective, setPerspective] = useState<PerspectiveKey>('firstPerson');
  const [rigModel, setRigModel] = useState<RigModelKind>('classic');
  const [cameraLocked, setCameraLocked] = useState(true);
  const [gizmoTool, setGizmoTool] = useState<TransformTool>('translate');
  const [editScope, setEditScope] = useState<EditScope>('auto');
  const [showWireframe, setShowWireframe] = useState(false);
  const [showEmissive, setShowEmissive] = useState(false);
  const [walkBob, setWalkBob] = useState(false);
  const [previewAnimId, setPreviewAnimId] = useState<string>('animation.hand.idle');
  const [isPlaying, setIsPlaying] = useState(true);

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [filterGroup, setFilterGroup] = useState<string>('all');
  const [selectedAssetKey, setSelectedAssetKey] = useState<string>('item:pistol');
  const [groupsExpanded, setGroupsExpanded] = useState(true);
  const [newGroupName, setNewGroupName] = useState('');
  const [renamingGroup, setRenamingGroup] = useState<{ oldKey: string; value: string } | null>(null);
  const [savingAssignment, setSavingAssignment] = useState(false);

  // Loaded Bedrock rigs & animations
  const [rigGeoMap, setRigGeoMap] = useState<Record<string, BedrockGeometryFile | null>>({});
  const [rigAnimMap, setRigAnimMap] = useState<{
    fp: Map<string, ParsedAnimationClip>;
    tp: Map<string, ParsedAnimationClip>;
  }>({ fp: new Map(), tp: new Map() });
  const [heldItemModelJson, setHeldItemModelJson] = useState<BedrockGeometryFile | null>(null);
  const itemModelCacheRef = useRef<Map<string, BedrockGeometryFile | null>>(new Map());

  // 3D viewport refs
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragHudRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const holdableAssets = useMemo(() => buildHoldableAssets(catalog), [catalog]);

  // Select a sensible default item once catalog loads
  useEffect(() => {
    if (holdableAssets.length === 0) return;
    if (!holdableAssets.some((a) => a.key === selectedAssetKey)) {
      const preferred =
        holdableAssets.find((a) => a.id === 'pistol') ||
        holdableAssets.find((a) => a.id === 'black_blade') ||
        holdableAssets.find((a) => a.id === 'hammer') ||
        holdableAssets[0];
      setSelectedAssetKey(preferred.key);
    }
  }, [holdableAssets, selectedAssetKey]);

  const selectedAsset: HoldableAsset | null = useMemo(
    () => holdableAssets.find((a) => a.key === selectedAssetKey) || holdableAssets[0] || null,
    [holdableAssets, selectedAssetKey]
  );

  // Load data/item_transforms.json from linked game folder
  useEffect(() => {
    let cancelled = false;
    if (!hasGameFolder) {
      setConfigLoaded(true);
      setConfigFileExists(false);
      return;
    }
    fetch('/api/item-transforms')
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => {
        if (cancelled) return;
        if (payload?.data) {
          setConfig(normalizeTransformsConfig(payload.data));
          setConfigFileExists(Boolean(payload.exists));
        } else {
          setConfig(createDefaultItemTransformsConfig());
          setConfigFileExists(false);
        }
        setUndoStack([]);
        setRedoStack([]);
        setDirty(false);
        setConfigLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setConfigLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [hasGameFolder]);

  // Route drag-and-dropped item_transforms.json
  useEffect(() => {
    if (!importedTransforms) return;
    setConfig(normalizeTransformsConfig(importedTransforms.data));
    setUndoStack([]);
    setRedoStack([]);
    setDirty(true);
    setConfigLoaded(true);
  }, [importedTransforms]);

  // Load player & hand rigs + animations once
  useEffect(() => {
    if (!hasGameFolder) return;
    let cancelled = false;
    const loadGeo = async (rel: string): Promise<BedrockGeometryFile | null> => {
      try {
        const res = await fetch(`/api/model?file=${encodeURIComponent(rel)}`);
        if (!res.ok) return null;
        const p = await res.json();
        return (p?.data as BedrockGeometryFile) || null;
      } catch {
        return null;
      }
    };
    const loadAnim = async (rel: string): Promise<Map<string, ParsedAnimationClip>> => {
      try {
        const res = await fetch(`/api/animation?file=${encodeURIComponent(rel)}`);
        if (!res.ok) return new Map();
        const p = await res.json();
        return parseAnimationsMap((p?.data as AnimationFile) || null);
      } catch {
        return new Map();
      }
    };
    Promise.all([
      loadGeo('player/player_hand.geo.json'),
      loadGeo('player/player_hand_female.geo.json'),
      loadGeo('player/player.geo.json'),
      loadGeo('player/player_female.geo.json'),
      loadAnim('player/player_hand.animation.json'),
      loadAnim('shared/humanoid.animation.json'),
      loadAnim('player/player.animation.json'),
    ]).then(([fpClassic, fpFemale, tpClassic, tpFemale, fpAnims, humanoidAnims, legacyPlayerAnims]) => {
      if (cancelled) return;
      const mergedTp = new Map<string, ParsedAnimationClip>(legacyPlayerAnims);
      for (const [k, v] of humanoidAnims.entries()) mergedTp.set(k, v);
      setRigGeoMap({
        fp_classic: fpClassic,
        fp_female: fpFemale || fpClassic,
        tp_classic: tpClassic,
        tp_female: tpFemale || tpClassic,
      });
      setRigAnimMap({ fp: fpAnims, tp: mergedTp });
    });
    return () => {
      cancelled = true;
    };
  }, [hasGameFolder]);

  // Load selected item/block 3D model JSON if applicable
  useEffect(() => {
    const modelFile = selectedAsset?.itemDef?.model || selectedAsset?.blockDef?.model || null;
    if (!modelFile || !hasGameFolder) {
      setHeldItemModelJson(null);
      return;
    }
    if (itemModelCacheRef.current.has(modelFile)) {
      setHeldItemModelJson(itemModelCacheRef.current.get(modelFile) || null);
      return;
    }
    let cancelled = false;
    fetch(`/api/model?file=${encodeURIComponent(modelFile)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((p) => {
        const data = (p?.data as BedrockGeometryFile) || null;
        itemModelCacheRef.current.set(modelFile, data);
        if (!cancelled) setHeldItemModelJson(data);
      })
      .catch(() => {
        if (!cancelled) setHeldItemModelJson(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedAsset?.itemDef?.model, selectedAsset?.blockDef?.model, hasGameFolder]);

  // Reset preview animation when switching perspective
  useEffect(() => {
    setPreviewAnimId(perspective === 'firstPerson' ? 'animation.hand.idle' : 'hold_only');
    setCameraLocked(perspective === 'firstPerson');
  }, [perspective]);

  const resolvedInfo = useMemo(
    () => (selectedAsset ? resolveTransformInfo(selectedAsset, config, perspective) : null),
    [selectedAsset, config, perspective]
  );

  // Active editing target: either group default (`types[typeKey]`) or item override (`items[id]`)
  const effectiveEditTarget: 'group' | 'override' = useMemo(() => {
    if (!resolvedInfo) return 'group';
    if (editScope === 'group') return 'group';
    if (editScope === 'override') return 'override';
    return resolvedInfo.hasOverride ? 'override' : 'group';
  }, [editScope, resolvedInfo]);

  const activeEntry: ItemTransformEntry = useMemo(() => {
    if (!resolvedInfo) return cloneEntry(null, perspective);
    if (effectiveEditTarget === 'override') {
      const ov = config[perspective].items[selectedAsset?.id || ''];
      return cloneEntry(ov || resolvedInfo.entry, perspective);
    }
    return cloneEntry(
      config[perspective].types[resolvedInfo.typeKey] || config[perspective].types.default,
      perspective
    );
  }, [resolvedInfo, effectiveEditTarget, config, perspective, selectedAsset?.id]);

  // Live preview entry in viewport ALWAYS uses the game's actual resolution unless explicitly editing the group default
  const previewEntry: ItemTransformEntry = useMemo(() => {
    if (!resolvedInfo) return cloneEntry(null, perspective);
    if (effectiveEditTarget === 'group') {
      return cloneEntry(
        config[perspective].types[resolvedInfo.typeKey] || config[perspective].types.default,
        perspective
      );
    }
    return activeEntry;
  }, [resolvedInfo, effectiveEditTarget, activeEntry, config, perspective]);

  const groupKeys = useMemo(() => {
    const keys = new Set<string>([
      ...Object.keys(config.firstPerson.types || {}),
      ...Object.keys(config.thirdPerson.types || {}),
    ]);
    return Array.from(keys);
  }, [config]);

  const groupCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const k of groupKeys) counts[k] = 0;
    for (const a of holdableAssets) {
      const info = resolveTransformInfo(a, config, perspective);
      counts[info.typeKey] = (counts[info.typeKey] || 0) + 1;
    }
    return counts;
  }, [holdableAssets, config, perspective, groupKeys]);

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return holdableAssets.filter((a) => {
      if (filterMode === 'items' && a.kind !== 'item') return false;
      if (filterMode === 'models3d' && !a.isModel3D) return false;
      if (filterMode === 'tools' && !a.isTool) return false;
      if (filterMode === 'blocks' && a.kind !== 'block') return false;
      if (filterMode === 'entity_blocks' && !a.entityTexture) return false;
      const info = resolveTransformInfo(a, config, perspective);
      if (filterMode === 'overridden' && !info.hasOverride && !info.hasLegacyInline) return false;
      if (filterGroup !== 'all' && info.typeKey !== filterGroup) return false;
      if (q) {
        return (
          a.id.toLowerCase().includes(q) ||
          a.name.toLowerCase().includes(q) ||
          a.categoryLabel.toLowerCase().includes(q) ||
          info.typeKey.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [holdableAssets, search, filterMode, filterGroup, config, perspective]);

  const commitConfig = useCallback(
    (updater: (prev: ItemTransformsConfig) => ItemTransformsConfig) => {
      setConfig((prev) => {
        const next = updater(structuredClone(prev));
        setUndoStack((u) => [...u.slice(-59), prev]);
        setRedoStack([]);
        setDirty(true);
        return next;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r, config]);
      setConfig(last);
      setDirty(true);
      return prev.slice(0, -1);
    });
  }, [config]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setUndoStack((u) => [...u, config]);
      setConfig(last);
      setDirty(true);
      return prev.slice(0, -1);
    });
  }, [config]);

  const updateActiveEntry = useCallback(
    (patch: Partial<ItemTransformEntry>) => {
      if (!selectedAsset || !resolvedInfo) return;
      commitConfig((draft) => {
        const sec = draft[perspective];
        if (effectiveEditTarget === 'override') {
          const base = cloneEntry(sec.items[selectedAsset.id] || resolvedInfo.entry, perspective);
          Object.assign(base, patch);
          if (base.postOffset && base.postOffset[0] === 0 && base.postOffset[1] === 0 && base.postOffset[2] === 0) {
            delete base.postOffset;
          }
          sec.items[selectedAsset.id] = base;
        } else {
          const base = cloneEntry(sec.types[resolvedInfo.typeKey] || sec.types.default, perspective);
          Object.assign(base, patch);
          if (base.postOffset && base.postOffset[0] === 0 && base.postOffset[1] === 0 && base.postOffset[2] === 0) {
            delete base.postOffset;
          }
          sec.types[resolvedInfo.typeKey] = base;
        }
        return draft;
      });
    },
    [selectedAsset, resolvedInfo, perspective, effectiveEditTarget, commitConfig]
  );

  const handleSaveTransforms = useCallback(async () => {
    if (!hasGameFolder) {
      downloadJsonFile('item_transforms.json', config);
      setDirty(false);
      onShowToast('Downloaded item_transforms.json');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/save-item-transforms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: config }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to save item_transforms.json');
      }
      setDirty(false);
      setConfigFileExists(true);
      onShowToast('Saved data/item_transforms.json');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  }, [hasGameFolder, config, onShowToast]);

  // Keyboard shortcuts scoped while this component is mounted
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveTransforms();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (typing) return;
      switch (e.key.toLowerCase()) {
        case 'v':
          setGizmoTool('select');
          break;
        case 'g':
        case 'm':
          setGizmoTool('translate');
          break;
        case 'r':
          setGizmoTool('rotate');
          break;
        case 's':
          setGizmoTool('scale');
          break;
        case ' ':
          e.preventDefault();
          setIsPlaying((p) => !p);
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveTransforms, handleUndo, handleRedo]);

  // Persist transformType assignment or clean legacy inline fields on the item/block JSON
  const persistAssetJsonPatch = useCallback(
    async (asset: HoldableAsset, mutator: (draft: Record<string, unknown>) => void, successMsg: string) => {
      if (!hasGameFolder) {
        onShowToast('Link a game folder to edit item/block JSON directly', true);
        return;
      }
      setSavingAssignment(true);
      try {
        if (asset.kind === 'item' && asset.itemDef) {
          if (!asset.itemFile) throw new Error(`Could not locate source file for item "${asset.id}"`);
          const nextItem = structuredClone(asset.itemDef) as Record<string, unknown>;
          mutator(nextItem);
          const res = await fetch('/api/save-data', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              category: 'item',
              file: asset.itemFile,
              itemId: asset.id,
              data: nextItem,
            }),
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.error || 'Failed to save item JSON');
          }
        } else if (asset.kind === 'block' && asset.blockDef) {
          const nextBlock = structuredClone(asset.blockDef) as Record<string, unknown>;
          mutator(nextBlock);
          const res = await fetch('/api/save-data', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              category: 'block',
              file: `${asset.id}.json`,
              data: nextBlock,
            }),
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.error || 'Failed to save block JSON');
          }
        }
        await onRefreshCatalog();
        onShowToast(successMsg);
      } catch (err) {
        onShowToast(err instanceof Error ? err.message : 'Update failed', true);
      } finally {
        setSavingAssignment(false);
      }
    },
    [hasGameFolder, onRefreshCatalog, onShowToast]
  );

  const handleAssignGroup = async (groupKey: string) => {
    if (!selectedAsset) return;
    await persistAssetJsonPatch(
      selectedAsset,
      (draft) => {
        if (!groupKey) delete draft.transformType;
        else draft.transformType = groupKey;
      },
      groupKey
        ? `Assigned ${selectedAsset.id} → group "${groupKey}"`
        : `Reset ${selectedAsset.id} to automatic group`
    );
  };

  const handleCleanLegacyInline = async () => {
    if (!selectedAsset || !selectedAsset.itemDef) return;
    // Ensure current inline values are preserved as overrides in item_transforms.json if none exist yet
    const vm = selectedAsset.itemDef.viewmodelTransform;
    const tp = selectedAsset.itemDef.thirdPersonTransform;
    if (vm || tp) {
      commitConfig((draft) => {
        if (vm && !draft.firstPerson.items[selectedAsset.id]) {
          draft.firstPerson.items[selectedAsset.id] = cloneEntry(vm, 'firstPerson');
        }
        if (tp && !draft.thirdPerson.items[selectedAsset.id]) {
          draft.thirdPerson.items[selectedAsset.id] = cloneEntry(tp, 'thirdPerson');
        }
        return draft;
      });
    }
    await persistAssetJsonPatch(
      selectedAsset,
      (draft) => {
        delete draft.viewmodelTransform;
        delete draft.thirdPersonTransform;
      },
      `Removed legacy inline transforms from ${selectedAsset.id} (preserved in item_transforms.json)`
    );
  };

  // Group CRUD
  const handleCreateGroup = () => {
    const key = sanitizeGroupKey(newGroupName);
    if (!key) return;
    if (groupKeys.includes(key)) {
      onShowToast(`Group "${key}" already exists`, true);
      return;
    }
    commitConfig((draft) => {
      draft.firstPerson.types[key] = cloneEntry(
        draft.firstPerson.types[resolvedInfo?.typeKey || 'default'] || draft.firstPerson.types.default,
        'firstPerson'
      );
      draft.thirdPerson.types[key] = cloneEntry(
        draft.thirdPerson.types[resolvedInfo?.typeKey || 'default'] || draft.thirdPerson.types.default,
        'thirdPerson'
      );
      return draft;
    });
    setNewGroupName('');
    setFilterGroup(key);
    onShowToast(`Created group "${key}"`);
  };

  const handleRenameGroup = (oldKey: string, rawNew: string) => {
    const newKey = sanitizeGroupKey(rawNew);
    setRenamingGroup(null);
    if (!newKey || newKey === oldKey || PROTECTED_GROUPS.has(oldKey)) return;
    if (groupKeys.includes(newKey)) {
      onShowToast(`Group "${newKey}" already exists`, true);
      return;
    }
    commitConfig((draft) => {
      if (draft.firstPerson.types[oldKey]) {
        draft.firstPerson.types[newKey] = draft.firstPerson.types[oldKey];
        delete draft.firstPerson.types[oldKey];
      }
      if (draft.thirdPerson.types[oldKey]) {
        draft.thirdPerson.types[newKey] = draft.thirdPerson.types[oldKey];
        delete draft.thirdPerson.types[oldKey];
      }
      return draft;
    });
    if (filterGroup === oldKey) setFilterGroup(newKey);
    onShowToast(`Renamed "${oldKey}" → "${newKey}" (update assigned items if any)`);
  };

  const handleDeleteGroup = (key: string) => {
    if (PROTECTED_GROUPS.has(key)) return;
    commitConfig((draft) => {
      delete draft.firstPerson.types[key];
      delete draft.thirdPerson.types[key];
      return draft;
    });
    if (filterGroup === key) setFilterGroup('all');
    onShowToast(`Deleted group "${key}"`);
  };

  const handleCreateOverride = () => {
    if (!selectedAsset || !resolvedInfo) return;
    commitConfig((draft) => {
      draft[perspective].items[selectedAsset.id] = cloneEntry(resolvedInfo.entry, perspective);
      return draft;
    });
    setEditScope('override');
    onShowToast(`Created ${perspective === 'firstPerson' ? '1P' : '3P'} override for ${selectedAsset.id}`);
  };

  const handleRemoveOverride = () => {
    if (!selectedAsset) return;
    commitConfig((draft) => {
      delete draft[perspective].items[selectedAsset.id];
      return draft;
    });
    setEditScope('auto');
    onShowToast(`Removed ${perspective === 'firstPerson' ? '1P' : '3P'} override for ${selectedAsset.id}`);
  };

  const handlePromoteToGroup = () => {
    if (!selectedAsset || !resolvedInfo) return;
    const key = resolvedInfo.typeKey;
    commitConfig((draft) => {
      draft[perspective].types[key] = cloneEntry(activeEntry, perspective);
      return draft;
    });
    onShowToast(`Updated group "${key}" from current values`);
  };

  const handleCopyOtherPerspective = () => {
    const other: PerspectiveKey = perspective === 'firstPerson' ? 'thirdPerson' : 'firstPerson';
    if (!selectedAsset || !resolvedInfo) return;
    const otherInfo = resolveTransformInfo(selectedAsset, config, other);
    updateActiveEntry({
      offset: otherInfo.entry.offset ? [...otherInfo.entry.offset] : [0, 0, 0],
      rotation: otherInfo.entry.rotation ? [...otherInfo.entry.rotation] : [0, 0, 0],
      scale: otherInfo.entry.scale ? [...otherInfo.entry.scale] : [1, 1, 1],
      postOffset: otherInfo.entry.postOffset ? [...otherInfo.entry.postOffset] : undefined,
    });
    onShowToast(`Copied transform from ${other === 'firstPerson' ? '1st Person' : '3rd Person'}`);
  };

  // ==================== THREE.JS VIEWPORT ====================
  const propsRef = useRef({
    perspective,
    rigModel,
    cameraLocked,
    gizmoTool,
    showWireframe,
    showEmissive,
    walkBob,
    previewAnimId,
    isPlaying,
    selectedAsset,
    heldItemModelJson,
    rigGeoMap,
    rigAnimMap,
    previewEntry,
    effectiveEditTarget,
  });
  propsRef.current = {
    perspective,
    rigModel,
    cameraLocked,
    gizmoTool,
    showWireframe,
    showEmissive,
    walkBob,
    previewAnimId,
    isPlaying,
    selectedAsset,
    heldItemModelJson,
    rigGeoMap,
    rigAnimMap,
    previewEntry,
    effectiveEditTarget,
  };

  const updateActiveEntryRef = useRef(updateActiveEntry);
  updateActiveEntryRef.current = updateActiveEntry;

  const sceneTriggerRef = useRef<{
    rebuildRig: () => void;
    rebuildItem: () => void;
    syncItemTransform: () => void;
    syncGizmo: () => void;
    syncCamera: () => void;
  } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
    } catch {
      setWebglError('WebGL could not be initialized in this browser.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);
    renderer.setClearColor(0x000000, 0);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      65,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.05,
      100
    );
    camera.position.set(0, 0, 0);

    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.target.set(0, 0.95, 0);
    orbit.enabled = false;

    const gridHelper = new THREE.GridHelper(6, 12, 0x3b82f6, 0x2c3240);
    gridHelper.visible = false;
    scene.add(gridHelper);

    // Hierarchy: rigRoot -> bones -> attachParent -> itemAttachBase -> itemOffsetGroup -> itemPostGroup -> itemMesh
    const rigRoot = new THREE.Group();
    scene.add(rigRoot);

    const itemAttachBase = new THREE.Group();
    const itemOffsetGroup = new THREE.Group();
    const itemPostGroup = new THREE.Group();
    itemAttachBase.add(itemOffsetGroup);
    itemOffsetGroup.add(itemPostGroup);

    const transform = new TransformControls(camera, renderer.domElement);
    transform.setSize(0.72);
    scene.add(transform.getHelper());

    const texLoader = new THREE.TextureLoader();
    const texCache = new Map<string, THREE.Texture>();
    const spritePixelsCache = new Map<string, { pixels: Uint8ClampedArray; w: number; h: number }>();

    const fallbackCanvas = document.createElement('canvas');
    fallbackCanvas.width = 4;
    fallbackCanvas.height = 4;
    const fCtx = fallbackCanvas.getContext('2d')!;
    fCtx.fillStyle = '#a3a8b8';
    fCtx.fillRect(0, 0, 4, 4);
    const fallbackTex = new THREE.CanvasTexture(fallbackCanvas);
    fallbackTex.magFilter = THREE.NearestFilter;
    fallbackTex.minFilter = THREE.NearestFilter;

    const loadTex = (url: string): THREE.Texture => {
      if (!url) return fallbackTex;
      if (texCache.has(url)) return texCache.get(url)!;
      const tex = texLoader.load(url);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.NoColorSpace;
      tex.flipY = false;
      texCache.set(url, tex);
      return tex;
    };

    const getSolidTex = (color: [number, number, number]): THREE.Texture => {
      const key = `__solid_${color.join(',')}`;
      if (texCache.has(key)) return texCache.get(key)!;
      const c = document.createElement('canvas');
      c.width = 2;
      c.height = 2;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = `rgb(${Math.round(color[0] * 255)}, ${Math.round(color[1] * 255)}, ${Math.round(color[2] * 255)})`;
      ctx.fillRect(0, 0, 2, 2);
      const t = new THREE.CanvasTexture(c);
      t.magFilter = THREE.NearestFilter;
      t.minFilter = THREE.NearestFilter;
      texCache.set(key, t);
      return t;
    };

    const rigGeos: THREE.BufferGeometry[] = [];
    const rigMats: THREE.ShaderMaterial[] = [];
    const itemGeos: THREE.BufferGeometry[] = [];
    const itemMats: THREE.ShaderMaterial[] = [];
    const boneNodes = new Map<string, RigBoneNode>();
    let isDraggingGizmo = false;
    let animTime = 0;
    let bobTime = 0;
    let rafId = 0;
    let lastTs = performance.now();

    const applyStudioUniforms = (mat: THREE.ShaderMaterial, emissiveOn = false) => {
      mat.uniforms.uAmbientColor.value.set(0.68, 0.71, 0.76);
      mat.uniforms.uWorldLightColor.value.set(0.32, 0.34, 0.38);
      mat.uniforms.uEmissiveGlow.value = emissiveOn ? 1.25 : 1.0;
      mat.uniforms.uLightsOut.value = 0.0;
      mat.uniforms.uPosterize.value = 0.0;
      mat.uniforms.uFlashlightOn.value = 0.0;
    };

    const clearRig = () => {
      if (itemAttachBase.parent) itemAttachBase.parent.remove(itemAttachBase);
      rigRoot.clear();
      boneNodes.clear();
      for (const g of rigGeos) g.dispose();
      for (const m of rigMats) m.dispose();
      rigGeos.length = 0;
      rigMats.length = 0;
    };

    const clearItem = () => {
      itemPostGroup.clear();
      for (const g of itemGeos) g.dispose();
      for (const m of itemMats) m.dispose();
      itemGeos.length = 0;
      itemMats.length = 0;
    };

    const getHandXShift = () => {
      const p = propsRef.current;
      if (p.perspective !== 'thirdPerson') return 0;
      const defaultHandX = p.rigModel === 'female' ? 0.33 : 0.375;
      return defaultHandX - 0.375;
    };

    const syncItemTransform = () => {
      if (isDraggingGizmo) return;
      const p = propsRef.current;
      const e = p.previewEntry;
      const shift = getHandXShift();
      const ox = (e.offset?.[0] ?? 0) + shift;
      const oy = e.offset?.[1] ?? 0;
      const oz = e.offset?.[2] ?? 0;
      itemOffsetGroup.position.set(ox, oy, oz);
      itemOffsetGroup.rotation.set(
        (e.rotation?.[0] ?? 0) * DEG_TO_RAD,
        (e.rotation?.[1] ?? 0) * DEG_TO_RAD,
        (e.rotation?.[2] ?? 0) * DEG_TO_RAD,
        'YXZ'
      );
      itemOffsetGroup.scale.set(
        e.scale?.[0] ?? 1,
        e.scale?.[1] ?? 1,
        e.scale?.[2] ?? 1
      );
      itemPostGroup.position.set(
        e.postOffset?.[0] ?? 0,
        e.postOffset?.[1] ?? 0,
        e.postOffset?.[2] ?? 0
      );
    };

    const syncGizmo = () => {
      const p = propsRef.current;
      if (p.gizmoTool === 'select' || !p.selectedAsset) {
        transform.detach();
        return;
      }
      transform.setMode(p.gizmoTool);
      transform.setSpace(p.gizmoTool === 'scale' ? 'local' : 'local');
      transform.attach(itemOffsetGroup);
    };

    const syncCamera = () => {
      const p = propsRef.current;
      if (p.perspective === 'firstPerson' && p.cameraLocked) {
        orbit.enabled = false;
        gridHelper.visible = false;
        camera.fov = 65;
        camera.near = 0.05;
        camera.far = 20;
        camera.position.set(0, 0, 0);
        camera.lookAt(0, 0, -1);
        camera.updateProjectionMatrix();
      } else if (p.perspective === 'firstPerson' && !p.cameraLocked) {
        orbit.enabled = true;
        gridHelper.visible = false;
        camera.fov = 55;
        camera.near = 0.05;
        camera.far = 40;
        camera.position.set(0.35, 0.25, 0.75);
        orbit.target.set(0.28, -0.02, -0.62);
        camera.updateProjectionMatrix();
        orbit.update();
      } else {
        orbit.enabled = true;
        gridHelper.visible = true;
        camera.fov = 45;
        camera.near = 0.05;
        camera.far = 60;
        camera.position.set(1.35, 1.38, -2.05);
        orbit.target.set(0.05, 0.92, 0);
        camera.updateProjectionMatrix();
        orbit.update();
      }
    };

    const attachItemToRig = () => {
      const p = propsRef.current;
      if (p.perspective === 'firstPerson') {
        const anchor = boneNodes.get('held_item') || boneNodes.get('right_arm') || boneNodes.values().next().value;
        (anchor ? anchor.pivotOffsetGroup : rigRoot).add(itemAttachBase);
        itemAttachBase.position.set(0, 0, 0);
        itemAttachBase.rotation.set(90 * DEG_TO_RAD, 0, 0);
      } else {
        const anchor = boneNodes.get('rightItem') || boneNodes.get('rightArm') || boneNodes.values().next().value;
        (anchor ? anchor.pivotOffsetGroup : rigRoot).add(itemAttachBase);
        itemAttachBase.position.set(0, 0, 0);
        itemAttachBase.rotation.set(0, 0, 0);
      }
    };

    const rebuildRig = () => {
      clearRig();
      const p = propsRef.current;
      const isFp = p.perspective === 'firstPerson';
      const geoKey = isFp
        ? p.rigModel === 'female' ? 'fp_female' : 'fp_classic'
        : p.rigModel === 'female' ? 'tp_female' : 'tp_classic';
      const rawGeo = p.rigGeoMap[geoKey];
      const body = getBedrockGeoBody(rawGeo);
      if (!rawGeo || !body) {
        attachItemToRig();
        syncItemTransform();
        syncGizmo();
        return;
      }

      const skinTexFile = isFp
        ? p.rigModel === 'female' ? 'female_player.png' : 'player_arm.png'
        : p.rigModel === 'female' ? 'female_player.png' : 'player.png';
      const tex = loadTex(`/assets/textures/entities/${skinTexFile}`);

      const [texW, texH] = getTextureSize(rawGeo);
      const isFemale = p.rigModel === 'female';
      // Match scripts/viewmodel.js:73 (bedrock: false) and scripts/players.js:164 (bedrock: true)
      const bedrock = !isFp;
      const rigMode = bedrock ? 'entity_bedrock' : 'block_entity';
      for (const bone of body.bones || []) {
        const boneGroup = new THREE.Group();
        const pivotOffsetGroup = new THREE.Group();
        const piv = bone.pivot || [0, 0, 0];
        const px = bedrock ? -(Number(piv[0]) || 0) : Number(piv[0]) || 0;
        const py = Number(piv[1]) || 0;
        const pz = Number(piv[2]) || 0;
        boneGroup.add(pivotOffsetGroup);
        pivotOffsetGroup.position.set(-px / 16, -py / 16, -pz / 16);

        // Hide left_arm in standard 1P preview just like the game
        if (isFp && bone.name === 'left_arm') {
          boneGroup.visible = false;
        }

        for (const cube of bone.cubes || []) {
          // buildCubeGeometryBuckets already bakes cube.pivot and cube.rotation into vertices
          const buckets = buildCubeGeometryBuckets(
            cube,
            bone,
            texW,
            texH,
            rigMode,
            null,
            RIG_SIM,
            0
          );
          for (const geom of buckets.values()) {
            const mat = createInGameMaterial(tex);
            mat.uniforms.uHasTex.value = 1.0;
            applyStudioUniforms(mat, false);
            rigGeos.push(geom);
            rigMats.push(mat);
            const mesh = new THREE.Mesh(geom, mat);
            if (isFemale && bone.name === 'breast') mesh.castShadow = false;
            pivotOffsetGroup.add(mesh);
          }
        }
        boneNodes.set(bone.name, { bone, boneGroup, pivotOffsetGroup });
      }

      for (const node of boneNodes.values()) {
        const parentName = node.bone.parent;
        if (parentName && boneNodes.has(parentName)) {
          boneNodes.get(parentName)!.pivotOffsetGroup.add(node.boneGroup);
        } else {
          rigRoot.add(node.boneGroup);
        }
      }

      attachItemToRig();
      syncItemTransform();
      syncGizmo();
    };

    const addItemWireframe = (geom: THREE.BufferGeometry, mesh: THREE.Mesh) => {
      if (!propsRef.current.showWireframe) return;
      const edges = new THREE.EdgesGeometry(geom);
      const line = new THREE.LineSegments(
        edges,
        new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.65 })
      );
      mesh.add(line);
    };

    const rebuildItem = () => {
      clearItem();
      const p = propsRef.current;
      const asset = p.selectedAsset;
      if (!asset) return;

      const isFp = p.perspective === 'firstPerson';
      // Exact scales from viewmodel.js:288 and players.js:361
      const spriteScale = isFp
        ? asset.isTool ? 0.58 : 0.42
        : asset.isTool ? 0.56 : 0.42;
      const blockScale = isFp ? 0.34 : 0.36;

      if (asset.kind === 'block' && asset.blockDef) {
        if (asset.blockDef.customMesh === 'classic_car') {
          const entTex = asset.blockDef.entityTexture || 'classic_car.png';
          const tex = loadTex(`/assets/textures/entities/${entTex}`);
          const car = buildClassicCarHeldMeshes(tex, blockScale);
          itemGeos.push(car.opaqueGeo, car.glassGeo);
          itemMats.push(car.opaqueMat, car.glassMat);
          const opMesh = new THREE.Mesh(car.opaqueGeo, car.opaqueMat);
          const glMesh = new THREE.Mesh(car.glassGeo, car.glassMat);
          glMesh.renderOrder = 2;
          addItemWireframe(car.opaqueGeo, opMesh);
          addItemWireframe(car.glassGeo, glMesh);
          itemPostGroup.add(opMesh, glMesh);
          syncItemTransform();
          syncGizmo();
          return;
        }
        const built = buildHeldItemBlockBuckets(asset.blockDef, p.heldItemModelJson, blockScale);
        for (const [texKey, geom] of built.buckets.entries()) {
          const isEntity = texKey.startsWith('__entity__:');
          const texFile = isEntity ? texKey.slice('__entity__:'.length) : texKey;
          const url =
            texFile === '__missing__'
              ? ''
              : isEntity
                ? `/assets/textures/entities/${texFile}`
                : `/assets/textures/blocks/${texFile}`;
          const tex = url ? loadTex(url) : fallbackTex;
          const mat = createInGameMaterial(tex);
          mat.uniforms.uHasTex.value = url ? 1.0 : 0.0;
          applyStudioUniforms(mat, p.showEmissive);
          itemGeos.push(geom);
          itemMats.push(mat);
          const mesh = new THREE.Mesh(geom, mat);
          addItemWireframe(geom, mesh);
          itemPostGroup.add(mesh);
        }
        syncItemTransform();
        syncGizmo();
        return;
      }

      const itemDef = asset.itemDef;
      if (!itemDef) return;

      if (itemDef.model && p.heldItemModelJson) {
        const geom = buildHeldItem3DModelGeometry(p.heldItemModelJson, spriteScale, p.showEmissive);
        if (geom) {
          const texName = itemDef.modelTexture || itemDef.texture || '';
          const url = texName ? `/assets/textures/items/${texName}` : '';
          const tex = url
            ? loadTex(url)
            : itemDef.color
              ? getSolidTex(itemDef.color)
              : fallbackTex;
          const mat = createInGameMaterial(tex);
          mat.uniforms.uHasTex.value = url || itemDef.color ? 1.0 : 0.0;
          applyStudioUniforms(mat, p.showEmissive);
          itemGeos.push(geom);
          itemMats.push(mat);
          const mesh = new THREE.Mesh(geom, mat);
          addItemWireframe(geom, mesh);
          itemPostGroup.add(mesh);
          syncItemTransform();
          syncGizmo();
          return;
        }
      }

      // Flat or extruded item sprite
      const texFile = itemDef.texture || '';
      const url = texFile ? `/assets/textures/items/${texFile}` : '';
      const cachedPix = url ? spritePixelsCache.get(url) : undefined;
      const geom = cachedPix
        ? buildExtrudedSpriteGeometry(cachedPix.pixels, cachedPix.w, cachedPix.h, spriteScale)
        : buildFlatSpriteGeometry(spriteScale);
      const tex = url
        ? loadTex(url)
        : itemDef.color
          ? getSolidTex(itemDef.color)
          : fallbackTex;
      const mat = createInGameMaterial(tex);
      mat.uniforms.uHasTex.value = url || itemDef.color ? 1.0 : 0.0;
      applyStudioUniforms(mat, p.showEmissive);
      itemGeos.push(geom);
      itemMats.push(mat);
      const mesh = new THREE.Mesh(geom, mat);
      addItemWireframe(geom, mesh);
      itemPostGroup.add(mesh);

      if (url && !cachedPix) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          const ctx = c.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(img, 0, 0);
          spritePixelsCache.set(url, {
            pixels: ctx.getImageData(0, 0, img.width, img.height).data,
            w: img.width,
            h: img.height,
          });
          if (propsRef.current.selectedAsset?.key === asset.key) {
            rebuildItem();
          }
        };
        img.src = url;
      }

      syncItemTransform();
      syncGizmo();
    };

    const readGizmoToEntry = (): Partial<ItemTransformEntry> => {
      const shift = getHandXShift();
      const offset: [number, number, number] = roundVec3([
        itemOffsetGroup.position.x - shift,
        itemOffsetGroup.position.y,
        itemOffsetGroup.position.z,
      ], 3);
      const euler = new THREE.Euler().setFromQuaternion(itemOffsetGroup.quaternion, 'YXZ');
      const rotation: [number, number, number] = roundVec3([
        euler.x * RAD_TO_DEG,
        euler.y * RAD_TO_DEG,
        euler.z * RAD_TO_DEG,
      ], 1);
      const scale: [number, number, number] = roundVec3([
        itemOffsetGroup.scale.x,
        itemOffsetGroup.scale.y,
        itemOffsetGroup.scale.z,
      ], 3);
      return { offset, rotation, scale };
    };

    const onDragChange = (ev: { value: unknown }) => {
      isDraggingGizmo = Boolean(ev.value);
      orbit.enabled = !isDraggingGizmo && !(propsRef.current.perspective === 'firstPerson' && propsRef.current.cameraLocked);
      if (dragHudRef.current) {
        dragHudRef.current.style.opacity = isDraggingGizmo ? '1' : '0';
      }
      if (!isDraggingGizmo) {
        const vals = readGizmoToEntry();
        updateActiveEntryRef.current(vals);
      }
    };
    transform.addEventListener('dragging-changed', onDragChange);

    const onObjectChange = () => {
      if (!isDraggingGizmo || !dragHudRef.current) return;
      const v = readGizmoToEntry();
      dragHudRef.current.textContent =
        `offset [${v.offset?.map((n) => n.toFixed(3)).join(', ')}]  ` +
        `rot [${v.rotation?.map((n) => n.toFixed(1)).join(', ')}]°  ` +
        `scale [${v.scale?.map((n) => n.toFixed(2)).join(', ')}]`;
    };
    transform.addEventListener('objectChange', onObjectChange);

    const onResize = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    const animate = (ts: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
      lastTs = ts;

      const p = propsRef.current;
      if (p.isPlaying) {
        animTime += dt;
        if (p.walkBob) bobTime += dt * 7.2;
      }

      if (p.perspective === 'firstPerson') {
        const bobX = p.walkBob ? Math.cos(bobTime) * 0.018 : 0;
        const bobY = p.walkBob ? -Math.abs(Math.sin(bobTime)) * 0.02 + Math.sin(bobTime * 2) * 0.004 : 0;
        const bobRoll = p.walkBob ? Math.sin(bobTime) * 1.45 : 0;
        rigRoot.position.set(0.42 + bobX, -0.02 + bobY, -0.58);
        rigRoot.rotation.set(0, -8 * DEG_TO_RAD, bobRoll * DEG_TO_RAD, 'YXZ');

        const layers = [];
        const idleClip = p.rigAnimMap.fp.get('animation.hand.idle');
        if (idleClip) {
          layers.push({
            anim: idleClip,
            time: idleClip.length > 0 ? animTime % idleClip.length : 0,
            weight: 1.0,
            ctx: DEFAULT_MOLANG,
          });
        }
        if (p.previewAnimId && p.previewAnimId !== 'animation.hand.idle') {
          const actClip = p.rigAnimMap.fp.get(p.previewAnimId);
          if (actClip) {
            layers.push({
              anim: actClip,
              time: actClip.length > 0 ? animTime % actClip.length : 0,
              weight: 1.0,
              ctx: DEFAULT_MOLANG,
            });
          }
        }
        for (const node of boneNodes.values()) {
          // Must match viewmodel.js (bedrock: false) so right_arm's -90° X points forward, not behind camera
          const pose = evaluateBoneTransform(node.bone, layers, DEFAULT_MOLANG, false);
          node.boneGroup.position.set(pose.position[0], pose.position[1], pose.position[2]);
          node.boneGroup.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2], 'ZYX');
          node.boneGroup.scale.set(pose.scale[0], pose.scale[1], pose.scale[2]);
        }
      } else {
        rigRoot.position.set(0, 0, 0);
        rigRoot.rotation.set(0, 0, 0, 'YXZ');

        const lookupTpAnim = (nameOrId: string) => {
          const short = nameOrId.replace(/^animation\.(humanoid|player)\./, '');
          return (
            p.rigAnimMap.tp.get(`animation.humanoid.${short}`) ||
            p.rigAnimMap.tp.get(`animation.player.${short}`) ||
            p.rigAnimMap.tp.get(nameOrId) ||
            null
          );
        };

        const layers = [];
        const baseIdle = lookupTpAnim('idle');
        if (baseIdle) {
          layers.push({
            anim: baseIdle,
            time: baseIdle.length > 0 ? animTime % baseIdle.length : 0,
            weight: 1.0,
            ctx: DEFAULT_MOLANG,
          });
        }
        if (p.previewAnimId && p.previewAnimId !== 'hold_only') {
          const actClip = lookupTpAnim(p.previewAnimId);
          if (actClip) {
            layers.push({
              anim: actClip,
              time: actClip.length > 0 ? animTime % actClip.length : 0,
              weight: 1.0,
              ctx: {
                ...DEFAULT_MOLANG,
                groundSpeed: p.previewAnimId.includes('run') ? 5.6 : p.previewAnimId.includes('walk') ? 3.8 : 0,
                isMoving: p.previewAnimId.includes('walk') || p.previewAnimId.includes('run'),
              },
            });
          }
        }
        const holdPoseName = p.previewEntry.holdPose || 'hold_item';
        const holdClip = lookupTpAnim(holdPoseName);
        if (holdClip) {
          layers.push({
            anim: holdClip,
            time: holdClip.length > 0 ? animTime % holdClip.length : 0,
            weight: Number.isFinite(p.previewEntry.holdWeight) ? Number(p.previewEntry.holdWeight) : 0.75,
            ctx: DEFAULT_MOLANG,
          });
        }
        for (const node of boneNodes.values()) {
          const pose = evaluateBoneTransform(node.bone, layers, DEFAULT_MOLANG, true);
          node.boneGroup.position.set(pose.position[0], pose.position[1], pose.position[2]);
          node.boneGroup.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2], 'ZYX');
          node.boneGroup.scale.set(pose.scale[0], pose.scale[1], pose.scale[2]);
        }
      }

      if (orbit.enabled) orbit.update();
      renderer.render(scene, camera);
    };

    sceneTriggerRef.current = {
      rebuildRig,
      rebuildItem,
      syncItemTransform,
      syncGizmo,
      syncCamera,
    };

    syncCamera();
    rebuildRig();
    rebuildItem();
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      transform.removeEventListener('dragging-changed', onDragChange);
      transform.removeEventListener('objectChange', onObjectChange);
      transform.dispose();
      orbit.dispose();
      clearRig();
      clearItem();
      fallbackTex.dispose();
      for (const t of texCache.values()) t.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneTriggerRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneTriggerRef.current?.syncCamera();
  }, [perspective, cameraLocked]);

  useEffect(() => {
    sceneTriggerRef.current?.rebuildRig();
  }, [perspective, rigModel, rigGeoMap]);

  useEffect(() => {
    sceneTriggerRef.current?.rebuildItem();
  }, [selectedAsset, heldItemModelJson, perspective, showWireframe, showEmissive]);

  useEffect(() => {
    sceneTriggerRef.current?.syncItemTransform();
  }, [previewEntry, perspective, rigModel]);

  useEffect(() => {
    sceneTriggerRef.current?.syncGizmo();
  }, [gizmoTool, selectedAsset]);

  const animOptions = perspective === 'firstPerson' ? FP_PREVIEW_ANIMS : TP_PREVIEW_ANIMS;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#17191f]">
      {/* Secondary Toolbar */}
      <div className="h-9 px-3 bg-[#15171c] border-b border-white/10 flex items-center justify-between gap-3 shrink-0 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-slate-100 whitespace-nowrap">Held Item Transforms</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="font-mono text-[11px] text-slate-400 truncate">
            data/item_transforms.json{!configFileExists && hasGameFolder ? ' (new)' : ''}
          </span>
          {dirty && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-mono">
              ● Unsaved
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              title="Undo (Ctrl+Z)"
              className="p-1.5 rounded hover:bg-white/10 disabled:opacity-30 text-slate-300"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              title="Redo (Ctrl+Y)"
              className="p-1.5 rounded hover:bg-white/10 disabled:opacity-30 text-slate-300"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              downloadJsonFile('item_transforms.json', config);
              onShowToast('Exported item_transforms.json');
            }}
            className="flex items-center gap-1 px-2 py-1 rounded bg-[#1e2128] hover:bg-[#2a2e38] border border-white/10 text-[11px] text-slate-200"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>

          <button
            type="button"
            disabled={saving || !configLoaded}
            onClick={handleSaveTransforms}
            className="flex items-center gap-1.5 px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-[11px] font-semibold"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : hasGameFolder ? 'Save Transforms' : 'Download JSON'}
          </button>
        </div>
      </div>

      {/* 3-Column Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* LEFT COLUMN: Items & Blocks Browser + Groups Manager */}
        <aside className="w-64 bg-[#1c1f26] border-r border-white/10 flex flex-col min-h-0 shrink-0">
          {/* Items / Blocks Filter */}
          <div className="p-2 border-b border-white/10 space-y-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search items & blocks..."
                className="w-full pl-7 pr-2 py-1 rounded bg-[#12141a] border border-white/10 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500/60"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ['all', 'All'],
                  ['items', 'Items'],
                  ['tools', 'Tools'],
                  ['models3d', '3D'],
                  ['blocks', 'Blocks'],
                  ['entity_blocks', 'Entity'],
                  ['overridden', 'Overrides'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilterMode(id)}
                  className={`px-1.5 py-0.5 rounded text-[10px] transition-colors ${
                    filterMode === id
                      ? 'bg-[#3e90ff] text-white'
                      : 'bg-[#12141a] text-slate-400 hover:text-slate-200 border border-white/5'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Asset List */}
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-white/5">
            {filteredAssets.length === 0 ? (
              <div className="p-4 text-center text-[11px] text-slate-500">
                {holdableAssets.length === 0
                  ? 'Link a game folder to browse items and blocks.'
                  : 'No matching items or blocks.'}
              </div>
            ) : (
              filteredAssets.map((a) => {
                const info = resolveTransformInfo(a, config, perspective);
                const selected = selectedAsset?.key === a.key;
                return (
                  <button
                    key={a.key}
                    type="button"
                    onClick={() => {
                      setSelectedAssetKey(a.key);
                      setEditScope('auto');
                    }}
                    className={`w-full px-2 py-1.5 flex items-center gap-2 text-left transition-colors ${
                      selected ? 'bg-[#3e90ff]/20 text-white' : 'hover:bg-white/5 text-slate-300'
                    }`}
                  >
                    <div className="w-7 h-7 rounded bg-[#12141a] border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                      {a.thumbUrl ? (
                        <img
                          src={a.thumbUrl}
                          alt=""
                          className="w-6 h-6 object-contain [image-rendering:pixelated]"
                        />
                      ) : (
                        <Layers className="w-3.5 h-3.5 text-slate-500" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-medium truncate">{a.name}</div>
                      <div className="flex items-center gap-1 text-[9px] font-mono text-slate-500 truncate">
                        <span>{a.kind === 'block' ? 'blk' : a.categoryLabel}</span>
                        <span>·</span>
                        <span
                          className={
                            info.source === 'override'
                              ? 'text-amber-400'
                              : info.source === 'legacy'
                                ? 'text-rose-400'
                                : 'text-sky-400/90'
                          }
                        >
                          {info.source === 'override'
                            ? 'override'
                            : info.source === 'legacy'
                              ? 'legacy'
                              : info.typeKey}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Groups / Presets Manager */}
          <div className="border-t border-white/10 bg-[#171a20] shrink-0 max-h-60 flex flex-col">
            <button
              type="button"
              onClick={() => setGroupsExpanded((v) => !v)}
              className="px-2.5 py-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 hover:text-slate-200 border-b border-white/5"
            >
              <span className="flex items-center gap-1.5">
                <FolderPlus className="w-3 h-3 text-sky-400" />
                Groups ({groupKeys.length})
              </span>
              {filterGroup !== 'all' && (
                <span
                  onClick={(e) => {
                    e.stopPropagation();
                    setFilterGroup('all');
                  }}
                  className="text-[9px] text-amber-400 hover:underline normal-case font-mono"
                >
                  clear filter
                </span>
              )}
            </button>
            {groupsExpanded && (
              <div className="p-2 space-y-1.5 overflow-y-auto">
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCreateGroup();
                    }}
                    placeholder="New group (e.g. heavy_gun)"
                    className="flex-1 min-w-0 px-2 py-1 rounded bg-[#12141a] border border-white/10 text-[10px] font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500/60"
                  />
                  <button
                    type="button"
                    onClick={handleCreateGroup}
                    title="Create group"
                    className="px-2 rounded bg-[#3e90ff] hover:bg-[#5aa0ff] text-white flex items-center justify-center"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>

                <div className="space-y-0.5">
                  {groupKeys.map((gKey) => {
                    const isProtected = PROTECTED_GROUPS.has(gKey);
                    const isFiltering = filterGroup === gKey;
                    const isRenaming = renamingGroup?.oldKey === gKey;
                    return (
                      <div
                        key={gKey}
                        className={`flex items-center gap-1 px-1.5 py-1 rounded text-[10px] font-mono ${
                          isFiltering
                            ? 'bg-sky-500/20 text-sky-200 border border-sky-500/30'
                            : 'hover:bg-white/5 text-slate-300 border border-transparent'
                        }`}
                      >
                        {isRenaming ? (
                          <input
                            autoFocus
                            value={renamingGroup.value}
                            onChange={(e) => setRenamingGroup({ oldKey: gKey, value: e.target.value })}
                            onBlur={() => handleRenameGroup(gKey, renamingGroup.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleRenameGroup(gKey, renamingGroup.value);
                              if (e.key === 'Escape') setRenamingGroup(null);
                            }}
                            className="flex-1 min-w-0 px-1 bg-[#12141a] border border-sky-500/60 rounded text-slate-100"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => setFilterGroup(isFiltering ? 'all' : gKey)}
                            onDoubleClick={() => {
                              if (!isProtected) setRenamingGroup({ oldKey: gKey, value: gKey });
                            }}
                            title={isProtected ? 'Core group (click to filter)' : 'Click to filter · Double-click to rename'}
                            className="flex-1 min-w-0 text-left truncate"
                          >
                            {gKey}
                          </button>
                        )}
                        <span className="text-[9px] text-slate-500 shrink-0">{groupCounts[gKey] || 0}</span>
                        {!isProtected && (
                          <button
                            type="button"
                            onClick={() => handleDeleteGroup(gKey)}
                            title={`Delete group ${gKey}`}
                            className="text-slate-500 hover:text-rose-400 shrink-0"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* CENTER 3D VIEWPORT */}
        <main className="flex-1 relative min-w-0 min-h-0 overflow-hidden bg-[#1e2128] [background-image:linear-gradient(45deg,#181a20_25%,transparent_25%),linear-gradient(-45deg,#181a20_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#181a20_75%),linear-gradient(-45deg,transparent_75%,#181a20_75%)] [background-size:24px_24px] [background-position:0_0,0_12px,12px_-12px,-12px_0]">
          <div ref={containerRef} className="w-full h-full" />

          {webglError && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#12141a]/90 text-rose-300 text-xs p-6 text-center">
              {webglError}
            </div>
          )}

          {/* Top-Left Floating Tool Strip */}
          <div className="absolute top-3 left-3 flex items-center gap-1 p-1 rounded-md bg-[#161920]/90 border border-white/10 shadow-lg backdrop-blur-sm">
            {(
              [
                ['select', 'Select (V)', MousePointer2],
                ['translate', 'Move Offset (G)', Move],
                ['rotate', 'Rotate (R)', RotateCw],
                ['scale', 'Scale (S)', Scaling],
              ] as const
            ).map(([tool, label, Icon]) => (
              <button
                key={tool}
                type="button"
                onClick={() => setGizmoTool(tool)}
                title={label}
                className={`p-1.5 rounded transition-colors ${
                  gizmoTool === tool
                    ? 'bg-[#3e90ff] text-white'
                    : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            ))}
            <span className="h-4 w-px bg-white/10 mx-0.5" />
            <button
              type="button"
              onClick={() => setCameraLocked((v) => !v)}
              title={
                perspective === 'firstPerson'
                  ? cameraLocked ? 'Locked to 65° in-game camera (click to orbit)' : 'Free Orbit (click to lock 1P camera)'
                  : 'Reset 3P Camera'
              }
              className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium transition-colors ${
                perspective === 'firstPerson' && cameraLocked
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              {perspective === 'firstPerson' && cameraLocked ? (
                <Lock className="w-3 h-3" />
              ) : (
                <Camera className="w-3 h-3" />
              )}
              {perspective === 'firstPerson' ? (cameraLocked ? '1P Cam' : 'Orbit') : 'Orbit'}
            </button>
          </div>

          {/* Top-Center View Mode Toggle (1st Person | 3rd Person) + Rig Toggle */}
          <div className="absolute top-3 left-1/2 -translate-x-1/2 flex items-center gap-2">
            <div className="flex items-center p-0.5 rounded-md bg-[#161920]/90 border border-white/10 shadow-lg backdrop-blur-sm text-[11px]">
              <button
                type="button"
                onClick={() => setPerspective('firstPerson')}
                className={`px-3 py-1 rounded font-medium transition-colors ${
                  perspective === 'firstPerson'
                    ? 'bg-[#3e90ff] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                1st Person
              </button>
              <button
                type="button"
                onClick={() => setPerspective('thirdPerson')}
                className={`px-3 py-1 rounded font-medium transition-colors ${
                  perspective === 'thirdPerson'
                    ? 'bg-[#3e90ff] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                3rd Person
              </button>
            </div>

            <div className="flex items-center p-0.5 rounded-md bg-[#161920]/90 border border-white/10 shadow-lg backdrop-blur-sm text-[10px]">
              <button
                type="button"
                onClick={() => setRigModel('classic')}
                className={`px-2 py-1 rounded transition-colors ${
                  rigModel === 'classic' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Classic
              </button>
              <button
                type="button"
                onClick={() => setRigModel('female')}
                className={`px-2 py-1 rounded transition-colors ${
                  rigModel === 'female' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Female
              </button>
            </div>
          </div>

          {/* Top-Right Animation & Display Controls */}
          <div className="absolute top-3 right-3 flex items-center gap-1.5 p-1 rounded-md bg-[#161920]/90 border border-white/10 shadow-lg backdrop-blur-sm text-[10px]">
            <select
              value={previewAnimId}
              onChange={(e) => setPreviewAnimId(e.target.value)}
              className="px-1.5 py-1 rounded bg-[#12141a] border border-white/10 text-slate-200 focus:outline-none"
            >
              {animOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              title="Play/Pause animation (Space)"
              className="p-1 rounded hover:bg-white/10 text-slate-200"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            {perspective === 'firstPerson' && (
              <button
                type="button"
                onClick={() => setWalkBob((v) => !v)}
                className={`px-1.5 py-1 rounded transition-colors ${
                  walkBob ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:text-white'
                }`}
              >
                Bob
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowWireframe((v) => !v)}
              title="Toggle wireframe"
              className={`px-1.5 py-1 rounded transition-colors ${
                showWireframe ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              Wire
            </button>
            <button
              type="button"
              onClick={() => setShowEmissive((v) => !v)}
              title="Toggle emissive preview"
              className={`p-1 rounded transition-colors ${
                showEmissive ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Live Drag HUD */}
          <div
            ref={dragHudRef}
            className="pointer-events-none opacity-0 transition-opacity absolute bottom-10 left-1/2 -translate-x-1/2 px-3 py-1 rounded bg-[#0f1116]/95 border border-sky-500/40 font-mono text-[11px] text-sky-200 shadow-lg whitespace-nowrap"
          />

          {/* Bottom Status Strip */}
          <div className="pointer-events-none absolute bottom-0 inset-x-0 h-6 px-3 bg-[#14171d]/90 border-t border-white/10 flex items-center justify-between text-[10px] font-mono text-slate-400">
            <div className="flex items-center gap-2 truncate">
              <span className="text-slate-200">{selectedAsset?.name || 'No item selected'}</span>
              {resolvedInfo && (
                <>
                  <span>·</span>
                  <span>
                    editing{' '}
                    <span className={effectiveEditTarget === 'override' ? 'text-amber-300' : 'text-sky-300'}>
                      {effectiveEditTarget === 'override'
                        ? `items.${selectedAsset?.id}`
                        : `types.${resolvedInfo.typeKey}`}
                    </span>
                  </span>
                  {perspective === 'thirdPerson' && rigModel === 'female' && (
                    <>
                      <span>·</span>
                      <span className="text-slate-500">handXShift -0.045</span>
                    </>
                  )}
                </>
              )}
            </div>
            <span className="hidden md:inline text-slate-500">
              Drag gizmo to move · G Move · R Rotate · S Scale · Space Play/Pause · Ctrl+S Save
            </span>
          </div>
        </main>

        {/* RIGHT INSPECTOR */}
        <aside className="w-72 bg-[#1c1f26] border-l border-white/10 flex flex-col min-h-0 shrink-0 overflow-y-auto p-3 space-y-4">
          {!selectedAsset || !resolvedInfo ? (
            <div className="text-xs text-slate-500 text-center py-8">
              Select an item or block from the left list.
            </div>
          ) : (
            <>
              {/* Selected Asset Summary */}
              <div className="space-y-2 pb-3 border-b border-white/10">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded bg-[#12141a] border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                    {selectedAsset.thumbUrl ? (
                      <img
                        src={selectedAsset.thumbUrl}
                        alt=""
                        className="w-7 h-7 object-contain [image-rendering:pixelated]"
                      />
                    ) : (
                      <Layers className="w-4 h-4 text-slate-500" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100 truncate">
                      {selectedAsset.name}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400 truncate">
                      {selectedAsset.id} · {selectedAsset.categoryLabel}
                    </div>
                  </div>
                </div>

                {/* Group Assignment (`transformType` in item/block JSON) */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-slate-400 font-medium">Assigned Group (transformType)</span>
                    {savingAssignment && <span className="text-amber-400 font-mono">saving...</span>}
                  </div>
                  <select
                    value={resolvedInfo.assignedTypeKey || ''}
                    disabled={savingAssignment || !hasGameFolder}
                    onChange={(e) => handleAssignGroup(e.target.value)}
                    className="w-full px-2 py-1 rounded bg-[#12141a] border border-white/10 text-[11px] font-mono text-slate-100 focus:outline-none focus:border-sky-500/60 disabled:opacity-50"
                  >
                    <option value="">Auto ({resolvedInfo.typeKey})</option>
                    {groupKeys.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Legacy inline override notice */}
                {resolvedInfo.hasLegacyInline && (
                  <div className="p-2 rounded bg-rose-500/10 border border-rose-500/30 space-y-1.5">
                    <div className="text-[10px] text-rose-200 leading-snug">
                      This item still has a legacy inline{' '}
                      <span className="font-mono">viewmodelTransform</span> /{' '}
                      <span className="font-mono">thirdPersonTransform</span> in its item JSON.
                      {resolvedInfo.hasOverride
                        ? ' It is already shadowed by item_transforms.json.'
                        : ''}
                    </div>
                    <button
                      type="button"
                      disabled={savingAssignment || !hasGameFolder}
                      onClick={handleCleanLegacyInline}
                      className="w-full py-1 px-2 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-[10px] font-medium text-rose-100 transition-colors"
                    >
                      Clean Legacy Inline Fields
                    </button>
                  </div>
                )}
              </div>

              {/* Edit Scope Toggle: Group Default vs Item Override */}
              <div className="space-y-2 pb-3 border-b border-white/10">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <span>Editing Target</span>
                  <span className="font-mono normal-case text-slate-500">
                    {perspective === 'firstPerson' ? 'firstPerson' : 'thirdPerson'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1 p-0.5 rounded bg-[#12141a] border border-white/10 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setEditScope('group')}
                    className={`py-1 rounded font-medium transition-colors truncate px-1 ${
                      effectiveEditTarget === 'group'
                        ? 'bg-[#3e90ff] text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Group ({resolvedInfo.typeKey})
                  </button>
                  <button
                    type="button"
                    disabled={!resolvedInfo.hasOverride}
                    onClick={() => setEditScope('override')}
                    className={`py-1 rounded font-medium transition-colors truncate px-1 disabled:opacity-40 ${
                      effectiveEditTarget === 'override'
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Override
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {!resolvedInfo.hasOverride ? (
                    <button
                      type="button"
                      onClick={handleCreateOverride}
                      className="flex-1 flex items-center justify-center gap-1 py-1 px-2 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-[10px] font-medium text-amber-200"
                    >
                      <Plus className="w-3 h-3" />
                      Create Override
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handlePromoteToGroup}
                        title={`Overwrite group "${resolvedInfo.typeKey}" with these values`}
                        className="flex-1 flex items-center justify-center gap-1 py-1 px-2 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-[10px] font-medium text-sky-200"
                      >
                        <ArrowUpCircle className="w-3 h-3" />
                        Save to Group
                      </button>
                      <button
                        type="button"
                        onClick={handleRemoveOverride}
                        title="Delete per-item override"
                        className="flex items-center justify-center gap-1 py-1 px-2 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[10px] font-medium text-rose-200"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={handleCopyOtherPerspective}
                    title={`Copy offset/rotation/scale from ${perspective === 'firstPerson' ? '3rd Person' : '1st Person'}`}
                    className="flex items-center justify-center gap-1 py-1 px-2 rounded bg-[#12141a] hover:bg-white/10 border border-white/10 text-[10px] text-slate-300"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    Copy {perspective === 'firstPerson' ? '3P' : '1P'}
                  </button>
                </div>

                {effectiveEditTarget === 'group' && (
                  <div className="text-[10px] text-slate-400">
                    Affects <span className="text-sky-300 font-mono">{groupCounts[resolvedInfo.typeKey] || 0}</span>{' '}
                    items/blocks using group <span className="font-mono text-slate-200">{resolvedInfo.typeKey}</span>
                    {resolvedInfo.hasOverride ? ' (this item uses its own override in-game).' : '.'}
                  </div>
                )}
              </div>

              {/* Transform Vectors */}
              <div className="space-y-3">
                <Vec3ScrubRow
                  label="Offset (m)"
                  values={activeEntry.offset || [0, 0, 0]}
                  step={0.01}
                  decimals={3}
                  onChange={(offset) => updateActiveEntry({ offset })}
                  onReset={() => updateActiveEntry({ offset: [0, 0, 0] })}
                />
                <Vec3ScrubRow
                  label="Rotation (° YXZ)"
                  values={activeEntry.rotation || [0, 0, 0]}
                  step={1}
                  decimals={1}
                  onChange={(rotation) => updateActiveEntry({ rotation })}
                  onReset={() => updateActiveEntry({ rotation: [0, 0, 0] })}
                />
                <Vec3ScrubRow
                  label="Scale"
                  values={activeEntry.scale || [1, 1, 1]}
                  step={0.02}
                  decimals={3}
                  onChange={(scale) => updateActiveEntry({ scale })}
                  onReset={() => updateActiveEntry({ scale: [1, 1, 1] })}
                />
                <Vec3ScrubRow
                  label="Post-Offset (local)"
                  values={activeEntry.postOffset || [0, 0, 0]}
                  step={0.01}
                  decimals={3}
                  onChange={(postOffset) => updateActiveEntry({ postOffset })}
                  onReset={() => updateActiveEntry({ postOffset: undefined })}
                />
              </div>

              {/* 3rd-Person Hold Pose Controls */}
              {perspective === 'thirdPerson' && (
                <div className="pt-3 border-t border-white/10 space-y-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    3rd-Person Hold Pose
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-400">Arm Pose Clip</label>
                    <select
                      value={activeEntry.holdPose || 'hold_item'}
                      onChange={(e) => updateActiveEntry({ holdPose: e.target.value })}
                      className="w-full px-2 py-1 rounded bg-[#12141a] border border-white/10 text-[11px] font-mono text-slate-100 focus:outline-none focus:border-sky-500/60"
                    >
                      {DEFAULT_HOLD_POSES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">Hold Weight</span>
                      <span className="font-mono text-slate-200">
                        {(activeEntry.holdWeight ?? 0.75).toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={activeEntry.holdWeight ?? 0.75}
                      onChange={(e) => updateActiveEntry({ holdWeight: parseFloat(e.target.value) })}
                      className="w-full accent-[#3e90ff]"
                    />
                  </div>
                </div>
              )}

              {/* Quick Utility */}
              <div className="pt-3 border-t border-white/10 flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const def = createDefaultItemTransformsConfig();
                    const fallback =
                      def[perspective].types[resolvedInfo.typeKey] || def[perspective].types.default;
                    updateActiveEntry(cloneEntry(fallback, perspective));
                  }}
                  className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded bg-[#12141a] hover:bg-white/10 border border-white/10 text-[10px] text-slate-300"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset to Default
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(JSON.stringify(activeEntry, null, 2));
                    onShowToast('Copied transform JSON');
                  }}
                  className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded bg-[#12141a] hover:bg-white/10 border border-white/10 text-[10px] text-slate-300"
                  title="Copy JSON snippet"
                >
                  <Copy className="w-3 h-3" />
                </button>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
};
