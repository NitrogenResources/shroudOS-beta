import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Code2,
  Database,
  Download,
  Film,
  FolderInput,
  FolderOpen,
  Globe,
  Hand,
  Monitor,
  Redo2,
  Save,
  Undo2,
  Volume2,
  Zap,
} from 'lucide-react';
import { AnimateLeftPanel, SelectedKeyframeRef } from './AnimateLeftPanel';
import { AssetBrowserModal, AssetLoadRequest } from './AssetBrowserModal';
import { EventsEditor } from './EventsEditor';
import { detectJsonKind, downloadJsonFile } from './fileIO';
import { ContentSubTab, GameContentEditor, ImportedContentItem } from './GameContentEditor';
import {
  createDefaultAnimationFile,
  ensureEditableGeo,
  getBedrockGeoBody,
  nextUid,
  parseAnimationsMap,
  stripEditorUidsGeo,
} from './gameEngine';
import { ItemTransformsEditor } from './ItemTransformsEditor';
import { JsonModal } from './JsonModal';
import { RightModelPanel } from './RightModelPanel';
import { SoundStudio } from './SoundStudio';
import { StructureEditor } from './StructureEditor';
import { TimelineDock } from './TimelineDock';
import { UVTexturePanel } from './UVTexturePanel';
import type {
  AchievementDef,
  AnimationClip,
  AnimationFile,
  BedrockGeometryFile,
  BiomeDef,
  DimensionDef,
  EditorMode,
  GameBlockDef,
  GameCatalog,
  GameConfigInfo,
  GameEntityDef,
  GameEventDef,
  GeoBone,
  GeoCube,
  GizmoMode,
  ItemTransformsConfig,
  KeyframeObject,
  ModCatalog,
  MolangContext,
  SimSettings,
  StructureDef,
  StudioModule,
  SysLogsData,
  TrackValue,
  UIScreenDef,
  VhsClipDef,
  Vec3Descriptor,
} from './types';
import { UIScreenEditor } from './UIScreenEditor';
import { VhsClipEditor } from './VhsClipEditor';
import { CameraPresetCommand, Viewport3D } from './Viewport3D';
import { WorkspaceSetupModal } from './WorkspaceSetupModal';
import { WorldBiomeEditor } from './WorldBiomeEditor';

function emptyModCatalog(): ModCatalog {
  return {
    structures: [],
    vhsTapes: [],
    biomes: [],
    dimensions: [],
    uiScreens: [],
    events: [],
    particles: [],
    recipes: [],
    sysLogs: { dimensions: [], logs: [] },
    achievements: [],
    sounds: [],
    langFiles: ['en_US.lang'],
  };
}

interface HistorySnapshot {
  geo: BedrockGeometryFile;
  animFile: AnimationFile;
}

const DEFAULT_MOLANG: MolangContext = {
  animTime: 0,
  lifeTime: 0,
  groundSpeed: 3.4,
  movementSpeed: 3.4,
  modifiedMoveSpeed: 0.8,
  walkDistance: 0,
  verticalSpeed: 0,
  isOnGround: true,
  isMoving: true,
  isInWater: false,
  isFrozen: false,
  isAggro: false,
  hurtTime: 0,
  yawSpeed: 0,
  aimPitch: 0,
};

const DEFAULT_SIM: SimSettings = {
  renderMode: 'block_entity',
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
  showPivots: true,
  showGrid: true,
  showBlockBounds: true,
  viewmodelPreview: false,
  firstPersonCamera: false,
  viewmodelLayerIdle: true,
  viewmodelWalkBob: false,
  heldItemId: 'black_blade',
};

export const StudioApp: React.FC = () => {
  const [activeModule, setActiveModule] = useState<StudioModule>('models');
  const [catalog, setCatalog] = useState<GameCatalog | null>(null);
  const [modCatalog, setModCatalog] = useState<ModCatalog | null>(null);
  const [configInfo, setConfigInfo] = useState<GameConfigInfo | null>(null);
  const [geo, setGeo] = useState<BedrockGeometryFile>(() => ensureEditableGeo(null));
  const [animFile, setAnimFile] = useState<AnimationFile>(() => createDefaultAnimationFile('custom'));
  const [modelFileName, setModelFileName] = useState('custom.geo.json');
  const [animFileName, setAnimFileName] = useState('custom.animation.json');
  const [assetLabel, setAssetLabel] = useState('Custom Model');
  const [blockDef, setBlockDef] = useState<GameBlockDef | null>(null);
  const [entityDef, setEntityDef] = useState<GameEntityDef | null>(null);
  const [textureUrls, setTextureUrls] = useState<Record<string, string>>({});

  const [editorMode, setEditorMode] = useState<EditorMode>('geometry');
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>('select');
  const [transformSpace, setTransformSpace] = useState<'local' | 'world'>('local');
  const [selectedBoneUid, setSelectedBoneUid] = useState<string | null>(null);
  const [selectedCubeUid, setSelectedCubeUid] = useState<string | null>(null);
  const [selectedKeyframe, setSelectedKeyframe] = useState<SelectedKeyframeRef | null>(null);
  const [hiddenBoneUids, setHiddenBoneUids] = useState<Set<string>>(new Set());

  const [sim, setSim] = useState<SimSettings>(DEFAULT_SIM);
  const [molangCtx, setMolangCtx] = useState<MolangContext>(DEFAULT_MOLANG);

  // Animation playback state
  const [activeAnimName, setActiveAnimName] = useState<string | null>(null);
  const [blendFromAnimName, setBlendFromAnimName] = useState<string | null>(null);
  const [blendAlpha, setBlendAlpha] = useState(0.5);
  const [isPlaying, setIsPlaying] = useState(false);
  const [animTime, setAnimTime] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);

  // Undo / Redo
  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);

  // Modals & notifications
  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);
  const [jsonModalOpen, setJsonModalOpen] = useState(false);
  const [dragOverlay, setDragOverlay] = useState(false);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [cameraCmd, setCameraCmd] = useState<CameraPresetCommand | null>(null);
  const [heldItemModelJson, setHeldItemModelJson] = useState<BedrockGeometryFile | null>(null);
  const heldModelCacheRef = useRef<Map<string, BedrockGeometryFile | null>>(new Map());
  const autoPromptedRef = useRef(false);

  // External individual-file import selection triggers
  const [importedStructFile, setImportedStructFile] = useState<string | null>(null);
  const [importedVhsFile, setImportedVhsFile] = useState<string | null>(null);
  const [importedWorldSelect, setImportedWorldSelect] = useState<{ kind: 'biome' | 'dimension'; id: string } | null>(null);
  const [importedUISelect, setImportedUISelect] = useState<{ subTab: 'screens' | 'syslogs' | 'lang'; screenId?: string } | null>(null);
  const [importedEventSelect, setImportedEventSelect] = useState<{ subTab: 'events' | 'achievements'; eventId?: string } | null>(null);
  const [importedContentSelect, setImportedContentSelect] = useState<{ subTab: ContentSubTab; id?: string } | null>(null);
  const [importedContentItem, setImportedContentItem] = useState<ImportedContentItem | null>(null);
  const [importedLang, setImportedLang] = useState<{ id: number; file: string; raw: string } | null>(null);
  const [importedAudio, setImportedAudio] = useState<{ id: number; name: string; buffer: ArrayBuffer } | null>(null);
  const [importedTransforms, setImportedTransforms] = useState<{ id: number; data: ItemTransformsConfig } | null>(null);

  const hasGameFolder = Boolean(configInfo?.hasModels && configInfo?.gameRoot);
  const animationsMap = useMemo(() => parseAnimationsMap(animFile), [animFile]);

  const isHeldBlock = sim.viewmodelPreview && sim.heldItemId.startsWith('block:');
  const heldItemDef = useMemo(
    () =>
      sim.viewmodelPreview && sim.heldItemId && !isHeldBlock
        ? catalog?.items.find((i) => i.id === sim.heldItemId) || null
        : null,
    [catalog, sim.viewmodelPreview, sim.heldItemId, isHeldBlock]
  );
  const heldBlockDef = useMemo(
    () =>
      isHeldBlock
        ? catalog?.blocks.find((b) => b.id === sim.heldItemId.slice(6)) || null
        : null,
    [catalog, isHeldBlock, sim.heldItemId]
  );

  useEffect(() => {
    const modelFile = heldItemDef?.model || heldBlockDef?.model || null;
    if (!sim.viewmodelPreview || !modelFile) {
      setHeldItemModelJson(null);
      return;
    }
    if (heldModelCacheRef.current.has(modelFile)) {
      setHeldItemModelJson(heldModelCacheRef.current.get(modelFile) || null);
      return;
    }
    let cancelled = false;
    fetch(`/api/model?file=${encodeURIComponent(modelFile)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => {
        const data = (payload?.data as BedrockGeometryFile) || null;
        heldModelCacheRef.current.set(modelFile, data);
        if (!cancelled) setHeldItemModelJson(data);
      })
      .catch(() => {
        if (!cancelled) setHeldItemModelJson(null);
      });
    return () => {
      cancelled = true;
    };
  }, [sim.viewmodelPreview, heldItemDef?.model, heldBlockDef?.model]);

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 2800);
  }, []);

  const commitChange = useCallback(
    (nextGeo: BedrockGeometryFile, nextAnim: AnimationFile = animFile) => {
      setUndoStack((prev) => [...prev.slice(-39), { geo, animFile }]);
      setRedoStack([]);
      setGeo(nextGeo);
      setAnimFile(nextAnim);
    },
    [geo, animFile]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r, { geo, animFile }]);
      setGeo(last.geo);
      setAnimFile(last.animFile);
      return prev.slice(0, -1);
    });
  }, [geo, animFile]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setUndoStack((u) => [...u, { geo, animFile }]);
      setGeo(last.geo);
      setAnimFile(last.animFile);
      return prev.slice(0, -1);
    });
  }, [geo, animFile]);

  const loadAsset = useCallback(
    async (req: AssetLoadRequest) => {
      try {
        const modelRes = await fetch(`/api/model?file=${encodeURIComponent(req.modelFile)}`);
        if (!modelRes.ok) throw new Error(`Failed to load ${req.modelFile}`);
        const modelPayload = await modelRes.json();
        const editableGeo = ensureEditableGeo(modelPayload.data);
        const resolvedModelFile = String(modelPayload.file || req.modelFile);

        let loadedAnim: AnimationFile = createDefaultAnimationFile(
          resolvedModelFile.replace('.geo.json', '')
        );
        const targetAnimFile = req.animFile || resolvedModelFile.replace('.geo.json', '.animation.json');
        let resolvedAnimFile = targetAnimFile;
        const animRes = await fetch(`/api/animation?file=${encodeURIComponent(targetAnimFile)}`);
        if (animRes.ok) {
          const animPayload = await animRes.json();
          if (animPayload?.file) resolvedAnimFile = String(animPayload.file);
          if (animPayload?.data?.animations) {
            loadedAnim = animPayload.data;
          }
        }

        // Resolve textures & render pipeline mode
        const texMap: Record<string, string> = {};
        let nextMode = sim.renderMode;
        if (req.entityDef) {
          nextMode = req.entityDef.id === 'player_hand' ? 'block_entity' : 'entity_bedrock';
          const texFile = req.variantTexture || req.entityDef.texture || `${req.entityDef.id}.png`;
          texMap.__primary__ = `/assets/textures/entities/${texFile}`;
        } else if (req.blockDef) {
          if (req.blockDef.entityRender) {
            nextMode = 'block_entity';
            const texFile = req.blockDef.entityTexture || `${req.blockDef.id}.png`;
            texMap.__primary__ = `/assets/textures/entities/${texFile}`;
          } else {
            nextMode = 'block_model';
            const faces = req.blockDef.faces || {};
            const defaultTex =
              req.blockDef.texture ||
              (!req.blockDef.faces && req.blockDef.model ? `${req.blockDef.id}.png` : undefined);
            const primaryTex =
              req.blockDef.texture ||
              faces.all?.texture ||
              faces.side?.texture ||
              faces.top?.texture ||
              Object.values(faces)[0]?.texture ||
              defaultTex;
            if (primaryTex) {
              texMap.__primary__ = `/assets/textures/blocks/${primaryTex}`;
              texMap[primaryTex] = `/assets/textures/blocks/${primaryTex}`;
            }
            for (const fSpec of Object.values(faces)) {
              if (fSpec?.texture) {
                texMap[fSpec.texture] = `/assets/textures/blocks/${fSpec.texture}`;
              }
            }
            if (req.blockDef.offTexture) {
              texMap[req.blockDef.offTexture] = `/assets/textures/blocks/${req.blockDef.offTexture}`;
            }
          }
        } else if (req.itemDef) {
          nextMode = 'block_model';
          const tex = req.itemDef.modelTexture || req.itemDef.texture;
          if (tex) texMap.__primary__ = `/assets/textures/items/${tex}`;
        } else if (resolvedModelFile.toLowerCase().includes('player_hand')) {
          nextMode = 'block_entity';
          texMap.__primary__ = '/assets/textures/entities/player_arm.png';
        } else {
          nextMode = 'entity_bedrock';
        }

        const body = getBedrockGeoBody(editableGeo);
        const firstBone = body?.bones?.[0] || null;
        const firstCube = firstBone?.cubes?.[0] || null;
        const animKeys = Object.keys(loadedAnim.animations || {});

        const isPlayerHand =
          req.entityDef?.id === 'player_hand' ||
          resolvedModelFile.toLowerCase().includes('player_hand');

        setGeo(editableGeo);
        setAnimFile(loadedAnim);
        setModelFileName(resolvedModelFile);
        setAnimFileName(resolvedAnimFile);
        setAssetLabel(req.label);
        setBlockDef(req.blockDef || null);
        setEntityDef(req.entityDef || null);
        setTextureUrls(texMap);
        setSelectedBoneUid(firstBone ? firstBone._uid || firstBone.name : null);
        setSelectedCubeUid(firstCube?._uid || null);
        setHiddenBoneUids(new Set());
        setActiveAnimName(animKeys[0] || null);
        setBlendFromAnimName(null);
        setIsPlaying(false);
        setAnimTime(0);
        setUndoStack([]);
        setRedoStack([]);
        setActiveModule('models');
        setSim((prev) => ({
          ...prev,
          renderMode: isPlayerHand ? 'block_entity' : nextMode,
          showBlockBounds: isPlayerHand ? false : nextMode !== 'entity_bedrock',
          viewmodelPreview: isPlayerHand,
          firstPersonCamera: isPlayerHand,
          viewmodelLayerIdle: isPlayerHand ? true : prev.viewmodelLayerIdle,
          heldItemId: isPlayerHand ? prev.heldItemId || 'black_blade' : prev.heldItemId,
        }));
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to load asset', true);
      }
    },
    [sim.renderMode, showToast]
  );

  const refreshModCatalog = useCallback(async () => {
    try {
      const res = await fetch('/api/mod-catalog');
      if (res.ok) {
        setModCatalog((await res.json()) as ModCatalog);
      }
    } catch {
      // Ignore transient errors
    }
  }, []);

  const refreshAllContent = useCallback(async () => {
    try {
      const [catRes, modRes] = await Promise.all([fetch('/api/catalog'), fetch('/api/mod-catalog')]);
      if (catRes.ok) setCatalog((await catRes.json()) as GameCatalog);
      if (modRes.ok) setModCatalog((await modRes.json()) as ModCatalog);
    } catch {
      // Ignore transient errors
    }
  }, []);

  const refreshCatalogAndDefault = useCallback(
    async (openFirst = true) => {
      try {
        const [catRes, cfgRes, modRes] = await Promise.all([
          fetch('/api/catalog'),
          fetch('/api/config'),
          fetch('/api/mod-catalog'),
        ]);
        if (cfgRes.ok) {
          const cfg = (await cfgRes.json()) as GameConfigInfo;
          setConfigInfo(cfg);
          if (!cfg.hasModels && !autoPromptedRef.current) {
            autoPromptedRef.current = true;
            setWorkspaceModalOpen(true);
          }
        }
        if (modRes.ok) {
          setModCatalog((await modRes.json()) as ModCatalog);
        }
        if (!catRes.ok) return;
        const cat = (await catRes.json()) as GameCatalog;
        setCatalog(cat);

        if (!openFirst || cat.modelFiles.length === 0) return;
        const defaultBlock =
          cat.blocks.find((b) => b.id === 'arcade_machine') ||
          cat.blocks.find((b) => b.id === 'candelabra') ||
          cat.blocks.find((b) => b.model);
        const defaultEntity = cat.entities.find((e) => e.id === 'angel') || cat.entities[0];

        if (defaultBlock) {
          await loadAsset({
            label: defaultBlock.name,
            modelFile: defaultBlock.model!,
            animFile: defaultBlock.animation,
            blockDef: defaultBlock,
          });
        } else if (defaultEntity) {
          await loadAsset({
            label: defaultEntity.name,
            modelFile: defaultEntity.model || `${defaultEntity.id}.geo.json`,
            animFile: defaultEntity.animation || `${defaultEntity.id}.animation.json`,
            entityDef: defaultEntity,
          });
        }
      } catch {
        // Fallback: stay with blank editable model
      }
    },
    [loadAsset]
  );

  // Fetch catalog and open initial showcase asset (`arcade_machine`) if game folder linked
  useEffect(() => {
    refreshCatalogAndDefault(true);
  }, []);

  const handleSwitchGameFolder = useCallback(
    async (opts: { browse?: boolean; gameRoot?: string; clear?: boolean }) => {
      try {
        const res = await fetch('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts),
        });
        const payload = (await res.json()) as GameConfigInfo & { cancelled?: boolean; error?: string };
        if (!res.ok) {
          throw new Error(payload.error || 'Failed to switch game folder');
        }
        if (payload.cancelled) return;
        setConfigInfo(payload);

        if (opts.clear || !payload.gameRoot) {
          setCatalog({
            blocks: [],
            entities: [],
            items: [],
            modelFiles: [],
            animFiles: [],
            textures: { entities: [], blocks: [], items: [] },
          });
          setModCatalog(emptyModCatalog());
          showToast('Disconnected folder · File-Only Mode active');
          return;
        }

        await refreshCatalogAndDefault(true);
        setWorkspaceModalOpen(false);
        showToast(`Connected to ${payload.gameRoot}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Folder switch failed', true);
      }
    },
    [refreshCatalogAndDefault, showToast]
  );

  const handleExportModels = useCallback(() => {
    const cleanGeo = stripEditorUidsGeo(geo);
    downloadJsonFile(modelFileName, cleanGeo);
    const hasAnims = Object.keys(animFile.animations || {}).length > 0;
    if (editorMode === 'animation' || hasAnims) {
      downloadJsonFile(animFileName, animFile);
    }
    showToast(
      editorMode === 'animation' || hasAnims
        ? `Exported ${modelFileName} & ${animFileName}`
        : `Exported ${modelFileName}`
    );
  }, [geo, animFile, modelFileName, animFileName, editorMode, showToast]);

  const handleSaveToGame = useCallback(async () => {
    if (!hasGameFolder) {
      handleExportModels();
      return;
    }
    setSaving(true);
    try {
      const cleanGeo = stripEditorUidsGeo(geo);
      const resGeo = await fetch('/api/save-model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file: modelFileName, data: cleanGeo }),
      });
      if (!resGeo.ok) {
        const err = await resGeo.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to save geometry');
      }

      const hasAnims = Object.keys(animFile.animations || {}).length > 0;
      const animBase = animFileName.split('/').pop() || animFileName;
      const hasExistingAnim = Boolean(
        catalog?.animFiles.some((af) => af === animFileName || (af.split('/').pop() || af) === animBase)
      );
      const shouldSaveAnim =
        editorMode === 'animation' ||
        (hasAnims && hasExistingAnim);

      if (shouldSaveAnim) {
        const resAnim = await fetch('/api/save-animation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file: animFileName, data: animFile }),
        });
        if (!resAnim.ok) {
          const err = await resAnim.json().catch(() => ({}));
          throw new Error(err.error || 'Failed to save animation');
        }
      }

      showToast(
        shouldSaveAnim
          ? `Saved ${modelFileName} & ${animFileName}`
          : `Saved ${modelFileName}`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  }, [hasGameFolder, handleExportModels, geo, animFile, modelFileName, animFileName, editorMode, catalog, showToast]);

  // Keyboard shortcuts (scoped to Models module for Blockbench-parity tools)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeModule !== 'models') return;
      const tag = (e.target as HTMLElement)?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveToGame();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (isTyping) return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        if (isTyping) return;
        e.preventDefault();
        handleRedo();
        return;
      }
      if (isTyping) return;

      switch (e.key.toLowerCase()) {
        case 'v':
          setGizmoMode('select');
          break;
        case 'g':
        case 'm':
          setGizmoMode('translate');
          break;
        case 'r':
          setGizmoMode('rotate');
          break;
        case 's':
          setGizmoMode('scale');
          break;
        case 'p':
          setGizmoMode('pivot');
          break;
        case 'delete':
        case 'backspace':
          if (editorMode === 'animation' && selectedKeyframe && activeAnimName) {
            e.preventDefault();
            const clip = animFile.animations[activeAnimName];
            const track = clip?.bones?.[selectedKeyframe.boneName]?.[selectedKeyframe.channel];
            if (track && typeof track === 'object' && !Array.isArray(track)) {
              const mapCopy = { ...(track as Record<string, Vec3Descriptor | KeyframeObject>) };
              delete mapCopy[selectedKeyframe.timeKey];
              handleUpdateBoneTrack(
                activeAnimName,
                selectedKeyframe.boneName,
                selectedKeyframe.channel,
                Object.keys(mapCopy).length > 0 ? mapCopy : undefined
              );
              setSelectedKeyframe(null);
            }
          } else if (editorMode === 'geometry' && selectedBoneUid && selectedCubeUid) {
            e.preventDefault();
            handleDeleteCube(selectedBoneUid, selectedCubeUid);
          }
          break;
        case ' ':
          if (editorMode === 'animation') {
            e.preventDefault();
            setIsPlaying((p) => !p);
          }
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeModule,
    editorMode,
    selectedKeyframe,
    activeAnimName,
    animFile,
    selectedBoneUid,
    selectedCubeUid,
    handleSaveToGame,
    handleUndo,
    handleRedo,
  ]);

  // Geometry Mutations
  const handleUpdateBone = (boneUid: string, patch: Partial<GeoBone>, renameFrom?: string) => {
    const nextGeo = structuredClone(geo);
    const body = getBedrockGeoBody(nextGeo);
    if (!body) return;
    const bone = body.bones.find((b) => (b._uid || b.name) === boneUid);
    if (!bone) return;
    Object.assign(bone, patch);
    for (const k of Object.keys(patch) as (keyof GeoBone)[]) {
      if (patch[k] === undefined) delete bone[k];
    }

    let nextAnim = animFile;
    if (renameFrom && patch.name && patch.name !== renameFrom) {
      for (const b of body.bones) {
        if (b.parent === renameFrom) b.parent = patch.name;
      }
      nextAnim = structuredClone(animFile);
      for (const clip of Object.values(nextAnim.animations || {})) {
        if (clip.bones && clip.bones[renameFrom]) {
          clip.bones[patch.name] = clip.bones[renameFrom];
          delete clip.bones[renameFrom];
        }
      }
    }
    commitChange(nextGeo, nextAnim);
  };

  const handleUpdateCube = (boneUid: string, cubeUid: string, patch: Partial<GeoCube>) => {
    const nextGeo = structuredClone(geo);
    const body = getBedrockGeoBody(nextGeo);
    if (!body) return;
    const bone = body.bones.find((b) => (b._uid || b.name) === boneUid);
    const cube = bone?.cubes?.find((c) => c._uid === cubeUid);
    if (!cube) return;
    Object.assign(cube, patch);
    for (const k of Object.keys(patch) as (keyof GeoCube)[]) {
      if (patch[k] === undefined) delete cube[k];
    }
    commitChange(nextGeo);
  };

  const handleAddBone = (parentName?: string) => {
    const nextGeo = structuredClone(geo);
    const body = getBedrockGeoBody(nextGeo);
    if (!body) return;
    let idx = body.bones.length + 1;
    const existing = new Set(body.bones.map((b) => b.name));
    while (existing.has(`bone_${idx}`)) idx++;
    const newBone: GeoBone = {
      _uid: nextUid('bone'),
      name: `bone_${idx}`,
      parent: parentName,
      pivot: [0, 0, 0],
      cubes: [],
    };
    body.bones.push(newBone);
    commitChange(nextGeo);
    setSelectedBoneUid(newBone._uid!);
    setSelectedCubeUid(null);
  };

  const handleDeleteBone = (boneUid: string) => {
    const nextGeo = structuredClone(geo);
    const body = getBedrockGeoBody(nextGeo);
    if (!body || body.bones.length <= 1) return;
    const target = body.bones.find((b) => (b._uid || b.name) === boneUid);
    if (!target) return;
    body.bones = body.bones.filter((b) => (b._uid || b.name) !== boneUid);
    for (const b of body.bones) {
      if (b.parent === target.name) b.parent = target.parent;
    }
    commitChange(nextGeo);
    setSelectedBoneUid(body.bones[0]?._uid || body.bones[0]?.name || null);
    setSelectedCubeUid(null);
  };

  const handleAddCube = (boneUid: string) => {
    const nextGeo = structuredClone(geo);
    const body = getBedrockGeoBody(nextGeo);
    const bone = body?.bones.find((b) => (b._uid || b.name) === boneUid);
    if (!bone) return;
    if (!bone.cubes) bone.cubes = [];
    const newCube: GeoCube = {
      _uid: nextUid('cube'),
      origin: [-2, 0, -2],
      size: [4, 4, 4],
      uv: [0, 0],
    };
    bone.cubes.push(newCube);
    commitChange(nextGeo);
    setSelectedBoneUid(boneUid);
    setSelectedCubeUid(newCube._uid!);
  };

  const handleDuplicateCube = (boneUid: string, cubeUid: string) => {
    const nextGeo = structuredClone(geo);
    const body = getBedrockGeoBody(nextGeo);
    const bone = body?.bones.find((b) => (b._uid || b.name) === boneUid);
    const src = bone?.cubes?.find((c) => c._uid === cubeUid);
    if (!bone || !src) return;
    const copy = structuredClone(src);
    copy._uid = nextUid('cube');
    copy.origin = [
      (copy.origin?.[0] ?? 0) + 1,
      copy.origin?.[1] ?? 0,
      copy.origin?.[2] ?? 0,
    ];
    bone.cubes!.push(copy);
    commitChange(nextGeo);
    setSelectedCubeUid(copy._uid);
  };

  const handleDeleteCube = (boneUid: string, cubeUid: string) => {
    const nextGeo = structuredClone(geo);
    const body = getBedrockGeoBody(nextGeo);
    const bone = body?.bones.find((b) => (b._uid || b.name) === boneUid);
    if (!bone || !bone.cubes) return;
    bone.cubes = bone.cubes.filter((c) => c._uid !== cubeUid);
    commitChange(nextGeo);
    if (selectedCubeUid === cubeUid) setSelectedCubeUid(null);
  };

  const handleUpdateTexSize = (w: number, h: number) => {
    const nextGeo = structuredClone(geo);
    const body = getBedrockGeoBody(nextGeo);
    if (!body) return;
    if (!body.description) body.description = {};
    body.description.texture_width = w;
    body.description.texture_height = h;
    commitChange(nextGeo);
  };

  // Animation Mutations
  const handleCreateAnim = () => {
    const nextAnim = structuredClone(animFile);
    const base = modelFileName.replace('.geo.json', '');
    let idx = Object.keys(nextAnim.animations).length + 1;
    let name = `animation.${base}.clip_${idx}`;
    while (nextAnim.animations[name]) {
      idx++;
      name = `animation.${base}.clip_${idx}`;
    }
    nextAnim.animations[name] = { loop: true, animation_length: 1.0, bones: {} };
    commitChange(geo, nextAnim);
    setActiveAnimName(name);
    setAnimTime(0);
  };

  const handleDuplicateAnim = (srcName: string) => {
    const src = animFile.animations[srcName];
    if (!src) return;
    const nextAnim = structuredClone(animFile);
    let nextName = `${srcName}_copy`;
    while (nextAnim.animations[nextName]) nextName += '_1';
    nextAnim.animations[nextName] = structuredClone(src);
    commitChange(geo, nextAnim);
    setActiveAnimName(nextName);
  };

  const handleDeleteAnim = (name: string) => {
    const keys = Object.keys(animFile.animations);
    if (keys.length <= 1) return;
    const nextAnim = structuredClone(animFile);
    delete nextAnim.animations[name];
    commitChange(geo, nextAnim);
    if (activeAnimName === name) {
      setActiveAnimName(Object.keys(nextAnim.animations)[0] || null);
      setAnimTime(0);
    }
  };

  const handleUpdateAnimClip = (
    name: string,
    patch: Partial<AnimationClip>,
    newName?: string
  ) => {
    const nextAnim = structuredClone(animFile);
    const clip = nextAnim.animations[name];
    if (!clip) return;
    Object.assign(clip, patch);
    if (newName && newName !== name && !nextAnim.animations[newName]) {
      nextAnim.animations[newName] = clip;
      delete nextAnim.animations[name];
      setActiveAnimName(newName);
    }
    commitChange(geo, nextAnim);
  };

  const handleUpdateBoneTrack = (
    animName: string,
    boneName: string,
    channel: 'rotation' | 'position' | 'scale',
    value: TrackValue | undefined
  ) => {
    const nextAnim = structuredClone(animFile);
    const clip = nextAnim.animations[animName];
    if (!clip) return;
    if (!clip.bones) clip.bones = {};
    if (!clip.bones[boneName]) clip.bones[boneName] = {};
    if (value === undefined) {
      delete clip.bones[boneName][channel];
    } else {
      clip.bones[boneName][channel] = value;
    }
    commitChange(geo, nextAnim);
  };

  const handleAddKeyframeAtTime = (
    boneName: string,
    channel: 'rotation' | 'position' | 'scale',
    t: number
  ) => {
    if (!activeAnimName) return;
    const clip = animFile.animations[activeAnimName];
    if (!clip) return;
    const tKey = (Math.round(Math.max(0, t) * 20) / 20).toFixed(2);
    const defaultVec: [number, number, number] = channel === 'scale' ? [1, 1, 1] : [0, 0, 0];
    const existing = clip.bones?.[boneName]?.[channel];
    const baseMap: Record<string, Vec3Descriptor | KeyframeObject> =
      existing && typeof existing === 'object' && !Array.isArray(existing)
        ? { ...(existing as Record<string, Vec3Descriptor | KeyframeObject>) }
        : {};
    if (baseMap[tKey] === undefined) {
      baseMap[tKey] = Array.isArray(existing)
        ? ([
            existing[0] ?? defaultVec[0],
            existing[1] ?? defaultVec[1],
            existing[2] ?? defaultVec[2],
          ] as Vec3Descriptor)
        : [...defaultVec];
    }
    handleUpdateBoneTrack(activeAnimName, boneName, channel, baseMap);
    setSelectedKeyframe({ boneName, channel, timeKey: tKey });
  };

  const handleRenameKeyframe = (
    animName: string,
    boneName: string,
    channel: 'rotation' | 'position' | 'scale',
    oldTimeKey: string,
    newTimeKey: string
  ) => {
    if (oldTimeKey === newTimeKey) return;
    const nextAnim = structuredClone(animFile);
    const clip = nextAnim.animations[animName];
    const track = clip?.bones?.[boneName]?.[channel];
    if (!track || typeof track !== 'object' || Array.isArray(track)) return;
    const map = track as Record<string, Vec3Descriptor | KeyframeObject>;
    if (map[oldTimeKey] === undefined) return;
    map[newTimeKey] = map[oldTimeKey];
    delete map[oldTimeKey];
    commitChange(geo, nextAnim);
    setSelectedKeyframe({ boneName, channel, timeKey: newTimeKey });
  };

  const handleCommitBonePoseFromGizmo = (
    boneName: string,
    channel: 'rotation' | 'position' | 'scale',
    values: [number, number, number]
  ) => {
    if (!activeAnimName) return;
    const clip = animFile.animations[activeAnimName];
    if (!clip) return;
    const existing = clip.bones?.[boneName]?.[channel];
    if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
      const tKey = animTime.toFixed(2);
      const nextMap = { ...(existing as Record<string, Vec3Descriptor | KeyframeObject>), [tKey]: values };
      handleUpdateBoneTrack(activeAnimName, boneName, channel, nextMap);
      setSelectedKeyframe({ boneName, channel, timeKey: tKey });
    } else if (existing === undefined) {
      // Blockbench behavior: posing an un-keyed channel creates a keyframe at the playhead
      const tKey = animTime.toFixed(2);
      handleUpdateBoneTrack(activeAnimName, boneName, channel, { [tKey]: values });
      setSelectedKeyframe({ boneName, channel, timeKey: tKey });
    } else {
      handleUpdateBoneTrack(activeAnimName, boneName, channel, values);
    }
  };

  const handleCreateBlank = (preset: 'entity' | 'block') => {
    const isEntity = preset === 'entity';
    const blankGeo = ensureEditableGeo({
      format_version: '1.12.0',
      'velum:geometry': [
        {
          description: {
            identifier: isEntity ? 'geometry.custom_entity' : 'geometry.custom_block',
            texture_width: isEntity ? 64 : 16,
            texture_height: isEntity ? 64 : 16,
            visible_bounds_width: 2,
            visible_bounds_height: 2,
            visible_bounds_offset: [0, 1, 0],
          },
          bones: [
            {
              name: 'root',
              pivot: [0, 0, 0],
              cubes: [
                {
                  origin: [-4, 0, -4],
                  size: [8, 8, 8],
                  uv: isEntity
                    ? [0, 0]
                    : {
                        north: { uv: [0, 0], uv_size: [16, 16] },
                        south: { uv: [0, 0], uv_size: [16, 16] },
                        east: { uv: [0, 0], uv_size: [16, 16] },
                        west: { uv: [0, 0], uv_size: [16, 16] },
                        up: { uv: [0, 0], uv_size: [16, 16] },
                        down: { uv: [0, 0], uv_size: [16, 16] },
                      },
                },
              ],
            },
          ],
        },
      ],
    });
    const blankAnim = createDefaultAnimationFile(isEntity ? 'custom_entity' : 'custom_block');
    const body = getBedrockGeoBody(blankGeo);
    setGeo(blankGeo);
    setAnimFile(blankAnim);
    setModelFileName(isEntity ? 'custom_entity.geo.json' : 'custom_block.geo.json');
    setAnimFileName(isEntity ? 'custom_entity.animation.json' : 'custom_block.animation.json');
    setAssetLabel(isEntity ? 'New Entity Rig' : 'New Block Model');
    setBlockDef(null);
    setTextureUrls({});
    setSelectedBoneUid(body?.bones[0]?._uid || null);
    setSelectedCubeUid(body?.bones[0]?.cubes?.[0]?._uid || null);
    setActiveAnimName(Object.keys(blankAnim.animations)[0] || null);
    setSim((s) => ({
      ...s,
      renderMode: isEntity ? 'entity_bedrock' : 'block_model',
      showBlockBounds: !isEntity,
      viewmodelPreview: false,
      firstPersonCamera: false,
    }));
  };

  const handleImportFiles = async (files: FileList) => {
    for (const file of Array.from(files)) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.png')) {
        const url = URL.createObjectURL(file);
        setTextureUrls((prev) => ({ ...prev, __primary__: url, [file.name]: url }));
        setActiveModule('models');
        showToast(`Loaded texture ${file.name}`);
      } else if (lower.endsWith('.wav') || lower.endsWith('.ogg') || lower.endsWith('.mp3')) {
        const buf = await file.arrayBuffer();
        setImportedAudio({ id: Date.now() + Math.random(), name: file.name, buffer: buf });
        setActiveModule('audio');
      } else if (lower.endsWith('.lang')) {
        const raw = await file.text();
        setImportedLang({ id: Date.now() + Math.random(), file: file.name, raw });
        setActiveModule('ui');
        showToast(`Loaded localization ${file.name}`);
      } else if (lower.endsWith('.json')) {
        try {
          const parsed = JSON.parse(await file.text());
          const kind = detectJsonKind(file.name, parsed);
          if (kind === 'animation') {
            const animData = parsed as AnimationFile;
            setAnimFile(animData);
            setAnimFileName(file.name);
            setActiveAnimName(Object.keys(animData.animations || {})[0] || null);
            setEditorMode('animation');
            setActiveModule('models');
            showToast(`Loaded animation ${file.name}`);
          } else if (kind === 'structure') {
            const st = parsed as StructureDef;
            setModCatalog((prev) => {
              const base = prev || emptyModCatalog();
              const filtered = base.structures.filter((s) => s.file !== file.name && s.data.id !== st.id);
              return { ...base, structures: [...filtered, { file: file.name, data: st }] };
            });
            setImportedStructFile(file.name);
            setActiveModule('structures');
            showToast(`Loaded structure ${file.name}`);
          } else if (kind === 'vhs_tape') {
            const vc = parsed as VhsClipDef;
            setModCatalog((prev) => {
              const base = prev || emptyModCatalog();
              const filtered = (base.vhsTapes || []).filter((v) => v.file !== file.name && v.data.id !== vc.id);
              return { ...base, vhsTapes: [...filtered, { file: file.name, data: vc }] };
            });
            setImportedVhsFile(file.name);
            setActiveModule('vhs');
            showToast(`Loaded VHS clip ${file.name}`);
          } else if (kind === 'biome') {
            const bm = parsed as BiomeDef;
            setModCatalog((prev) => {
              const base = prev || emptyModCatalog();
              const filtered = base.biomes.filter((b) => b.data.id !== bm.id);
              return { ...base, biomes: [...filtered, { file: file.name, data: bm }] };
            });
            setImportedWorldSelect({ kind: 'biome', id: bm.id });
            setActiveModule('worlds');
            showToast(`Loaded biome ${file.name}`);
          } else if (kind === 'dimension') {
            const dm = parsed as DimensionDef;
            setModCatalog((prev) => {
              const base = prev || emptyModCatalog();
              const filtered = base.dimensions.filter((d) => d.data.id !== dm.id);
              return { ...base, dimensions: [...filtered, { file: file.name, data: dm }] };
            });
            setImportedWorldSelect({ kind: 'dimension', id: dm.id });
            setActiveModule('worlds');
            showToast(`Loaded dimension ${file.name}`);
          } else if (kind === 'ui') {
            const ui = parsed as UIScreenDef;
            setModCatalog((prev) => {
              const base = prev || emptyModCatalog();
              const filtered = base.uiScreens.filter((u) => u.data.id !== ui.id);
              return { ...base, uiScreens: [...filtered, { file: file.name, data: ui }] };
            });
            setImportedUISelect({ subTab: 'screens', screenId: ui.id });
            setActiveModule('ui');
            showToast(`Loaded UI screen ${file.name}`);
          } else if (kind === 'sys_logs') {
            const sl = parsed as SysLogsData;
            setModCatalog((prev) => ({ ...(prev || emptyModCatalog()), sysLogs: sl }));
            setImportedUISelect({ subTab: 'syslogs' });
            setActiveModule('ui');
            showToast(`Loaded ${file.name}`);
          } else if (kind === 'event') {
            const ev = parsed as GameEventDef;
            setModCatalog((prev) => {
              const base = prev || emptyModCatalog();
              const filtered = base.events.filter((e) => e.data.id !== ev.id);
              return { ...base, events: [...filtered, { file: file.name, data: ev }] };
            });
            setImportedEventSelect({ subTab: 'events', eventId: ev.id });
            setActiveModule('events');
            showToast(`Loaded event ${file.name}`);
          } else if (kind === 'achievements') {
            const ach = parsed as AchievementDef[];
            setModCatalog((prev) => ({ ...(prev || emptyModCatalog()), achievements: ach }));
            setImportedEventSelect({ subTab: 'achievements' });
            setActiveModule('events');
            showToast(`Loaded ${file.name}`);
          } else if (kind === 'item_transforms') {
            setImportedTransforms({ id: Date.now() + Math.random(), data: parsed as ItemTransformsConfig });
            setActiveModule('transforms');
            showToast(`Loaded ${file.name}`);
          } else if (kind === 'block' || kind === 'entity' || kind === 'item' || kind === 'particle' || kind === 'recipe') {
            const tabMap: Record<'block' | 'entity' | 'item' | 'particle' | 'recipe', ContentSubTab> = {
              block: 'blocks',
              entity: 'entities',
              item: 'items',
              particle: 'particles',
              recipe: 'recipes',
            };
            const subTab = tabMap[kind];
            setImportedContentItem({ id: Date.now() + Math.random(), subTab, file: file.name, data: parsed });
            setImportedContentSelect({ subTab });
            setActiveModule('content');
            showToast(`Loaded ${kind} ${file.name}`);
          } else {
            const editable = ensureEditableGeo(parsed);
            const body = getBedrockGeoBody(editable);
            const isPlayerHand =
              file.name.toLowerCase().includes('player_hand') ||
              body?.description?.identifier === 'geometry.player_hand';
            setGeo(editable);
            setModelFileName(file.name);
            setAssetLabel(file.name);
            setSelectedBoneUid(body?.bones[0]?._uid || null);
            setSelectedCubeUid(body?.bones[0]?.cubes?.[0]?._uid || null);
            setSim((prev) => ({
              ...prev,
              viewmodelPreview: isPlayerHand,
              firstPersonCamera: isPlayerHand,
              ...(isPlayerHand
                ? {
                    renderMode: 'block_entity',
                    viewmodelLayerIdle: true,
                    showBlockBounds: false,
                  }
                : {}),
            }));
            setActiveModule('models');
            showToast(`Loaded geometry ${file.name}`);
          }
        } catch {
          showToast(`Invalid JSON in ${file.name}`, true);
        }
      }
    }
  };

  const folderLabel = configInfo?.gameRoot
    ? configInfo.gameRoot.split(/[/\\]/).filter(Boolean).pop() || configInfo.gameRoot
    : 'File Mode';

  const body = getBedrockGeoBody(geo);
  const selectedBone = body?.bones.find((b) => (b._uid || b.name) === selectedBoneUid) || null;
  const activeClipRaw = activeAnimName ? animFile.animations[activeAnimName] || null : null;

  return (
    <div
      className="h-screen w-screen flex flex-col bg-[#0d0f13] text-slate-100 overflow-hidden relative"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setDragOverlay(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOverlay(false);
      }}
      onDrop={(e) => {
        if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          setDragOverlay(false);
          handleImportFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Global Drop Indicator Overlay */}
      {dragOverlay && (
        <div
          onDragLeave={() => setDragOverlay(false)}
          className="fixed inset-0 z-[60] bg-cyan-950/60 border-4 border-dashed border-cyan-400 flex items-center justify-center pointer-events-none"
        >
          <div className="px-6 py-4 rounded-xl bg-[#12151c]/95 border border-cyan-400/50 text-center shadow-2xl">
            <div className="text-sm font-bold text-cyan-200">Drop Files to Import into Reality Forge</div>
            <div className="text-xs font-mono text-slate-400 mt-1">
              .geo.json · .animation.json · .png · .wav · .ogg · .lang · blocks / entities / items / recipes / structures / biomes / ui
            </div>
          </div>
        </div>
      )}

      {/* Global Single-Line Header: 3 zones separated by gap-8 */}
      <header className="h-12 px-5 bg-[#12151c] border-b border-white/10 flex items-center justify-between gap-6 shrink-0">
        {/* Zone 1: Brand Wordmark + Flashlight Icon + Workspace Mode Pill */}
        <div className="flex items-center gap-2.5 shrink-0">
          <img
            src="/reality-forge-icon.png"
            alt="Reality Forge"
            className="w-5 h-5 [image-rendering:pixelated] shrink-0"
          />
          <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap">
            Reality Forge
          </span>
          <button
            type="button"
            onClick={() => setWorkspaceModalOpen(true)}
            title={
              hasGameFolder
                ? `Connected: ${configInfo?.gameRoot} (Click to switch folder or import files)`
                : 'Standalone File Mode (Click to pick a game folder or import files)'
            }
            className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-mono border transition-colors whitespace-nowrap ${
              hasGameFolder
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                : 'bg-slate-800/80 border-white/10 text-slate-300 hover:border-cyan-400/50'
            }`}
          >
            <FolderInput className="w-3 h-3 shrink-0" />
            <span className="max-w-[140px] truncate">{folderLabel}</span>
          </button>
        </div>

        {/* Zone 2: Modding Suite Module Switcher */}
        <nav className="flex items-center gap-5 text-xs font-medium text-slate-300 overflow-x-auto">
          {(
            [
              ['models', 'Models', Box],
              ['transforms', 'Held Items', Hand],
              ['content', 'Game Data', Database],
              ['structures', 'Structures', Box],
              ['vhs', 'VHS Clips', Film],
              ['worlds', 'Biomes', Globe],
              ['ui', 'UI & Logs', Monitor],
              ['events', 'Events', Zap],
              ['audio', 'Audio', Volume2],
            ] as const
          ).map(([modId, label, Icon]) => (
            <button
              key={modId}
              type="button"
              onClick={() => {
                if (modId !== 'models') setIsPlaying(false);
                setActiveModule(modId);
              }}
              className={`flex items-center gap-1.5 py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeModule === modId
                  ? 'border-amber-500 text-white'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5 text-amber-400" />
              {label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Contextual Primary Actions */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (activeModule === 'models' && hasGameFolder) setAssetModalOpen(true);
              else setWorkspaceModalOpen(true);
            }}
            className="flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5 text-cyan-400" />
            {activeModule === 'models' && hasGameFolder ? 'Open Asset' : 'Open / Import'}
          </button>
          {activeModule === 'models' && (
            <>
              {hasGameFolder && (
                <button
                  type="button"
                  onClick={handleExportModels}
                  title="Download .geo.json & .animation.json"
                  className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveToGame}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                {hasGameFolder ? <Save className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                {saving ? 'Saving...' : hasGameFolder ? 'Save to Game' : 'Export Files'}
              </button>
            </>
          )}
        </div>
      </header>

      {/* Toast Notification Overlay */}
      {toast && (
        <div
          className={`absolute top-14 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-md text-xs font-medium shadow-lg border ${
            toast.isError
              ? 'bg-rose-950/95 border-rose-500/40 text-rose-200'
              : 'bg-slate-900/95 border-amber-500/40 text-amber-200'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Active Module Workspace */}
      {activeModule === 'models' && (
        <>
          {/* Blockbench-style Secondary Model Bar */}
          <div className="h-9 px-3 bg-[#15171c] border-b border-white/10 flex items-center justify-between gap-4 shrink-0 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="font-semibold text-slate-100 truncate">{assetLabel}</span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="font-mono text-[11px] text-slate-400 truncate">{modelFileName}</span>
              {editorMode === 'animation' && (
                <>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="font-mono text-[11px] text-sky-300/90 truncate">
                    {animFileName}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Undo / Redo */}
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
                onClick={() => setJsonModalOpen(true)}
                className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#1e2128] hover:bg-[#2a2e38] border border-white/10 text-[11px] text-slate-200 whitespace-nowrap"
              >
                <Code2 className="w-3.5 h-3.5 text-cyan-400" />
                JSON
              </button>

              <span className="h-4 w-px bg-white/10" aria-hidden="true" />

              {/* Blockbench Blue Edit | Animate Mode Toggle */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setSelectedKeyframe(null);
                    setEditorMode('geometry');
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded text-[11px] font-medium transition-colors ${
                    editorMode === 'geometry'
                      ? 'bg-[#3e90ff] text-white shadow-sm'
                      : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Box className="w-3.5 h-3.5" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => setEditorMode('animation')}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded text-[11px] font-medium transition-colors ${
                    editorMode === 'animation'
                      ? 'bg-[#3e90ff] text-white shadow-sm'
                      : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Film className="w-3.5 h-3.5" />
                  Animate
                </button>
              </div>
            </div>
          </div>

          {/* Main Blockbench 3-Column IDE Body */}
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Left Column: UV + Textures (Edit) OR Animations + Keyframe + Molang (Animate) */}
            {editorMode === 'geometry' ? (
              <UVTexturePanel
                geo={geo}
                renderMode={sim.renderMode}
                selectedBoneUid={selectedBoneUid}
                selectedCubeUid={selectedCubeUid}
                textureUrls={textureUrls}
                catalog={catalog}
                onUpdateCube={handleUpdateCube}
                onUpdateTexSize={handleUpdateTexSize}
                onSelectTextureOverride={(url, label) => {
                  setTextureUrls((prev) => ({ ...prev, __primary__: url }));
                  showToast(`Texture set to ${label}`);
                }}
                onUploadLocalTexture={(file) => {
                  const url = URL.createObjectURL(file);
                  setTextureUrls((prev) => ({ ...prev, __primary__: url, [file.name]: url }));
                  showToast(`Loaded texture ${file.name}`);
                }}
              />
            ) : (
              <AnimateLeftPanel
                animFile={animFile}
                activeAnimName={activeAnimName}
                isPlaying={isPlaying}
                selectedBoneName={selectedBone?.name || body?.bones?.[0]?.name || 'root'}
                selectedKeyframe={selectedKeyframe}
                animTime={animTime}
                blendFromAnimName={blendFromAnimName}
                blendAlpha={blendAlpha}
                molangCtx={molangCtx}
                onSelectAnim={(name) => {
                  setActiveAnimName(name);
                  setSelectedKeyframe(null);
                  setAnimTime(0);
                }}
                onTogglePlayAnim={(name) => {
                  if (activeAnimName === name) {
                    setIsPlaying((p) => !p);
                  } else {
                    setActiveAnimName(name);
                    setSelectedKeyframe(null);
                    setAnimTime(0);
                    setIsPlaying(true);
                  }
                }}
                onCreateAnim={handleCreateAnim}
                onDuplicateAnim={handleDuplicateAnim}
                onDeleteAnim={handleDeleteAnim}
                onUpdateAnimClip={handleUpdateAnimClip}
                onUpdateBoneTrack={handleUpdateBoneTrack}
                onRenameKeyframe={handleRenameKeyframe}
                onSelectKeyframe={setSelectedKeyframe}
                onSetBlendFrom={setBlendFromAnimName}
                onSetBlendAlpha={setBlendAlpha}
                onUpdateMolangCtx={(patch) => setMolangCtx((c) => ({ ...c, ...patch }))}
              />
            )}

            {/* Center Column: 3D Viewport + Docked Dopesheet Timeline (in Animate mode) */}
            <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#17191f]">
              <div className="flex-1 min-h-0 relative">
                <Viewport3D
                  geo={geo}
                  animationsMap={animationsMap}
                  activeAnimName={activeAnimName}
                  blendFromAnimName={blendFromAnimName}
                  blendAlpha={blendAlpha}
                  isPlaying={isPlaying}
                  animTime={animTime}
                  playbackSpeed={playbackSpeed}
                  onAnimTimeTick={setAnimTime}
                  molangCtx={molangCtx}
                  sim={sim}
                  blockDef={blockDef}
                  entityDef={entityDef}
                  heldItemDef={heldItemDef}
                  heldBlockDef={heldBlockDef}
                  heldItemModelJson={heldItemModelJson}
                  catalog={catalog}
                  modelFileName={modelFileName}
                  textureUrls={textureUrls}
                  editorMode={editorMode}
                  gizmoMode={gizmoMode}
                  transformSpace={transformSpace}
                  selectedBoneUid={selectedBoneUid}
                  selectedCubeUid={selectedCubeUid}
                  hiddenBoneUids={hiddenBoneUids}
                  onSelect={(bUid, cUid) => {
                    setSelectedBoneUid(bUid);
                    setSelectedCubeUid(cUid);
                  }}
                  onUpdateCubeFromGizmo={handleUpdateCube}
                  onUpdateBonePivotFromGizmo={(bUid, pivot) => handleUpdateBone(bUid, { pivot })}
                  onCommitBonePoseFromGizmo={handleCommitBonePoseFromGizmo}
                  onChangeGizmoMode={setGizmoMode}
                  onChangeTransformSpace={setTransformSpace}
                  onUpdateSim={(patch) => setSim((s) => ({ ...s, ...patch }))}
                  onCameraPreset={(preset) => setCameraCmd({ id: Date.now() + Math.random(), preset })}
                  onOpenJson={() => setJsonModalOpen(true)}
                  cameraPresetCmd={cameraCmd}
                />
              </div>

              {editorMode === 'animation' && (
                <TimelineDock
                  geo={geo}
                  activeAnimName={activeAnimName}
                  activeClip={activeClipRaw}
                  selectedBoneUid={selectedBoneUid}
                  selectedKeyframe={selectedKeyframe}
                  isPlaying={isPlaying}
                  animTime={animTime}
                  playbackSpeed={playbackSpeed}
                  onTogglePlay={() => setIsPlaying((p) => !p)}
                  onScrubTime={(t) => {
                    setIsPlaying(false);
                    setAnimTime(t);
                  }}
                  onChangeSpeed={setPlaybackSpeed}
                  onSelectBone={(bUid) => {
                    setSelectedBoneUid(bUid);
                    setSelectedCubeUid(null);
                  }}
                  onSelectKeyframe={setSelectedKeyframe}
                  onAddKeyframeAtTime={handleAddKeyframeAtTime}
                  onMoveKeyframe={(boneName, channel, oldKey, newKey) => {
                    if (activeAnimName) {
                      handleRenameKeyframe(activeAnimName, boneName, channel, oldKey, newKey);
                    }
                  }}
                />
              )}
            </main>

            {/* Right Column: Transform/Element (or Bone) over Outliner — Always on the right */}
            <RightModelPanel
              editorMode={editorMode}
              geo={geo}
              selectedBoneUid={selectedBoneUid}
              selectedCubeUid={selectedCubeUid}
              hiddenBoneUids={hiddenBoneUids}
              onSelect={(bUid, cUid) => {
                setSelectedBoneUid(bUid);
                setSelectedCubeUid(cUid);
              }}
              onToggleBoneVisibility={(uid) =>
                setHiddenBoneUids((prev) => {
                  const next = new Set(prev);
                  if (next.has(uid)) next.delete(uid);
                  else next.add(uid);
                  return next;
                })
              }
              onAddBone={handleAddBone}
              onDeleteBone={handleDeleteBone}
              onAddCube={handleAddCube}
              onDuplicateCube={handleDuplicateCube}
              onDeleteCube={handleDeleteCube}
              onUpdateBone={handleUpdateBone}
              onUpdateCube={handleUpdateCube}
              onUpdateTexSize={handleUpdateTexSize}
            />
          </div>
        </>
      )}

      {activeModule === 'transforms' && (
        <ItemTransformsEditor
          catalog={catalog}
          hasGameFolder={hasGameFolder}
          importedTransforms={importedTransforms}
          onShowToast={showToast}
          onRefreshCatalog={refreshAllContent}
        />
      )}

      {activeModule === 'content' && (
        <GameContentEditor
          catalog={catalog}
          modCatalog={modCatalog}
          hasGameFolder={hasGameFolder}
          externalSelect={importedContentSelect}
          importedItem={importedContentItem}
          onShowToast={showToast}
          onRefreshAll={refreshAllContent}
          onOpenModelInStudio={(req) => loadAsset(req)}
        />
      )}

      {activeModule === 'structures' && (
        <StructureEditor
          catalog={catalog}
          modCatalog={modCatalog}
          hasGameFolder={hasGameFolder}
          externalSelectedFile={importedStructFile}
          onShowToast={showToast}
          onRefreshModCatalog={refreshModCatalog}
          onSaveLocalStructure={(file, data) => {
            setModCatalog((prev) => {
              const base = prev || emptyModCatalog();
              const filtered = base.structures.filter((s) => s.file !== file && s.data.id !== data.id);
              return { ...base, structures: [...filtered, { file, data }] };
            });
          }}
        />
      )}

      {activeModule === 'vhs' && (
        <VhsClipEditor
          catalog={catalog}
          modCatalog={modCatalog}
          hasGameFolder={hasGameFolder}
          externalSelectedFile={importedVhsFile}
          onShowToast={showToast}
          onRefreshModCatalog={refreshModCatalog}
          onSaveLocalVhsTape={(file, data) => {
            setModCatalog((prev) => {
              const base = prev || emptyModCatalog();
              const filtered = (base.vhsTapes || []).filter((v) => v.file !== file && v.data.id !== data.id);
              return { ...base, vhsTapes: [...filtered, { file, data }] };
            });
          }}
        />
      )}

      {activeModule === 'worlds' && (
        <WorldBiomeEditor
          catalog={catalog}
          modCatalog={modCatalog}
          hasGameFolder={hasGameFolder}
          externalSelect={importedWorldSelect}
          onShowToast={showToast}
          onRefreshModCatalog={refreshModCatalog}
          onSaveLocalData={(kind, data) => {
            setModCatalog((prev) => {
              const base = prev || emptyModCatalog();
              if (kind === 'biome') {
                const bm = data as BiomeDef;
                return {
                  ...base,
                  biomes: [...base.biomes.filter((b) => b.data.id !== bm.id), { file: `${bm.id}.json`, data: bm }],
                };
              }
              const dm = data as DimensionDef;
              return {
                ...base,
                dimensions: [
                  ...base.dimensions.filter((d) => d.data.id !== dm.id),
                  { file: `${dm.id}.json`, data: dm },
                ],
              };
            });
          }}
        />
      )}

      {activeModule === 'ui' && (
        <UIScreenEditor
          catalog={catalog}
          modCatalog={modCatalog}
          hasGameFolder={hasGameFolder}
          externalSelect={importedUISelect}
          importedLang={importedLang}
          onShowToast={showToast}
          onRefreshModCatalog={refreshModCatalog}
          onSaveLocalUI={(ui) => {
            setModCatalog((prev) => {
              const base = prev || emptyModCatalog();
              return {
                ...base,
                uiScreens: [
                  ...base.uiScreens.filter((u) => u.data.id !== ui.id),
                  { file: `${ui.id}.json`, data: ui },
                ],
              };
            });
          }}
          onSaveLocalSysLogs={(sl) => {
            setModCatalog((prev) => ({ ...(prev || emptyModCatalog()), sysLogs: sl }));
          }}
        />
      )}

      {activeModule === 'events' && (
        <EventsEditor
          catalog={catalog}
          modCatalog={modCatalog}
          hasGameFolder={hasGameFolder}
          externalSelect={importedEventSelect}
          onShowToast={showToast}
          onRefreshModCatalog={refreshModCatalog}
          onSaveLocalEvent={(ev) => {
            setModCatalog((prev) => {
              const base = prev || emptyModCatalog();
              return {
                ...base,
                events: [
                  ...base.events.filter((e) => e.data.id !== ev.id),
                  { file: `${ev.id}.json`, data: ev },
                ],
              };
            });
          }}
          onSaveLocalAchievements={(ach) => {
            setModCatalog((prev) => ({ ...(prev || emptyModCatalog()), achievements: ach }));
          }}
        />
      )}

      {activeModule === 'audio' && (
        <SoundStudio
          modCatalog={modCatalog}
          hasGameFolder={hasGameFolder}
          importedAudio={importedAudio}
          onShowToast={showToast}
          onRefreshModCatalog={refreshModCatalog}
        />
      )}

      <WorkspaceSetupModal
        open={workspaceModalOpen}
        configInfo={configInfo}
        catalog={catalog}
        modCatalog={modCatalog}
        onClose={() => setWorkspaceModalOpen(false)}
        onSwitchGameFolder={handleSwitchGameFolder}
        onImportFiles={handleImportFiles}
        onCreateBlank={(preset) => {
          handleCreateBlank(preset);
          setActiveModule('models');
        }}
      />

      <AssetBrowserModal
        open={assetModalOpen}
        catalog={catalog}
        configInfo={configInfo}
        onClose={() => setAssetModalOpen(false)}
        onSelectAsset={loadAsset}
        onCreateBlank={handleCreateBlank}
        onImportFiles={handleImportFiles}
        onSwitchGameFolder={handleSwitchGameFolder}
      />

      <JsonModal
        open={jsonModalOpen}
        geo={geo}
        animFile={animFile}
        modelFileName={modelFileName}
        animFileName={animFileName}
        onClose={() => setJsonModalOpen(false)}
        onApplyGeoJson={(next) => {
          const editable = ensureEditableGeo(next);
          commitChange(editable);
          showToast('Applied geometry JSON');
        }}
        onApplyAnimJson={(next) => {
          commitChange(geo, next);
          setActiveAnimName(Object.keys(next.animations || {})[0] || null);
          showToast('Applied animation JSON');
        }}
      />
    </div>
  );
};

export default StudioApp;
