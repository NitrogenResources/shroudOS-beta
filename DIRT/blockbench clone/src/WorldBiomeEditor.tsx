import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Dices,
  Download,
  Eye,
  EyeOff,
  Globe,
  Layers,
  Maximize2,
  Plus,
  Save,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  generateBiomeSectionVoxels,
  getBiomeSections,
  getDefaultArchitecturesForBiome,
  type BiomeSectionSpec,
  type PlacedSimVoxel,
} from './biomeLayouts';
import { BUILTIN_BIOMES, BUILTIN_DIMENSIONS } from './builtinPresets';
import { downloadJsonFile } from './fileIO';
import {
  buildCubeGeometryBuckets,
  ensureEditableGeo,
  getBedrockGeoBody,
  getTextureSize,
} from './gameEngine';
import { createInGameMaterial, createMissingCheckerTexture } from './InGameMaterial';
import type {
  BedrockGeometryFile,
  BiomeArchetype,
  BiomeArchitectureRule,
  BiomeDecoratorRule,
  BiomeDef,
  DimensionDef,
  GameBlockDef,
  GameCatalog,
  ModCatalog,
  SimSettings,
  StructureDef,
} from './types';

interface WorldBiomeEditorProps {
  catalog: GameCatalog | null;
  modCatalog: ModCatalog | null;
  hasGameFolder?: boolean;
  externalSelect?: { kind: 'biome' | 'dimension'; id: string } | null;
  onShowToast: (text: string, isError?: boolean) => void;
  onRefreshModCatalog: () => Promise<void>;
  onSaveLocalData?: (kind: 'biome' | 'dimension', data: BiomeDef | DimensionDef) => void;
}

const DEG_TO_RAD = Math.PI / 180;

function rgbArrayToHex(rgb: [number, number, number]): string {
  const c = new THREE.Color(rgb[0] ?? 0, rgb[1] ?? 0, rgb[2] ?? 0);
  return `#${c.getHexString()}`;
}

function hexToRgbArray(hex: string): [number, number, number] {
  const c = new THREE.Color(hex);
  return [
    Math.round(c.r * 1000) / 1000,
    Math.round(c.g * 1000) / 1000,
    Math.round(c.b * 1000) / 1000,
  ];
}

function resolveBlockPrimaryTexture(b?: GameBlockDef): string | null {
  if (!b) return null;
  if (b.faces) {
    const tex =
      b.faces.front?.texture ||
      b.faces.side?.texture ||
      b.faces.all?.texture ||
      b.faces.top?.texture ||
      b.faces.bottom?.texture ||
      b.faces.east?.texture ||
      b.faces.west?.texture ||
      b.faces.back?.texture ||
      null;
    if (tex) return tex;
  }
  return b.texture || (!b.faces && b.model ? `${b.id}.png` : null);
}

function getBlockFaceTex(
  b: GameBlockDef | undefined,
  dir: 'east' | 'west' | 'top' | 'bottom' | 'front' | 'back'
): string | null {
  if (!b) return null;
  const fallback = b.texture || (!b.faces && b.model ? `${b.id}.png` : null);
  if (!b.faces) return fallback;
  if (dir === 'top') return b.faces.top?.texture || b.faces.all?.texture || b.faces.side?.texture || fallback;
  if (dir === 'bottom') {
    return b.faces.bottom?.texture || b.faces.all?.texture || b.faces.top?.texture || b.faces.side?.texture || fallback;
  }
  if (dir === 'front') return b.faces.front?.texture || b.faces.side?.texture || b.faces.all?.texture || fallback;
  if (dir === 'back') return b.faces.back?.texture || b.faces.side?.texture || b.faces.all?.texture || fallback;
  return b.faces[dir]?.texture || b.faces.side?.texture || b.faces.all?.texture || fallback;
}

function resolveBlockColorHex(b?: GameBlockDef, fallbackId?: string): number {
  const col = b?.faces?.top?.color || b?.faces?.all?.color || b?.faces?.side?.color || b?.color;
  if (Array.isArray(col) && col.length >= 3) {
    return new THREE.Color(col[0], col[1], col[2]).getHex();
  }
  const id = (fallbackId || b?.id || '').toLowerCase();
  if (id.includes('water')) return 0x22d3ee;
  if (id.includes('yellow_wall') || id.includes('party_wall')) return 0xd4be68;
  if (id.includes('yellow_floor') || id.includes('yellow_ceiling')) return 0xb8a355;
  if (id.includes('white_tile')) return 0xe2e8f0;
  if (id.includes('blue_tile')) return 0x38bdf8;
  if (id.includes('red')) return 0x991b1b;
  if (id.includes('oak') || id.includes('bookshelf') || id.includes('pillar')) return 0x855830;
  if (id.includes('grass') || id.includes('pine') || id.includes('leaves')) return 0x3f7d3a;
  if (id.includes('light') || id.includes('lamp')) return 0xfef08a;
  if (id.includes('concrete') || id.includes('stone') || id.includes('bedrock')) return 0x64748b;
  return 0x7c8598;
}

function createCrossedPlantGeometry(): THREE.BufferGeometry {
  const p1 = new THREE.PlaneGeometry(0.95, 0.95);
  p1.rotateY(Math.PI * 0.25);
  p1.translate(0, 0.48, 0);

  const p2 = new THREE.PlaneGeometry(0.95, 0.95);
  p2.rotateY(-Math.PI * 0.25);
  p2.translate(0, 0.48, 0);

  return mergeSimpleGeometries([p1, p2]);
}

function mergeSimpleGeometries(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  const indices: number[] = [];
  for (const g of geoms) {
    totalVerts += g.attributes.position.count;
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);

  let vOffset = 0;
  for (const g of geoms) {
    const pAttr = g.attributes.position as THREE.BufferAttribute;
    const nAttr = g.attributes.normal as THREE.BufferAttribute;
    const uAttr = g.attributes.uv as THREE.BufferAttribute;
    pos.set(pAttr.array as Float32Array, vOffset * 3);
    if (nAttr) norm.set(nAttr.array as Float32Array, vOffset * 3);
    if (uAttr) uv.set(uAttr.array as Float32Array, vOffset * 2);

    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) indices.push(idx.getX(i) + vOffset);
    } else {
      for (let i = 0; i < pAttr.count; i++) indices.push(i + vOffset);
    }
    vOffset += pAttr.count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(indices);
  return out;
}

function mergeModelBucketGeometries(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  for (const g of geoms) totalVerts += g.attributes.position.count;

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const shade = new Float32Array(totalVerts);
  const emissive = new Float32Array(totalVerts);
  const indices: number[] = [];

  let vOffset = 0;
  for (const g of geoms) {
    const pAttr = g.attributes.position as THREE.BufferAttribute;
    const nAttr = g.attributes.normal as THREE.BufferAttribute;
    const uAttr = g.attributes.uv as THREE.BufferAttribute;
    const sAttr = g.attributes.aShade as THREE.BufferAttribute | undefined;
    const eAttr = g.attributes.aEmissive as THREE.BufferAttribute | undefined;

    pos.set(pAttr.array as Float32Array, vOffset * 3);
    if (nAttr) norm.set(nAttr.array as Float32Array, vOffset * 3);
    if (uAttr) uv.set(uAttr.array as Float32Array, vOffset * 2);
    if (sAttr) shade.set(sAttr.array as Float32Array, vOffset);
    else shade.fill(1.0, vOffset, vOffset + pAttr.count);
    if (eAttr) emissive.set(eAttr.array as Float32Array, vOffset);
    else emissive.fill(0.0, vOffset, vOffset + pAttr.count);

    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) indices.push(idx.getX(i) + vOffset);
    } else {
      for (let i = 0; i < pAttr.count; i++) indices.push(i + vOffset);
    }
    vOffset += pAttr.count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('aShade', new THREE.BufferAttribute(shade, 1));
  out.setAttribute('aEmissive', new THREE.BufferAttribute(emissive, 1));
  out.setIndex(indices);
  return out;
}

export const WorldBiomeEditor: React.FC<WorldBiomeEditorProps> = ({
  catalog,
  modCatalog,
  hasGameFolder = true,
  externalSelect,
  onShowToast,
  onRefreshModCatalog,
  onSaveLocalData,
}) => {
  const [subTab, setSubTab] = useState<'biomes' | 'dimensions'>('biomes');
  const [inspectorTab, setInspectorTab] = useState<'basic' | 'advanced'>('basic');
  const [selectedArchId, setSelectedArchId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [genSeed, setGenSeed] = useState<number>(1042);
  const [cutawayCeiling, setCutawayCeiling] = useState<boolean>(true);
  const [stampStructures, setStampStructures] = useState<boolean>(true);
  const [stampedBadge, setStampedBadge] = useState<string[]>([]);
  const [activeSectionId, setActiveSectionId] = useState<string>('overview');

  const mergedBiomes = useMemo(() => {
    const map = new Map<string, BiomeDef>();
    for (const b of BUILTIN_BIOMES) map.set(b.id, b);
    for (const item of modCatalog?.biomes || []) {
      map.set(item.data.id, { ...map.get(item.data.id), ...item.data });
    }
    return Array.from(map.values());
  }, [modCatalog]);

  const mergedDimensions = useMemo(() => {
    const map = new Map<string, DimensionDef>();
    for (const d of BUILTIN_DIMENSIONS) map.set(d.id, d);
    for (const item of modCatalog?.dimensions || []) {
      map.set(item.data.id, { ...map.get(item.data.id), ...item.data });
    }
    return Array.from(map.values());
  }, [modCatalog]);

  const customBiomeFiles = useMemo(
    () => new Set((modCatalog?.biomes || []).map((b) => b.data.id)),
    [modCatalog]
  );
  const customDimFiles = useMemo(
    () => new Set((modCatalog?.dimensions || []).map((d) => d.data.id)),
    [modCatalog]
  );

  const [selectedBiomeId, setSelectedBiomeId] = useState<string>('default');
  const [biomeDraft, setBiomeDraft] = useState<BiomeDef>(() => structuredClone(BUILTIN_BIOMES[0]));

  const [selectedDimId, setSelectedDimId] = useState<string>('main');
  const [dimDraft, setDimDraft] = useState<DimensionDef>(() => structuredClone(BUILTIN_DIMENSIONS[0]));

  useEffect(() => {
    if (!externalSelect) return;
    if (externalSelect.kind === 'biome') {
      setSubTab('biomes');
      setSelectedBiomeId(externalSelect.id);
    } else {
      setSubTab('dimensions');
      setSelectedDimId(externalSelect.id);
    }
  }, [externalSelect]);

  useEffect(() => {
    const found = mergedBiomes.find((b) => b.id === selectedBiomeId) || mergedBiomes[0];
    if (found) setBiomeDraft(structuredClone(found));
  }, [selectedBiomeId, mergedBiomes]);

  useEffect(() => {
    const found = mergedDimensions.find((d) => d.id === selectedDimId) || mergedDimensions[0];
    if (found) setDimDraft(structuredClone(found));
  }, [selectedDimId, mergedDimensions]);

  const activeBiomeObjForSections = useMemo(
    () =>
      subTab === 'dimensions'
        ? mergedBiomes.find((b) => b.id === dimDraft.defaultBiome) || biomeDraft
        : biomeDraft,
    [subTab, mergedBiomes, dimDraft.defaultBiome, biomeDraft]
  );
  const sections: BiomeSectionSpec[] = useMemo(
    () => getBiomeSections(activeBiomeObjForSections),
    [activeBiomeObjForSections]
  );

  useEffect(() => {
    if (!sections.some((s) => s.id === activeSectionId)) {
      setActiveSectionId(sections[0]?.id || 'overview');
    }
  }, [sections, activeSectionId]);

  const activeSection = useMemo(
    () => sections.find((s) => s.id === activeSectionId) || sections[0],
    [sections, activeSectionId]
  );

  const cycleSection = (dir: -1 | 1) => {
    if (sections.length === 0) return;
    const idx = sections.findIndex((s) => s.id === activeSectionId);
    const nextIdx = ((idx < 0 ? 0 : idx) + dir + sections.length) % sections.length;
    setActiveSectionId(sections[nextIdx].id);
  };

  const blocksList = useMemo(
    () => (catalog?.blocks || []).filter((b) => b.id !== 'air'),
    [catalog]
  );
  const blocksById = useMemo(() => {
    const m = new Map<string, GameBlockDef>();
    for (const b of blocksList) m.set(b.id, b);
    return m;
  }, [blocksList]);

  const matchingAmbientSounds = useMemo(() => {
    const prefix = `${biomeDraft.id}_ambient`;
    return (modCatalog?.sounds || []).filter(
      (s) =>
        s.key.startsWith(prefix) ||
        (biomeDraft.ambientFallback && s.key.startsWith(`${biomeDraft.ambientFallback}_ambient`))
    );
  }, [modCatalog, biomeDraft.id, biomeDraft.ambientFallback]);

  const allStructures = useMemo(() => (modCatalog?.structures || []).map((s) => s.data), [modCatalog]);
  const linkedStructures = useMemo(
    () =>
      allStructures.filter(
        (s) => Array.isArray(s.placement?.biomes) && s.placement.biomes.includes(biomeDraft.id)
      ),
    [allStructures, biomeDraft.id]
  );

  const variationKeysInBiome = useMemo(
    () =>
      sections
        .map((s) => s.variationKey)
        .filter((k): k is string => Boolean(k)),
    [sections]
  );

  const isVariationEnabled = useCallback(
    (variationKey: string): boolean => {
      if (!Array.isArray(biomeDraft.enabledVariations) || biomeDraft.enabledVariations.length === 0) {
        return true;
      }
      return biomeDraft.enabledVariations.includes(variationKey);
    },
    [biomeDraft.enabledVariations]
  );

  const toggleVariationEnabled = (variationKey: string) => {
    const base =
      Array.isArray(biomeDraft.enabledVariations) && biomeDraft.enabledVariations.length > 0
        ? biomeDraft.enabledVariations
        : variationKeysInBiome;
    const exists = base.includes(variationKey);
    const next = exists ? base.filter((k) => k !== variationKey) : [...base, variationKey];
    if (next.length === 0) {
      onShowToast('Keep at least one room variation active', true);
      return;
    }
    setBiomeDraft({ ...biomeDraft, enabledVariations: next });
  };

  const previewRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [voxelCount, setVoxelCount] = useState<number>(0);

  const modelCacheRef = useRef<Map<string, BedrockGeometryFile>>(new Map());
  const pendingModelsRef = useRef<Set<string>>(new Set());
  const mergedModelGeomCacheRef = useRef<Map<string, Map<string, THREE.BufferGeometry>>>(new Map());

  const stateRef = useRef({
    biome: biomeDraft,
    dim: dimDraft,
    subTab,
    activeSectionId,
    genSeed,
    cutawayCeiling,
    stampStructures,
    allStructures,
    mergedBiomes,
  });
  stateRef.current = {
    biome: biomeDraft,
    dim: dimDraft,
    subTab,
    activeSectionId,
    genSeed,
    cutawayCeiling,
    stampStructures,
    allStructures,
    mergedBiomes,
  };

  const sceneRef = useRef<{
    rebuild: (forceFit?: boolean) => void;
    fitView: () => void;
    boxTextures: Map<string, THREE.Texture>;
    geoTextures: Map<string, THREE.Texture>;
    lastBoundsMin: [number, number, number];
    lastBoundsMax: [number, number, number];
    lastFrameSig: string;
  }>({
    rebuild: () => {},
    fitView: () => {},
    boxTextures: new Map(),
    geoTextures: new Map(),
    lastBoundsMin: [0, 0, 0],
    lastBoundsMax: [24, 8, 24],
    lastFrameSig: '',
  });

  useEffect(() => {
    const container = previewRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL unavailable');
      return;
    }
    setWebglError(null);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 720, container.clientHeight || 520);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      48,
      (container.clientWidth || 720) / Math.max(1, container.clientHeight || 520),
      0.1,
      260
    );
    camera.position.set(32, 22, 32);

    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.target.set(12, 3, 12);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.maxDistance = 150;
    orbit.update();

    const ambLight = new THREE.AmbientLight(0xffffff, 1.0);
    scene.add(ambLight);
    const dirLight = new THREE.DirectionalLight(0xfff4dd, 0.9);
    dirLight.position.set(20, 32, 22);
    scene.add(dirLight);
    const fillLight = new THREE.DirectionalLight(0x6b90b5, 0.38);
    fillLight.position.set(-18, 14, -20);
    scene.add(fillLight);

    const chamberGroup = new THREE.Group();
    scene.add(chamberGroup);

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const slabBox = new THREE.BoxGeometry(1, 0.5, 1);
    const waterBox = new THREE.BoxGeometry(1, 0.86, 1);
    const doorBox = new THREE.BoxGeometry(1, 1, 0.18);
    doorBox.translate(0, 0.5, -0.41);
    const crossGeom = createCrossedPlantGeometry();
    const pipeCyl = new THREE.CylinderGeometry(0.18, 0.18, 1, 8);
    const fallbackGeoTex = createMissingCheckerTexture();

    let disposed = false;
    let raf = 0;
    const renderFrame = () => {
      if (disposed || raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (disposed) return;
        orbit.update();
        renderer.render(scene, camera);
      });
    };

    const fitCameraToBounds = (bMin: [number, number, number], bMax: [number, number, number]) => {
      const spanX = Math.max(10, bMax[0] - bMin[0] + 1);
      const spanZ = Math.max(10, bMax[2] - bMin[2] + 1);
      const spanY = Math.max(4, bMax[1] - bMin[1] + 1);
      const maxSpan = Math.max(spanX, spanZ);
      const cx = (bMin[0] + bMax[0] + 1) * 0.5;
      const cy = Math.max(1.5, (bMin[1] + Math.min(bMax[1], bMin[1] + spanY * 0.6)) * 0.5);
      const cz = (bMin[2] + bMax[2] + 1) * 0.5;

      orbit.target.set(cx, cy, cz);
      const dist = Math.min(72, maxSpan * 0.84);
      camera.position.set(cx + dist * 0.72, cy + Math.max(10, maxSpan * 0.48), cz + dist * 0.72);
      orbit.update();
      renderFrame();
    };
    sceneRef.current.fitView = () =>
      fitCameraToBounds(sceneRef.current.lastBoundsMin, sceneRef.current.lastBoundsMax);

    const getBoxTexture = (texFile: string | null, folder: 'blocks' | 'entities' = 'blocks'): THREE.Texture | null => {
      if (!texFile) return null;
      const cacheKey = `${folder}/${texFile}`;
      if (sceneRef.current.boxTextures.has(cacheKey)) return sceneRef.current.boxTextures.get(cacheKey)!;
      const tex = new THREE.Texture();
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.colorSpace = THREE.SRGBColorSpace;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        tex.image = img;
        tex.needsUpdate = true;
        renderFrame();
      };
      img.src = `/assets/textures/${folder}/${texFile}`;
      sceneRef.current.boxTextures.set(cacheKey, tex);
      return tex;
    };

    const getGeoTexture = (url: string): THREE.Texture | null => {
      if (!url) return null;
      if (sceneRef.current.geoTextures.has(url)) return sceneRef.current.geoTextures.get(url)!;
      const tex = new THREE.Texture();
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.flipY = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        tex.image = img;
        tex.needsUpdate = true;
        renderFrame();
      };
      img.src = url;
      sceneRef.current.geoTextures.set(url, tex);
      return tex;
    };

    const getMergedModelBuckets = (
      blockId: string,
      bDef: GameBlockDef | undefined,
      modelFile: BedrockGeometryFile,
      meta: number
    ): Map<string, THREE.BufferGeometry> => {
      const stateKey = `${blockId}|${bDef?.model || ''}|${meta & 15}`;
      const cached = mergedModelGeomCacheRef.current.get(stateKey);
      if (cached) return cached;

      const body = getBedrockGeoBody(modelFile);
      const out = new Map<string, THREE.BufferGeometry>();
      if (!body || !Array.isArray(body.bones) || body.bones.length === 0) {
        mergedModelGeomCacheRef.current.set(stateKey, out);
        return out;
      }

      const [texW, texH] = getTextureSize(modelFile);
      let modelMaxZ = -Infinity;
      for (const bone of body.bones) {
        for (const cube of bone.cubes || []) {
          const inf = cube.inflate || 0;
          const oz = (cube.origin?.[2] || 0) - inf;
          const sz = (cube.size?.[2] || 1) + inf * 2;
          if (oz + sz > modelMaxZ) modelMaxZ = oz + sz;
        }
      }

      const renderMode = bDef?.entityRender ? 'block_entity' : 'block_model';
      const facing = meta & 3;
      const blockSim: SimSettings = {
        renderMode,
        ambientPreset: 'studio',
        ambientBrightness: 1,
        lightsOut: false,
        retroPosterize: false,
        flashlightOn: false,
        facing: 0,
        isOpen: (meta & 4) !== 0,
        isTopPart: (meta & 8) !== 0,
        isPoweredOn: true,
        hasBlade: true,
        variantIndex: facing,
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

      const boneByName = new Map(body.bones.map((bn) => [bn.name, bn]));
      const worldMats = new Map<string, THREE.Matrix4>();
      const getBoneWorldMatrix = (name: string): THREE.Matrix4 => {
        const hit = worldMats.get(name);
        if (hit) return hit;
        const bn = boneByName.get(name);
        if (!bn) {
          const idMat = new THREE.Matrix4();
          worldMats.set(name, idMat);
          return idMat;
        }
        const piv = bn.pivot || [0, 0, 0];
        const px = (Number(piv[0]) || 0) / 16;
        const py = (Number(piv[1]) || 0) / 16;
        const pz = (Number(piv[2]) || 0) / 16;
        const rot = bn.rotation || [0, 0, 0];
        const euler = new THREE.Euler(
          (Number(rot[0]) || 0) * DEG_TO_RAD,
          (Number(rot[1]) || 0) * DEG_TO_RAD,
          (Number(rot[2]) || 0) * DEG_TO_RAD,
          'ZYX'
        );
        const tPos = new THREE.Matrix4().makeTranslation(px, py, pz);
        const rMat = new THREE.Matrix4().makeRotationFromEuler(euler);
        const tNeg = new THREE.Matrix4().makeTranslation(-px, -py, -pz);
        const localMat = new THREE.Matrix4().multiplyMatrices(tPos, rMat).multiply(tNeg);

        const worldMat = bn.parent && boneByName.has(bn.parent)
          ? new THREE.Matrix4().multiplyMatrices(getBoneWorldMatrix(bn.parent), localMat)
          : localMat;
        worldMats.set(name, worldMat);
        return worldMat;
      };

      const grouped = new Map<string, THREE.BufferGeometry[]>();
      for (const bone of body.bones) {
        const bMat = getBoneWorldMatrix(bone.name);
        for (const cube of bone.cubes || []) {
          const buckets = buildCubeGeometryBuckets(
            cube,
            bone,
            texW,
            texH,
            renderMode,
            bDef || null,
            blockSim,
            modelMaxZ
          );
          for (const [texKey, geom] of buckets.entries()) {
            geom.applyMatrix4(bMat);
            let list = grouped.get(texKey);
            if (!list) {
              list = [];
              grouped.set(texKey, list);
            }
            list.push(geom);
          }
        }
      }

      for (const [texKey, list] of grouped.entries()) {
        out.set(texKey, mergeModelBucketGeometries(list));
      }
      mergedModelGeomCacheRef.current.set(stateKey, out);
      return out;
    };

    const ensureModelLoaded = (modelFile: string) => {
      if (!hasGameFolder || !modelFile) return;
      if (modelCacheRef.current.has(modelFile) || pendingModelsRef.current.has(modelFile)) return;
      pendingModelsRef.current.add(modelFile);
      fetch(`/api/model?file=${encodeURIComponent(modelFile)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((raw) => {
          pendingModelsRef.current.delete(modelFile);
          if (raw && !disposed) {
            const geoPayload = (raw as { data?: BedrockGeometryFile }).data || raw;
            modelCacheRef.current.set(modelFile, ensureEditableGeo(geoPayload));
            sceneRef.current.rebuild(false);
          }
        })
        .catch(() => {
          pendingModelsRef.current.delete(modelFile);
        });
    };

    const makeBoxMaterialForBlock = (
      blockId: string,
      forceEmissive: boolean
    ): THREE.Material | THREE.Material[] => {
      const def = blocksById.get(blockId);
      const colorVal = resolveBlockColorHex(def, blockId);
      const isEmissive = forceEmissive || Boolean(def?.emissive);
      const isWater = def?.shape === 'fluid' || blockId === 'water';

      if (def?.entityRender) {
        const tex = getBoxTexture(def.entityTexture || `${def.id}.png`, 'entities');
        return new THREE.MeshLambertMaterial({
          map: tex || undefined,
          color: tex ? 0xffffff : colorVal,
        });
      }

      if (isWater) {
        const tex = getBoxTexture(getBlockFaceTex(def, 'top'), 'blocks');
        return new THREE.MeshLambertMaterial({
          map: tex || undefined,
          color: tex ? 0x7be8ff : 0x22d3ee,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        });
      }

      if (def?.shape === 'cross') {
        const tf = resolveBlockPrimaryTexture(def);
        const tex = getBoxTexture(tf, 'blocks');
        return new THREE.MeshLambertMaterial({
          map: tex || undefined,
          color: tex ? 0xffffff : colorVal,
          transparent: true,
          alphaTest: 0.35,
          side: THREE.DoubleSide,
        });
      }

      const dirs: Array<'east' | 'west' | 'top' | 'bottom' | 'front' | 'back'> = [
        'east',
        'west',
        'top',
        'bottom',
        'front',
        'back',
      ];
      return dirs.map((dir) => {
        const tf = getBlockFaceTex(def, dir);
        const tex = getBoxTexture(tf, 'blocks');
        if (isEmissive) {
          return new THREE.MeshBasicMaterial({
            map: tex || undefined,
            color: tex ? 0xffffff : colorVal,
          });
        }
        const isCutout = blockId === 'glass' || def?.opaque === false;
        return new THREE.MeshLambertMaterial({
          map: tex || undefined,
          color: tex ? 0xffffff : colorVal,
          transparent: isCutout,
          alphaTest: isCutout ? 0.25 : 0,
        });
      });
    };

    const rebuild = (forceFit = false) => {
      const {
        biome: b,
        dim: d,
        subTab: curTab,
        activeSectionId: curSection,
        genSeed: curSeed,
        cutawayCeiling: cutaway,
        stampStructures: stamp,
        allStructures: structs,
        mergedBiomes: biomes,
      } = stateRef.current;
      const isDim = curTab === 'dimensions';

      const targetBiome = isDim ? biomes.find((x) => x.id === d.defaultBiome) || b : b;
      const fogCol = isDim ? d.fogColor : targetBiome.fogColor;
      const ambCol = isDim ? d.ambientColor : targetBiome.ambientColor;
      const bgColor = new THREE.Color(fogCol[0] ?? 0.02, fogCol[1] ?? 0.02, fogCol[2] ?? 0.03);
      scene.background = bgColor;
      scene.fog = new THREE.FogExp2(bgColor.getHex(), targetBiome.outdoor ? 0.011 : 0.018);

      const ambR = Math.max(0.32, (ambCol[0] ?? 0.2) * 2.5);
      const ambG = Math.max(0.32, (ambCol[1] ?? 0.2) * 2.5);
      const ambB = Math.max(0.32, (ambCol[2] ?? 0.2) * 2.5);
      ambLight.color.setRGB(ambR, ambG, ambB);

      while (chamberGroup.children.length > 0) {
        const ch = chamberGroup.children[0];
        chamberGroup.remove(ch);
        if (ch instanceof THREE.Mesh) {
          if (Array.isArray(ch.material)) ch.material.forEach((m) => m.dispose());
          else ch.material.dispose();
        }
      }

      const layout = generateBiomeSectionVoxels(
        targetBiome,
        curSection,
        curSeed,
        !cutaway,
        stamp,
        structs,
        blocksById
      );
      setStampedBadge(layout.stampedNames);
      setVoxelCount(layout.voxels.length);

      sceneRef.current.lastBoundsMin = layout.boundsMin;
      sceneRef.current.lastBoundsMax = layout.boundsMax;

      const frameSig = `${isDim ? `dim:${d.id}` : `biome:${b.id}`}|${curSection}`;
      if (forceFit || sceneRef.current.lastFrameSig !== frameSig) {
        sceneRef.current.lastFrameSig = frameSig;
        fitCameraToBounds(layout.boundsMin, layout.boundsMax);
      }

      // Queue any unloaded .geo.json models referenced in this layout
      for (const v of layout.voxels) {
        const def = blocksById.get(v.blockId);
        if (def?.model && def.shape !== 'pipe') {
          ensureModelLoaded(def.model);
        }
      }

      // Group voxels by render strategy for instanced 60fps rendering
      const modelBuckets = new Map<string, PlacedSimVoxel[]>();
      const boxBuckets = new Map<string, PlacedSimVoxel[]>();

      for (const v of layout.voxels) {
        const def = blocksById.get(v.blockId);
        const loadedModel =
          def?.model && def.shape !== 'pipe' ? modelCacheRef.current.get(def.model) : null;
        if (loadedModel) {
          const body = getBedrockGeoBody(loadedModel);
          if (body && Array.isArray(body.bones) && body.bones.length > 0) {
            const key = `${v.blockId}|${v.meta & 15}`;
            let list = modelBuckets.get(key);
            if (!list) {
              list = [];
              modelBuckets.set(key, list);
            }
            list.push(v);
            continue;
          }
        }
        const key = `${v.blockId}|${v.forceEmissive ? 1 : 0}`;
        let list = boxBuckets.get(key);
        if (!list) {
          list = [];
          boxBuckets.set(key, list);
        }
        list.push(v);
      }

      const dummy = new THREE.Object3D();

      // 1. Render custom .geo.json block/entity-render models via instanced merged geometries
      const modelShaderAmbR = Math.max(0.55, Math.min(1.05, 0.45 + (ambCol[0] ?? 0.2) * 1.6));
      const modelShaderAmbG = Math.max(0.55, Math.min(1.05, 0.45 + (ambCol[1] ?? 0.2) * 1.6));
      const modelShaderAmbB = Math.max(0.55, Math.min(1.05, 0.45 + (ambCol[2] ?? 0.2) * 1.6));

      for (const [mKey, list] of modelBuckets.entries()) {
        const [blockId, metaStr] = mKey.split('|');
        const stateMeta = Number(metaStr) || 0;
        const def = blocksById.get(blockId);
        const loadedModel = def?.model ? modelCacheRef.current.get(def.model) : null;
        if (!loadedModel) continue;

        const geomMap = getMergedModelBuckets(blockId, def, loadedModel, stateMeta);
        if (geomMap.size === 0) continue;

        const primaryUrl = def?.entityRender
          ? `/assets/textures/entities/${def.entityTexture || `${def.id}.png`}`
          : `/assets/textures/blocks/${resolveBlockPrimaryTexture(def) || `${def?.id}.png`}`;

        for (const [texKey, mergedGeom] of geomMap.entries()) {
          const url = texKey === '__primary__' ? primaryUrl : `/assets/textures/blocks/${texKey}`;
          const tex = getGeoTexture(url || '');
          const mat = createInGameMaterial(tex || fallbackGeoTex);
          mat.uniforms.uHasTex.value = 1.0;
          mat.uniforms.uAmbientColor.value.set(modelShaderAmbR, modelShaderAmbG, modelShaderAmbB);
          mat.uniforms.uWorldLightColor.value.set(0.42, 0.42, 0.44);
          if (def?.opaque === false) mat.transparent = true;

          const inst = new THREE.InstancedMesh(mergedGeom, mat, list.length);
          for (let i = 0; i < list.length; i++) {
            const item = list[i];
            dummy.position.set(item.x + 0.5, item.y, item.z + 0.5);
            dummy.rotation.set(0, -(item.meta & 3) * Math.PI * 0.5, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            inst.setMatrixAt(i, dummy.matrix);
          }
          inst.instanceMatrix.needsUpdate = true;
          chamberGroup.add(inst);
        }
      }

      // 2. Render procedural shapes (cross foliage, doors, pipes, slabs, fluids, unit cubes)
      for (const [key, list] of boxBuckets.entries()) {
        const [blockId, emStr] = key.split('|');
        const def = blocksById.get(blockId);
        const shape = def?.shape || 'cube';
        const geom =
          shape === 'pipe'
            ? pipeCyl
            : shape === 'cross'
              ? crossGeom
              : shape === 'door'
                ? doorBox
                : shape === 'fluid' || blockId === 'water'
                  ? waterBox
                  : shape === 'slab'
                    ? slabBox
                    : unitBox;

        const mat = makeBoxMaterialForBlock(blockId, emStr === '1');
        const inst = new THREE.InstancedMesh(geom, mat, list.length);

        for (let i = 0; i < list.length; i++) {
          const item = list[i];
          if (shape === 'door') {
            dummy.position.set(item.x + 0.5, item.y, item.z + 0.5);
            const dir = (item.meta & 3) + ((item.meta & 4) ? 1 : 0);
            dummy.rotation.set(0, -dir * Math.PI * 0.5, 0);
          } else if (shape === 'cross') {
            dummy.position.set(item.x + 0.5, item.y, item.z + 0.5);
            dummy.rotation.set(0, 0, 0);
          } else {
            dummy.position.set(
              item.x + 0.5,
              item.y + (shape === 'slab' ? 0.25 : shape === 'fluid' || blockId === 'water' ? 0.43 : 0.5),
              item.z + 0.5
            );
            dummy.rotation.set(0, 0, 0);
            if (shape === 'pipe') {
              if ((item.meta & 3) === 1) dummy.rotation.z = Math.PI * 0.5;
              else if ((item.meta & 3) === 2) dummy.rotation.x = Math.PI * 0.5;
            } else if (def?.directional || item.meta) {
              dummy.rotation.y = -(item.meta & 3) * Math.PI * 0.5;
            }
          }
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
        }
        inst.instanceMatrix.needsUpdate = true;
        chamberGroup.add(inst);
      }

      renderFrame();
    };
    sceneRef.current.rebuild = rebuild;

    orbit.addEventListener('change', renderFrame);
    const resizeObs = new ResizeObserver(() => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderFrame();
    });
    resizeObs.observe(container);

    const onContextLost = (e: Event) => e.preventDefault();
    const onContextRestored = () => rebuild(false);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    rebuild(true);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      resizeObs.disconnect();
      orbit.removeEventListener('change', renderFrame);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      while (chamberGroup.children.length > 0) {
        const ch = chamberGroup.children[0];
        chamberGroup.remove(ch);
        if (ch instanceof THREE.Mesh) {
          if (Array.isArray(ch.material)) ch.material.forEach((m) => m.dispose());
          else ch.material.dispose();
        }
      }
      for (const mMap of mergedModelGeomCacheRef.current.values()) {
        for (const g of mMap.values()) g.dispose();
      }
      mergedModelGeomCacheRef.current.clear();
      unitBox.dispose();
      slabBox.dispose();
      waterBox.dispose();
      doorBox.dispose();
      crossGeom.dispose();
      pipeCyl.dispose();
      fallbackGeoTex.dispose();
      for (const t of sceneRef.current.boxTextures.values()) t.dispose();
      sceneRef.current.boxTextures.clear();
      for (const t of sceneRef.current.geoTextures.values()) t.dispose();
      sceneRef.current.geoTextures.clear();
      orbit.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, [blocksById, hasGameFolder]);

  useEffect(() => {
    sceneRef.current.rebuild(false);
  }, [
    biomeDraft,
    dimDraft,
    subTab,
    activeSectionId,
    genSeed,
    cutawayCeiling,
    stampStructures,
    allStructures,
    mergedBiomes,
    blocksById,
  ]);

  const handleExportCurrent = () => {
    if (subTab === 'biomes') {
      const cleanId = biomeDraft.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom_biome';
      downloadJsonFile(`${cleanId}.json`, { ...biomeDraft, id: cleanId });
      onShowToast(`Exported ${cleanId}.json`);
    } else {
      const cleanId = dimDraft.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom_dimension';
      downloadJsonFile(`${cleanId}.json`, { ...dimDraft, id: cleanId });
      onShowToast(`Exported ${cleanId}.json`);
    }
  };

  const handleSaveBiome = async () => {
    const cleanId = biomeDraft.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return;
    const payload = { ...biomeDraft, id: cleanId };
    if (!hasGameFolder) {
      downloadJsonFile(`${cleanId}.json`, payload);
      onSaveLocalData?.('biome', payload);
      setSelectedBiomeId(cleanId);
      onShowToast(`Exported ${cleanId}.json`);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/save-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'biome',
          file: `${cleanId}.json`,
          data: payload,
        }),
      });
      if (!res.ok) throw new Error('Failed to save biome');
      await onRefreshModCatalog();
      setSelectedBiomeId(cleanId);
      onShowToast(`Saved data/biomes/${cleanId}.json`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDim = async () => {
    const cleanId = dimDraft.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return;
    const payload = { ...dimDraft, id: cleanId };
    if (!hasGameFolder) {
      downloadJsonFile(`${cleanId}.json`, payload);
      onSaveLocalData?.('dimension', payload);
      setSelectedDimId(cleanId);
      onShowToast(`Exported ${cleanId}.json`);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/save-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'dimension',
          file: `${cleanId}.json`,
          data: payload,
        }),
      });
      if (!res.ok) throw new Error('Failed to save dimension');
      await onRefreshModCatalog();
      setSelectedDimId(cleanId);
      onShowToast(`Saved data/dimensions/${cleanId}.json`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCurrent = async () => {
    const cat = subTab === 'biomes' ? 'biome' : 'dimension';
    const id = subTab === 'biomes' ? biomeDraft.id : dimDraft.id;
    try {
      const res = await fetch('/api/delete-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: cat, file: `${id}.json` }),
      });
      if (!res.ok) throw new Error('Delete failed');
      await onRefreshModCatalog();
      onShowToast(`Removed custom override ${id}.json`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Delete failed', true);
    }
  };

  const playSoundUrl = (file: string) => {
    const audio = new Audio(`/assets/sounds/${file.split('/').map(encodeURIComponent).join('/')}`);
    audio.volume = 0.65;
    audio.play().catch(() => {});
  };

  const activeDimLabel = activeSection?.sizeLabel || '24×24';

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[#0d0f13]">
      {/* Left Rail: Biomes / Dimensions List */}
      <aside className="w-68 bg-[#14171e] border-r border-white/10 flex flex-col shrink-0 overflow-hidden">
        <div className="p-2.5 border-b border-white/10 grid grid-cols-2 gap-1 bg-[#12151c]">
          <button
            type="button"
            onClick={() => setSubTab('biomes')}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-medium transition-colors ${
              subTab === 'biomes' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Biomes ({mergedBiomes.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('dimensions')}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-medium transition-colors ${
              subTab === 'dimensions' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            Dimensions ({mergedDimensions.length})
          </button>
        </div>

        <div className="p-2.5 border-b border-white/10 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {subTab === 'biomes' ? 'Sector Registry' : 'Dimension Registry'}
          </span>
          <button
            type="button"
            onClick={() => {
              if (subTab === 'biomes') {
                const newBiome: BiomeDef = {
                  ...structuredClone(BUILTIN_BIOMES[0]),
                  id: `custom_biome_${mergedBiomes.length + 1}`,
                  name: 'Custom Sector',
                  builtin: false,
                  enabled: true,
                  spawnThreshold: 0.25,
                  corridorWidth: 4,
                  roomChance: 0.35,
                  pillarDensity: 0.4,
                  voidChance: 0.25,
                  lightSpacing: 6,
                  propDensity: 0.65,
                  waterLevel: 1,
                };
                setBiomeDraft(newBiome);
                setSelectedBiomeId('');
              } else {
                const newDim: DimensionDef = {
                  ...structuredClone(BUILTIN_DIMENSIONS[0]),
                  id: `custom_dim_${mergedDimensions.length + 1}`,
                  name: 'CUSTOM DIMENSION',
                  builtin: false,
                  halfExtent: 256,
                };
                setDimDraft(newDim);
                setSelectedDimId('');
              }
            }}
            className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 text-[11px]"
          >
            <Plus className="w-3 h-3" />
            New
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {subTab === 'biomes'
            ? mergedBiomes.map((b) => {
                const active = biomeDraft.id === b.id;
                const isModded = customBiomeFiles.has(b.id);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setSelectedBiomeId(b.id)}
                    className={`w-full text-left px-2.5 py-2 rounded border transition-colors ${
                      active
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                        : 'bg-[#0d0f13]/60 border-white/5 hover:border-white/15 text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium truncate">{b.name}</span>
                      {isModded && (
                        <span className="text-[10px] font-mono text-cyan-300 shrink-0">MOD</span>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 mt-0.5">
                      <span>{b.id}</span>
                      <span>{b.dimension}</span>
                    </div>
                  </button>
                );
              })
            : mergedDimensions.map((d) => {
                const active = dimDraft.id === d.id;
                const isModded = customDimFiles.has(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedDimId(d.id)}
                    className={`w-full text-left px-2.5 py-2 rounded border transition-colors ${
                      active
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                        : 'bg-[#0d0f13]/60 border-white/5 hover:border-white/15 text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium truncate">{d.name}</span>
                      {isModded && (
                        <span className="text-[10px] font-mono text-cyan-300 shrink-0">MOD</span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                      {d.id} · {d.halfExtent ? `±${d.halfExtent}` : 'Infinite'}
                    </div>
                  </button>
                );
              })}
        </div>
      </aside>

      {/* Center Live 3D Layout & Variation Preview */}
      <main className="flex-1 flex flex-col relative min-w-0">
        {/* Top Toolbar */}
        <div className="h-10 px-3 bg-[#12151c] border-b border-white/10 flex items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[11px] font-semibold text-amber-300 truncate">
              {activeSection?.label || 'Sector Overview'}
            </span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 shrink-0">
              {activeDimLabel}
            </span>
            <span className="text-[10px] font-mono text-slate-500 shrink-0">
              Seed #{genSeed} · {voxelCount} blk
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => sceneRef.current.fitView()}
              title="Re-center camera onto active room"
              className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              <Maximize2 className="w-3.5 h-3.5 text-cyan-300" />
              Fit
            </button>
            <button
              type="button"
              onClick={() => setGenSeed((s) => ((s * 73 + 19) % 9000) + 1000)}
              className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              <Dices className="w-3.5 h-3.5 text-amber-400" />
              Seed
            </button>
            <button
              type="button"
              onClick={() => setCutawayCeiling((v) => !v)}
              className={`flex items-center gap-1 px-2 py-1 rounded transition-colors ${
                cutawayCeiling
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-transparent'
              }`}
            >
              {cutawayCeiling ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              Cutaway
            </button>
            <button
              type="button"
              onClick={() => setStampStructures((v) => !v)}
              className={`flex items-center gap-1 px-2 py-1 rounded transition-colors ${
                stampStructures
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-transparent'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              Structures
            </button>
          </div>
        </div>

        {/* Section / Variation Click-Through Bar */}
        <div className="h-9 px-2 bg-[#101319] border-b border-white/10 flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => cycleSection(-1)}
            disabled={sections.length <= 1}
            title="Previous room / variation"
            className="p-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 shrink-0"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          <div className="flex-1 flex items-center gap-1 overflow-x-auto no-scrollbar">
            {sections.map((sec) => {
              const selected = sec.id === activeSection?.id;
              const disabledInPool = sec.variationKey ? !isVariationEnabled(sec.variationKey) : false;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveSectionId(sec.id)}
                  className={`px-2.5 py-1 rounded text-[11px] whitespace-nowrap transition-colors border ${
                    selected
                      ? 'bg-amber-500 text-slate-950 border-amber-400 font-semibold'
                      : disabledInPool
                        ? 'bg-slate-900/60 text-slate-500 border-white/5 line-through'
                        : 'bg-[#171b24] text-slate-300 border-white/10 hover:border-white/25'
                  }`}
                >
                  {sec.label}
                </button>
              );
            })}
          </div>

          {activeSection?.variationKey && subTab === 'biomes' && (
            <button
              type="button"
              onClick={() => toggleVariationEnabled(activeSection.variationKey!)}
              title="Toggle whether this variation can spawn in world generation"
              className={`px-2 py-0.5 rounded text-[10px] font-mono border shrink-0 transition-colors ${
                isVariationEnabled(activeSection.variationKey)
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                  : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
              }`}
            >
              {isVariationEnabled(activeSection.variationKey) ? 'IN POOL' : 'DISABLED'}
            </button>
          )}

          <button
            type="button"
            onClick={() => cycleSection(1)}
            disabled={sections.length <= 1}
            title="Next room / variation"
            className="p-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 shrink-0"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 3D Canvas */}
        <div ref={previewRef} className="flex-1 relative min-h-0">
          {webglError && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0d0f13] text-xs text-amber-300">
              {webglError}
            </div>
          )}
        </div>

        {/* Bottom Info Overlay */}
        <div className="absolute bottom-3 left-3 right-3 bg-[#12151c]/90 border border-white/10 rounded px-3 py-1.5 text-[11px] text-slate-300 pointer-events-none flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-slate-200 truncate">{activeSection?.description}</span>
            {stampedBadge.length > 0 && (
              <span className="text-amber-300 font-mono truncate shrink-0">
                · Stamped: {stampedBadge.join(', ')}
              </span>
            )}
          </div>
          <span className="text-slate-500 shrink-0">Drag Orbit · Right-Drag Pan · Scroll Zoom</span>
        </div>
      </main>

      {/* Right Inspector */}
      <aside className="w-80 bg-[#14171e] border-l border-white/10 flex flex-col shrink-0 overflow-y-auto p-3 space-y-4 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {subTab === 'biomes' ? 'Biome Config' : 'Dimension Config'}
          </span>
          <div className="flex items-center gap-1.5">
            {((subTab === 'biomes' && customBiomeFiles.has(biomeDraft.id)) ||
              (subTab === 'dimensions' && customDimFiles.has(dimDraft.id))) &&
              hasGameFolder && (
                <button
                  type="button"
                  onClick={handleDeleteCurrent}
                  title="Delete Custom Override"
                  className="p-1.5 rounded bg-slate-800 hover:bg-rose-900/60 text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            {hasGameFolder && (
              <button
                type="button"
                onClick={handleExportCurrent}
                title="Download JSON"
                className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={subTab === 'biomes' ? handleSaveBiome : handleSaveDim}
              className="flex items-center gap-1.5 px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs"
            >
              {hasGameFolder ? <Save className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
              {saving ? 'Saving...' : hasGameFolder ? 'Save JSON' : 'Export JSON'}
            </button>
          </div>
        </div>

        {subTab === 'biomes' && (
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded bg-[#0d0f13] border border-white/10 shrink-0">
            <button
              type="button"
              onClick={() => setInspectorTab('basic')}
              className={`py-1 rounded text-[11px] font-medium transition-colors ${
                inspectorTab === 'basic'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Basic Config
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab('advanced')}
              className={`py-1 rounded text-[11px] font-medium transition-colors ${
                inspectorTab === 'advanced'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-cyan-300 hover:text-cyan-200'
              }`}
            >
              Advanced Rules
              {biomeDraft.architectures?.length ? ` (${biomeDraft.architectures.length})` : ''}
            </button>
          </div>
        )}

        {subTab === 'biomes' && inspectorTab === 'advanced' ? (
          (() => {
            const archList = biomeDraft.architectures || [];
            const decList = biomeDraft.decorators || [];
            const activeArch =
              archList.find((a) => a.id === selectedArchId) ||
              (activeSection?.archId ? archList.find((a) => a.id === activeSection.archId) : undefined) ||
              archList[0] ||
              null;

            const updateArch = (id: string, patch: Partial<BiomeArchitectureRule>) => {
              setBiomeDraft((prev) => ({
                ...prev,
                architectures: (prev.architectures || []).map((a) =>
                  a.id === id ? { ...a, ...patch } : a
                ),
              }));
            };

            const ARCHETYPE_OPTIONS: BiomeArchetype[] = [
              'corridor_maze',
              'open_hall',
              'colonnade',
              'partitioned',
              'pitfall_grid',
              'void_chasm',
              'vaulted_atrium',
              'pool_basin',
              'hypostyle_flood',
              'mezzanine_loft',
              'banquet_hall',
              'substation_bay',
              'woodland_clearing',
              'suburb_lot',
              'citadel_keep',
            ];

            return (
              <div className="space-y-3">
                {/* Architecture Rules Stack */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                      Architecture Stack ({archList.length})
                    </span>
                    <div className="flex items-center gap-1">
                      {archList.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setBiomeDraft({ ...biomeDraft, architectures: undefined });
                            setActiveSectionId('overview');
                          }}
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-rose-900/60 text-[10px] text-slate-300"
                          title="Clear custom rules and use default biome layout"
                        >
                          Reset
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (archList.length === 0) {
                            const seeded = getDefaultArchitecturesForBiome(biomeDraft);
                            setBiomeDraft({ ...biomeDraft, architectures: seeded });
                            if (seeded[0]) {
                              setSelectedArchId(seeded[0].id);
                              setActiveSectionId(`arch:${seeded[0].id}`);
                            }
                          } else {
                            const newRule: BiomeArchitectureRule = {
                              id: `rule_${Date.now() % 10000}`,
                              label: `Room Rule ${archList.length + 1}`,
                              archetype: 'open_hall',
                              enabled: true,
                              weight: 0.25,
                              cellSize: 20,
                              ceilingHeight: biomeDraft.ceilingHeight,
                              pillarDensity: 0.35,
                              waterDepth: 0,
                              voidChance: 0,
                            };
                            setBiomeDraft({ ...biomeDraft, architectures: [...archList, newRule] });
                            setSelectedArchId(newRule.id);
                            setActiveSectionId(`arch:${newRule.id}`);
                          }
                        }}
                        className="flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-500/30 text-[10px]"
                      >
                        <Plus className="w-3 h-3" />
                        {archList.length === 0 ? 'Initialize Rules' : 'Add Room'}
                      </button>
                    </div>
                  </div>

                  {archList.length === 0 ? (
                    <div className="p-2.5 rounded bg-[#0d0f13] border border-white/10 text-[11px] text-slate-400 space-y-1.5">
                      <p>
                        Using built-in procedural generator. Click{' '}
                        <strong className="text-cyan-300">Initialize Rules</strong> to unlock full multi-room
                        architecture rules, custom block overrides, decorators & strata.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1 max-h-40 overflow-y-auto">
                      {archList.map((rule) => {
                        const isSel = activeArch?.id === rule.id;
                        return (
                          <div
                            key={rule.id}
                            onClick={() => {
                              setSelectedArchId(rule.id);
                              setActiveSectionId(`arch:${rule.id}`);
                            }}
                            className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded border cursor-pointer ${
                              isSel
                                ? 'bg-cyan-500/15 border-cyan-400/50 text-cyan-100'
                                : 'bg-[#0d0f13] border-white/5 text-slate-300 hover:border-white/15'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={rule.enabled}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => updateArch(rule.id, { enabled: e.target.checked })}
                                className="accent-cyan-400 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="text-[11px] font-medium truncate">{rule.label}</div>
                                <div className="text-[9px] font-mono text-slate-500 truncate">
                                  {rule.archetype} · w={rule.weight} · {rule.cellSize}×{rule.cellSize}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setBiomeDraft({
                                  ...biomeDraft,
                                  architectures: archList.filter((a) => a.id !== rule.id),
                                });
                              }}
                              className="text-slate-500 hover:text-rose-400 shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {activeArch && (
                    <div className="p-2.5 rounded bg-[#0d0f13] border border-cyan-500/25 space-y-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                        Editing: {activeArch.label}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Room Label</span>
                          <input
                            value={activeArch.label}
                            onChange={(e) => updateArch(activeArch.id, { label: e.target.value })}
                            className="w-full px-2 py-1 rounded bg-[#14171e] border border-white/10 text-[11px]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Archetype</span>
                          <select
                            value={activeArch.archetype}
                            onChange={(e) =>
                              updateArch(activeArch.id, { archetype: e.target.value as BiomeArchetype })
                            }
                            className="w-full px-1.5 py-1 rounded bg-[#14171e] border border-white/10 font-mono text-[11px]"
                          >
                            {ARCHETYPE_OPTIONS.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Spawn Weight</span>
                          <input
                            type="number"
                            step={0.05}
                            min={0.05}
                            max={10}
                            value={activeArch.weight}
                            onChange={(e) =>
                              updateArch(activeArch.id, { weight: Math.max(0.05, Number(e.target.value) || 0.25) })
                            }
                            className="w-full px-2 py-1 rounded bg-[#14171e] border border-white/10 font-mono text-[11px]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Cell Size</span>
                          <input
                            type="number"
                            min={6}
                            max={32}
                            value={activeArch.cellSize}
                            onChange={(e) =>
                              updateArch(activeArch.id, { cellSize: Math.max(6, Number(e.target.value) || 16) })
                            }
                            className="w-full px-2 py-1 rounded bg-[#14171e] border border-white/10 font-mono text-[11px]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Room Height</span>
                          <input
                            type="number"
                            min={4}
                            max={20}
                            value={activeArch.ceilingHeight ?? biomeDraft.ceilingHeight}
                            onChange={(e) =>
                              updateArch(activeArch.id, { ceilingHeight: Number(e.target.value) || 6 })
                            }
                            className="w-full px-2 py-1 rounded bg-[#14171e] border border-white/10 font-mono text-[11px]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Water Depth</span>
                          <input
                            type="number"
                            min={0}
                            max={4}
                            value={activeArch.waterDepth ?? 0}
                            onChange={(e) =>
                              updateArch(activeArch.id, { waterDepth: Number(e.target.value) || 0 })
                            }
                            className="w-full px-2 py-1 rounded bg-[#14171e] border border-white/10 font-mono text-[11px]"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Wall Override</span>
                          <select
                            value={activeArch.wallBlock || ''}
                            onChange={(e) =>
                              updateArch(activeArch.id, { wallBlock: e.target.value || undefined })
                            }
                            className="w-full px-1.5 py-1 rounded bg-[#14171e] border border-white/10 font-mono text-[10px]"
                          >
                            <option value="">(Biome Default)</option>
                            {blocksList.map((blk) => (
                              <option key={blk.id} value={blk.id}>
                                {blk.id}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Floor Override</span>
                          <select
                            value={activeArch.floorBlock || ''}
                            onChange={(e) =>
                              updateArch(activeArch.id, { floorBlock: e.target.value || undefined })
                            }
                            className="w-full px-1.5 py-1 rounded bg-[#14171e] border border-white/10 font-mono text-[10px]"
                          >
                            <option value="">(Biome Default)</option>
                            {blocksList.map((blk) => (
                              <option key={blk.id} value={blk.id}>
                                {blk.id}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="flex items-center gap-3 pt-0.5 text-[11px]">
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(activeArch.hasBridge)}
                            onChange={(e) => updateArch(activeArch.id, { hasBridge: e.target.checked })}
                            className="accent-cyan-400"
                          />
                          Span Bridge
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(activeArch.hasMezzanine)}
                            onChange={(e) => updateArch(activeArch.id, { hasMezzanine: e.target.checked })}
                            className="accent-cyan-400"
                          />
                          Loft Mezzanine
                        </label>
                      </div>
                      <label className="block space-y-0.5">
                        <span className="text-[10px] text-slate-400">Room Structure Pool (comma IDs)</span>
                        <input
                          value={(activeArch.structurePool || []).join(', ')}
                          onChange={(e) =>
                            updateArch(activeArch.id, {
                              structurePool: e.target.value
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }
                          placeholder="e.g. tall_bookcase, desk_set"
                          className="w-full px-2 py-1 rounded bg-[#14171e] border border-white/10 font-mono text-[11px]"
                        />
                      </label>
                    </div>
                  )}
                </div>

                {/* Decorators & Props Rules */}
                <div className="border-t border-white/10 pt-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                      Decorators ({decList.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const nextDec: BiomeDecoratorRule = {
                          id: `dec_${Date.now() % 10000}`,
                          kind: 'block',
                          targetId: blocksList[0]?.id || 'chest',
                          chance: 0.35,
                          spacing: 8,
                          placement: 'floor',
                          facingMode: 'random',
                        };
                        setBiomeDraft({ ...biomeDraft, decorators: [...decList, nextDec] });
                      }}
                      className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 text-[10px]"
                    >
                      <Plus className="w-3 h-3" />
                      Add Decorator
                    </button>
                  </div>
                  {decList.map((dec, di) => (
                    <div key={dec.id + di} className="p-2 rounded bg-[#0d0f13] border border-white/10 space-y-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <select
                          value={dec.kind}
                          onChange={(e) => {
                            const next = [...decList];
                            next[di] = { ...dec, kind: e.target.value as BiomeDecoratorRule['kind'] };
                            setBiomeDraft({ ...biomeDraft, decorators: next });
                          }}
                          className="px-1.5 py-0.5 rounded bg-[#14171e] border border-white/10 font-mono text-[10px]"
                        >
                          <option value="block">Block</option>
                          <option value="structure">Structure</option>
                          <option value="tree">Tree</option>
                          <option value="puddle">Puddle</option>
                        </select>
                        <input
                          value={dec.targetId}
                          onChange={(e) => {
                            const next = [...decList];
                            next[di] = { ...dec, targetId: e.target.value };
                            setBiomeDraft({ ...biomeDraft, decorators: next });
                          }}
                          placeholder="block or structure id"
                          className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-[#14171e] border border-white/10 font-mono text-[10px]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setBiomeDraft({
                              ...biomeDraft,
                              decorators: decList.filter((_, idx) => idx !== di),
                            })
                          }
                          className="text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-1 text-[10px]">
                        <label>
                          <span className="text-slate-500">Chance</span>
                          <input
                            type="number"
                            step={0.05}
                            min={0.05}
                            max={1}
                            value={dec.chance}
                            onChange={(e) => {
                              const next = [...decList];
                              next[di] = { ...dec, chance: Number(e.target.value) || 0.25 };
                              setBiomeDraft({ ...biomeDraft, decorators: next });
                            }}
                            className="w-full px-1 py-0.5 rounded bg-[#14171e] border border-white/10 font-mono"
                          />
                        </label>
                        <label>
                          <span className="text-slate-500">Spacing</span>
                          <input
                            type="number"
                            min={3}
                            max={24}
                            value={dec.spacing}
                            onChange={(e) => {
                              const next = [...decList];
                              next[di] = { ...dec, spacing: Number(e.target.value) || 7 };
                              setBiomeDraft({ ...biomeDraft, decorators: next });
                            }}
                            className="w-full px-1 py-0.5 rounded bg-[#14171e] border border-white/10 font-mono"
                          />
                        </label>
                        <label>
                          <span className="text-slate-500">Zone</span>
                          <select
                            value={dec.placement}
                            onChange={(e) => {
                              const next = [...decList];
                              next[di] = {
                                ...dec,
                                placement: e.target.value as BiomeDecoratorRule['placement'],
                              };
                              setBiomeDraft({ ...biomeDraft, decorators: next });
                            }}
                            className="w-full px-1 py-0.5 rounded bg-[#14171e] border border-white/10 font-mono"
                          >
                            <option value="floor">floor</option>
                            <option value="ceiling">ceiling</option>
                            <option value="wall">wall</option>
                            <option value="center">center</option>
                          </select>
                        </label>
                      </div>
                    </div>
                  ))}
                </div>

                {/* WorldGen Placement, Noise & Strata Profile */}
                <div className="border-t border-white/10 pt-2.5 space-y-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                    WorldGen & Strata Profile
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">Min Spawn Dist</span>
                      <input
                        type="number"
                        min={0}
                        value={biomeDraft.minDistFromSpawn ?? 104}
                        onChange={(e) =>
                          setBiomeDraft({ ...biomeDraft, minDistFromSpawn: Number(e.target.value) || 0 })
                        }
                        className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">Biome Priority</span>
                      <input
                        type="number"
                        value={biomeDraft.priority ?? 0}
                        onChange={(e) =>
                          setBiomeDraft({ ...biomeDraft, priority: Number(e.target.value) || 0 })
                        }
                        className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">Subfloor Depth</span>
                      <input
                        type="number"
                        min={0}
                        max={4}
                        value={biomeDraft.layerProfile?.subfloorDepth ?? 0}
                        onChange={(e) =>
                          setBiomeDraft({
                            ...biomeDraft,
                            layerProfile: {
                              ...biomeDraft.layerProfile,
                              subfloorDepth: Number(e.target.value) || 0,
                            },
                          })
                        }
                        className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">Weather Mode</span>
                      <select
                        value={biomeDraft.weatherMode || 'none'}
                        onChange={(e) =>
                          setBiomeDraft({
                            ...biomeDraft,
                            weatherMode: e.target.value as BiomeDef['weatherMode'],
                          })
                        }
                        className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                      >
                        <option value="none">none</option>
                        <option value="rain">rain</option>
                        <option value="spore">spore</option>
                        <option value="static">static</option>
                      </select>
                    </label>
                  </div>
                </div>
              </div>
            );
          })()
        ) : subTab === 'biomes' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Biome ID</span>
                <input
                  value={biomeDraft.id}
                  onChange={(e) => setBiomeDraft({ ...biomeDraft, id: e.target.value })}
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Dimension</span>
                <select
                  value={biomeDraft.dimension}
                  onChange={(e) => setBiomeDraft({ ...biomeDraft, dimension: e.target.value })}
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs text-slate-100"
                >
                  {mergedDimensions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.id}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">Display Name</span>
              <input
                value={biomeDraft.name}
                onChange={(e) => setBiomeDraft({ ...biomeDraft, name: e.target.value })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs text-slate-100"
              />
            </label>

            <div className="border-t border-white/10 pt-2.5 space-y-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                Block Palette
              </span>
              {(
                [
                  ['Floor Block', 'floorBlock', false],
                  ['Wall Block', 'wallBlock', false],
                  ['Ceiling Block', 'ceilingBlock', false],
                  ['Light Block', 'lightBlock', false],
                  ['Pillar Block', 'pillarBlock', true],
                  ['Trim / Basin', 'trimBlock', true],
                  ['Fluid Block', 'fluidBlock', true],
                ] as const
              ).map(([label, field, optional]) => (
                <label key={field} className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400 shrink-0">{label}</span>
                  <select
                    value={(biomeDraft[field] as string | undefined) || ''}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, [field]: e.target.value || undefined })
                    }
                    className="w-40 px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-[11px] text-slate-100"
                  >
                    {optional && <option value="">(Default)</option>}
                    {blocksList.map((blk) => (
                      <option key={blk.id} value={blk.id}>
                        {blk.id}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>

            <div className="border-t border-white/10 pt-2.5 space-y-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                Generation Parameters
              </span>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Ceiling Height</span>
                  <input
                    type="number"
                    min={3}
                    max={24}
                    value={biomeDraft.ceilingHeight}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, ceilingHeight: Number(e.target.value) || 6 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Corridor Scale</span>
                  <input
                    type="number"
                    min={4}
                    max={64}
                    value={biomeDraft.corridorScale}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, corridorScale: Number(e.target.value) || 8 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Corridor Width</span>
                  <input
                    type="number"
                    min={2}
                    max={12}
                    value={biomeDraft.corridorWidth ?? 4}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, corridorWidth: Number(e.target.value) || 4 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Light Spacing</span>
                  <input
                    type="number"
                    min={2}
                    max={16}
                    value={biomeDraft.lightSpacing ?? 6}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, lightSpacing: Number(e.target.value) || 6 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Wall Density</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={0.95}
                    value={biomeDraft.wallDensity}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, wallDensity: Number(e.target.value) || 0 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Room Chance</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={1}
                    value={biomeDraft.roomChance ?? 0.35}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, roomChance: Number(e.target.value) || 0 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Pillar Density</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={1}
                    value={biomeDraft.pillarDensity ?? 0.35}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, pillarDensity: Number(e.target.value) || 0 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Void / Pit Chance</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={1}
                    value={biomeDraft.voidChance ?? 0.15}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, voidChance: Number(e.target.value) || 0 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Prop Density</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={1}
                    value={biomeDraft.propDensity ?? 0.65}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, propDensity: Number(e.target.value) || 0 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Water Level</span>
                  <input
                    type="number"
                    min={0}
                    max={6}
                    value={biomeDraft.waterLevel ?? 0}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, waterLevel: Number(e.target.value) || 0 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Region Scale</span>
                  <input
                    type="number"
                    step={0.0005}
                    min={0.001}
                    max={0.03}
                    value={biomeDraft.regionScale}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, regionScale: Number(e.target.value) || 0.005 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Spawn Threshold</span>
                  <input
                    type="number"
                    step={0.02}
                    min={-0.5}
                    max={0.95}
                    value={biomeDraft.spawnThreshold}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, spawnThreshold: Number(e.target.value) || 0 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
              </div>
              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={biomeDraft.outdoor}
                    onChange={(e) => setBiomeDraft({ ...biomeDraft, outdoor: e.target.checked })}
                    className="accent-amber-500"
                  />
                  Outdoor Sky
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={biomeDraft.enabled !== false}
                    onChange={(e) => setBiomeDraft({ ...biomeDraft, enabled: e.target.checked })}
                    className="accent-cyan-400"
                  />
                  Enabled in WorldGen
                </label>
              </div>
            </div>

            {variationKeysInBiome.length > 0 && (
              <div className="border-t border-white/10 pt-2.5 space-y-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                  Room Variations ({variationKeysInBiome.length})
                </span>
                <div className="space-y-1">
                  {sections
                    .filter((s) => s.variationKey)
                    .map((sec) => {
                      const vKey = sec.variationKey!;
                      const checked = isVariationEnabled(vKey);
                      const isCur = activeSection?.id === sec.id;
                      return (
                        <div
                          key={sec.id}
                          className={`flex items-center justify-between gap-2 px-2 py-1 rounded border ${
                            isCur
                              ? 'bg-amber-500/10 border-amber-500/40 text-amber-200'
                              : 'bg-[#0d0f13] border-white/5 text-slate-300'
                          }`}
                        >
                          <label className="flex items-center gap-2 cursor-pointer min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleVariationEnabled(vKey)}
                              className="accent-amber-500 shrink-0"
                            />
                            <span className="text-[11px] truncate">{sec.label}</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => setActiveSectionId(sec.id)}
                            className="text-[10px] font-mono text-cyan-300 hover:text-cyan-200 shrink-0"
                          >
                            View
                          </button>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            <div className="border-t border-white/10 pt-2.5 space-y-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                Linked Structures ({linkedStructures.length})
              </span>
              {linkedStructures.length === 0 ? (
                <div className="text-[11px] text-slate-500 italic">
                  No custom structures target this biome yet (configure in Structures tab).
                </div>
              ) : (
                <div className="space-y-1">
                  {linkedStructures.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between px-2 py-1 rounded bg-[#0d0f13] border border-white/5 text-[11px] font-mono"
                    >
                      <span className={s.placement?.enabled ? 'text-slate-200' : 'text-slate-500 line-through'}>
                        {s.id}
                      </span>
                      <span className="text-amber-300">
                        {Math.round((s.placement?.chance ?? 0) * 100)}% · y{s.placement?.yOffset ?? 0}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-white/10 pt-2.5 space-y-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                Atmosphere & Fog
              </span>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center justify-between px-2 py-1 rounded bg-[#0d0f13] border border-white/10">
                  <span className="text-[11px] text-slate-400">Ambient</span>
                  <input
                    type="color"
                    value={rgbArrayToHex(biomeDraft.ambientColor)}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, ambientColor: hexToRgbArray(e.target.value) })
                    }
                    className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                  />
                </label>
                <label className="flex items-center justify-between px-2 py-1 rounded bg-[#0d0f13] border border-white/10">
                  <span className="text-[11px] text-slate-400">Fog</span>
                  <input
                    type="color"
                    value={rgbArrayToHex(biomeDraft.fogColor)}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, fogColor: hexToRgbArray(e.target.value) })
                    }
                    className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                  />
                </label>
              </div>
            </div>

            <div className="border-t border-white/10 pt-2.5 space-y-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                Ambient Audio Timing
              </span>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Min Gap (s)</span>
                  <input
                    type="number"
                    value={biomeDraft.ambientMinGap}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, ambientMinGap: Number(e.target.value) || 4 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Max Gap (s)</span>
                  <input
                    type="number"
                    value={biomeDraft.ambientMaxGap}
                    onChange={(e) =>
                      setBiomeDraft({ ...biomeDraft, ambientMaxGap: Number(e.target.value) || 14 })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-[10px] text-slate-400">Ambient Fallback Biome</span>
                <input
                  value={biomeDraft.ambientFallback || ''}
                  onChange={(e) => setBiomeDraft({ ...biomeDraft, ambientFallback: e.target.value })}
                  placeholder="e.g. default or hotel"
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                />
              </label>
              <div className="space-y-1">
                <span className="text-[10px] text-slate-500 block">
                  Matched Clips ({biomeDraft.id}_ambient_*.wav / .ogg)
                </span>
                {matchingAmbientSounds.length === 0 ? (
                  <div className="text-[11px] text-slate-500 italic">
                    No {biomeDraft.id}_ambient_*.wav/.ogg found yet (create in Audio tab).
                  </div>
                ) : (
                  matchingAmbientSounds.map((s) => (
                    <button
                      key={s.file}
                      type="button"
                      onClick={() => playSoundUrl(s.file)}
                      className="w-full flex items-center justify-between px-2 py-1 rounded bg-[#0d0f13] hover:bg-slate-800 border border-white/5 text-[11px] font-mono text-slate-300"
                    >
                      <span className="truncate">{s.file}</span>
                      <Volume2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">Dimension ID</span>
              <input
                value={dimDraft.id}
                onChange={(e) => setDimDraft({ ...dimDraft, id: e.target.value })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs text-slate-100"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">Display Name</span>
              <input
                value={dimDraft.name}
                onChange={(e) => setDimDraft({ ...dimDraft, name: e.target.value })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs text-slate-100"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Half Extent (0 = Inf)</span>
                <input
                  type="number"
                  min={0}
                  value={dimDraft.halfExtent ?? 0}
                  onChange={(e) => {
                    const v = Number(e.target.value) || 0;
                    setDimDraft({ ...dimDraft, halfExtent: v > 0 ? v : null });
                  }}
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Default Biome</span>
                <select
                  value={dimDraft.defaultBiome}
                  onChange={(e) => setDimDraft({ ...dimDraft, defaultBiome: e.target.value })}
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                >
                  {mergedBiomes.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.id}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="space-y-1.5 pt-1">
              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={dimDraft.lightsOutEnabled}
                  onChange={(e) =>
                    setDimDraft({ ...dimDraft, lightsOutEnabled: e.target.checked })
                  }
                  className="accent-amber-500"
                />
                Allow Lights Out Events
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={dimDraft.rainEnabled}
                  onChange={(e) => setDimDraft({ ...dimDraft, rainEnabled: e.target.checked })}
                  className="accent-cyan-400"
                />
                Allow Toxic Rain Events
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={dimDraft.outdoor}
                  onChange={(e) => setDimDraft({ ...dimDraft, outdoor: e.target.checked })}
                  className="accent-amber-500"
                />
                Outdoor Solar Lighting
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-2">
              <label className="flex items-center justify-between px-2 py-1 rounded bg-[#0d0f13] border border-white/10">
                <span className="text-[11px] text-slate-400">Ambient</span>
                <input
                  type="color"
                  value={rgbArrayToHex(dimDraft.ambientColor)}
                  onChange={(e) =>
                    setDimDraft({ ...dimDraft, ambientColor: hexToRgbArray(e.target.value) })
                  }
                  className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between px-2 py-1 rounded bg-[#0d0f13] border border-white/10">
                <span className="text-[11px] text-slate-400">Fog</span>
                <input
                  type="color"
                  value={rgbArrayToHex(dimDraft.fogColor)}
                  onChange={(e) =>
                    setDimDraft({ ...dimDraft, fogColor: hexToRgbArray(e.target.value) })
                  }
                  className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">Notes</span>
              <textarea
                rows={4}
                value={dimDraft.notes || ''}
                onChange={(e) => setDimDraft({ ...dimDraft, notes: e.target.value })}
                className="w-full px-2 py-1.5 rounded bg-[#0d0f13] border border-white/10 text-xs text-slate-200"
              />
            </label>
          </div>
        )}
      </aside>
    </div>
  );
};
