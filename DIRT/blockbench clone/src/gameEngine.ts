import * as THREE from 'three';
import { CLASSIC_CAR_COLORS, CLASSIC_CAR_STYLES, buildClassicCarMesh } from '../../scripts/car_mesh.js';
import type {
  AnimationClip,
  AnimationFile,
  BedrockGeometryBody,
  BedrockGeometryFile,
  FaceDir,
  GameBlockDef,
  GameItemDef,
  GeoBone,
  GeoCube,
  GeoUVMap,
  MolangContext,
  RenderPipelineMode,
  SimSettings,
} from './types';

const DEG_TO_RAD = Math.PI / 180;

export const FACE_DIRS: FaceDir[] = ['north', 'south', 'east', 'west', 'up', 'down'];

export interface FaceDef {
  name: FaceDir;
  shade: number;
  corners: [number, number, number, number, number][];
}

export const FACE_DEFS: FaceDef[] = [
  {
    name: 'up',
    shade: 1.0,
    corners: [
      [0, 1, 0, 0, 0],
      [0, 1, 1, 0, 1],
      [1, 1, 1, 1, 1],
      [1, 1, 0, 1, 0],
    ],
  },
  {
    name: 'down',
    shade: 0.55,
    corners: [
      [0, 0, 0, 0, 1],
      [1, 0, 0, 1, 1],
      [1, 0, 1, 1, 0],
      [0, 0, 1, 0, 0],
    ],
  },
  {
    name: 'south',
    shade: 0.85,
    corners: [
      [0, 0, 1, 0, 1],
      [1, 0, 1, 1, 1],
      [1, 1, 1, 1, 0],
      [0, 1, 1, 0, 0],
    ],
  },
  {
    name: 'north',
    shade: 0.78,
    corners: [
      [1, 0, 0, 0, 1],
      [0, 0, 0, 1, 1],
      [0, 1, 0, 1, 0],
      [1, 1, 0, 0, 0],
    ],
  },
  {
    name: 'east',
    shade: 0.8,
    corners: [
      [1, 0, 1, 0, 1],
      [1, 0, 0, 1, 1],
      [1, 1, 0, 1, 0],
      [1, 1, 1, 0, 0],
    ],
  },
  {
    name: 'west',
    shade: 0.7,
    corners: [
      [0, 0, 0, 0, 1],
      [0, 0, 1, 1, 1],
      [0, 1, 1, 1, 0],
      [0, 1, 0, 0, 0],
    ],
  },
];

let uidCounter = 1;
export function nextUid(prefix = 'id'): string {
  return `${prefix}_${uidCounter++}_${Math.random().toString(36).slice(2, 6)}`;
}

export function getBedrockGeoBody(rawJson: BedrockGeometryFile | null | undefined): BedrockGeometryBody | null {
  if (!rawJson || typeof rawJson !== 'object') return null;
  if (Array.isArray(rawJson['velum:geometry']) && rawJson['velum:geometry'][0]) {
    return rawJson['velum:geometry'][0];
  }
  const geoKey = Object.keys(rawJson).find((k) => k.startsWith('geometry.'));
  return geoKey ? (rawJson[geoKey] as BedrockGeometryBody) : null;
}

export function ensureEditableGeo(rawJson: BedrockGeometryFile | null | undefined): BedrockGeometryFile {
  const clone: BedrockGeometryFile = rawJson ? structuredClone(rawJson) : {
    format_version: '1.12.0',
    'velum:geometry': [
      {
        description: {
          identifier: 'geometry.custom',
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 2,
          visible_bounds_height: 2,
          visible_bounds_offset: [0, 1, 0],
        },
        bones: [{ name: 'root', pivot: [0, 0, 0], cubes: [] }],
      },
    ],
  };

  if (!Array.isArray(clone['velum:geometry'])) {
    const legacy = getBedrockGeoBody(clone);
    clone.format_version = clone.format_version || '1.12.0';
    clone['velum:geometry'] = [
      legacy || {
        description: { identifier: 'geometry.custom', texture_width: 16, texture_height: 16 },
        bones: [],
      },
    ];
  }

  const body = clone['velum:geometry']![0];
  if (!body.description) {
    body.description = {
      identifier: 'geometry.custom',
      texture_width: body.texturewidth || 16,
      texture_height: body.textureheight || 16,
    };
  }
  if (!Array.isArray(body.bones)) body.bones = [];
  for (const bone of body.bones) {
    if (!bone._uid) bone._uid = nextUid('bone');
    if (!Array.isArray(bone.cubes)) bone.cubes = [];
    for (const cube of bone.cubes) {
      if (!cube._uid) cube._uid = nextUid('cube');
    }
  }
  return clone;
}

export function stripEditorUidsGeo(geo: BedrockGeometryFile): BedrockGeometryFile {
  const clean = structuredClone(geo);
  const body = getBedrockGeoBody(clean);
  if (body && Array.isArray(body.bones)) {
    for (const bone of body.bones) {
      delete bone._uid;
      if (Array.isArray(bone.cubes)) {
        for (const cube of bone.cubes) {
          delete cube._uid;
        }
      }
    }
  }
  return clean;
}

export function getTextureSize(geo: BedrockGeometryFile | null | undefined): [number, number] {
  const body = getBedrockGeoBody(geo);
  const tw = Math.max(1, Number(body?.description?.texture_width ?? body?.texturewidth) || 16);
  const th = Math.max(1, Number(body?.description?.texture_height ?? body?.textureheight) || 16);
  return [tw, th];
}

export function getFaceUVRect(
  cube: GeoCube,
  faceName: FaceDir,
  texW: number,
  texH: number,
  bedrock: boolean
): [number, number, number, number] {
  const [w, h, d] = cube.size || [1, 1, 1];

  if (Array.isArray(cube.uv)) {
    const [u, v] = cube.uv;
    const mirror = Boolean(cube.mirror);
    const bw = Math.floor(Math.max(0, w));
    const bh = Math.floor(Math.max(0, h));
    const bd = Math.floor(Math.max(0, d));
    const rects: Record<FaceDir, [number, number, number, number]> = bedrock
      ? {
          up: [u + bd, v, bw, bd],
          down: [u + bd + bw, v, bw, bd],
          east: mirror ? [u + bd + bw, v + bd, bd, bh] : [u, v + bd, bd, bh],
          north: [u + bd, v + bd, bw, bh],
          west: mirror ? [u, v + bd, bd, bh] : [u + bd + bw, v + bd, bd, bh],
          south: [u + bd + bw + bd, v + bd, bw, bh],
        }
      : {
          up: [u + bd, v, bw, bd],
          down: [u + bd + bw, v, bw, bd],
          west: [u, v + bd, bd, bh],
          north: [u + bd, v + bd, bw, bh],
          east: [u + bd + bw, v + bd, bd, bh],
          south: [u + bd + bw + bd, v + bd, bw, bh],
        };
    const r = rects[faceName] || [0, 0, texW, texH];
    return mirror ? [r[0] + r[2], r[1], -r[2], r[3]] : r;
  }

  if (cube.uv && typeof cube.uv === 'object') {
    const lookupName: FaceDir = bedrock
      ? faceName === 'east'
        ? 'west'
        : faceName === 'west'
          ? 'east'
          : faceName
      : faceName;
    const f = (cube.uv as GeoUVMap)[lookupName];
    if (f) {
      const [fu, fv] = f.uv || [0, 0];
      const [fw, fh] = f.uv_size || [w, h];
      return bedrock ? [fu + fw, fv, -fw, fh] : [fu, fv, fw, fh];
    }
  }

  return [0, 0, texW, texH];
}

function clampRectUV(
  px: number,
  py: number,
  pw: number,
  ph: number,
  texW: number,
  texH: number
): [number, number, number, number] {
  const epsU = Math.abs(pw) > 1e-4 ? Math.min(0.003, Math.abs(pw) * 0.005) * (pw >= 0 ? 1 : -1) : 0;
  const epsV = Math.abs(ph) > 1e-4 ? Math.min(0.003, Math.abs(ph) * 0.005) * (ph >= 0 ? 1 : -1) : 0;
  return [
    (px + epsU) / texW,
    (px + pw - epsU) / texW,
    (py + epsV) / texH,
    (py + ph - epsV) / texH,
  ];
}

function normalizeUvRotation(raw: unknown): number {
  const n = Math.round((Number(raw) || 0) / 90) * 90;
  return ((n % 360) + 360) % 360;
}

function applyUvRotation(cu: number, cv: number, rotDeg: number): [number, number] {
  if (rotDeg === 90) return [1 - cv, cu];
  if (rotDeg === 180) return [1 - cu, 1 - cv];
  if (rotDeg === 270) return [cv, 1 - cu];
  return [cu, cv];
}

function isZeroAreaFace(faceName: FaceDir, sx: number, sy: number, sz: number): boolean {
  if (faceName === 'up' || faceName === 'down') return Math.abs(sx) < 1e-6 || Math.abs(sz) < 1e-6;
  if (faceName === 'north' || faceName === 'south') return Math.abs(sx) < 1e-6 || Math.abs(sy) < 1e-6;
  return Math.abs(sy) < 1e-6 || Math.abs(sz) < 1e-6;
}

function shadeFromNormal(nx: number, ny: number, nz: number): number {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  if (ay >= ax && ay >= az) return ny >= 0 ? 1.0 : 0.8;
  if (az >= ax) return nz >= 0 ? 0.94 : 0.88;
  return nx >= 0 ? 0.91 : 0.85;
}

function rotatePointFacing(px: number, py: number, pz: number, facing: number): [number, number, number] {
  const dx = px;
  const dz = pz;
  switch (facing & 3) {
    case 1:
      return [-dz, py, dx];
    case 2:
      return [-dx, py, -dz];
    case 3:
      return [dz, py, -dx];
    default:
      return [px, py, pz];
  }
}

export function shouldEmitStateTag(
  stateTag: string | null | undefined,
  blockDef: GameBlockDef | null,
  sim: SimSettings
): boolean {
  if (!stateTag) return true;
  const shape = blockDef?.shape || '';
  if (shape === 'sword_pedestal') {
    if (stateTag === 'has_blade') return sim.hasBlade;
    return true;
  }
  if (shape === 'bed') {
    if (stateTag === 'head') return sim.isTopPart;
    if (stateTag === 'foot') return !sim.isTopPart;
    return true;
  }
  if (shape === 'safe') {
    if (stateTag === 'open') return sim.isOpen;
    if (stateTag === 'closed') return !sim.isOpen;
    return true;
  }
  if (shape === 'vending_machine' || shape === 'arcade_machine') {
    if (stateTag === 'top') return sim.isTopPart;
    if (stateTag === 'bottom') return !sim.isTopPart;
    return true;
  }
  if (shape === 'door') {
    if (stateTag === 'top') return sim.isTopPart;
    if (stateTag === 'bottom') return !sim.isTopPart;
    if (stateTag === 'open') return sim.isOpen;
    if (stateTag === 'closed') return !sim.isOpen;
    if (stateTag === 'top_open') return sim.isTopPart && sim.isOpen;
    if (stateTag === 'top_closed') return sim.isTopPart && !sim.isOpen;
    if (stateTag === 'bottom_open') return !sim.isTopPart && sim.isOpen;
    if (stateTag === 'bottom_closed') return !sim.isTopPart && !sim.isOpen;
  }
  return true;
}

export function resolveBlockTextureKey(
  faceTag: string | null | undefined,
  dirKey: 'top' | 'bottom' | 'side',
  useOnTexture: boolean,
  isAutoFront: boolean,
  blockDef: GameBlockDef | null,
  sim: SimSettings
): string {
  if (!blockDef) return '__primary__';
  const defaultTex =
    blockDef.texture ||
    (!blockDef.faces && blockDef.model ? `${blockDef.id}.png` : undefined);
  if (!blockDef.faces) return defaultTex || '__primary__';
  const faces = blockDef.faces;
  const shape = blockDef.shape || '';
  let f = faceTag || null;

  if (
    !f &&
    isAutoFront &&
    faces.front &&
    (shape === 'server_rack' ||
      shape === 'control_monitor' ||
      shape === 'control_panel' ||
      shape === 'floppy_console' ||
      shape === 'power_calibrator')
  ) {
    f = 'front';
  }

  if (sim.lightsOut && (blockDef.lightsOutOff || blockDef.flashing)) {
    if (faces.off?.texture) return faces.off.texture;
    if (blockDef.offTexture) return blockDef.offTexture;
  }

  if (shape === 'painting' && f === 'variant') {
    const vKey = `variant${sim.variantIndex & 3}`;
    if (faces[vKey]?.texture) return faces[vKey].texture!;
  }
  if (shape === 'door') {
    if (f === 'frame') {
      return (sim.isOpen && faces.frame_open?.texture) || faces.frame?.texture || (sim.isOpen && faces.open?.texture) || faces.all?.texture || '__primary__';
    }
    if (f === 'panel') {
      if (sim.isTopPart) return (sim.isOpen && faces.top_open?.texture) || faces.top?.texture || (sim.isOpen && faces.open?.texture) || faces.all?.texture || '__primary__';
      return (sim.isOpen && faces.bottom_open?.texture) || faces.bottom?.texture || (sim.isOpen && faces.open?.texture) || faces.all?.texture || '__primary__';
    }
  }
  if (
    (shape === 'power_box' ||
      shape === 'floppy_console' ||
      shape === 'control_panel' ||
      shape === 'power_calibrator') &&
    sim.isPoweredOn
  ) {
    if (useOnTexture || f === 'on' || f === 'front') {
      if (faces.on?.texture) return faces.on.texture;
    }
  }
  if ((shape === 'vending_machine' || shape === 'arcade_machine') && f === 'screen') {
    return (sim.isTopPart ? faces.top_front?.texture : faces.bottom_front?.texture) || faces.all?.texture || '__primary__';
  }
  if (shape === 'bed') {
    if (f === 'mattress_side') return (sim.isTopPart ? faces.head_side?.texture : faces.foot_side?.texture) || faces.side?.texture || faces.all?.texture || '__primary__';
    if (f === 'mattress_top') return (sim.isTopPart ? faces.head_top?.texture : faces.foot_top?.texture) || faces.all?.texture || '__primary__';
  }
  if (f && faces[f]?.texture) return faces[f].texture!;
  if (faces[dirKey]?.texture) return faces[dirKey].texture!;
  return faces.all?.texture || faces.side?.texture || faces.top?.texture || Object.values(faces)[0]?.texture || defaultTex || '__primary__';
}

export interface CubeBuildBucket {
  textureKey: string;
  positions: number[];
  uvs: number[];
  shades: number[];
  emissives: number[];
  indices: number[];
}

export function buildCubeGeometryBuckets(
  cube: GeoCube,
  bone: GeoBone,
  texW: number,
  texH: number,
  mode: RenderPipelineMode,
  blockDef: GameBlockDef | null,
  sim: SimSettings,
  modelMaxZ = 0
): Map<string, THREE.BufferGeometry> {
  const bedrock = mode === 'entity_bedrock';
  const isBlockModel = mode === 'block_model';
  const inf = cube.inflate || 0;
  const [rawOx, rawOy, rawOz] = cube.origin || [0, 0, 0];
  const [rawSx, rawSy, rawSz] = cube.size || [1, 1, 1];

  const ox = (bedrock ? -(rawOx + rawSx) : rawOx) - inf;
  const oy = rawOy - inf;
  const oz = rawOz - inf;
  const sx = rawSx + inf * 2;
  const sy = rawSy + inf * 2;
  const sz = rawSz + inf * 2;

  const scale = 1 / 16;
  let cubeMat: THREE.Matrix4 | null = null;
  if (Array.isArray(cube.rotation) && (cube.rotation[0] || cube.rotation[1] || cube.rotation[2])) {
    const rawCp = cube.pivot;
    const cp: [number, number, number] = rawCp
      ? [bedrock ? -rawCp[0] : rawCp[0], rawCp[1], rawCp[2]]
      : [ox + sx / 2, oy + sy / 2, oz + sz / 2];
    const sign = bedrock ? -1 : 1;
    const tPos = new THREE.Matrix4().makeTranslation(cp[0] * scale, cp[1] * scale, cp[2] * scale);
    const rot = new THREE.Matrix4().makeRotationFromEuler(
      new THREE.Euler(
        sign * (cube.rotation[0] || 0) * DEG_TO_RAD,
        sign * (cube.rotation[1] || 0) * DEG_TO_RAD,
        sign * (cube.rotation[2] || 0) * DEG_TO_RAD,
        'ZYX'
      )
    );
    const tNeg = new THREE.Matrix4().makeTranslation(-cp[0] * scale, -cp[1] * scale, -cp[2] * scale);
    cubeMat = tPos.multiply(rot).multiply(tNeg);
  }

  const buckets = new Map<string, CubeBuildBucket>();
  const tmp = new THREE.Vector3();
  const isFrontZ = oz + sz >= modelMaxZ - 0.2 && sx >= 4 && sy >= 2;
  const uvMap = cube.uv && typeof cube.uv === 'object' && !Array.isArray(cube.uv) ? (cube.uv as GeoUVMap) : null;

  for (const face of FACE_DEFS) {
    if (isZeroAreaFace(face.name, sx, sy, sz)) continue;
    const lookupName: FaceDir = bedrock
      ? face.name === 'east'
        ? 'west'
        : face.name === 'west'
          ? 'east'
          : face.name
      : face.name;

    if (uvMap && !uvMap[lookupName]) continue;
    const uvFace = uvMap ? uvMap[lookupName] : undefined;

    const stateTag = (uvFace?.state as string | undefined) ?? cube.state ?? bone.state ?? null;
    if (isBlockModel && !shouldEmitStateTag(stateTag, blockDef, sim)) continue;

    const faceTag =
      (uvFace?.face as string | undefined) ??
      cube.face ??
      bone.face ??
      (bone.name === 'front' && face.name === 'south' ? 'front' : null);

    const useOnTex = Boolean(uvFace?.useOnTexture ?? cube.useOnTexture ?? bone.useOnTexture);
    const dirKey = face.name === 'up' ? 'top' : face.name === 'down' ? 'bottom' : 'side';
    const textureKey = isBlockModel
      ? resolveBlockTextureKey(faceTag, dirKey, useOnTex, face.name === 'south' && isFrontZ, blockDef, sim)
      : '__primary__';

    const isEmissive = Boolean(
      uvFace?.emissive ?? cube.emissive ?? bone.emissive ?? (isBlockModel && blockDef?.emissive)
    );

    const [px, py, pw, ph] = getFaceUVRect(cube, face.name, texW, texH, bedrock);
    const [fu0, fu1, fv0, fv1] = clampRectUV(px, py, pw, ph, texW, texH);
    const uvRot = normalizeUvRotation(uvFace?.uv_rotation);

    const corners: [number, number, number, number, number][] = [];
    for (const [cx, cy, cz, cu, cv] of face.corners) {
      tmp.set((ox + cx * sx) * scale, (oy + cy * sy) * scale, (oz + cz * sz) * scale);
      if (cubeMat) tmp.applyMatrix4(cubeMat);
      let rx = tmp.x;
      let ry = tmp.y;
      let rz = tmp.z;
      if (isBlockModel && sim.facing) {
        [rx, ry, rz] = rotatePointFacing(rx, ry, rz, sim.facing);
      }
      const [ru, rv] = applyUvRotation(cu, cv, uvRot);
      corners.push([rx, ry, rz, ru === 0 ? fu0 : fu1, rv === 0 ? fv0 : fv1]);
    }

    let shade = face.shade;
    if (isBlockModel) {
      const e1x = corners[1][0] - corners[0][0];
      const e1y = corners[1][1] - corners[0][1];
      const e1z = corners[1][2] - corners[0][2];
      const e2x = corners[2][0] - corners[0][0];
      const e2y = corners[2][1] - corners[0][1];
      const e2z = corners[2][2] - corners[0][2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen > 1e-7) {
        shade = shadeFromNormal(nx / nLen, ny / nLen, nz / nLen);
      }
    }

    let bucket = buckets.get(textureKey);
    if (!bucket) {
      bucket = { textureKey, positions: [], uvs: [], shades: [], emissives: [], indices: [] };
      buckets.set(textureKey, bucket);
    }

    const vBase = bucket.positions.length / 3;
    for (const [vx, vy, vz, vu, vv] of corners) {
      bucket.positions.push(vx, vy, vz);
      bucket.uvs.push(vu, vv);
      bucket.shades.push(shade);
      bucket.emissives.push(isEmissive ? 1.0 : 0.0);
    }
    bucket.indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
  }

  const out = new Map<string, THREE.BufferGeometry>();
  for (const [texKey, bucket] of buckets.entries()) {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(bucket.positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uvs, 2));
    geom.setAttribute('aShade', new THREE.Float32BufferAttribute(bucket.shades, 1));
    geom.setAttribute('aEmissive', new THREE.Float32BufferAttribute(bucket.emissives, 1));
    geom.setIndex(bucket.indices);
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    out.set(texKey, geom);
  }
  return out;
}

// ---------- Molang & Animation Runtime (faithful port of scripts/blockbench.js) ----------

function resolveMolangQuery(ident: string, ctx: MolangContext | null, animTime: number, fallback = 0): number {
  switch (ident) {
    case 'query.anim_time':
    case 'q.anim_time':
      return animTime;
    case 'query.life_time':
    case 'q.life_time':
    case 'query.age':
    case 'q.age':
      return ctx?.lifeTime ?? animTime;
    case 'query.movement_speed':
    case 'q.movement_speed':
      return ctx?.movementSpeed ?? ctx?.groundSpeed ?? 0;
    case 'query.ground_speed':
    case 'q.ground_speed':
      return ctx?.groundSpeed ?? ctx?.movementSpeed ?? 0;
    case 'query.modified_move_speed':
    case 'q.modified_move_speed':
      return ctx?.modifiedMoveSpeed ?? Math.min(1.5, (ctx?.groundSpeed ?? ctx?.movementSpeed ?? 0) / 4.2);
    case 'query.modified_distance_moved':
    case 'q.modified_distance_moved':
    case 'query.walk_distance':
    case 'q.walk_distance':
      return ctx?.walkDistance ?? 0;
    case 'query.vertical_speed':
    case 'q.vertical_speed':
      return ctx?.verticalSpeed ?? 0;
    case 'query.is_on_ground':
    case 'q.is_on_ground':
    case 'query.on_ground':
    case 'q.on_ground':
      return ctx?.isOnGround === undefined ? 1 : ctx.isOnGround ? 1 : 0;
    case 'query.is_moving':
    case 'q.is_moving':
      return ctx?.isMoving ? 1 : 0;
    case 'query.is_in_water':
    case 'q.is_in_water':
      return ctx?.isInWater ? 1 : 0;
    case 'query.is_frozen':
    case 'q.is_frozen':
      return ctx?.isFrozen ? 1 : 0;
    case 'query.is_aggro':
    case 'q.is_aggro':
      return ctx?.isAggro ? 1 : 0;
    case 'query.hurt_time':
    case 'q.hurt_time':
      return ctx?.hurtTime ?? 0;
    case 'query.yaw_speed':
    case 'q.yaw_speed':
      return ctx?.yawSpeed ?? 0;
    case 'query.aim_pitch':
    case 'q.aim_pitch':
      return ctx?.aimPitch ?? 0;
    default:
      return fallback;
  }
}

export function evalMolangScalar(raw: unknown, ctxOrTime: MolangContext | number | null, fallback = 0): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : fallback;
  }

  const ctx = ctxOrTime && typeof ctxOrTime === 'object' ? ctxOrTime : null;
  const animTime = ctx ? Number(ctx.animTime) || 0 : Number(ctxOrTime) || 0;

  let i = 0;
  const s = trimmed;
  const skipWs = () => {
    while (i < s.length && s[i] <= ' ') i++;
  };
  const parseExpr = (): number => parseTernary();

  const parseTernary = (): number => {
    const cond = parseOr();
    skipWs();
    if (s[i] === '?') {
      i++;
      const tVal = parseTernary();
      skipWs();
      if (s[i] === ':') i++;
      const fVal = parseTernary();
      return cond ? tVal : fVal;
    }
    return cond;
  };

  const parseOr = (): number => {
    let left = parseAnd();
    while (true) {
      skipWs();
      if (s.slice(i, i + 2) === '||') {
        i += 2;
        const r = parseAnd();
        left = left || r ? 1 : 0;
      } else break;
    }
    return left;
  };

  const parseAnd = (): number => {
    let left = parseCmp();
    while (true) {
      skipWs();
      if (s.slice(i, i + 2) === '&&') {
        i += 2;
        const r = parseCmp();
        left = left && r ? 1 : 0;
      } else break;
    }
    return left;
  };

  const parseCmp = (): number => {
    let left = parseAdd();
    while (true) {
      skipWs();
      const two = s.slice(i, i + 2);
      if (two === '==') {
        i += 2;
        left = left === parseAdd() ? 1 : 0;
      } else if (two === '!=') {
        i += 2;
        left = left !== parseAdd() ? 1 : 0;
      } else if (two === '<=') {
        i += 2;
        left = left <= parseAdd() ? 1 : 0;
      } else if (two === '>=') {
        i += 2;
        left = left >= parseAdd() ? 1 : 0;
      } else if (s[i] === '<') {
        i++;
        left = left < parseAdd() ? 1 : 0;
      } else if (s[i] === '>') {
        i++;
        left = left > parseAdd() ? 1 : 0;
      } else break;
    }
    return left;
  };

  const parseAdd = (): number => {
    let left = parseMul();
    while (true) {
      skipWs();
      if (s[i] === '+') {
        i++;
        left += parseMul();
      } else if (s[i] === '-') {
        i++;
        left -= parseMul();
      } else break;
    }
    return left;
  };

  const parseMul = (): number => {
    let left = parseUnary();
    while (true) {
      skipWs();
      if (s[i] === '*') {
        i++;
        left *= parseUnary();
      } else if (s[i] === '/') {
        i++;
        const r = parseUnary();
        left = r === 0 ? 0 : left / r;
      } else break;
    }
    return left;
  };

  const parseUnary = (): number => {
    skipWs();
    if (s[i] === '-') {
      i++;
      return -parseUnary();
    }
    if (s[i] === '+') {
      i++;
      return parseUnary();
    }
    if (s[i] === '!') {
      i++;
      return parseUnary() ? 0 : 1;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    skipWs();
    if (s[i] === '(') {
      i++;
      const val = parseExpr();
      skipWs();
      if (s[i] === ')') i++;
      return val;
    }
    const start = i;
    if ((s[i] >= '0' && s[i] <= '9') || s[i] === '.') {
      while (i < s.length && ((s[i] >= '0' && s[i] <= '9') || s[i] === '.')) i++;
      return Number.parseFloat(s.slice(start, i)) || 0;
    }
    if ((s[i] >= 'a' && s[i] <= 'z') || (s[i] >= 'A' && s[i] <= 'Z') || s[i] === '_') {
      while (i < s.length && /[a-zA-Z0-9_.]/.test(s[i])) i++;
      const ident = s.slice(start, i).toLowerCase();
      skipWs();
      if (s[i] === '(') {
        i++;
        const args: number[] = [];
        skipWs();
        if (s[i] !== ')') {
          while (true) {
            args.push(parseExpr());
            skipWs();
            if (s[i] === ',') {
              i++;
              continue;
            }
            break;
          }
        }
        if (s[i] === ')') i++;
        const a = args[0] ?? 0;
        const b = args[1] ?? 0;
        const c = args[2] ?? 0;
        switch (ident) {
          case 'math.sin':
            return Math.sin(a * DEG_TO_RAD);
          case 'math.cos':
            return Math.cos(a * DEG_TO_RAD);
          case 'math.tan':
            return Math.tan(a * DEG_TO_RAD);
          case 'math.asin':
            return Math.asin(Math.max(-1, Math.min(1, a))) / DEG_TO_RAD;
          case 'math.acos':
            return Math.acos(Math.max(-1, Math.min(1, a))) / DEG_TO_RAD;
          case 'math.atan':
            return Math.atan(a) / DEG_TO_RAD;
          case 'math.atan2':
            return Math.atan2(a, b) / DEG_TO_RAD;
          case 'math.abs':
            return Math.abs(a);
          case 'math.floor':
            return Math.floor(a);
          case 'math.ceil':
            return Math.ceil(a);
          case 'math.round':
            return Math.round(a);
          case 'math.trunc':
            return Math.trunc(a);
          case 'math.sqrt':
            return Math.sqrt(Math.max(0, a));
          case 'math.pow':
            return Math.pow(a, b);
          case 'math.min':
            return Math.min(a, b);
          case 'math.max':
            return Math.max(a, b);
          case 'math.clamp':
            return Math.max(b, Math.min(c, a));
          case 'math.lerp':
            return a + (b - a) * c;
          case 'math.hermite_blend': {
            const t = Math.max(0, Math.min(1, a));
            return 3 * t * t - 2 * t * t * t;
          }
          case 'math.mod':
            return b === 0 ? 0 : a % b;
          case 'math.exp':
            return Math.exp(a);
          default:
            return fallback;
        }
      }
      if (ident.startsWith('query.') || ident.startsWith('q.')) {
        return resolveMolangQuery(ident, ctx, animTime, fallback);
      }
      if (ident === 'math.pi') return Math.PI;
      if (ident === 'true') return 1;
      if (ident === 'false') return 0;
      return fallback;
    }
    return fallback;
  };

  try {
    const out = parseExpr();
    return Number.isFinite(out) ? out : fallback;
  } catch {
    return fallback;
  }
}

interface VecSpec {
  staticVec: [number, number, number] | null;
  raw: unknown;
}

interface ParsedKeyframe {
  t: number;
  preSpec: VecSpec;
  postSpec: VecSpec;
  lerpMode: 'linear' | 'step' | 'catmullrom';
}

export interface ParsedAnimationClip {
  name: string;
  length: number;
  loop: boolean;
  overridePrevious: boolean;
  bones: Map<
    string,
    {
      rotation: ParsedKeyframe[] | null;
      position: ParsedKeyframe[] | null;
      scale: ParsedKeyframe[] | null;
    }
  >;
}

function isStaticVecDescriptor(arr: unknown, fallback: number): [number, number, number] | null {
  if (typeof arr === 'number') return [arr, arr, arr];
  if (typeof arr === 'string') {
    const trimmed = arr.trim();
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isFinite(n) ? [n, n, n] : null;
    }
    return null;
  }
  if (!Array.isArray(arr)) return [fallback, fallback, fallback];
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    const el = arr[i];
    if (el === undefined) out.push(fallback);
    else if (typeof el === 'number') out.push(Number.isFinite(el) ? el : fallback);
    else if (typeof el === 'string' && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(el.trim())) {
      const n = Number(el.trim());
      out.push(Number.isFinite(n) ? n : fallback);
    } else return null;
  }
  return out as [number, number, number];
}

function evalVecDescriptor(
  desc: unknown,
  ctxOrTime: MolangContext | number | null,
  fallback = 0
): [number, number, number] {
  if (
    Array.isArray(desc) &&
    desc.length === 3 &&
    typeof desc[0] === 'number' &&
    typeof desc[1] === 'number' &&
    typeof desc[2] === 'number'
  ) {
    return [desc[0], desc[1], desc[2]];
  }
  if (typeof desc === 'number') {
    return Number.isFinite(desc) ? [desc, desc, desc] : [fallback, fallback, fallback];
  }
  if (typeof desc === 'string') {
    const v = evalMolangScalar(desc, ctxOrTime, fallback);
    return [v, v, v];
  }
  if (Array.isArray(desc)) {
    return [
      evalMolangScalar(desc[0], ctxOrTime, fallback),
      evalMolangScalar(desc[1], ctxOrTime, fallback),
      evalMolangScalar(desc[2], ctxOrTime, fallback),
    ];
  }
  return [fallback, fallback, fallback];
}

function makeVecSpec(rawVal: unknown, fallback = 0): VecSpec {
  const staticVec = isStaticVecDescriptor(rawVal, fallback);
  return staticVec ? { staticVec, raw: null } : { staticVec: null, raw: rawVal };
}

function resolveVecSpec(
  spec: VecSpec,
  ctxOrTime: MolangContext | number | null,
  fallback = 0
): [number, number, number] {
  return spec.staticVec || evalVecDescriptor(spec.raw, ctxOrTime, fallback);
}

function readKeyframeSpecs(kf: unknown, fallback = 0) {
  if (Array.isArray(kf) || typeof kf === 'number' || typeof kf === 'string') {
    const spec = makeVecSpec(kf, fallback);
    return { preSpec: spec, postSpec: spec, lerpMode: 'linear' as const };
  }
  if (kf && typeof kf === 'object') {
    const obj = kf as Record<string, unknown>;
    const lerpMode =
      obj.lerp_mode === 'step'
        ? ('step' as const)
        : obj.lerp_mode === 'catmullrom'
          ? ('catmullrom' as const)
          : ('linear' as const);
    if (obj.pre !== undefined || obj.post !== undefined) {
      return {
        preSpec: makeVecSpec(obj.pre ?? obj.post, fallback),
        postSpec: makeVecSpec(obj.post ?? obj.pre, fallback),
        lerpMode,
      };
    }
    if (obj.vector !== undefined) {
      const spec = makeVecSpec(obj.vector, fallback);
      return { preSpec: spec, postSpec: spec, lerpMode };
    }
  }
  const emptySpec = makeVecSpec([fallback, fallback, fallback], fallback);
  return { preSpec: emptySpec, postSpec: emptySpec, lerpMode: 'linear' as const };
}

function parseTimeline(track: unknown, fallback = 0): ParsedKeyframe[] | null {
  if (!track) return null;
  if (Array.isArray(track) || typeof track === 'string' || typeof track === 'number') {
    const spec = makeVecSpec(track, fallback);
    return [{ t: 0, preSpec: spec, postSpec: spec, lerpMode: 'linear' }];
  }
  if (typeof track !== 'object') return null;
  const frames = Object.entries(track as Record<string, unknown>)
    .map(([timeStr, val]) => {
      const t = Number.parseFloat(timeStr);
      return { t: Number.isFinite(t) ? t : 0, ...readKeyframeSpecs(val, fallback) };
    })
    .sort((a, b) => a.t - b.t);
  return frames.length > 0 ? frames : null;
}

function catmullRomComponent(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function sampleTimeline(
  frames: ParsedKeyframe[] | null,
  time: number,
  ctxOrTime: MolangContext | number | null,
  defaultVec: [number, number, number],
  fallback = 0
): [number, number, number] {
  if (!frames || frames.length === 0) return defaultVec;
  const molangArg = ctxOrTime ?? time;
  if (time < frames[0].t) return resolveVecSpec(frames[0].preSpec, molangArg, fallback);
  if (frames.length === 1) return resolveVecSpec(frames[0].postSpec, molangArg, fallback);
  const last = frames[frames.length - 1];
  if (time >= last.t) return resolveVecSpec(last.postSpec, molangArg, fallback);

  for (let i = 0; i < frames.length - 1; i++) {
    const a = frames[i];
    const b = frames[i + 1];
    if (time >= a.t && time <= b.t) {
      const va = resolveVecSpec(a.postSpec, molangArg, fallback);
      if (a.lerpMode === 'step' || b.t === a.t) return va;
      const vb = resolveVecSpec(b.preSpec, molangArg, fallback);
      const alpha = (time - a.t) / (b.t - a.t);

      if (a.lerpMode === 'catmullrom' || b.lerpMode === 'catmullrom') {
        const v0 = i > 0 ? resolveVecSpec(frames[i - 1].postSpec, molangArg, fallback) : va;
        const v3 = i + 2 < frames.length ? resolveVecSpec(frames[i + 2].preSpec, molangArg, fallback) : vb;
        return [
          catmullRomComponent(v0[0], va[0], vb[0], v3[0], alpha),
          catmullRomComponent(v0[1], va[1], vb[1], v3[1], alpha),
          catmullRomComponent(v0[2], va[2], vb[2], v3[2], alpha),
        ];
      }
      return [
        va[0] + (vb[0] - va[0]) * alpha,
        va[1] + (vb[1] - va[1]) * alpha,
        va[2] + (vb[2] - va[2]) * alpha,
      ];
    }
  }
  return resolveVecSpec(last.postSpec, molangArg, fallback);
}

export function parseAnimationsMap(rawJson: AnimationFile | null | undefined): Map<string, ParsedAnimationClip> {
  const out = new Map<string, ParsedAnimationClip>();
  for (const [name, def] of Object.entries(rawJson?.animations || {})) {
    const bones = new Map<
      string,
      {
        rotation: ParsedKeyframe[] | null;
        position: ParsedKeyframe[] | null;
        scale: ParsedKeyframe[] | null;
      }
    >();
    let maxKeyTime = 0;
    for (const [boneName, tracks] of Object.entries(def.bones || {})) {
      const rotation = parseTimeline(tracks.rotation, 0);
      const position = parseTimeline(tracks.position, 0);
      const scale = parseTimeline(tracks.scale, 1);
      for (const tl of [rotation, position, scale]) {
        if (tl && tl.length > 0 && tl[tl.length - 1].t > maxKeyTime) {
          maxKeyTime = tl[tl.length - 1].t;
        }
      }
      bones.set(boneName, { rotation, position, scale });
    }
    const explicitLen = Number(def.animation_length);
    const length =
      Number.isFinite(explicitLen) && explicitLen >= 0
        ? explicitLen
        : maxKeyTime > 0
          ? maxKeyTime
          : 0.25;
    out.set(name, {
      name,
      length,
      loop: Boolean(def.loop),
      overridePrevious: Boolean(def.override_previous_animation),
      bones,
    });
  }
  return out;
}

export interface AnimLayerInput {
  anim: ParsedAnimationClip | null;
  time: number;
  weight: number;
  ctx?: MolangContext | null;
}

export function evaluateBoneTransform(
  bone: GeoBone,
  layers: AnimLayerInput[],
  molangCtx: MolangContext | null,
  bedrock: boolean
): { position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] } {
  const animPos: [number, number, number] = [0, 0, 0];
  const animRot: [number, number, number] = [0, 0, 0];
  const animScale: [number, number, number] = [1, 1, 1];

  for (const layer of layers) {
    if (!layer?.anim) continue;
    const weight = layer.weight === undefined ? 1.0 : Math.max(0, Math.min(1, layer.weight));
    if (weight <= 1e-4) continue;
    const tracks = layer.anim.bones.get(bone.name);
    if (!tracks) continue;

    if (layer.anim.overridePrevious && weight >= 0.999) {
      animPos[0] = animPos[1] = animPos[2] = 0;
      animRot[0] = animRot[1] = animRot[2] = 0;
      animScale[0] = animScale[1] = animScale[2] = 1;
    }

    const layerCtx = layer.ctx || molangCtx || null;
    if (layerCtx) layerCtx.animTime = layer.time;
    const p = sampleTimeline(tracks.position, layer.time, layerCtx || layer.time, [0, 0, 0], 0);
    const r = sampleTimeline(tracks.rotation, layer.time, layerCtx || layer.time, [0, 0, 0], 0);
    const s = sampleTimeline(tracks.scale, layer.time, layerCtx || layer.time, [1, 1, 1], 1);

    animPos[0] += p[0] * weight;
    animPos[1] += p[1] * weight;
    animPos[2] += p[2] * weight;
    animRot[0] += r[0] * weight;
    animRot[1] += r[1] * weight;
    animRot[2] += r[2] * weight;
    animScale[0] *= 1 + (s[0] - 1) * weight;
    animScale[1] *= 1 + (s[1] - 1) * weight;
    animScale[2] *= 1 + (s[2] - 1) * weight;
  }

  const piv = bone.pivot || [0, 0, 0];
  const px = bedrock ? -(Number(piv[0]) || 0) : Number(piv[0]) || 0;
  const py = Number(piv[1]) || 0;
  const pz = Number(piv[2]) || 0;

  const baseRot = bone.rotation || bone.bind_pose_rotation || [0, 0, 0];
  const sign = bedrock ? -1 : 1;

  return {
    position: [
      (px + (bedrock ? -animPos[0] : animPos[0])) / 16,
      (py + animPos[1]) / 16,
      (pz + animPos[2]) / 16,
    ],
    rotation: [
      sign * ((Number(baseRot[0]) || 0) + animRot[0]) * DEG_TO_RAD,
      sign * ((Number(baseRot[1]) || 0) + animRot[1]) * DEG_TO_RAD,
      sign * ((Number(baseRot[2]) || 0) + animRot[2]) * DEG_TO_RAD,
    ],
    scale: animScale,
  };
}

export function createDefaultAnimationFile(identifier = 'custom'): AnimationFile {
  return {
    format_version: '1.8.0',
    animations: {
      [`animation.${identifier}.idle`]: {
        loop: true,
        animation_length: 1.0,
        bones: {},
      } as AnimationClip,
    },
  };
}

// ---------- Held-Item Geometry Builders (faithful port of scripts/entities.js buildItemMeshData) ----------

interface ExtractedQuad {
  corners: [number, number, number, number, number][];
  shade: number;
  emissive: boolean;
  invertWinding: boolean;
  face: string | null;
  state: string | null;
  dirKey: 'top' | 'bottom' | 'side';
}

function buildWorldBoneMatricesForItem(rawBones: GeoBone[]): Array<{
  name: string;
  cubes: GeoCube[];
  face: string | null;
  state: string | null;
  emissive: boolean;
  invertWinding: boolean;
  world: THREE.Matrix4;
}> {
  const byName = new Map<
    string,
    {
      name: string;
      parent: string | null;
      cubes: GeoCube[];
      face: string | null;
      state: string | null;
      emissive: boolean;
      invertWinding: boolean;
      local: THREE.Matrix4;
      world: THREE.Matrix4;
    }
  >();
  const ordered: Array<{
    name: string;
    parent: string | null;
    cubes: GeoCube[];
    face: string | null;
    state: string | null;
    emissive: boolean;
    invertWinding: boolean;
    local: THREE.Matrix4;
    world: THREE.Matrix4;
  }> = [];

  const tPos = new THREE.Matrix4();
  const rZ = new THREE.Matrix4();
  const rY = new THREE.Matrix4();
  const rX = new THREE.Matrix4();
  const tNeg = new THREE.Matrix4();

  for (const b of rawBones) {
    const rot = b.rotation || b.bind_pose_rotation || [0, 0, 0];
    const piv = b.pivot || [0, 0, 0];
    const px = Number(piv[0]) || 0;
    const py = Number(piv[1]) || 0;
    const pz = Number(piv[2]) || 0;
    const m = new THREE.Matrix4().identity();
    tPos.makeTranslation(px / 16, py / 16, pz / 16);
    rZ.makeRotationZ((Number(rot[2]) || 0) * DEG_TO_RAD);
    rY.makeRotationY((Number(rot[1]) || 0) * DEG_TO_RAD);
    rX.makeRotationX((Number(rot[0]) || 0) * DEG_TO_RAD);
    tNeg.makeTranslation(-px / 16, -py / 16, -pz / 16);
    m.multiply(tPos).multiply(rZ).multiply(rY).multiply(rX).multiply(tNeg);

    const entry = {
      name: b.name,
      parent: b.parent || null,
      cubes: b.cubes || [],
      face: b.face || null,
      state: b.state || null,
      emissive: Boolean(b.emissive),
      invertWinding: Boolean(b.invertWinding),
      local: m,
      world: new THREE.Matrix4().identity(),
    };
    byName.set(entry.name, entry);
    ordered.push(entry);
  }

  const resolved = new Set<string>();
  const evalBone = (entry: (typeof ordered)[number]) => {
    if (resolved.has(entry.name)) return;
    resolved.add(entry.name);
    if (entry.parent && byName.has(entry.parent)) {
      const p = byName.get(entry.parent)!;
      evalBone(p);
      entry.world.multiplyMatrices(p.world, entry.local);
    } else {
      entry.world.copy(entry.local);
    }
  };
  for (const e of ordered) evalBone(e);
  return ordered;
}

function extractGeoQuadsForItem(rawJson: BedrockGeometryFile | null | undefined): ExtractedQuad[] {
  const body = getBedrockGeoBody(rawJson);
  if (!body || !Array.isArray(body.bones)) return [];
  const [texW, texH] = getTextureSize(rawJson);
  const evalBones = buildWorldBoneMatricesForItem(body.bones);
  const quads: ExtractedQuad[] = [];
  const tmp = new THREE.Vector3();
  const scale = 1 / 16;

  const tPos = new THREE.Matrix4();
  const rZ = new THREE.Matrix4();
  const rY = new THREE.Matrix4();
  const rX = new THREE.Matrix4();
  const tNeg = new THREE.Matrix4();
  const cubeMat = new THREE.Matrix4();
  const fullMat = new THREE.Matrix4();

  for (const bone of evalBones) {
    for (const cube of bone.cubes) {
      const inf = cube.inflate || 0;
      const [rawOx, rawOy, rawOz] = cube.origin || [0, 0, 0];
      const [rawSx, rawSy, rawSz] = cube.size || [1, 1, 1];
      const ox = rawOx - inf;
      const oy = rawOy - inf;
      const oz = rawOz - inf;
      const sx = rawSx + inf * 2;
      const sy = rawSy + inf * 2;
      const sz = rawSz + inf * 2;

      const hasRot = Array.isArray(cube.rotation) && (cube.rotation[0] || cube.rotation[1] || cube.rotation[2]);
      if (hasRot && cube.rotation) {
        const cp = cube.pivot || [ox + sx / 2, oy + sy / 2, oz + sz / 2];
        tPos.makeTranslation(cp[0] * scale, cp[1] * scale, cp[2] * scale);
        rZ.makeRotationZ((cube.rotation[2] || 0) * DEG_TO_RAD);
        rY.makeRotationY((cube.rotation[1] || 0) * DEG_TO_RAD);
        rX.makeRotationX((cube.rotation[0] || 0) * DEG_TO_RAD);
        tNeg.makeTranslation(-cp[0] * scale, -cp[1] * scale, -cp[2] * scale);
        cubeMat.copy(tPos).multiply(rZ).multiply(rY).multiply(rX).multiply(tNeg);
        fullMat.multiplyMatrices(bone.world, cubeMat);
      } else {
        fullMat.copy(bone.world);
      }

      const uvMap = cube.uv && typeof cube.uv === 'object' && !Array.isArray(cube.uv) ? (cube.uv as GeoUVMap) : null;

      for (const face of FACE_DEFS) {
        if (isZeroAreaFace(face.name, sx, sy, sz)) continue;
        if (uvMap && !uvMap[face.name]) continue;
        const uvFace = uvMap ? uvMap[face.name] : undefined;

        const [px, py, pw, ph] = getFaceUVRect(cube, face.name, texW, texH, false);
        const [fu0, fu1, fv0, fv1] = clampRectUV(px, py, pw, ph, texW, texH);
        const uvRot = normalizeUvRotation(uvFace?.uv_rotation);

        const corners: [number, number, number, number, number][] = [];
        for (const [cx, cy, cz, cu, cv] of face.corners) {
          tmp.set((ox + cx * sx) * scale, (oy + cy * sy) * scale, (oz + cz * sz) * scale);
          tmp.applyMatrix4(fullMat);
          const [ru, rv] = applyUvRotation(cu, cv, uvRot);
          corners.push([tmp.x + 0.5, tmp.y, tmp.z + 0.5, ru === 0 ? fu0 : fu1, rv === 0 ? fv0 : fv1]);
        }

        const e1x = corners[1][0] - corners[0][0];
        const e1y = corners[1][1] - corners[0][1];
        const e1z = corners[1][2] - corners[0][2];
        const e2x = corners[2][0] - corners[0][0];
        const e2y = corners[2][1] - corners[0][1];
        const e2z = corners[2][2] - corners[0][2];
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen <= 1e-7) continue;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;

        const invertWinding = Boolean(uvFace?.invertWinding ?? cube.invertWinding ?? bone.invertWinding);
        const finalCorners = invertWinding
          ? [corners[0], corners[3], corners[2], corners[1]]
          : corners;
        if (invertWinding) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }

        quads.push({
          corners: finalCorners,
          shade: shadeFromNormal(nx, ny, nz),
          emissive: Boolean(uvFace?.emissive ?? cube.emissive ?? bone.emissive),
          invertWinding,
          face: (uvFace?.face as string | undefined) ?? cube.face ?? bone.face ?? (bone.name === 'front' && face.name === 'south' ? 'front' : null),
          state: (uvFace?.state as string | undefined) ?? cube.state ?? bone.state ?? null,
          dirKey: face.name === 'up' ? 'top' : face.name === 'down' ? 'bottom' : 'side',
        });
      }
    }
  }
  return quads;
}

function finalizeBucketGeometry(bucket: CubeBuildBucket): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(bucket.positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uvs, 2));
  geom.setAttribute('aShade', new THREE.Float32BufferAttribute(bucket.shades, 1));
  geom.setAttribute('aEmissive', new THREE.Float32BufferAttribute(bucket.emissives, 1));
  geom.setIndex(bucket.indices);
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

export function buildHeldItem3DModelGeometry(
  rawModel: BedrockGeometryFile,
  spriteScale: number,
  emissiveOn: boolean
): THREE.BufferGeometry | null {
  const quads = extractGeoQuadsForItem(rawModel);
  if (quads.length === 0) return null;
  const modelScale = spriteScale * 1.12;
  const bucket: CubeBuildBucket = {
    textureKey: '__item__',
    positions: [],
    uvs: [],
    shades: [],
    emissives: [],
    indices: [],
  };

  for (const q of quads) {
    const vBase = bucket.positions.length / 3;
    const isActiveEmissive = q.emissive && emissiveOn;
    const shade = q.emissive ? (emissiveOn ? 1.25 : 0.42) : q.shade;
    for (const [cx, cy, cz, lu, lv] of q.corners) {
      bucket.positions.push(
        (cx - 0.5) * modelScale,
        (cy - 0.5) * modelScale,
        (cz - 0.5) * modelScale
      );
      bucket.uvs.push(lu, lv);
      bucket.shades.push(shade);
      bucket.emissives.push(isActiveEmissive ? 1.0 : 0.0);
    }
    bucket.indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
  }

  return finalizeBucketGeometry(bucket);
}

export function buildExtrudedSpriteGeometry(
  pixels: Uint8ClampedArray,
  texW: number,
  texH: number,
  spriteScale: number
): THREE.BufferGeometry {
  const dim = Math.max(1, Math.max(texW, texH));
  const pxSize = spriteScale / dim;
  const halfD = pxSize * 0.75;
  const du = 1 / texW;
  const dv = 1 / texH;
  const epsU = du * 0.08;
  const epsV = dv * 0.08;

  const isOpaque = (x: number, y: number) =>
    x >= 0 && x < texW && y >= 0 && y < texH && pixels[(y * texW + x) * 4 + 3] > 32;

  const bucket: CubeBuildBucket = {
    textureKey: '__sprite__',
    positions: [],
    uvs: [],
    shades: [],
    emissives: [],
    indices: [],
  };

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    shade: number
  ) => {
    const vBase = bucket.positions.length / 3;
    bucket.positions.push(
      p0[0], p0[1], p0[2],
      p1[0], p1[1], p1[2],
      p2[0], p2[1], p2[2],
      p3[0], p3[1], p3[2]
    );
    bucket.uvs.push(u0, v1, u1, v1, u1, v0, u0, v0);
    bucket.shades.push(shade, shade, shade, shade);
    bucket.emissives.push(0, 0, 0, 0);
    bucket.indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
  };

  const halfW = texW * 0.5;
  const halfH = texH * 0.5;
  for (let py = 0; py < texH; py++) {
    for (let px = 0; px < texW; px++) {
      if (!isOpaque(px, py)) continue;
      const x0 = (px - halfW) * pxSize;
      const x1 = (px + 1 - halfW) * pxSize;
      const y1 = (halfH - py) * pxSize;
      const y0 = (halfH - (py + 1)) * pxSize;

      const u0 = px * du + epsU;
      const u1 = (px + 1) * du - epsU;
      const v0 = py * dv + epsV;
      const v1 = (py + 1) * dv - epsV;

      pushQuad([x0, y0, halfD], [x1, y0, halfD], [x1, y1, halfD], [x0, y1, halfD], u0, v0, u1, v1, 1.0);
      pushQuad([x1, y0, -halfD], [x0, y0, -halfD], [x0, y1, -halfD], [x1, y1, -halfD], u0, v0, u1, v1, 0.85);

      if (!isOpaque(px - 1, py)) {
        pushQuad([x0, y0, -halfD], [x0, y0, halfD], [x0, y1, halfD], [x0, y1, -halfD], u0, v0, u1, v1, 0.72);
      }
      if (!isOpaque(px + 1, py)) {
        pushQuad([x1, y0, halfD], [x1, y0, -halfD], [x1, y1, -halfD], [x1, y1, halfD], u0, v0, u1, v1, 0.80);
      }
      if (!isOpaque(px, py - 1)) {
        pushQuad([x0, y1, halfD], [x1, y1, halfD], [x1, y1, -halfD], [x0, y1, -halfD], u0, v0, u1, v1, 0.95);
      }
      if (!isOpaque(px, py + 1)) {
        pushQuad([x0, y0, -halfD], [x1, y0, -halfD], [x1, y0, halfD], [x0, y0, halfD], u0, v0, u1, v1, 0.60);
      }
    }
  }

  return bucket.indices.length > 0 ? finalizeBucketGeometry(bucket) : buildFlatSpriteGeometry(spriteScale);
}

export function buildFlatSpriteGeometry(spriteScale: number): THREE.BufferGeometry {
  const s = spriteScale * 0.5;
  const bucket: CubeBuildBucket = {
    textureKey: '__flat__',
    positions: [
      -s, -s, 0, s, -s, 0, s, s, 0, -s, s, 0,
      s, -s, 0, -s, -s, 0, -s, s, 0, s, s, 0,
    ],
    uvs: [0, 1, 1, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 0, 1, 0],
    shades: [1.0, 1.0, 1.0, 1.0, 0.9, 0.9, 0.9, 0.9],
    emissives: [0, 0, 0, 0, 0, 0, 0, 0],
    indices: [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7],
  };
  return finalizeBucketGeometry(bucket);
}

export function buildHeldItemBlockBuckets(
  def: GameBlockDef,
  rawModel: BedrockGeometryFile | null,
  blockScale = 0.34
): {
  buckets: Map<string, THREE.BufferGeometry>;
  isModel3D: boolean;
  entityTexture: string | null;
} {
  const buckets = new Map<string, CubeBuildBucket>();
  const getBucket = (key: string) => {
    let b = buckets.get(key);
    if (!b) {
      b = { textureKey: key, positions: [], uvs: [], shades: [], emissives: [], indices: [] };
      buckets.set(key, b);
    }
    return b;
  };
  const finalizeAll = (isModel3D: boolean, entityTexture: string | null) => {
    const out = new Map<string, THREE.BufferGeometry>();
    for (const [k, b] of buckets.entries()) {
      out.set(k, finalizeBucketGeometry(b));
    }
    return { buckets: out, isModel3D, entityTexture };
  };

  if (def.entityRender && rawModel) {
    const quads = extractGeoQuadsForItem(rawModel);
    if (quads.length > 0) {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const q of quads) {
        for (const c of q.corners) {
          if (c[0] < minX) minX = c[0];
          if (c[1] < minY) minY = c[1];
          if (c[2] < minZ) minZ = c[2];
          if (c[0] > maxX) maxX = c[0];
          if (c[1] > maxY) maxY = c[1];
          if (c[2] > maxZ) maxZ = c[2];
        }
      }
      const cxMid = (minX + maxX) * 0.5;
      const cyMid = (minY + maxY) * 0.5;
      const czMid = (minZ + maxZ) * 0.5;
      const span = Math.max(1.0, maxX - minX, maxY - minY, maxZ - minZ);
      const fitScale = (blockScale * 1.15) / span;
      const entTex = def.entityTexture || `${def.id}.png`;
      const b = getBucket(`__entity__:${entTex}`);
      for (const q of quads) {
        const vBase = b.positions.length / 3;
        for (const [cx, cy, cz, lu, lv] of q.corners) {
          b.positions.push((cx - cxMid) * fitScale, (cy - cyMid) * fitScale, (cz - czMid) * fitScale);
          b.uvs.push(lu, lv);
          b.shades.push(q.emissive ? 1.15 : q.shade);
          b.emissives.push(q.emissive ? 1.0 : 0.0);
        }
        b.indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
      }
      return finalizeAll(true, entTex);
    }
  }

  const isSimpleBoxGeo = (geo: BedrockGeometryFile, expectedHeight = 16): boolean => {
    const body = getBedrockGeoBody(geo);
    const tw = Math.max(1, Number(body?.description?.texture_width ?? body?.texturewidth) || 16);
    const th = Math.max(1, Number(body?.description?.texture_height ?? body?.textureheight) || 16);
    if (tw !== 16 || th !== 16) return false;
    const bones = body?.bones;
    if (!Array.isArray(bones) || bones.length !== 1) return false;
    const b = bones[0];
    if (b.parent || b.state || b.emissive || b.face) return false;
    if (Array.isArray(b.rotation) && (b.rotation[0] || b.rotation[1] || b.rotation[2])) return false;
    const cubes = b.cubes;
    if (!Array.isArray(cubes) || cubes.length !== 1) return false;
    const c = cubes[0];
    if (c.state || c.emissive || c.inflate || c.face) return false;
    if (Array.isArray(c.rotation) && (c.rotation[0] || c.rotation[1] || c.rotation[2])) return false;
    const o = c.origin || [0, 0, 0];
    const s = c.size || [0, 0, 0];
    return (
      Math.abs(o[0] + 8) < 1e-4 &&
      Math.abs(o[1]) < 1e-4 &&
      Math.abs(o[2] + 8) < 1e-4 &&
      Math.abs(s[0] - 16) < 1e-4 &&
      Math.abs(s[1] - expectedHeight) < 1e-4 &&
      Math.abs(s[2] - 16) < 1e-4
    );
  };

  const defaultTex = def.texture || (!def.faces && def.model ? `${def.id}.png` : undefined);
  const shape = def.shape || '';
  const useModelMesh =
    rawModel &&
    (shape === 'model' ||
      shape === 'candelabra' ||
      shape === 'painting' ||
      shape === 'sword_pedestal' ||
      ((!shape || shape === 'cube') && !isSimpleBoxGeo(rawModel, 16)));
  if (useModelMesh && rawModel) {
    const quads = extractGeoQuadsForItem(rawModel);
    for (const q of quads) {
      if (q.invertWinding || q.state === 'has_blade' || q.state === 'open' || q.state === 'top' || q.state === 'foot') continue;
      let spec = null as { texture?: string } | null;
      if (shape === 'painting' && q.face === 'variant') spec = def.faces?.variant || def.faces?.variant0 || null;
      if (!spec && q.face && def.faces?.[q.face]) spec = def.faces[q.face];
      if (!spec && q.dirKey && def.faces?.[q.dirKey]) spec = def.faces[q.dirKey];
      if (!spec) spec = def.faces?.all || def.faces?.side || def.faces?.top || Object.values(def.faces || {})[0] || (defaultTex ? { texture: defaultTex } : {});
      const texKey = spec?.texture || defaultTex || '__missing__';
      const b = getBucket(texKey);
      const vBase = b.positions.length / 3;
      for (const [cx, cy, cz, lu, lv] of q.corners) {
        b.positions.push((cx - 0.5) * blockScale, (cy - 0.5) * blockScale, (cz - 0.5) * blockScale);
        b.uvs.push(lu, lv);
        b.shades.push(q.shade);
        b.emissives.push(q.emissive || def.emissive ? 1.0 : 0.0);
      }
      b.indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
    }
    if (buckets.size > 0) return finalizeAll(false, null);
  }

  const isSlab = shape === 'slab' || shape === 'sword_pedestal';
  const isCake = shape === 'cake';
  const isPowerBox = shape === 'power_box';
  const isSafe = shape === 'safe';
  const isChest = shape === 'chest';
  const isVending = shape === 'vending_machine' || shape === 'arcade_machine';
  const isServerRack = shape === 'server_rack';
  const isTv = shape === 'tv';
  const isConsole =
    shape === 'floppy_console' ||
    shape === 'control_panel' ||
    shape === 'control_monitor' ||
    shape === 'power_calibrator' ||
    shape === 'security_panel' ||
    shape === 'security_monitor';
  const yScale = isSlab || isCake ? 0.5 : isPowerBox ? 0.88 : isSafe ? 0.86 : isChest ? 0.875 : isVending ? 1.25 : isTv ? 0.78 : isConsole ? 0.92 : 1.0;
  const xScale = isCake ? 14 / 16 : isPowerBox ? 0.72 : isSafe ? 0.82 : isChest ? 0.875 : isVending ? 0.84 : isServerRack ? 0.84 : isTv ? 0.76 : isConsole ? 0.88 : 1.0;
  const zScale = isCake ? 14 / 16 : isPowerBox ? 0.36 : isSafe ? 0.82 : isChest ? 0.875 : isVending ? 0.76 : isServerRack ? 0.84 : isTv ? 0.72 : isConsole ? 0.82 : 1.0;

  const boxFaces = [
    { key: 'top', shade: 1.0, corners: [[0, 1, 0, 0, 0], [0, 1, 1, 0, 1], [1, 1, 1, 1, 1], [1, 1, 0, 1, 0]] },
    { key: 'bottom', shade: 0.55, corners: [[0, 0, 0, 0, 1], [1, 0, 0, 1, 1], [1, 0, 1, 1, 0], [0, 0, 1, 0, 0]] },
    { key: 'side', shade: 0.85, corners: [[0, 0, 1, 0, 1], [1, 0, 1, 1, 1], [1, 1, 1, 1, 0], [0, 1, 1, 0, 0]] },
    { key: 'side', shade: 0.75, corners: [[1, 0, 0, 0, 1], [0, 0, 0, 1, 1], [0, 1, 0, 1, 0], [1, 1, 0, 0, 0]] },
    { key: 'side', shade: 0.80, corners: [[1, 0, 1, 0, 1], [1, 0, 0, 1, 1], [1, 1, 0, 1, 0], [1, 1, 1, 0, 0]] },
    { key: 'side', shade: 0.70, corners: [[0, 0, 0, 0, 1], [0, 0, 1, 1, 1], [0, 1, 1, 1, 0], [0, 1, 0, 0, 0]] },
  ];

  for (let fIdx = 0; fIdx < boxFaces.length; fIdx++) {
    const face = boxFaces[fIdx];
    let spec = def.faces?.[face.key] || def.faces?.all || Object.values(def.faces || {})[0] || (defaultTex ? { texture: defaultTex } : {});
    if ((isSafe || isChest || isServerRack || isConsole || isTv) && fIdx === 2) {
      spec = def.faces?.front || spec;
    } else if (isVending && fIdx === 2) {
      spec = def.faces?.top_front || def.faces?.bottom_front || spec;
    }
    const texKey = spec?.texture || defaultTex || '__missing__';
    const b = getBucket(texKey);
    const vBase = b.positions.length / 3;
    const vMax = isSlab && face.key === 'side' ? 0.5 : 1.0;
    for (const [cx, cy, cz, cu, cv] of face.corners) {
      b.positions.push(
        (cx - 0.5) * blockScale * xScale,
        (cy * yScale - 0.5 * yScale) * blockScale,
        (cz - 0.5) * blockScale * zScale
      );
      b.uvs.push(cu, cv === 0 ? 0 : vMax);
      b.shades.push(face.shade);
      b.emissives.push(def.emissive ? 1.0 : 0.0);
    }
    b.indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
  }

  return finalizeAll(false, null);
}

export function buildClassicCarHeldMeshes(
  tex: THREE.Texture,
  blockScale = 0.34,
  styleIdx?: number,
  colorIdx?: number
): {
  opaqueGeo: THREE.BufferGeometry;
  glassGeo: THREE.BufferGeometry;
  opaqueMat: THREE.ShaderMaterial;
  glassMat: THREE.ShaderMaterial;
  styleIdx: number;
  colorIdx: number;
} {
  const si =
    typeof styleIdx === 'number'
      ? ((styleIdx | 0) % CLASSIC_CAR_STYLES.length + CLASSIC_CAR_STYLES.length) % CLASSIC_CAR_STYLES.length
      : Math.floor(Math.random() * CLASSIC_CAR_STYLES.length);
  const ci =
    typeof colorIdx === 'number'
      ? ((colorIdx | 0) % CLASSIC_CAR_COLORS.length + CLASSIC_CAR_COLORS.length) % CLASSIC_CAR_COLORS.length
      : Math.floor(Math.random() * CLASSIC_CAR_COLORS.length);

  const m = buildClassicCarMesh(si) as unknown as {
    positions: Float32Array;
    normals: Float32Array;
    uvs: Float32Array;
    flags: Float32Array;
    indices: Uint32Array;
    vertexCount: number;
    indexCount: number;
  };

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < m.positions.length; i += 3) {
    const x = m.positions[i], y = m.positions[i + 1], z = m.positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const cxMid = (minX + maxX) * 0.5;
  const cyMid = (minY + maxY) * 0.5;
  const czMid = (minZ + maxZ) * 0.5;
  const span = Math.max(1.0, maxX - minX, maxY - minY, maxZ - minZ);
  const fitScale = (blockScale * 1.15) / span;

  const scaledPos = new Float32Array(m.positions.length);
  for (let i = 0; i < m.positions.length; i += 3) {
    scaledPos[i] = (m.positions[i] - cxMid) * fitScale;
    scaledPos[i + 1] = (m.positions[i + 1] - cyMid) * fitScale;
    scaledPos[i + 2] = (m.positions[i + 2] - czMid) * fitScale;
  }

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
    g.setAttribute('position', new THREE.BufferAttribute(scaledPos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(m.uvs, 2));
    g.setAttribute('aFlags', new THREE.BufferAttribute(m.flags, 3));
    g.setIndex(idxArr);
    g.computeBoundingSphere();
    return g;
  };

  const col = CLASSIC_CAR_COLORS[ci];
  const makeMat = (isGlass: boolean) => {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTex: { value: tex },
        uPaintColor: { value: new THREE.Vector3(col.rgb[0], col.rgb[1], col.rgb[2]) },
        uDimmed: { value: 0.0 },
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
          vec4 texCol = texture2D(uTex, vUV);
          float paintMask = vFlags.x;
          float isEmit = vFlags.y;
          float isGlass = vFlags.z;
          vec3 baseCol = mix(texCol.rgb, texCol.rgb * uPaintColor, step(0.5, paintMask));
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
            outAlpha = clamp(mix(texCol.a, 0.94, fres * 0.72), 0.56, 0.96);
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
      transparent: isGlass,
      depthWrite: !isGlass,
    });
    mat.userData.__isClassicCarMat = true;
    return mat;
  };

  return {
    opaqueGeo: makeGeo(opIdx),
    glassGeo: makeGeo(glIdx),
    opaqueMat: makeMat(false),
    glassMat: makeMat(true),
    styleIdx: si,
    colorIdx: ci,
  };
}

