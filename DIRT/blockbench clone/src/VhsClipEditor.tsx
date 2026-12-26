import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  Camera,
  Download,
  Eraser,
  Eye,
  Film,
  Layers,
  Pause,
  Pipette,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Users,
  Video,
  Volume2,
  Zap,
} from 'lucide-react';
import { downloadJsonFile } from './fileIO';
import {
  buildCubeGeometryBuckets,
  buildExtrudedSpriteGeometry,
  buildFlatSpriteGeometry,
  buildHeldItem3DModelGeometry,
  ensureEditableGeo,
  evaluateBoneTransform,
  getBedrockGeoBody,
  getTextureSize,
  parseAnimationsMap,
  type ParsedAnimationClip,
} from './gameEngine';
import { createInGameMaterial, createMissingCheckerTexture } from './InGameMaterial';
import {
  getModelVariantIndex,
  isBit4Active,
  isBit8TopHead,
  resolveBlockFaceTexForMeta,
  resolveBlockPrimaryTex,
  resolveEntityTextureFile,
} from './structureBuildHelpers';
import type {
  BedrockGeometryFile,
  GameBlockDef,
  GameCatalog,
  GameEntityDef,
  GameItemDef,
  GeoBone,
  ModCatalog,
  MolangContext,
  SimSettings,
  VhsActorKeyframe,
  VhsActorSpec,
  VhsCameraShot,
  VhsClipDef,
  VhsCueSpec,
  VhsTimelineEvent,
} from './types';

const DEG_TO_RAD = Math.PI / 180;
const BOX_FACE_DIRS: Array<'east' | 'west' | 'top' | 'bottom' | 'front' | 'back'> = [
  'east',
  'west',
  'top',
  'bottom',
  'front',
  'back',
];

function hasStateDependentBoxTexture(bDef: GameBlockDef | undefined): boolean {
  if (!bDef?.faces) return false;
  if (bDef.shape === 'painting') return true;
  return Boolean(bDef.faces.on?.texture || bDef.faces.open?.texture);
}

function disposeObjectSubtree(root: THREE.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && !obj.userData?.__sharedGeo) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (mat && !obj.userData?.__sharedMat) {
      if (Array.isArray(mat)) {
        for (const m of mat) m?.dispose?.();
      } else {
        mat.dispose?.();
      }
    }
  });
}

function resolveEntityAnimClip(
  entityDef: GameEntityDef | undefined,
  animsMap: Map<string, ParsedAnimationClip> | null | undefined,
  animState: string
): ParsedAnimationClip | null {
  if (!animsMap || animsMap.size === 0) return null;
  const mapping = entityDef?.animations || {};
  const candidates: string[] = [];
  if (mapping[animState]) candidates.push(mapping[animState]);
  if (animState === 'chase') {
    if (mapping.run) candidates.push(mapping.run);
    if (mapping.walk) candidates.push(mapping.walk);
  } else if (animState === 'lunge_prep' || animState === 'lunge') {
    if (mapping.attack) candidates.push(mapping.attack);
    if (mapping.run) candidates.push(mapping.run);
  } else if (animState === 'arcade') {
    if (mapping.interact) candidates.push(mapping.interact);
  } else if (animState === 'frozen') {
    if (mapping.idle) candidates.push(mapping.idle);
  }
  if (mapping.idle) candidates.push(mapping.idle);

  for (const name of candidates) {
    const found = animsMap.get(name);
    if (found) return found;
  }
  for (const [name, clip] of animsMap.entries()) {
    if (name.toLowerCase().includes(animState.toLowerCase())) return clip;
  }
  for (const [name, clip] of animsMap.entries()) {
    if (name.toLowerCase().includes('idle')) return clip;
  }
  return animsMap.values().next().value || null;
}

interface ActorBoneNode {
  bone: GeoBone;
  boneGroup: THREE.Group;
  pivotOffsetGroup: THREE.Group;
  parent?: string;
}

interface ActorRigEntry {
  key: string;
  actorId: string;
  entityId: string;
  weaponId: string;
  isFallback: boolean;
  holder: THREE.Group;
  rigRoot: THREE.Group;
  selectRing: THREE.Mesh;
  arrow: THREE.ArrowHelper;
  bones: ActorBoneNode[];
  bonesByName: Map<string, ActorBoneNode>;
  materials: THREE.ShaderMaterial[];
  animsMap: Map<string, ParsedAnimationClip> | null;
  emissiveAnimEnabled: boolean;
  emissiveAnimSpeed: number;
  emissiveAnimChance: number;
  emissiveAnimMin: number;
  texW: number;
  texH: number;
  heldItemAttached: boolean;
}

interface VhsVoxelUserMeta {
  bx: number;
  by: number;
  bz: number;
  blockId: string;
  meta: number;
  instances?: Array<{ bx: number; by: number; bz: number; blockId: string; meta: number }>;
  __sharedGeo?: boolean;
  __sharedMat?: boolean;
}

interface VhsClipEditorProps {
  catalog: GameCatalog | null;
  modCatalog: ModCatalog | null;
  hasGameFolder?: boolean;
  externalSelectedFile?: string | null;
  onShowToast: (text: string, isError?: boolean) => void;
  onRefreshModCatalog: () => Promise<void>;
  onSaveLocalVhsTape?: (file: string, data: VhsClipDef) => void;
}

type LeftTab = 'meta' | 'blocks' | 'actors' | 'cameras' | 'events';
type BlockTool = 'orbit' | 'place' | 'erase' | 'pick';

const ANIM_STATES = ['idle', 'walk', 'run', 'chase', 'frozen', 'lunge_prep', 'lunge', 'arcade'] as const;

const ANIM_COLOR: Record<string, string> = {
  idle: '#94a3b8',
  walk: '#38bdf8',
  run: '#f59e0b',
  chase: '#f97316',
  frozen: '#22d3ee',
  lunge_prep: '#eab308',
  lunge: '#ef4444',
  arcade: '#a855f7',
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

function smoothstep01(u: number): number {
  const c = clamp01(u);
  return c * c * (3 - 2 * c);
}

function lerpAngleRad(a: number, b: number, u: number): number {
  const diff = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + diff * u;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function blockColorHex(b?: GameBlockDef | null): string {
  const col = b?.faces?.all?.color || b?.faces?.side?.color || b?.faces?.top?.color || b?.color;
  if (Array.isArray(col) && col.length >= 3) {
    const r = Math.max(0, Math.min(255, Math.round(col[0] * 255)));
    const g = Math.max(0, Math.min(255, Math.round(col[1] * 255)));
    const bl = Math.max(0, Math.min(255, Math.round(col[2] * 255)));
    return `rgb(${r},${g},${bl})`;
  }
  return '#64748b';
}

function makeBlankClip(tapeId = 0): VhsClipDef {
  const num = String(tapeId + 1).padStart(2, '0');
  return {
    id: `vhs_${num}_custom`,
    tapeId,
    code: `VHS_${num}`,
    shortFallback: `CUSTOM_CAM_${num}`,
    titleFallback: `SURVEILLANCE FEED #${num}`,
    channel: `CAM-${num} // CUSTOM FEED`,
    dateStamp: '1993-05-01 00:00',
    duration: 20,
    lockTime: 10.5,
    anomalyTime: 10.5,
    stage: {
      rooms: [
        {
          min: [-8, 4, -8],
          max: [8, 9, 8],
          floor: 'yellow_floor',
          wall: 'yellow_wall',
          ceil: 'yellow_ceiling',
        },
      ],
      boxes: [],
      blocks: [],
      structures: [],
      doors: [],
      lightGroups: {},
    },
    actors: [
      {
        id: 'subject_1',
        entityId: 'npc',
        pos: [0.5, 5, 0.5],
        yaw: 0,
        headYaw: 0,
        onGround: true,
        keyframes: [
          { t: 0, pos: [0.5, 5, -3], yaw: 0, headYaw: 0, animState: 'idle', speed: 0 },
          { t: 10.5, pos: [0.5, 5, 2], yaw: 0, headYaw: 0, animState: 'walk', speed: 1.8 },
        ],
      },
    ],
    cameras: [
      {
        t: 0,
        end: 20,
        label: `CAM-${num}A // MAIN`,
        pos: [6.5, 7.8, -6.5],
        posEnd: [6.5, 7.8, -4.5],
        target: [0.5, 5.8, 0.5],
        shake: 0.01,
        glitch: 0.14,
      },
    ],
    events: [],
    cues: [
      { t: 0.5, end: 5.0, text: `[00:00:01] CAM-${num} RECORDING ONLINE.` },
    ],
  };
}

function sampleActorPose(actor: VhsActorSpec, time: number) {
  const kfs = Array.isArray(actor.keyframes) ? [...actor.keyframes].sort((a, b) => a.t - b.t) : [];
  if (kfs.length === 0) {
    return {
      pos: actor.pos || ([0, 5, 0] as [number, number, number]),
      yaw: actor.yaw ?? 0,
      headYaw: actor.headYaw ?? actor.yaw ?? 0,
      animState: actor.animState || 'idle',
      stateStartTime: 0,
      speed: 0,
      frozen: Boolean(actor.frozen),
      aggro: false,
      onGround: actor.onGround !== false,
    };
  }
  if (time <= kfs[0].t) {
    const k = kfs[0];
    return {
      pos: k.pos,
      yaw: k.yaw ?? 0,
      headYaw: k.headYaw ?? k.yaw ?? 0,
      animState: k.animState || 'idle',
      stateStartTime: k.t,
      speed: k.speed ?? 0,
      frozen: Boolean(k.frozen),
      aggro: Boolean(k.aggro),
      onGround: k.onGround !== false,
    };
  }
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (time <= b.t) {
      const span = Math.max(0.001, b.t - a.t);
      const rawU = clamp01((time - a.t) / span);
      const u = a.ease === 'linear' ? rawU : a.ease === 'step' ? (rawU >= 1 ? 1 : 0) : smoothstep01(rawU);
      const animState = a.animState || 'idle';
      let stateStartTime = a.t;
      for (let j = i - 1; j >= 0; j--) {
        if ((kfs[j].animState || 'idle') === animState && Boolean(kfs[j].frozen) === Boolean(a.frozen)) {
          stateStartTime = kfs[j].t;
        } else {
          break;
        }
      }
      return {
        pos: [
          lerp(a.pos[0], b.pos[0], u),
          lerp(a.pos[1], b.pos[1], u),
          lerp(a.pos[2], b.pos[2], u),
        ] as [number, number, number],
        yaw: lerpAngleRad(a.yaw ?? 0, b.yaw ?? a.yaw ?? 0, u),
        headYaw: lerpAngleRad(a.headYaw ?? a.yaw ?? 0, b.headYaw ?? b.yaw ?? a.headYaw ?? 0, u),
        animState,
        stateStartTime,
        speed: lerp(a.speed ?? 0, b.speed ?? a.speed ?? 0, u),
        frozen: Boolean(a.frozen),
        aggro: Boolean(a.aggro),
        onGround: a.onGround !== false,
      };
    }
  }
  const last = kfs[kfs.length - 1];
  const lastState = last.animState || 'idle';
  let lastStateStart = last.t;
  for (let j = kfs.length - 2; j >= 0; j--) {
    if ((kfs[j].animState || 'idle') === lastState && Boolean(kfs[j].frozen) === Boolean(last.frozen)) {
      lastStateStart = kfs[j].t;
    } else {
      break;
    }
  }
  return {
    pos: last.pos,
    yaw: last.yaw ?? 0,
    headYaw: last.headYaw ?? last.yaw ?? 0,
    animState: lastState,
    stateStartTime: lastStateStart,
    speed: last.speed ?? 0,
    frozen: Boolean(last.frozen),
    aggro: Boolean(last.aggro),
    onGround: last.onGround !== false,
  };
}

function sampleCamera(clip: VhsClipDef, time: number) {
  const cams = [...(clip.cameras || [])].sort((a, b) => a.t - b.t);
  let active = cams[0] || {
    t: 0,
    end: clip.duration,
    label: 'CAM-A',
    pos: [8, 8, 8] as [number, number, number],
    target: [0, 5.5, 0] as [number, number, number],
    shake: 0,
    glitch: 0.14,
  };
  for (const c of cams) {
    if (time >= c.t) active = c;
  }
  const span = Math.max(0.001, (active.end ?? clip.duration) - active.t);
  const cu = clamp01((time - active.t) / span);
  const pA = active.pos;
  const pB = active.posEnd || pA;
  const pos: [number, number, number] = [lerp(pA[0], pB[0], cu), lerp(pA[1], pB[1], cu), lerp(pA[2], pB[2], cu)];

  let target: [number, number, number];
  const follow = active.followActor ? clip.actors.find((a) => a.id === active.followActor) : null;
  if (follow) {
    const fp = sampleActorPose(follow, time).pos;
    target = [fp[0], fp[1] + 1.2, fp[2]];
  } else {
    const tA = active.target;
    const tB = active.targetEnd || tA;
    const tM = active.targetMid || [lerp(tA[0], tB[0], 0.5), lerp(tA[1], tB[1], 0.5), lerp(tA[2], tB[2], 0.5)];
    if (cu <= 0.5) {
      const u2 = cu * 2;
      target = [lerp(tA[0], tM[0], u2), lerp(tA[1], tM[1], u2), lerp(tA[2], tM[2], u2)];
    } else {
      const u2 = (cu - 0.5) * 2;
      target = [lerp(tM[0], tB[0], u2), lerp(tM[1], tB[1], u2), lerp(tM[2], tB[2], u2)];
    }
  }
  const shake = active.shake ?? 0;
  if (shake > 0) {
    pos[0] += Math.sin(time * 47.0) * shake;
    pos[1] += Math.cos(time * 59.0) * shake * 0.85;
    pos[2] += Math.sin(time * 38.0 + 1.4) * shake;
  }
  return { pos, target, label: active.label || 'CAM-A', glitch: active.glitch ?? 0.14 };
}

function buildClipVoxelMap(
  clip: VhsClipDef,
  structuresMap: Map<string, { size?: number[]; palette?: Record<string, string | { id: string; meta?: number }>; blocks?: Array<{ pos?: [number, number, number]; key?: string; x?: number; y?: number; z?: number; block?: string; meta?: number }> }>,
  evalTime: number | null = null
) {
  const map = new Map<string, { block: string; meta: number }>();
  const setV = (x: number, y: number, z: number, block: string, meta = 0) => {
    const k = `${x},${y},${z}`;
    if (!block || block === 'air') map.delete(k);
    else map.set(k, { block, meta });
  };
  const stage = clip.stage || {};

  // 1. Hollow rooms
  for (const rm of stage.rooms || []) {
    const [x0, y0, z0] = rm.min;
    const [x1, y1, z1] = rm.max;
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        if (rm.floor) setV(x, y0, z, rm.floor);
        if (rm.ceil) setV(x, y1, z, rm.ceil);
        for (let y = y0 + 1; y < y1; y++) {
          if (x === x0 || x === x1 || z === z0 || z === z1) {
            if (rm.trim && y === y0 + 1) setV(x, y, z, rm.trim);
            else if (rm.wall) setV(x, y, z, rm.wall);
          }
        }
      }
    }
  }
  // 2. Boxes
  for (const bx of stage.boxes || []) {
    const [x0, y0, z0] = bx.min;
    const [x1, y1, z1] = bx.max;
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          setV(x, y, z, bx.block, bx.meta || 0);
        }
      }
    }
  }
  // 3. Stamped structures
  for (const st of stage.structures || []) {
    const sdef = structuresMap.get(st.id);
    if (!sdef?.blocks) continue;
    const [sx, , sz] = sdef.size || [1, 1, 1];
    const rot = (st.rot || 0) & 3;
    const pal = sdef.palette || {};
    for (const p of sdef.blocks) {
      let lx = 0, ly = 0, lz = 0, bId = 'air', meta = 0;
      if (Array.isArray(p.pos)) {
        [lx, ly, lz] = p.pos;
        const entry = p.key ? pal[p.key] : undefined;
        bId = typeof entry === 'string' ? entry : entry?.id || p.key || 'air';
        meta = typeof entry === 'object' ? entry?.meta || 0 : 0;
      } else {
        lx = p.x ?? 0; ly = p.y ?? 0; lz = p.z ?? 0;
        bId = p.block || 'air'; meta = p.meta || 0;
      }
      let rx = lx, rz = lz;
      if (rot === 1) { rx = sz - 1 - lz; rz = lx; }
      else if (rot === 2) { rx = sx - 1 - lx; rz = sz - 1 - lz; }
      else if (rot === 3) { rx = lz; rz = sx - 1 - lx; }
      setV(st.pos[0] + rx, st.pos[1] + ly, st.pos[2] + rz, bId, meta);
    }
  }
  // 4. Doors
  for (const dr of stage.doors || []) {
    setV(dr.pos[0], dr.pos[1] + 1, dr.pos[2], dr.block, dr.facing || 0);
    setV(dr.pos[0], dr.pos[1] + 2, dr.pos[2], dr.block, (dr.facing || 0) | 8);
  }
  // 5. Block overrides
  for (const bl of stage.blocks || []) {
    setV(bl.pos[0], bl.pos[1], bl.pos[2], bl.block, bl.meta || 0);
  }
  // 6. Dynamic timeline block/light/door events at evalTime
  if (evalTime !== null) {
    const sorted = [...(clip.events || [])].sort((a, b) => a.t - b.t);
    for (const ev of sorted) {
      if (ev.t > evalTime) break;
      if (ev.kind === 'blocks' && Array.isArray(ev.changes)) {
        for (const ch of ev.changes) setV(ch.pos[0], ch.pos[1], ch.pos[2], ch.block, ch.meta || 0);
      } else if (ev.kind === 'light_group' && ev.groupId && stage.lightGroups?.[ev.groupId]) {
        for (const l of stage.lightGroups[ev.groupId]) {
          setV(l.pos[0], l.pos[1], l.pos[2], ev.on ? l.onBlock : l.offBlock || 'air', l.meta || 0);
        }
      } else if (ev.kind === 'door' && ev.doorId) {
        const door = (stage.doors || []).find((d) => d.id === ev.doorId);
        if (door) {
          const openBit = ev.open ? 4 : 0;
          setV(door.pos[0], door.pos[1] + 1, door.pos[2], door.block, (door.facing || 0) | openBit);
          setV(door.pos[0], door.pos[1] + 2, door.pos[2], door.block, (door.facing || 0) | 8 | openBit);
        }
      }
    }
  }
  return map;
}

export const VhsClipEditor: React.FC<VhsClipEditorProps> = ({
  catalog,
  modCatalog,
  hasGameFolder = false,
  externalSelectedFile = null,
  onShowToast,
  onRefreshModCatalog,
  onSaveLocalVhsTape,
}) => {
  const tapes = useMemo(
    () => [...(modCatalog?.vhsTapes || [])].sort((a, b) => (a.data.tapeId ?? 0) - (b.data.tapeId ?? 0)),
    [modCatalog?.vhsTapes]
  );

  const [selectedFile, setSelectedFile] = useState<string>('');
  const [clip, setClip] = useState<VhsClipDef>(() => makeBlankClip(0));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [leftTab, setLeftTab] = useState<LeftTab>('actors');
  const [blockTool, setBlockTool] = useState<BlockTool>('orbit');
  const [selectedBlockId, setSelectedBlockId] = useState('hotel_wall');
  const [blockSearch, setBlockSearch] = useState('');
  const [selectedActorId, setSelectedActorId] = useState<string>('');
  const [selectedCamIdx, setSelectedCamIdx] = useState(0);
  const [previewMode, setPreviewMode] = useState(false);
  const [playTime, setPlayTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(1);
  const [assetVersion, setAssetVersion] = useState(0);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const voxelGroupRef = useRef<THREE.Group | null>(null);
  const actorGroupRef = useRef<THREE.Group | null>(null);
  const trajectoryGroupRef = useRef<THREE.Group | null>(null);
  const camHelperGroupRef = useRef<THREE.Group | null>(null);
  const actorRigsRef = useRef<Map<string, ActorRigEntry>>(new Map());
  const boxTexCacheRef = useRef<Map<string, THREE.Texture>>(new Map());
  const geoTexCacheRef = useRef<Map<string, THREE.Texture>>(new Map());
  const fallbackTexRef = useRef<THREE.DataTexture | null>(null);
  const boxMatCacheRef = useRef<Map<string, THREE.Material | THREE.Material[]>>(new Map());
  const geoMatCacheRef = useRef<Map<string, THREE.ShaderMaterial>>(new Map());
  const modelCacheRef = useRef<Map<string, BedrockGeometryFile | null>>(new Map());
  const modelPendingRef = useRef<Set<string>>(new Set());
  const animCacheRef = useRef<Map<string, Map<string, ParsedAnimationClip> | null>>(new Map());
  const animPendingRef = useRef<Set<string>>(new Set());
  const spritePixelsCacheRef = useRef<Map<string, { pixels: Uint8ClampedArray; w: number; h: number }>>(new Map());
  const sharedGeosRef = useRef<{
    unitBox: THREE.BoxGeometry;
    slabBox: THREE.BoxGeometry;
    doorBox: THREE.BoxGeometry;
    fluidBox: THREE.BoxGeometry;
    pipeCyl: THREE.CylinderGeometry;
    crossPlane: THREE.PlaneGeometry;
    selectRing: THREE.RingGeometry;
  } | null>(null);
  const clipRef = useRef(clip);
  const playTimeRef = useRef(playTime);
  const previewModeRef = useRef(previewMode);
  const blockToolRef = useRef(blockTool);
  const selectedBlockRef = useRef(selectedBlockId);

  clipRef.current = clip;
  playTimeRef.current = playTime;
  previewModeRef.current = previewMode;
  blockToolRef.current = blockTool;
  selectedBlockRef.current = selectedBlockId;

  const blocksById = useMemo(() => {
    const m = new Map<string, GameBlockDef>();
    for (const b of catalog?.blocks || []) m.set(b.id, b);
    return m;
  }, [catalog?.blocks]);

  const entitiesById = useMemo(() => {
    const m = new Map<string, GameEntityDef>();
    for (const e of catalog?.entities || []) m.set(e.id, e);
    return m;
  }, [catalog?.entities]);

  const itemsById = useMemo(() => {
    const m = new Map<string, GameItemDef>();
    for (const it of catalog?.items || []) m.set(it.id, it);
    return m;
  }, [catalog?.items]);

  const structuresMap = useMemo(() => {
    const m = new Map<string, { size?: number[]; palette?: Record<string, string | { id: string; meta?: number }>; blocks?: Array<{ pos?: [number, number, number]; key?: string; x?: number; y?: number; z?: number; block?: string; meta?: number }> }>();
    for (const s of modCatalog?.structures || []) {
      m.set(s.data.id, s.data as unknown as { size?: number[]; palette?: Record<string, string | { id: string; meta?: number }>; blocks?: Array<{ pos?: [number, number, number]; key?: string; x?: number; y?: number; z?: number; block?: string; meta?: number }> });
    }
    return m;
  }, [modCatalog?.structures]);

  const filteredBlocks = useMemo(() => {
    const q = blockSearch.trim().toLowerCase();
    const list = catalog?.blocks || [];
    if (!q) return list.slice(0, 60);
    return list.filter((b) => b.id.toLowerCase().includes(q) || b.name.toLowerCase().includes(q)).slice(0, 60);
  }, [catalog?.blocks, blockSearch]);

  // Initial clip selection
  useEffect(() => {
    if (externalSelectedFile) {
      const hit = tapes.find((t) => t.file === externalSelectedFile);
      if (hit) {
        setSelectedFile(hit.file);
        setClip(structuredClone(hit.data));
        setSelectedActorId(hit.data.actors[0]?.id || '');
        setSelectedCamIdx(0);
        setPlayTime(0);
        setDirty(false);
        return;
      }
    }
    if (!selectedFile && tapes.length > 0) {
      const first = tapes[0];
      setSelectedFile(first.file);
      setClip(structuredClone(first.data));
      setSelectedActorId(first.data.actors[0]?.id || '');
      setSelectedCamIdx(0);
      setPlayTime(0);
      setDirty(false);
    }
  }, [tapes, externalSelectedFile, selectedFile]);

  const selectTape = (file: string) => {
    const hit = tapes.find((t) => t.file === file);
    if (!hit) return;
    setSelectedFile(hit.file);
    setClip(structuredClone(hit.data));
    setSelectedActorId(hit.data.actors[0]?.id || '');
    setSelectedCamIdx(0);
    setPlayTime(0);
    setIsPlaying(false);
    setDirty(false);
  };

  const mutateClip = useCallback((fn: (draft: VhsClipDef) => void) => {
    setClip((prev) => {
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
    setDirty(true);
  }, []);

  // Playback ticker
  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setPlayTime((prev) => {
        const next = prev + dt * playSpeed;
        if (next >= clipRef.current.duration) {
          setIsPlaying(false);
          return clipRef.current.duration;
        }
        return Math.max(0, next);
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, playSpeed]);

  // Texture & material helpers (matching StructureEditor.tsx / Viewport3D.tsx conventions)
  const getBoxTexture = useCallback((url: string): THREE.Texture => {
    const cached = boxTexCacheRef.current.get(url);
    if (cached) return cached;
    const loader = new THREE.TextureLoader();
    const tex = loader.load(url);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    boxTexCacheRef.current.set(url, tex);
    return tex;
  }, []);

  const getGeoTexture = useCallback((url: string): THREE.Texture => {
    const cached = geoTexCacheRef.current.get(url);
    if (cached) return cached;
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
    };
    img.src = url;
    geoTexCacheRef.current.set(url, tex);
    return tex;
  }, []);

  const getCachedGeoMat = useCallback(
    (url: string, lightLevel = 0): THREE.ShaderMaterial => {
      const ck = `${url || '__fallback__'}::${lightLevel}`;
      const existing = geoMatCacheRef.current.get(ck);
      if (existing) return existing;
      if (!fallbackTexRef.current) fallbackTexRef.current = createMissingCheckerTexture();
      const tex = url ? getGeoTexture(url) : fallbackTexRef.current;
      const mat = createInGameMaterial(tex);
      mat.uniforms.uHasTex.value = url ? 1.0 : 0.0;
      mat.uniforms.uAmbientColor.value.set(0.85, 0.85, 0.88);
      mat.uniforms.uWorldLightColor.value.set(0.38, 0.38, 0.4);
      if (lightLevel > 0) {
        mat.uniforms.uEmissiveGlow.value = Math.max(0.95, Math.min(1.25, 0.85 + lightLevel * 0.28));
      }
      geoMatCacheRef.current.set(ck, mat);
      return mat;
    },
    [getGeoTexture]
  );

  const getCachedBoxMats = useCallback(
    (bid: string, bDef: GameBlockDef | undefined, meta: number): THREE.Material[] => {
      const stateSig = hasStateDependentBoxTexture(bDef)
        ? String(bDef?.shape === 'painting' ? meta & 60 : meta & 4)
        : '0';
      const ck = `${bid}::${stateSig}`;
      const existing = boxMatCacheRef.current.get(ck);
      if (existing && Array.isArray(existing)) return existing;
      const colorHex = blockColorHex(bDef);
      const isLit = Boolean(bDef?.emissive || (isBit4Active(meta) && bDef?.faces?.on?.texture));
      const isGlass = bid === 'glass' || bid === 'stained_glass' || Boolean(bDef?.id?.includes('glass'));
      const isWater = bid === 'water' || bDef?.shape === 'fluid';
      const mats = BOX_FACE_DIRS.map((dir) => {
        const tf = resolveBlockFaceTexForMeta(bDef, dir, meta);
        const tex = tf ? getBoxTexture(`/assets/textures/blocks/${encodeURIComponent(tf)}`) : undefined;
        if (isLit) {
          return new THREE.MeshBasicMaterial({
            map: tex,
            color: tex ? 0xffffff : new THREE.Color(colorHex),
            transparent: isGlass || isWater,
            opacity: isWater ? 0.68 : isGlass ? 0.45 : 1,
          });
        }
        return new THREE.MeshLambertMaterial({
          map: tex,
          color: tex ? 0xffffff : new THREE.Color(colorHex),
          transparent: isGlass || isWater,
          opacity: isWater ? 0.68 : isGlass ? 0.45 : 1,
        });
      });
      boxMatCacheRef.current.set(ck, mats);
      return mats;
    },
    [getBoxTexture]
  );

  // Lazy-load .geo.json and .animation.json assets referenced by current clip blocks, entities, and NPC weapons
  const eventStepSignature = useMemo(() => {
    const active: number[] = [];
    for (let i = 0; i < (clip.events || []).length; i++) {
      const ev = clip.events[i];
      if ((ev.kind === 'blocks' || ev.kind === 'light_group' || ev.kind === 'door') && playTime >= ev.t) {
        active.push(i);
      }
    }
    return active.join(',');
  }, [clip.events, playTime]);

  useEffect(() => {
    if (!hasGameFolder) return;
    const neededModels = new Set<string>();
    const neededAnims = new Set<string>();

    const voxels = buildClipVoxelMap(clip, structuresMap, playTime);
    const seenBlocks = new Set<string>();
    for (const v of voxels.values()) {
      if (seenBlocks.has(v.block)) continue;
      seenBlocks.add(v.block);
      const bDef = blocksById.get(v.block);
      if (bDef?.model) neededModels.add(bDef.model);
    }

    for (const actor of clip.actors || []) {
      const eDef = entitiesById.get(actor.entityId);
      if (eDef?.model) neededModels.add(eDef.model);
      if (eDef?.animation) neededAnims.add(eDef.animation);
      if (actor.weapon) {
        const wDef = itemsById.get(actor.weapon);
        if (wDef?.model) neededModels.add(wDef.model);
        if (wDef?.texture && !wDef.model) {
          const url = `/assets/textures/items/${encodeURIComponent(wDef.texture)}`;
          if (!spritePixelsCacheRef.current.has(url)) {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
              const off = document.createElement('canvas');
              off.width = img.naturalWidth || 16;
              off.height = img.naturalHeight || 16;
              const ctx = off.getContext('2d');
              if (!ctx) return;
              ctx.drawImage(img, 0, 0, off.width, off.height);
              spritePixelsCacheRef.current.set(url, {
                pixels: ctx.getImageData(0, 0, off.width, off.height).data,
                w: off.width,
                h: off.height,
              });
              setAssetVersion((v) => v + 1);
            };
            img.src = url;
          }
        }
      }
    }

    let cancelled = false;
    for (const modelFile of neededModels) {
      if (modelCacheRef.current.has(modelFile) || modelPendingRef.current.has(modelFile)) continue;
      modelPendingRef.current.add(modelFile);
      fetch(`/api/model?file=${encodeURIComponent(modelFile)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((payload) => {
          modelPendingRef.current.delete(modelFile);
          modelCacheRef.current.set(modelFile, payload?.data ? ensureEditableGeo(payload.data) : null);
          if (!cancelled) setAssetVersion((v) => v + 1);
        })
        .catch(() => {
          modelPendingRef.current.delete(modelFile);
          modelCacheRef.current.set(modelFile, null);
        });
    }

    for (const animFile of neededAnims) {
      if (animCacheRef.current.has(animFile) || animPendingRef.current.has(animFile)) continue;
      animPendingRef.current.add(animFile);
      fetch(`/api/animation?file=${encodeURIComponent(animFile)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((payload) => {
          animPendingRef.current.delete(animFile);
          animCacheRef.current.set(animFile, payload?.data ? parseAnimationsMap(payload.data) : null);
          if (!cancelled) setAssetVersion((v) => v + 1);
        })
        .catch(() => {
          animPendingRef.current.delete(animFile);
          animCacheRef.current.set(animFile, null);
        });
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.stage, clip.actors, eventStepSignature, structuresMap, blocksById, entitiesById, itemsById, hasGameFolder]);

  // Initialize Three.js viewport
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    if (!fallbackTexRef.current) fallbackTexRef.current = createMissingCheckerTexture();

    const sharedGeos = {
      unitBox: new THREE.BoxGeometry(1, 1, 1),
      slabBox: new THREE.BoxGeometry(1, 0.5, 1),
      doorBox: new THREE.BoxGeometry(1, 1, 0.18),
      fluidBox: new THREE.BoxGeometry(1, 0.88, 1),
      pipeCyl: new THREE.CylinderGeometry(0.18, 0.18, 1, 10),
      crossPlane: new THREE.PlaneGeometry(0.95, 0.95),
      selectRing: (() => {
        const g = new THREE.RingGeometry(0.46, 0.6, 28);
        g.rotateX(-Math.PI * 0.5);
        return g;
      })(),
    };
    sharedGeosRef.current = sharedGeos;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090d14');
    scene.fog = new THREE.Fog('#090d14', 30, 80);

    const camera = new THREE.PerspectiveCamera(62, Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight), 0.1, 180);
    camera.position.set(16, 14, -14);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(Math.max(1, el.clientWidth), Math.max(1, el.clientHeight));
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 6, 2);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.update();

    scene.add(new THREE.AmbientLight(0xd8e4f0, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 0.88);
    sun.position.set(18, 28, 12);
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0x88b0dd, 0.45);
    fill.position.set(-14, 10, -16);
    scene.add(fill);

    const grid = new THREE.GridHelper(48, 48, 0x334155, 0x1e293b);
    grid.position.set(0, 4.01, 2);
    scene.add(grid);

    const voxelGroup = new THREE.Group();
    const actorGroup = new THREE.Group();
    const trajectoryGroup = new THREE.Group();
    const camHelperGroup = new THREE.Group();
    scene.add(voxelGroup, actorGroup, trajectoryGroup, camHelperGroup);

    sceneRef.current = scene;
    cameraRef.current = camera;
    controlsRef.current = controls;
    rendererRef.current = renderer;
    voxelGroupRef.current = voxelGroup;
    actorGroupRef.current = actorGroup;
    trajectoryGroupRef.current = trajectoryGroup;
    camHelperGroupRef.current = camHelperGroup;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const normalMatrix = new THREE.Matrix3();
    const worldNormal = new THREE.Vector3();

    const handlePointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0 || previewModeRef.current) return;
      const tool = blockToolRef.current;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      if (tool === 'orbit') {
        const actorHits = raycaster.intersectObjects(actorGroup.children, true);
        if (actorHits.length > 0) {
          let cur: THREE.Object3D | null = actorHits[0].object;
          while (cur && !cur.userData?.actorId) cur = cur.parent;
          if (cur?.userData?.actorId) {
            setSelectedActorId(cur.userData.actorId);
            setLeftTab('actors');
          }
        }
        return;
      }

      const hits = raycaster.intersectObjects(voxelGroup.children, true);
      if (hits.length === 0) return;
      const hit = hits[0];
      const meta = hit.object.userData as VhsVoxelUserMeta;
      let bx = meta?.bx;
      let by = meta?.by;
      let bz = meta?.bz;
      let blockId = meta?.blockId;
      if (hit.instanceId !== undefined && meta?.instances?.[hit.instanceId]) {
        const inst = meta.instances[hit.instanceId];
        bx = inst.bx;
        by = inst.by;
        bz = inst.bz;
        blockId = inst.blockId;
      }
      if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz)) return;

      if (tool === 'pick' && blockId) {
        setSelectedBlockId(blockId);
        onShowToast(`Picked block: ${blockId}`);
        return;
      }
      if (tool === 'erase') {
        mutateClip((draft) => {
          draft.stage.blocks = (draft.stage.blocks || []).filter(
            (b) => !(b.pos[0] === bx && b.pos[1] === by && b.pos[2] === bz)
          );
          draft.stage.blocks.push({ pos: [bx, by, bz], block: 'air' });
        });
        return;
      }
      if (tool === 'place' && hit.face?.normal) {
        normalMatrix.getNormalMatrix(hit.object.matrixWorld);
        worldNormal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
        const ax = Math.abs(worldNormal.x);
        const ay = Math.abs(worldNormal.y);
        const az = Math.abs(worldNormal.z);
        let dx = 0;
        let dy = 0;
        let dz = 0;
        if (ax >= ay && ax >= az) dx = Math.sign(worldNormal.x);
        else if (ay >= ax && ay >= az) dy = Math.sign(worldNormal.y);
        else dz = Math.sign(worldNormal.z);
        const nx = bx + dx;
        const ny = by + dy;
        const nz = bz + dz;
        const placeId = selectedBlockRef.current;
        mutateClip((draft) => {
          draft.stage.blocks = (draft.stage.blocks || []).filter(
            (b) => !(b.pos[0] === nx && b.pos[1] === ny && b.pos[2] === nz)
          );
          draft.stage.blocks.push({ pos: [nx, ny, nz], block: placeId });
        });
      }
    };
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);

    const ro = new ResizeObserver(() => {
      if (!el || !rendererRef.current || !cameraRef.current) return;
      const w = Math.max(1, el.clientWidth);
      const h = Math.max(1, el.clientHeight);
      cameraRef.current.aspect = w / h;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(w, h);
    });
    ro.observe(el);

    let raf = 0;
    const renderLoop = () => {
      raf = requestAnimationFrame(renderLoop);
      const nowSec = performance.now() * 0.001;
      for (const rig of actorRigsRef.current.values()) {
        if (rig.emissiveAnimEnabled) {
          for (const mat of rig.materials) {
            mat.uniforms.uTime.value = nowSec;
          }
        }
      }
      if (previewModeRef.current) {
        const c = sampleCamera(clipRef.current, playTimeRef.current);
        camera.position.set(c.pos[0], c.pos[1], c.pos[2]);
        camera.lookAt(c.target[0], c.target[1], c.target[2]);
      } else {
        controls.update();
      }
      renderer.render(scene, camera);
    };
    renderLoop();

    const actorRigsMap = actorRigsRef.current;
    const boxTexMap = boxTexCacheRef.current;
    const geoTexMap = geoTexCacheRef.current;
    const boxMatMap = boxMatCacheRef.current;
    const geoMatMap = geoMatCacheRef.current;

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      disposeObjectSubtree(voxelGroup);
      disposeObjectSubtree(actorGroup);
      disposeObjectSubtree(trajectoryGroup);
      disposeObjectSubtree(camHelperGroup);
      actorRigsMap.clear();
      for (const t of boxTexMap.values()) t.dispose();
      for (const t of geoTexMap.values()) t.dispose();
      boxTexMap.clear();
      geoTexMap.clear();
      for (const entry of boxMatMap.values()) {
        if (Array.isArray(entry)) entry.forEach((m) => m.dispose());
        else entry.dispose();
      }
      for (const m of geoMatMap.values()) m.dispose();
      boxMatMap.clear();
      geoMatMap.clear();
      fallbackTexRef.current?.dispose();
      fallbackTexRef.current = null;
      Object.values(sharedGeos).forEach((g) => g.dispose());
      sharedGeosRef.current = null;
      controls.dispose();
      renderer.dispose();
    };
  }, [mutateClip, onShowToast]);

  // Toggle OrbitControls & camera marker visibility when switching Preview vs Orbit mode
  useEffect(() => {
    if (controlsRef.current) controlsRef.current.enabled = !previewMode;
    if (camHelperGroupRef.current) camHelperGroupRef.current.visible = !previewMode;
  }, [previewMode]);

  // Rebuild voxel scene using real block models, per-face textures, meta states, and special shapes
  useEffect(() => {
    const group = voxelGroupRef.current;
    const sharedGeos = sharedGeosRef.current;
    if (!group || !sharedGeos) return;

    while (group.children.length > 0) {
      const child = group.children.pop()!;
      disposeObjectSubtree(child);
    }

    const voxels = buildClipVoxelMap(clip, structuresMap, playTime);

    const isOpaqueUnitCube = (bid: string, bDef: GameBlockDef | undefined): boolean => {
      if (!bid || bid === 'air') return false;
      if (bid === 'water' || bid === 'glass' || bid.includes('glass') || bDef?.opaque === false || bDef?.fluid) return false;
      if (bDef?.shape && bDef.shape !== 'cube') return false;
      if (bDef?.model) {
        const lm = modelCacheRef.current.get(bDef.model);
        const body = lm ? getBedrockGeoBody(lm) : null;
        if (body && Array.isArray(body.bones) && body.bones.length > 0) return false;
      }
      return true;
    };

    const opaqueSet = new Set<string>();
    for (const [k, v] of voxels.entries()) {
      const bDef = blocksById.get(v.block);
      if (isOpaqueUnitCube(v.block, bDef)) opaqueSet.add(k);
    }

    interface CubeBatch {
      bid: string;
      bDef: GameBlockDef | undefined;
      sampleMeta: number;
      matrices: THREE.Matrix4[];
      instances: Array<{ bx: number; by: number; bz: number; blockId: string; meta: number }>;
    }
    const cubeBatches = new Map<string, CubeBatch>();
    const upAxis = new THREE.Vector3(0, 1, 0);
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3(1, 1, 1);

    for (const [k, v] of voxels.entries()) {
      const [bx, by, bz] = k.split(',').map(Number);
      const bid = v.block;
      if (!bid || bid === 'air') continue;
      const meta = Number(v.meta || 0);
      const facing = meta & 3;
      const bDef = blocksById.get(bid);
      const isSlab = bDef?.shape === 'slab';
      const slabState = isSlab ? meta & 3 : 0;
      const isDoubleSlab = isSlab && slabState >= 2;
      const userMeta: VhsVoxelUserMeta = { bx, by, bz, blockId: bid, meta };

      const loadedModel = bDef?.model ? modelCacheRef.current.get(bDef.model) : null;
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
          bDef?.shape !== 'door');

      if (isUnitCube) {
        if (
          isOpaqueUnitCube(bid, bDef) &&
          opaqueSet.has(`${bx + 1},${by},${bz}`) &&
          opaqueSet.has(`${bx - 1},${by},${bz}`) &&
          opaqueSet.has(`${bx},${by + 1},${bz}`) &&
          opaqueSet.has(`${bx},${by - 1},${bz}`) &&
          opaqueSet.has(`${bx},${by},${bz + 1}`) &&
          opaqueSet.has(`${bx},${by},${bz - 1}`)
        ) {
          continue;
        }
        const stateSig = hasStateDependentBoxTexture(bDef)
          ? String(bDef?.shape === 'painting' ? meta & 60 : meta & 4)
          : '0';
        const batchKey = `${bid}::${stateSig}`;
        let batch = cubeBatches.get(batchKey);
        if (!batch) {
          batch = { bid, bDef, sampleMeta: meta, matrices: [], instances: [] };
          cubeBatches.set(batchKey, batch);
        }
        tmpPos.set(bx + 0.5, by + 0.5, bz + 0.5);
        tmpQuat.setFromAxisAngle(upAxis, isDoubleSlab ? 0 : -facing * Math.PI * 0.5);
        batch.matrices.push(new THREE.Matrix4().compose(tmpPos, tmpQuat, tmpScale));
        batch.instances.push({ bx, by, bz, blockId: bid, meta });
        continue;
      }

      const voxelRoot = new THREE.Group();
      const slabYOffset = isSlab && slabState === 1 ? 0.5 : 0;
      voxelRoot.position.set(bx + 0.5, by + slabYOffset, bz + 0.5);

      if (bDef?.shape === 'pipe') {
        if (facing === 1) voxelRoot.rotation.z = Math.PI * 0.5;
        else if (facing === 2) voxelRoot.rotation.x = Math.PI * 0.5;
        voxelRoot.position.set(bx + 0.5, by + 0.5, bz + 0.5);
      } else if (!isSlab) {
        voxelRoot.rotation.y = -facing * Math.PI * 0.5;
      }

      if (hasModelBody && body && loadedModel) {
        const [texW, texH] = getTextureSize(loadedModel);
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
        const blockSim: SimSettings = {
          renderMode,
          ambientPreset: 'studio',
          ambientBrightness: 1,
          lightsOut: false,
          retroPosterize: false,
          flashlightOn: false,
          facing: 0,
          isOpen: isBit4Active(meta),
          isTopPart: isBit8TopHead(meta),
          isPoweredOn: isBit4Active(meta),
          hasBlade: (meta & 1) !== 0,
          variantIndex: getModelVariantIndex(bDef, meta),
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

        const primaryUrl = bDef?.entityRender
          ? `/assets/textures/entities/${encodeURIComponent(resolveEntityTextureFile(bDef, meta))}`
          : `/assets/textures/blocks/${encodeURIComponent(resolveBlockPrimaryTex(bDef, meta) || `${bDef?.id}.png`)}`;

        const boneGroups = new Map<string, { boneGroup: THREE.Group; pivotOffsetGroup: THREE.Group; parent?: string }>();
        for (const bone of body.bones) {
          const boneGroup = new THREE.Group();
          const piv = bone.pivot || [0, 0, 0];
          const px = Number(piv[0]) || 0;
          const py = Number(piv[1]) || 0;
          const pz = Number(piv[2]) || 0;
          boneGroup.position.set(px / 16, py / 16, pz / 16);
          const rot = bone.rotation || [0, 0, 0];
          boneGroup.rotation.set(
            (Number(rot[0]) || 0) * DEG_TO_RAD,
            (Number(rot[1]) || 0) * DEG_TO_RAD,
            (Number(rot[2]) || 0) * DEG_TO_RAD,
            'ZYX'
          );

          const pivotOffsetGroup = new THREE.Group();
          pivotOffsetGroup.position.set(-px / 16, -py / 16, -pz / 16);
          boneGroup.add(pivotOffsetGroup);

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
              const url =
                texKey === '__primary__'
                  ? primaryUrl
                  : `/assets/textures/blocks/${encodeURIComponent(texKey)}`;
              const mat = getCachedGeoMat(url, bDef?.lightLevel || 0);
              const mesh = new THREE.Mesh(geom, mat);
              mesh.userData = { ...userMeta, __sharedMat: true };
              pivotOffsetGroup.add(mesh);
            }
          }

          boneGroups.set(bone.name, { boneGroup, pivotOffsetGroup, parent: bone.parent });
        }

        for (const entry of boneGroups.values()) {
          if (entry.parent && boneGroups.has(entry.parent)) {
            boneGroups.get(entry.parent)!.pivotOffsetGroup.add(entry.boneGroup);
          } else {
            voxelRoot.add(entry.boneGroup);
          }
        }
      } else if (bDef?.shape === 'pipe') {
        const pipeKey = `pipe::${bid}`;
        let mat = boxMatCacheRef.current.get(pipeKey) as THREE.MeshLambertMaterial | undefined;
        if (!mat) {
          const tf = resolveBlockPrimaryTex(bDef, meta);
          const tex = tf ? getBoxTexture(`/assets/textures/blocks/${encodeURIComponent(tf)}`) : undefined;
          mat = new THREE.MeshLambertMaterial({
            map: tex,
            color: tex ? 0xffffff : new THREE.Color(blockColorHex(bDef)),
          });
          boxMatCacheRef.current.set(pipeKey, mat);
        }
        const mesh = new THREE.Mesh(sharedGeos.pipeCyl, mat);
        mesh.userData = { ...userMeta, __sharedGeo: true, __sharedMat: true };
        voxelRoot.add(mesh);
      } else if (bDef?.shape === 'cross') {
        const crossKey = `cross::${bid}`;
        let mat = boxMatCacheRef.current.get(crossKey) as THREE.MeshLambertMaterial | undefined;
        if (!mat) {
          const tf = resolveBlockPrimaryTex(bDef, meta);
          const tex = tf ? getBoxTexture(`/assets/textures/blocks/${encodeURIComponent(tf)}`) : undefined;
          mat = new THREE.MeshLambertMaterial({
            map: tex,
            color: tex ? 0xffffff : 0x52a84b,
            transparent: true,
            alphaTest: 0.35,
            side: THREE.DoubleSide,
          });
          boxMatCacheRef.current.set(crossKey, mat);
        }
        for (const ang of [Math.PI * 0.25, -Math.PI * 0.25]) {
          const p = new THREE.Mesh(sharedGeos.crossPlane, mat);
          p.position.y = 0.48;
          p.rotation.y = ang;
          p.userData = { ...userMeta, __sharedGeo: true, __sharedMat: true };
          voxelRoot.add(p);
        }
      } else if (bDef?.shape === 'fluid') {
        const fluidKey = `fluid::${bid}`;
        let mat = boxMatCacheRef.current.get(fluidKey) as THREE.MeshLambertMaterial | undefined;
        if (!mat) {
          const tf = resolveBlockPrimaryTex(bDef, meta);
          const tex = tf ? getBoxTexture(`/assets/textures/blocks/${encodeURIComponent(tf)}`) : undefined;
          mat = new THREE.MeshLambertMaterial({
            map: tex,
            color: tex ? 0x67e8f9 : 0x06b6d4,
            transparent: true,
            opacity: 0.72,
          });
          boxMatCacheRef.current.set(fluidKey, mat);
        }
        const m = new THREE.Mesh(sharedGeos.fluidBox, mat);
        m.position.y = 0.44;
        m.userData = { ...userMeta, __sharedGeo: true, __sharedMat: true };
        voxelRoot.add(m);
      } else {
        const isDoor = bDef?.shape === 'door';
        const h = isSlab ? 0.5 : 1.0;
        const geom = isSlab ? sharedGeos.slabBox : isDoor ? sharedGeos.doorBox : sharedGeos.unitBox;
        const mats = getCachedBoxMats(bid, bDef, meta);
        const mesh = new THREE.Mesh(geom, mats);
        if (isDoor && isBit4Active(meta)) {
          mesh.rotation.y = Math.PI * 0.5;
          mesh.position.set(-0.41, h / 2, 0.0);
        } else {
          mesh.position.set(0, h / 2, isDoor ? -0.41 : 0);
        }
        mesh.userData = { ...userMeta, __sharedGeo: true, __sharedMat: true };
        voxelRoot.add(mesh);
      }

      group.add(voxelRoot);
    }

    for (const batch of cubeBatches.values()) {
      const count = batch.matrices.length;
      if (count === 0) continue;
      const mats = getCachedBoxMats(batch.bid, batch.bDef, batch.sampleMeta);
      const instMesh = new THREE.InstancedMesh(sharedGeos.unitBox, mats, count);
      for (let i = 0; i < count; i++) instMesh.setMatrixAt(i, batch.matrices[i]);
      instMesh.instanceMatrix.needsUpdate = true;
      instMesh.userData = {
        bx: batch.instances[0].bx,
        by: batch.instances[0].by,
        bz: batch.instances[0].bz,
        blockId: batch.bid,
        meta: batch.sampleMeta,
        instances: batch.instances,
        __sharedGeo: true,
        __sharedMat: true,
      };
      group.add(instMesh);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.stage, eventStepSignature, structuresMap, blocksById, assetVersion, getBoxTexture, getCachedBoxMats, getCachedGeoMat]);

  // Build & pose persistent articulated entity rigs (with real .geo.json, textures, .animation.json & NPC held weapons)
  useEffect(() => {
    const group = actorGroupRef.current;
    const trajGroup = trajectoryGroupRef.current;
    const sharedGeos = sharedGeosRef.current;
    if (!group || !trajGroup || !sharedGeos) return;

    const rigs = actorRigsRef.current;
    const activeActors = clip.actors || [];
    const activeKeys = new Set<string>();

    const buildRig = (actor: VhsActorSpec, rigKey: string): ActorRigEntry => {
      const eDef = entitiesById.get(actor.entityId);
      const loadedGeo = eDef?.model ? modelCacheRef.current.get(eDef.model) : null;
      const body = loadedGeo ? getBedrockGeoBody(loadedGeo) : null;
      const loadedAnims = eDef?.animation ? animCacheRef.current.get(eDef.animation) || null : null;

      const holder = new THREE.Group();
      holder.userData = { actorId: actor.id };

      const rigRoot = new THREE.Group();
      // Bedrock models face -Z; rotate 180 deg around Y so yaw=0 faces +Z (matching scripts/mobs.js)
      rigRoot.rotation.y = Math.PI;
      rigRoot.userData = { actorId: actor.id };
      holder.add(rigRoot);

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      });
      const selectRing = new THREE.Mesh(sharedGeos.selectRing, ringMat);
      selectRing.position.y = 0.04;
      selectRing.userData = { __sharedGeo: true };
      holder.add(selectRing);

      const height = eDef?.hitbox?.height ?? (actor.entityId === 'hound' ? 0.95 : actor.entityId === 'warden' ? 2.4 : 1.85);
      const arrow = new THREE.ArrowHelper(
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(0, height * 0.65, 0),
        1.15,
        0xfef08a,
        0.26,
        0.18
      );
      holder.add(arrow);

      const bones: ActorBoneNode[] = [];
      const bonesByName = new Map<string, ActorBoneNode>();
      const materials: THREE.ShaderMaterial[] = [];

      const ea = eDef?.emissiveAnim;
      const eaObj = ea && typeof ea === 'object' ? ea : null;
      const emissiveAnimEnabled = Boolean(ea);
      const emissiveAnimSpeed = eaObj && typeof eaObj.speed === 'number' && Number.isFinite(eaObj.speed) ? eaObj.speed : 1.0;
      const emissiveAnimChance = eaObj && typeof eaObj.activeChance === 'number' && Number.isFinite(eaObj.activeChance) ? eaObj.activeChance : 0.55;
      const emissiveAnimMin = eaObj && typeof eaObj.minBrightness === 'number' && Number.isFinite(eaObj.minBrightness) ? eaObj.minBrightness : 0.08;
      const emissiveAlphaMode =
        eDef?.emissiveAlpha === 'cutout' || eDef?.emissiveAlpha === 'alpha_test'
          ? 2.0
          : eDef?.emissiveAlpha
            ? 1.0
            : 0.0;
      const emissiveBoost =
        typeof eDef?.emissiveIntensity === 'number' && Number.isFinite(eDef.emissiveIntensity)
          ? Math.max(0.5, Math.min(2.0, eDef.emissiveIntensity))
          : 1.15;

      let texW = 64;
      let texH = 64;
      let isFallback = false;

      if (body && loadedGeo && Array.isArray(body.bones) && body.bones.length > 0) {
        [texW, texH] = getTextureSize(loadedGeo);
        const texFile = eDef?.texture || `${actor.entityId}.png`;
        const texUrl = `/assets/textures/entities/${encodeURIComponent(texFile)}`;
        const tex = getGeoTexture(texUrl);
        const mat = createInGameMaterial(tex);
        mat.uniforms.uHasTex.value = 1.0;
        mat.uniforms.uAmbientColor.value.set(0.85, 0.85, 0.88);
        mat.uniforms.uWorldLightColor.value.set(0.38, 0.38, 0.4);
        mat.uniforms.uEmissiveAlpha.value = emissiveAlphaMode;
        mat.uniforms.uEmissiveBoost.value = emissiveBoost;
        mat.uniforms.uTexSize.value.set(texW, texH);
        if (emissiveAnimEnabled) {
          mat.uniforms.uEmissiveAnim.value.set(1.0, emissiveAnimSpeed, emissiveAnimChance, emissiveAnimMin);
        }
        materials.push(mat);

        const entitySim: SimSettings = {
          renderMode: 'entity_bedrock',
          ambientPreset: 'studio',
          ambientBrightness: 1,
          lightsOut: false,
          retroPosterize: false,
          flashlightOn: false,
          facing: 0,
          isOpen: false,
          isTopPart: false,
          isPoweredOn: false,
          hasBlade: false,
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

        for (const bone of body.bones) {
          const boneGroup = new THREE.Group();
          boneGroup.name = bone.name;
          const piv = bone.pivot || [0, 0, 0];
          const px = -(Number(piv[0]) || 0);
          const py = Number(piv[1]) || 0;
          const pz = Number(piv[2]) || 0;

          const pivotOffsetGroup = new THREE.Group();
          pivotOffsetGroup.position.set(-px / 16, -py / 16, -pz / 16);
          boneGroup.add(pivotOffsetGroup);

          for (const cube of bone.cubes || []) {
            const buckets = buildCubeGeometryBuckets(cube, bone, texW, texH, 'entity_bedrock', null, entitySim, 0);
            for (const geom of buckets.values()) {
              const mesh = new THREE.Mesh(geom, mat);
              mesh.userData = { actorId: actor.id, __sharedMat: true };
              pivotOffsetGroup.add(mesh);
            }
          }

          const node: ActorBoneNode = { bone, boneGroup, pivotOffsetGroup, parent: bone.parent };
          bones.push(node);
          bonesByName.set(bone.name, node);
        }

        for (const node of bones) {
          if (node.parent && bonesByName.has(node.parent)) {
            bonesByName.get(node.parent)!.pivotOffsetGroup.add(node.boneGroup);
          } else {
            rigRoot.add(node.boneGroup);
          }
        }
      } else {
        isFallback = true;
        const width = eDef?.hitbox?.width ?? (actor.entityId === 'hound' ? 0.75 : actor.entityId === 'warden' ? 0.95 : 0.65);
        const fbGeo = new THREE.BoxGeometry(width, height, width * 0.75);
        const fbMat = new THREE.MeshLambertMaterial({ color: 0x64748b });
        const fbMesh = new THREE.Mesh(fbGeo, fbMat);
        fbMesh.position.y = height * 0.5;
        fbMesh.userData = { actorId: actor.id };
        rigRoot.add(fbMesh);
      }

      // Attach held weapon preview (flashlight/pistol/etc.) on NPC actors
      let heldItemAttached = false;
      const weaponId = actor.weapon || '';
      if (weaponId && !isFallback && actor.entityId === 'npc') {
        const wDef = itemsById.get(weaponId);
        const anchorNode = bonesByName.get('rightItem') || bonesByName.get('right_arm') || null;
        if (wDef && anchorNode) {
          const tp =
            wDef.thirdPersonTransform ||
            catalog?.itemTransforms?.items?.[weaponId] ||
            (wDef.transformType ? catalog?.itemTransforms?.types?.[wDef.transformType] : undefined);
          const itemHolder = new THREE.Group();
          itemHolder.position.set(
            tp?.offset?.[0] ?? 0.344,
            tp?.offset?.[1] ?? 0.78,
            tp?.offset?.[2] ?? -0.14
          );
          if (tp?.rotation) {
            itemHolder.rotation.set(
              (tp.rotation[0] || 0) * DEG_TO_RAD,
              (tp.rotation[1] || 0) * DEG_TO_RAD,
              (tp.rotation[2] || 0) * DEG_TO_RAD,
              'YXZ'
            );
          }
          const s = tp?.scale || [0.9, 0.9, 0.9];
          itemHolder.scale.set(s[0] ?? 1, s[1] ?? 1, s[2] ?? 1);

          const wGeo = wDef.model ? modelCacheRef.current.get(wDef.model) : null;
          if (wDef.model && wGeo) {
            const geom = buildHeldItem3DModelGeometry(wGeo, 0.42, weaponId === 'flashlight');
            if (geom) {
              const texFile = wDef.modelTexture || wDef.texture || '';
              const url = texFile ? `/assets/textures/items/${encodeURIComponent(texFile)}` : '';
              if (!fallbackTexRef.current) fallbackTexRef.current = createMissingCheckerTexture();
              const mat = createInGameMaterial(url ? getGeoTexture(url) : fallbackTexRef.current);
              mat.uniforms.uHasTex.value = url ? 1.0 : 0.0;
              mat.uniforms.uAmbientColor.value.set(0.85, 0.85, 0.88);
              mat.uniforms.uWorldLightColor.value.set(0.38, 0.38, 0.4);
              materials.push(mat);
              const mesh = new THREE.Mesh(geom, mat);
              mesh.userData = { actorId: actor.id, __sharedMat: true };
              itemHolder.add(mesh);
              anchorNode.pivotOffsetGroup.add(itemHolder);
              heldItemAttached = true;
            }
          } else if (wDef.texture) {
            const url = `/assets/textures/items/${encodeURIComponent(wDef.texture)}`;
            const cachedPix = spritePixelsCacheRef.current.get(url);
            const geom = cachedPix
              ? buildExtrudedSpriteGeometry(cachedPix.pixels, cachedPix.w, cachedPix.h, 0.44)
              : buildFlatSpriteGeometry(0.44);
            const mat = createInGameMaterial(getGeoTexture(url));
            mat.uniforms.uHasTex.value = 1.0;
            mat.uniforms.uAmbientColor.value.set(0.85, 0.85, 0.88);
            mat.uniforms.uWorldLightColor.value.set(0.38, 0.38, 0.4);
            materials.push(mat);
            const mesh = new THREE.Mesh(geom, mat);
            mesh.userData = { actorId: actor.id, __sharedMat: true };
            itemHolder.add(mesh);
            anchorNode.pivotOffsetGroup.add(itemHolder);
            heldItemAttached = true;
          }
        }
      }

      return {
        key: rigKey,
        actorId: actor.id,
        entityId: actor.entityId,
        weaponId,
        isFallback,
        holder,
        rigRoot,
        selectRing,
        arrow,
        bones,
        bonesByName,
        materials,
        animsMap: loadedAnims,
        emissiveAnimEnabled,
        emissiveAnimSpeed,
        emissiveAnimChance,
        emissiveAnimMin,
        texW,
        texH,
        heldItemAttached,
      };
    };

    // Dispose removed actors or actors whose model/animation/weapon loaded/changed
    for (const actor of activeActors) {
      const eDef = entitiesById.get(actor.entityId);
      const hasGeo = Boolean(eDef?.model && modelCacheRef.current.get(eDef.model));
      const hasAnim = Boolean(eDef?.animation && animCacheRef.current.get(eDef.animation));
      const wDef = actor.weapon ? itemsById.get(actor.weapon) : undefined;
      const hasWeaponAsset = Boolean(
        wDef?.model
          ? modelCacheRef.current.get(wDef.model)
          : wDef?.texture && spritePixelsCacheRef.current.has(`/assets/textures/items/${encodeURIComponent(wDef.texture)}`)
      );
      const rigKey = `${actor.id}::${actor.entityId}::${actor.weapon || ''}::${hasGeo ? 1 : 0}::${hasAnim ? 1 : 0}::${hasWeaponAsset ? 1 : 0}`;
      activeKeys.add(rigKey);

      let rig = rigs.get(rigKey);
      if (!rig) {
        rig = buildRig(actor, rigKey);
        rigs.set(rigKey, rig);
        group.add(rig.holder);
      }

      // Pose actor at current playTime
      const pose = sampleActorPose(actor, playTime);
      const isSel = actor.id === selectedActorId;
      rig.holder.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);
      rig.holder.rotation.y = pose.yaw;
      rig.selectRing.visible = isSel && !previewMode;
      rig.arrow.visible = isSel && !previewMode;

      if (!rig.isFallback && rig.bones.length > 0) {
        const animClip = resolveEntityAnimClip(eDef, rig.animsMap, pose.animState);
        const isMoving = pose.animState === 'walk' || pose.animState === 'run' || pose.animState === 'chase' || pose.speed > 0.08;
        const rawT = pose.frozen ? 0 : Math.max(0, playTime - pose.stateStartTime);
        const shouldLoop = Boolean(
          animClip?.loop ||
            pose.animState === 'idle' ||
            pose.animState === 'walk' ||
            pose.animState === 'run' ||
            pose.animState === 'chase'
        );
        const clipTime = animClip
          ? animClip.length > 0
            ? shouldLoop
              ? rawT % animClip.length
              : Math.min(rawT, animClip.length)
            : 0
          : 0;

        const molangCtx: MolangContext = {
          animTime: clipTime,
          lifeTime: playTime,
          groundSpeed: pose.frozen ? 0 : pose.speed || (isMoving ? 2.8 : 0),
          movementSpeed: pose.frozen ? 0 : pose.speed || (isMoving ? 2.8 : 0),
          modifiedMoveSpeed: pose.frozen ? 0 : pose.speed || (isMoving ? 2.8 : 0),
          walkDistance: pose.frozen ? 0 : rawT * (pose.speed || (isMoving ? 2.2 : 0)),
          verticalSpeed: 0,
          isOnGround: pose.onGround,
          isMoving: !pose.frozen && isMoving,
          isInWater: false,
          isFrozen: pose.frozen,
          isAggro: pose.aggro,
          hurtTime: 0,
          yawSpeed: 0,
        };

        const layers = animClip ? [{ anim: animClip, time: clipTime, weight: 1.0, ctx: molangCtx }] : [];
        const rawHeadDelta = Math.atan2(Math.sin(pose.headYaw - pose.yaw), Math.cos(pose.headYaw - pose.yaw));
        const clampedHeadDelta = Math.max(-1.05, Math.min(1.05, rawHeadDelta));

        for (const node of rig.bones) {
          const bPose = evaluateBoneTransform(node.bone, layers, molangCtx, true);
          node.boneGroup.position.set(bPose.position[0], bPose.position[1], bPose.position[2]);
          const extraHeadYaw = node.bone.name === 'head' ? -clampedHeadDelta : 0;
          node.boneGroup.rotation.set(bPose.rotation[0], bPose.rotation[1] + extraHeadYaw, bPose.rotation[2], 'ZYX');
          node.boneGroup.scale.set(bPose.scale[0], bPose.scale[1], bPose.scale[2]);
        }
      }
    }

    for (const [k, rig] of rigs.entries()) {
      if (!activeKeys.has(k)) {
        group.remove(rig.holder);
        disposeObjectSubtree(rig.holder);
        for (const m of rig.materials) m.dispose();
        rigs.delete(k);
      }
    }

    // Rebuild selected actor trajectory line
    while (trajGroup.children.length > 0) {
      const ch = trajGroup.children.pop()!;
      disposeObjectSubtree(ch);
    }
    if (!previewMode) {
      const selActor = activeActors.find((a) => a.id === selectedActorId);
      if (selActor && selActor.keyframes.length >= 2) {
        const pts = [...selActor.keyframes]
          .sort((a, b) => a.t - b.t)
          .map((k) => new THREE.Vector3(k.pos[0], k.pos[1] + 0.12, k.pos[2]));
        const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
        trajGroup.add(new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xf59e0b })));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.actors, playTime, selectedActorId, previewMode, entitiesById, itemsById, assetVersion, catalog?.itemTransforms, getGeoTexture]);

  // Update camera shot frustum markers
  useEffect(() => {
    const group = camHelperGroupRef.current;
    if (!group) return;
    while (group.children.length > 0) group.remove(group.children.pop()!);
    for (let i = 0; i < (clip.cameras || []).length; i++) {
      const cam = clip.cameras[i];
      const active = playTime >= cam.t && playTime < (cam.end ?? clip.duration);
      const col = active ? 0x10b981 : i === selectedCamIdx ? 0x38bdf8 : 0x64748b;
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.35, 0.65), new THREE.MeshBasicMaterial({ color: col }));
      box.position.set(cam.pos[0], cam.pos[1], cam.pos[2]);
      box.lookAt(cam.target[0], cam.target[1], cam.target[2]);
      group.add(box);
      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(cam.pos[0], cam.pos[1], cam.pos[2]),
        new THREE.Vector3(cam.target[0], cam.target[1], cam.target[2]),
      ]);
      group.add(new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: active ? 0.9 : 0.35 })));
    }
  }, [clip.cameras, clip.duration, playTime, selectedCamIdx]);

  const handleSave = async () => {
    const filename = selectedFile || `${clip.id || 'custom_vhs'}.json`;
    if (!hasGameFolder) {
      downloadJsonFile(filename, clip);
      onSaveLocalVhsTape?.(filename, clip);
      setDirty(false);
      onShowToast(`Exported ${filename}`);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/save-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'vhs_tape', file: filename, data: clip }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Failed to save VHS clip');
      onSaveLocalVhsTape?.(filename, clip);
      await onRefreshModCatalog();
      setDirty(false);
      onShowToast(`Saved data/vhs_tapes/${filename}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateNew = () => {
    const nextId = tapes.length;
    const blank = makeBlankClip(nextId);
    const file = `${blank.id}.json`;
    setSelectedFile(file);
    setClip(blank);
    setSelectedActorId(blank.actors[0]?.id || '');
    setSelectedCamIdx(0);
    setPlayTime(0);
    setDirty(true);
    onShowToast(`Created draft ${file}`);
  };

  const handleDeleteCurrent = async () => {
    if (!selectedFile || !hasGameFolder) return;
    try {
      const res = await fetch('/api/delete-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'vhs_tape', file: selectedFile }),
      });
      if (!res.ok) throw new Error('Delete failed');
      await onRefreshModCatalog();
      setSelectedFile('');
      onShowToast(`Deleted ${selectedFile}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Delete failed', true);
    }
  };

  const selectedActor = clip.actors.find((a) => a.id === selectedActorId) || clip.actors[0] || null;
  const activeCam = sampleCamera(clip, playTime);
  const activeCue = clip.cues.find((c) => playTime >= c.t && playTime <= c.end)?.text || '';
  const selectedCam = clip.cameras[selectedCamIdx] || null;

  const upsertActorKeyframe = (patch: Partial<VhsActorKeyframe>) => {
    if (!selectedActor) return;
    const tSnap = round2(playTime);
    mutateClip((draft) => {
      const a = draft.actors.find((x) => x.id === selectedActor.id);
      if (!a) return;
      const curPose = sampleActorPose(a, tSnap);
      const idx = a.keyframes.findIndex((k) => Math.abs(k.t - tSnap) < 0.08);
      if (idx >= 0) {
        a.keyframes[idx] = { ...a.keyframes[idx], ...patch };
      } else {
        a.keyframes.push({
          t: tSnap,
          pos: curPose.pos.map(round2) as [number, number, number],
          yaw: round2(curPose.yaw),
          headYaw: round2(curPose.headYaw),
          animState: curPose.animState,
          speed: curPose.speed,
          frozen: curPose.frozen,
          aggro: curPose.aggro,
          ...patch,
        });
        a.keyframes.sort((x, y) => x.t - y.t);
      }
    });
  };

  const snapCamFromViewport = (which: 'start' | 'end') => {
    if (!cameraRef.current || !controlsRef.current || !selectedCam) return;
    const cp = cameraRef.current.position;
    const ct = controlsRef.current.target;
    const pos: [number, number, number] = [round2(cp.x), round2(cp.y), round2(cp.z)];
    const target: [number, number, number] = [round2(ct.x), round2(ct.y), round2(ct.z)];
    mutateClip((draft) => {
      const c = draft.cameras[selectedCamIdx];
      if (!c) return;
      if (which === 'start') {
        c.pos = pos;
        c.target = target;
      } else {
        c.posEnd = pos;
        c.targetEnd = target;
      }
    });
    onShowToast(`Captured camera ${which} pose`);
  };

  const fmtTime = (s: number) => `00:${String(Math.floor(Math.max(0, s))).padStart(2, '0')}.${Math.floor((Math.max(0, s) % 1) * 10)}`;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#0b0f17] text-slate-200 overflow-hidden">
      {/* Top Editor Sub-Toolbar */}
      <div className="h-11 px-3 border-b border-white/10 bg-[#0f1520] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Film className="w-4 h-4 text-amber-400 shrink-0" />
          <select
            value={selectedFile}
            onChange={(e) => selectTape(e.target.value)}
            className="bg-slate-900 border border-white/15 rounded px-2 py-1 text-xs font-mono text-slate-100 max-w-[260px]"
          >
            {tapes.length === 0 && <option value={selectedFile}>{clip.code} (Draft)</option>}
            {tapes.map((t) => (
              <option key={t.file} value={t.file}>
                #{String(t.data.tapeId + 1).padStart(2, '0')} {t.data.shortFallback} ({t.file})
              </option>
            ))}
          </select>
          <button type="button" onClick={handleCreateNew} className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1 border border-white/10">
            <Plus className="w-3.5 h-3.5 text-emerald-400" /> New
          </button>
          {hasGameFolder && selectedFile && (
            <button type="button" onClick={handleDeleteCurrent} className="px-2 py-1 rounded bg-slate-800 hover:bg-rose-950/60 text-xs flex items-center gap-1 border border-white/10 text-rose-300">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          {dirty && <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">UNSAVED</span>}
        </div>

        {/* Viewport Mode Controls */}
        <div className="flex items-center gap-1.5">
          {!previewMode && (
            <div className="flex items-center bg-slate-900 border border-white/10 rounded p-0.5 mr-2">
              {(
                [
                  ['orbit', 'Orbit / Pick Actor', Eye],
                  ['place', 'Place Block', Plus],
                  ['erase', 'Erase Block', Eraser],
                  ['pick', 'Eyedropper', Pipette],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  title={label}
                  onClick={() => setBlockTool(id)}
                  className={`px-2 py-1 rounded text-[11px] flex items-center gap-1 ${blockTool === id ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:text-white'}`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => setPreviewMode((p) => !p)}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 border ${previewMode ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200' : 'bg-slate-800 border-white/10 text-slate-200 hover:bg-slate-700'}`}
          >
            <Video className="w-3.5 h-3.5" /> {previewMode ? 'CCTV Preview ON' : 'CCTV Preview'}
          </button>
          <button
            type="button"
            onClick={() => downloadJsonFile(selectedFile || `${clip.id}.json`, clip)}
            className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5 text-cyan-400" /> Export
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-3 py-1 rounded bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Clip'}
          </button>
        </div>
      </div>

      {/* Main Split: Left Inspector + 3D Viewport */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Inspector Sidebar */}
        <aside className="w-80 border-r border-white/10 bg-[#0e141f] flex flex-col shrink-0 min-h-0">
          <div className="grid grid-cols-5 border-b border-white/10 text-[10px] font-semibold uppercase tracking-wide">
            {(
              [
                ['meta', 'Meta', Layers],
                ['blocks', 'Env', Sparkles],
                ['actors', 'Actors', Users],
                ['cameras', 'Cams', Camera],
                ['events', 'Events', Zap],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setLeftTab(id)}
                className={`py-2 flex flex-col items-center gap-0.5 border-b-2 transition-colors ${leftTab === id ? 'border-amber-500 text-amber-300 bg-white/[0.03]' : 'border-transparent text-slate-400 hover:text-white'}`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
            {leftTab === 'meta' && (
              <>
                <label className="block space-y-1">
                  <span className="text-slate-400 text-[11px]">Tape ID (0–7)</span>
                  <input type="number" min={0} max={7} value={clip.tapeId} onChange={(e) => mutateClip((d) => { d.tapeId = Math.max(0, Math.min(7, Number(e.target.value) || 0)); })} className="w-full bg-slate-900 border border-white/10 rounded px-2 py-1 font-mono" />
                </label>
                <label className="block space-y-1">
                  <span className="text-slate-400 text-[11px]">Short Name</span>
                  <input value={clip.shortFallback} onChange={(e) => mutateClip((d) => { d.shortFallback = e.target.value; })} className="w-full bg-slate-900 border border-white/10 rounded px-2 py-1 font-mono" />
                </label>
                <label className="block space-y-1">
                  <span className="text-slate-400 text-[11px]">Channel Header</span>
                  <input value={clip.channel} onChange={(e) => mutateClip((d) => { d.channel = e.target.value; })} className="w-full bg-slate-900 border border-white/10 rounded px-2 py-1 font-mono" />
                </label>
                <label className="block space-y-1">
                  <span className="text-slate-400 text-[11px]">Date Stamp</span>
                  <input value={clip.dateStamp} onChange={(e) => mutateClip((d) => { d.dateStamp = e.target.value; })} className="w-full bg-slate-900 border border-white/10 rounded px-2 py-1 font-mono" />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-slate-400 text-[11px]">Duration (s)</span>
                    <input type="number" min={2} max={120} step={0.5} value={clip.duration} onChange={(e) => mutateClip((d) => { d.duration = Math.max(2, Number(e.target.value) || 20); })} className="w-full bg-slate-900 border border-white/10 rounded px-2 py-1 font-mono" />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-emerald-400 text-[11px]">Lock Time (s)</span>
                    <input type="number" min={0.5} max={clip.duration} step={0.2} value={clip.lockTime} onChange={(e) => mutateClip((d) => { const v = Math.max(0.5, Math.min(d.duration, Number(e.target.value) || 10)); d.lockTime = v; d.anomalyTime = v; })} className="w-full bg-slate-900 border border-emerald-500/30 rounded px-2 py-1 font-mono" />
                  </label>
                </div>
                <div className="text-[11px] text-slate-400 bg-slate-900/70 rounded p-2 border border-white/5 space-y-1">
                  <div>Boxes: <strong className="text-slate-200">{clip.stage.boxes?.length || 0}</strong></div>
                  <div>Single Blocks: <strong className="text-slate-200">{clip.stage.blocks?.length || 0}</strong></div>
                  <div>Structures: <strong className="text-slate-200">{clip.stage.structures?.length || 0}</strong></div>
                </div>
              </>
            )}

            {leftTab === 'blocks' && (
              <>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-2" />
                  <input value={blockSearch} onChange={(e) => setBlockSearch(e.target.value)} placeholder="Search blocks..." className="w-full bg-slate-900 border border-white/10 rounded pl-7 pr-2 py-1 text-xs" />
                </div>
                <div className="text-[11px] text-slate-400">
                  Active brush: <span className="font-mono text-amber-300">{selectedBlockId}</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 max-h-64 overflow-y-auto pr-1">
                  {filteredBlocks.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => { setSelectedBlockId(b.id); setBlockTool('place'); }}
                      className={`p-1.5 rounded border text-left text-[10px] truncate flex items-center gap-1.5 ${selectedBlockId === b.id ? 'border-amber-400 bg-amber-500/15 text-amber-100' : 'border-white/10 bg-slate-900/70 hover:bg-slate-800'}`}
                    >
                      <span className="w-3 h-3 rounded-sm shrink-0 border border-white/20" style={{ backgroundColor: blockColorHex(b) }} />
                      <span className="truncate">{b.id}</span>
                    </button>
                  ))}
                </div>
                <div className="pt-2 border-t border-white/10 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-300">Stamp Game Structure</div>
                  <div className="flex gap-1.5">
                    <select id="rf-vhs-struct" defaultValue={modCatalog?.structures[0]?.data.id || ''} className="flex-1 bg-slate-900 border border-white/10 rounded px-2 py-1 text-[11px] font-mono">
                      {(modCatalog?.structures || []).map((s) => (
                        <option key={s.data.id} value={s.data.id}>{s.data.id}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const sel = (document.getElementById('rf-vhs-struct') as HTMLSelectElement | null)?.value;
                        if (!sel) return;
                        mutateClip((d) => {
                          d.stage.structures = [...(d.stage.structures || []), { id: sel, pos: [0, 5, 0], rot: 0 }];
                        });
                        onShowToast(`Stamped ${sel} at [0, 5, 0]`);
                      }}
                      className="px-2 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px]"
                    >
                      Add
                    </button>
                  </div>
                  {(clip.stage.structures || []).map((st, idx) => (
                    <div key={`${st.id}_${idx}`} className="flex items-center gap-1 bg-slate-900/80 border border-white/10 rounded p-1 text-[10px]">
                      <span className="truncate flex-1 font-mono">{st.id}</span>
                      {[0, 1, 2].map((ax) => (
                        <input
                          key={ax}
                          type="number"
                          value={st.pos[ax]}
                          onChange={(e) => mutateClip((d) => { d.stage.structures![idx].pos[ax] = Number(e.target.value) || 0; })}
                          className="w-10 bg-slate-950 border border-white/10 rounded px-1 font-mono"
                        />
                      ))}
                      <button type="button" onClick={() => mutateClip((d) => { d.stage.structures!.splice(idx, 1); })} className="text-rose-400 hover:text-rose-300 px-1"><Trash2 className="w-3 h-3" /></button>
                    </div>
                  ))}
                </div>
              </>
            )}

            {leftTab === 'actors' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-300">Scene Actors ({clip.actors.length})</span>
                  <button
                    type="button"
                    onClick={() => {
                      const newId = `actor_${clip.actors.length + 1}`;
                      mutateClip((d) => {
                        d.actors.push({
                          id: newId,
                          entityId: 'stalker',
                          pos: [0.5, 5, 0.5],
                          yaw: 0,
                          headYaw: 0,
                          onGround: true,
                          keyframes: [{ t: round2(playTime), pos: [0.5, 5, 0.5], yaw: 0, animState: 'idle', speed: 0 }],
                        });
                      });
                      setSelectedActorId(newId);
                    }}
                    className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Actor
                  </button>
                </div>
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {clip.actors.map((a) => (
                    <div
                      key={a.id}
                      onClick={() => setSelectedActorId(a.id)}
                      className={`p-1.5 rounded border cursor-pointer flex items-center justify-between ${a.id === selectedActor?.id ? 'border-amber-400 bg-amber-500/15' : 'border-white/10 bg-slate-900/70 hover:bg-slate-800'}`}
                    >
                      <span className="font-mono text-[11px]">{a.id} <span className="text-slate-400">({a.entityId})</span></span>
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          mutateClip((d) => { d.actors = d.actors.filter((x) => x.id !== a.id); });
                        }}
                        className="text-rose-400 hover:text-rose-300"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>

                {selectedActor && (() => {
                  const pose = sampleActorPose(selectedActor, playTime);
                  return (
                    <div className="pt-2 border-t border-white/10 space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Entity</span>
                          <select
                            value={selectedActor.entityId}
                            onChange={(e) => mutateClip((d) => { const a = d.actors.find((x) => x.id === selectedActor.id); if (a) a.entityId = e.target.value; })}
                            className="w-full bg-slate-900 border border-white/10 rounded px-1.5 py-1 text-[11px] font-mono"
                          >
                            {(catalog?.entities || []).map((ent) => (
                              <option key={ent.id} value={ent.id}>{ent.id}</option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Weapon (NPC)</span>
                          <select
                            value={selectedActor.weapon || ''}
                            onChange={(e) => mutateClip((d) => { const a = d.actors.find((x) => x.id === selectedActor.id); if (a) a.weapon = e.target.value || undefined; })}
                            className="w-full bg-slate-900 border border-white/10 rounded px-1.5 py-1 text-[11px] font-mono"
                          >
                            <option value="">None</option>
                            <option value="flashlight">flashlight</option>
                            <option value="pistol">pistol</option>
                            <option value="shotgun">shotgun</option>
                            <option value="rifle">rifle</option>
                            <option value="bat">bat</option>
                          </select>
                        </label>
                      </div>

                      <div className="text-[10px] text-amber-300 font-semibold">Pose @ {fmtTime(playTime)} (auto-keys)</div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                          <label key={axis} className="space-y-0.5">
                            <span className="text-[10px] text-slate-400">{axis}</span>
                            <input
                              type="number"
                              step={0.25}
                              value={round2(pose.pos[i])}
                              onChange={(e) => {
                                const nextPos = [...pose.pos] as [number, number, number];
                                nextPos[i] = Number(e.target.value) || 0;
                                upsertActorKeyframe({ pos: nextPos });
                              }}
                              className="w-full bg-slate-900 border border-white/10 rounded px-1.5 py-1 font-mono text-[11px]"
                            />
                          </label>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Anim State</span>
                          <select
                            value={pose.animState}
                            onChange={(e) => upsertActorKeyframe({ animState: e.target.value })}
                            className="w-full bg-slate-900 border border-white/10 rounded px-1.5 py-1 font-mono text-[11px]"
                          >
                            {ANIM_STATES.map((st) => <option key={st} value={st}>{st}</option>)}
                          </select>
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[10px] text-slate-400">Yaw (rad)</span>
                          <input type="number" step={0.1} value={round2(pose.yaw)} onChange={(e) => upsertActorKeyframe({ yaw: Number(e.target.value) || 0 })} className="w-full bg-slate-900 border border-white/10 rounded px-1.5 py-1 font-mono text-[11px]" />
                        </label>
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <button type="button" onClick={() => upsertActorKeyframe({ frozen: !pose.frozen })} className={`px-2 py-1 rounded text-[10px] border ${pose.frozen ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200' : 'bg-slate-900 border-white/10 text-slate-400'}`}>Frozen</button>
                        <button type="button" onClick={() => upsertActorKeyframe({ aggro: !pose.aggro })} className={`px-2 py-1 rounded text-[10px] border ${pose.aggro ? 'bg-rose-500/20 border-rose-400 text-rose-200' : 'bg-slate-900 border-white/10 text-slate-400'}`}>Aggro</button>
                        <button type="button" onClick={() => upsertActorKeyframe({ attack: 0.45 })} className="px-2 py-1 rounded text-[10px] border bg-amber-500/15 border-amber-500/40 text-amber-200">+ Attack</button>
                        <button type="button" onClick={() => upsertActorKeyframe({ shoot: 0.24 })} className="px-2 py-1 rounded text-[10px] border bg-slate-800 border-white/15 text-slate-200">+ Shoot</button>
                      </div>
                      <div className="pt-1 flex gap-1.5">
                        <button type="button" onClick={() => upsertActorKeyframe({})} className="flex-1 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-medium">Set Keyframe Here</button>
                        <button
                          type="button"
                          onClick={() => mutateClip((d) => {
                            const a = d.actors.find((x) => x.id === selectedActor.id);
                            if (a && a.keyframes.length > 1) {
                              a.keyframes = a.keyframes.filter((k) => Math.abs(k.t - playTime) > 0.12);
                            }
                          })}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-rose-950/60 text-rose-300 text-[11px] border border-white/10"
                        >
                          Del Key
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </>
            )}

            {leftTab === 'cameras' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-300">CCTV Shots ({clip.cameras.length})</span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextIdx = clip.cameras.length;
                      mutateClip((d) => {
                        d.cameras.push({
                          t: round2(playTime),
                          end: round2(Math.min(d.duration, playTime + 5)),
                          label: `CAM-${nextIdx + 1} // ANGLE`,
                          pos: [8, 8.5, -8],
                          target: [0, 5.8, 0],
                          shake: 0.015,
                          glitch: 0.16,
                        });
                      });
                      setSelectedCamIdx(nextIdx);
                    }}
                    className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Shot
                  </button>
                </div>
                <div className="space-y-1">
                  {clip.cameras.map((c, i) => (
                    <div
                      key={`${c.label}_${i}`}
                      onClick={() => { setSelectedCamIdx(i); setPlayTime(c.t); }}
                      className={`p-1.5 rounded border cursor-pointer flex items-center justify-between text-[11px] ${i === selectedCamIdx ? 'border-emerald-400 bg-emerald-500/15' : 'border-white/10 bg-slate-900/70'}`}
                    >
                      <span className="truncate font-mono">{c.label} <span className="text-slate-400">({c.t}–{c.end}s)</span></span>
                      {clip.cameras.length > 1 && (
                        <button type="button" onClick={(ev) => { ev.stopPropagation(); mutateClip((d) => { d.cameras.splice(i, 1); }); setSelectedCamIdx(0); }} className="text-rose-400"><Trash2 className="w-3 h-3" /></button>
                      )}
                    </div>
                  ))}
                </div>
                {selectedCam && (
                  <div className="pt-2 border-t border-white/10 space-y-2">
                    <input value={selectedCam.label} onChange={(e) => mutateClip((d) => { d.cameras[selectedCamIdx].label = e.target.value; })} className="w-full bg-slate-900 border border-white/10 rounded px-2 py-1 font-mono text-[11px]" />
                    <div className="grid grid-cols-2 gap-1.5">
                      <label className="space-y-0.5"><span className="text-[10px] text-slate-400">Start (s)</span><input type="number" step={0.2} value={selectedCam.t} onChange={(e) => mutateClip((d) => { d.cameras[selectedCamIdx].t = Number(e.target.value) || 0; })} className="w-full bg-slate-900 border border-white/10 rounded px-1.5 py-1 font-mono" /></label>
                      <label className="space-y-0.5"><span className="text-[10px] text-slate-400">End (s)</span><input type="number" step={0.2} value={selectedCam.end} onChange={(e) => mutateClip((d) => { d.cameras[selectedCamIdx].end = Number(e.target.value) || d.duration; })} className="w-full bg-slate-900 border border-white/10 rounded px-1.5 py-1 font-mono" /></label>
                      <label className="space-y-0.5"><span className="text-[10px] text-slate-400">Shake</span><input type="number" step={0.005} min={0} max={0.3} value={selectedCam.shake ?? 0} onChange={(e) => mutateClip((d) => { d.cameras[selectedCamIdx].shake = Number(e.target.value) || 0; })} className="w-full bg-slate-900 border border-white/10 rounded px-1.5 py-1 font-mono" /></label>
                      <label className="space-y-0.5"><span className="text-[10px] text-slate-400">Glitch</span><input type="number" step={0.05} min={0} max={1} value={selectedCam.glitch ?? 0.14} onChange={(e) => mutateClip((d) => { d.cameras[selectedCamIdx].glitch = Number(e.target.value) || 0; })} className="w-full bg-slate-900 border border-white/10 rounded px-1.5 py-1 font-mono" /></label>
                    </div>
                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-slate-400">Follow Actor (optional)</span>
                      <select value={selectedCam.followActor || ''} onChange={(e) => mutateClip((d) => { d.cameras[selectedCamIdx].followActor = e.target.value || undefined; })} className="w-full bg-slate-900 border border-white/10 rounded px-1.5 py-1 font-mono text-[11px]">
                        <option value="">Manual Target</option>
                        {clip.actors.map((a) => <option key={a.id} value={a.id}>{a.id}</option>)}
                      </select>
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button type="button" onClick={() => snapCamFromViewport('start')} className="py-1 rounded bg-cyan-600/80 hover:bg-cyan-500 text-white text-[10px]">Snap Start from View</button>
                      <button type="button" onClick={() => snapCamFromViewport('end')} className="py-1 rounded bg-cyan-600/60 hover:bg-cyan-500 text-white text-[10px]">Snap End from View</button>
                    </div>
                  </div>
                )}
              </>
            )}

            {leftTab === 'events' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-300">Timeline Events ({clip.events.length})</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => mutateClip((d) => { d.events.push({ t: round2(playTime), kind: 'sound', sound: modCatalog?.sounds[0]?.key || 'power_down', volume: 0.7 }); })}
                      className="px-1.5 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-[10px]"
                    >
                      + SFX
                    </button>
                    <button
                      type="button"
                      onClick={() => mutateClip((d) => { d.events.push({ t: round2(playTime), kind: 'particle', effect: 'electrical_spark', pos: [0.5, 6.2, 0.5] }); })}
                      className="px-1.5 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-[10px]"
                    >
                      + FX
                    </button>
                  </div>
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {clip.events.map((ev, idx) => (
                    <div key={idx} className="p-1.5 rounded bg-slate-900/80 border border-white/10 space-y-1 text-[10px]">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-amber-300 uppercase">{ev.kind}</span>
                        <input type="number" step={0.1} value={ev.t} onChange={(e) => mutateClip((d) => { d.events[idx].t = Number(e.target.value) || 0; })} className="w-14 bg-slate-950 border border-white/10 rounded px-1 font-mono" />
                        <button type="button" onClick={() => mutateClip((d) => { d.events.splice(idx, 1); })} className="text-rose-400"><Trash2 className="w-3 h-3" /></button>
                      </div>
                      {ev.kind === 'sound' && (
                        <input value={ev.sound || ''} onChange={(e) => mutateClip((d) => { d.events[idx].sound = e.target.value; })} className="w-full bg-slate-950 border border-white/10 rounded px-1.5 py-0.5 font-mono" placeholder="sound key" />
                      )}
                      {ev.kind === 'particle' && (
                        <input value={ev.effect || ''} onChange={(e) => mutateClip((d) => { d.events[idx].effect = e.target.value; })} className="w-full bg-slate-950 border border-white/10 rounded px-1.5 py-0.5 font-mono" placeholder="particle effect" />
                      )}
                    </div>
                  ))}
                </div>
                <div className="pt-2 border-t border-white/10 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-300">Subtitles ({clip.cues.length})</span>
                    <button
                      type="button"
                      onClick={() => mutateClip((d) => { d.cues.push({ t: round2(playTime), end: round2(Math.min(d.duration, playTime + 4)), text: 'NEW SURVEILLANCE LOG LINE' }); })}
                      className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px]"
                    >
                      + Cue
                    </button>
                  </div>
                  {clip.cues.map((cue: VhsCueSpec, idx: number) => (
                    <div key={idx} className="p-1.5 rounded bg-slate-900/80 border border-white/10 space-y-1 text-[10px]">
                      <div className="flex items-center gap-1">
                        <input type="number" step={0.1} value={cue.t} onChange={(e) => mutateClip((d) => { d.cues[idx].t = Number(e.target.value) || 0; })} className="w-12 bg-slate-950 border border-white/10 rounded px-1 font-mono" />
                        <span className="text-slate-500">→</span>
                        <input type="number" step={0.1} value={cue.end} onChange={(e) => mutateClip((d) => { d.cues[idx].end = Number(e.target.value) || 0; })} className="w-12 bg-slate-950 border border-white/10 rounded px-1 font-mono" />
                        <button type="button" onClick={() => mutateClip((d) => { d.cues.splice(idx, 1); })} className="ml-auto text-rose-400"><Trash2 className="w-3 h-3" /></button>
                      </div>
                      <input value={cue.text} onChange={(e) => mutateClip((d) => { d.cues[idx].text = e.target.value; })} className="w-full bg-slate-950 border border-white/10 rounded px-1.5 py-0.5 font-mono" />
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </aside>

        {/* Center 3D Viewport */}
        <div className="flex-1 relative min-w-0 min-h-0 bg-black overflow-hidden">
          <div ref={mountRef} className="absolute inset-0" />
          {/* Live CCTV Overlay in Preview Mode */}
          {previewMode && (
            <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-4">
              <div className="flex items-start justify-between text-xs font-mono">
                <div className="bg-black/65 border border-white/15 px-2.5 py-1 rounded flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${isPlaying ? 'bg-red-500 animate-pulse' : 'bg-amber-400'}`} />
                  <span>{clip.channel} // {activeCam.label}</span>
                </div>
                <div className={`px-2.5 py-1 rounded border text-[11px] ${playTime >= clip.lockTime ? 'bg-emerald-950/80 border-emerald-400/60 text-emerald-300' : 'bg-black/65 border-amber-400/40 text-amber-200'}`}>
                  {playTime >= clip.lockTime ? 'SIGNAL LOCKED' : `ACQUIRING ${Math.round(clamp01(playTime / clip.lockTime) * 100)}%`}
                </div>
              </div>
              <div className="flex flex-col items-center gap-2">
                {activeCue && (
                  <div className="bg-black/80 border border-emerald-400/40 px-4 py-1.5 rounded text-xs font-mono text-white">
                    {activeCue}
                  </div>
                )}
              </div>
            </div>
          )}
          {!previewMode && (
            <div className="pointer-events-none absolute top-2.5 left-2.5 text-[10px] font-mono bg-black/60 border border-white/10 rounded px-2 py-1 text-slate-300">
              {blockTool === 'orbit' ? 'Orbit: drag · Click actor to select' : `${blockTool.toUpperCase()} MODE · Click block face`}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Visual Timeline Dock */}
      <div className="h-44 border-t border-white/10 bg-[#0d131d] flex flex-col shrink-0">
        <div className="h-9 px-3 border-b border-white/10 flex items-center justify-between text-xs shrink-0">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setPlayTime(0)} className="p-1 rounded hover:bg-white/10"><RotateCcw className="w-3.5 h-3.5" /></button>
            <button type="button" onClick={() => setIsPlaying((p) => !p)} className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white flex items-center gap-1 font-medium">
              {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <select value={playSpeed} onChange={(e) => setPlaySpeed(Number(e.target.value))} className="bg-slate-900 border border-white/10 rounded px-1.5 py-0.5 font-mono text-[11px]">
              <option value={0.5}>0.5x</option>
              <option value={1}>1x</option>
              <option value={2}>2x</option>
            </select>
            <span className="font-mono text-amber-300">{fmtTime(playTime)}</span>
            <span className="font-mono text-slate-500">/ {fmtTime(clip.duration)}</span>
          </div>
          <button type="button" onClick={() => setPlayTime(clip.lockTime)} className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25">
            Jump to Lock ({clip.lockTime}s)
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1.5 select-none">
          {/* Interactive scrubber ruler */}
          <div
            className="relative h-5 rounded bg-slate-900 border border-white/10 cursor-ew-resize"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setPlayTime(round2(clamp01((e.clientX - rect.left) / rect.width) * clip.duration));
            }}
          >
            {/* Lock time line */}
            <div className="absolute top-0 bottom-0 w-0.5 bg-emerald-400" style={{ left: `${clamp01(clip.lockTime / clip.duration) * 100}%` }} title={`Signal Lock @ ${clip.lockTime}s`} />
            {/* Playhead */}
            <div className="absolute top-0 bottom-0 w-0.5 bg-amber-400" style={{ left: `${clamp01(playTime / clip.duration) * 100}%` }} />
          </div>

          {/* Camera Cuts Track */}
          <div className="flex items-center gap-2 text-[10px]">
            <div className="w-24 shrink-0 text-slate-400 font-mono truncate flex items-center gap-1"><Camera className="w-3 h-3 text-emerald-400" /> CAMERAS</div>
            <div className="flex-1 relative h-4 rounded bg-slate-900/80 border border-white/5 overflow-hidden">
              {clip.cameras.map((c, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => { setSelectedCamIdx(i); setPlayTime(c.t); setLeftTab('cameras'); }}
                  style={{ left: `${(c.t / clip.duration) * 100}%`, width: `${Math.max(2, ((c.end - c.t) / clip.duration) * 100)}%` }}
                  className={`absolute top-0 bottom-0 border-r border-slate-950 text-[9px] font-mono truncate px-1 ${i === selectedCamIdx ? 'bg-emerald-500/40 text-emerald-100' : 'bg-slate-700/60 text-slate-300'}`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          {/* Actor Keyframe Tracks */}
          {clip.actors.map((a) => (
            <div key={a.id} className="flex items-center gap-2 text-[10px]">
              <button
                type="button"
                onClick={() => { setSelectedActorId(a.id); setLeftTab('actors'); }}
                className={`w-24 shrink-0 text-left font-mono truncate ${a.id === selectedActorId ? 'text-amber-300 font-semibold' : 'text-slate-400'}`}
              >
                {a.id}
              </button>
              <div className="flex-1 relative h-3.5 rounded bg-slate-900/80 border border-white/5">
                {a.keyframes.map((k, ki) => (
                  <button
                    key={ki}
                    type="button"
                    title={`${a.id} @ ${k.t}s (${k.animState || 'idle'})`}
                    onClick={() => { setSelectedActorId(a.id); setPlayTime(k.t); setLeftTab('actors'); }}
                    className="absolute top-1/2 w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-black/60 hover:scale-125 transition-transform"
                    style={{ left: `${clamp01(k.t / clip.duration) * 100}%`, backgroundColor: ANIM_COLOR[k.animState || 'idle'] || '#94a3b8' }}
                  />
                ))}
              </div>
            </div>
          ))}

          {/* Events Track */}
          <div className="flex items-center gap-2 text-[10px]">
            <div className="w-24 shrink-0 text-slate-400 font-mono truncate flex items-center gap-1"><Volume2 className="w-3 h-3 text-sky-400" /> EVENTS</div>
            <div className="flex-1 relative h-3.5 rounded bg-slate-900/80 border border-white/5">
              {clip.events.map((ev, i) => (
                <button
                  key={i}
                  type="button"
                  title={`${ev.kind} @ ${ev.t}s ${ev.sound || ev.effect || ''}`}
                  onClick={() => { setPlayTime(ev.t); setLeftTab('events'); }}
                  className="absolute top-0.5 bottom-0.5 w-1.5 -translate-x-1/2 rounded-sm"
                  style={{ left: `${clamp01(ev.t / clip.duration) * 100}%`, backgroundColor: ev.kind === 'sound' ? '#38bdf8' : ev.kind === 'particle' ? '#f59e0b' : '#a855f7' }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
