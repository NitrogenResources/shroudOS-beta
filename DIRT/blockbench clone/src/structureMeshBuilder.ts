import * as THREE from 'three';
import { buildCubeGeometryBuckets, getBedrockGeoBody, getTextureSize } from './gameEngine';
import {
  getModelVariantIndex,
  isBit4Active,
  isBit8TopHead,
  isSlabBlock,
  resolveBlockFaceTexForMeta,
  resolveBlockPrimaryTex,
  resolveEntityTextureFile,
  type VoxelEntry,
} from './structureBuildHelpers';
import type { BedrockGeometryFile, GameBlockDef, SimSettings } from './types';

const DEG_TO_RAD = Math.PI / 180;

export interface VoxelRayHit {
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
}

export interface MergedModelPart {
  texUrl: string;
  geometry: THREE.BufferGeometry;
}

export interface CubeFaceBucket {
  texFile: string | null;
  colorHex: string;
  isDimmed: boolean;
  isLit: boolean;
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

type FaceDirKey = 'east' | 'west' | 'top' | 'bottom' | 'front' | 'back';

interface WorldFaceDef {
  dir: FaceDirKey;
  nx: number;
  ny: number;
  nz: number;
  /** Four CCW corners in unit-cube local space [0..1], paired with UVs. */
  corners: readonly [number, number, number, number, number][];
}

// Outward CCW quads verified against Three.js BoxGeometry orientation & UV layout
const WORLD_FACES: readonly WorldFaceDef[] = [
  {
    dir: 'east',
    nx: 1,
    ny: 0,
    nz: 0,
    corners: [
      [1, 0, 1, 0, 0],
      [1, 0, 0, 1, 0],
      [1, 1, 0, 1, 1],
      [1, 1, 1, 0, 1],
    ],
  },
  {
    dir: 'west',
    nx: -1,
    ny: 0,
    nz: 0,
    corners: [
      [0, 0, 0, 0, 0],
      [0, 0, 1, 1, 0],
      [0, 1, 1, 1, 1],
      [0, 1, 0, 0, 1],
    ],
  },
  {
    dir: 'top',
    nx: 0,
    ny: 1,
    nz: 0,
    corners: [
      [0, 1, 1, 0, 0],
      [1, 1, 1, 1, 0],
      [1, 1, 0, 1, 1],
      [0, 1, 0, 0, 1],
    ],
  },
  {
    dir: 'bottom',
    nx: 0,
    ny: -1,
    nz: 0,
    corners: [
      [0, 0, 0, 0, 0],
      [1, 0, 0, 1, 0],
      [1, 0, 1, 1, 1],
      [0, 0, 1, 0, 1],
    ],
  },
  {
    dir: 'front',
    nx: 0,
    ny: 0,
    nz: 1,
    corners: [
      [0, 0, 1, 0, 0],
      [1, 0, 1, 1, 0],
      [1, 1, 1, 1, 1],
      [0, 1, 1, 0, 1],
    ],
  },
  {
    dir: 'back',
    nx: 0,
    ny: 0,
    nz: -1,
    corners: [
      [1, 0, 0, 0, 0],
      [0, 0, 0, 1, 0],
      [0, 1, 0, 1, 1],
      [1, 1, 0, 0, 1],
    ],
  },
];

// Map (worldSideIndex, facing) -> local face name for BoxGeometry under Ry(-facing * PI/2)
const ROTATED_SIDE_DIRS: Record<FaceDirKey, readonly [FaceDirKey, FaceDirKey, FaceDirKey, FaceDirKey]> = {
  // facing: 0 (N), 1 (E), 2 (S), 3 (W)
  east: ['east', 'back', 'west', 'front'],
  west: ['west', 'front', 'east', 'back'],
  front: ['front', 'east', 'back', 'west'],
  back: ['back', 'west', 'front', 'east'],
  top: ['top', 'top', 'top', 'top'],
  bottom: ['bottom', 'bottom', 'bottom', 'bottom'],
};

function rotateTopBottomUV(u: number, v: number, facing: number, isTop: boolean): [number, number] {
  const f = facing & 3;
  if (f === 0) return [u, v];
  // Match Three.js Ry(-f * PI/2) rotation on top/bottom faces
  const steps = isTop ? (4 - f) & 3 : f;
  if (steps === 1) return [1 - v, u];
  if (steps === 2) return [1 - u, 1 - v];
  return [v, 1 - u];
}

export function isOpaqueUnitCubeBlock(
  bid: string,
  bDef: GameBlockDef | undefined,
  meta: number,
  modelCache: Map<string, BedrockGeometryFile | null>
): boolean {
  if (!bid || bid === 'air' || bid === 'glass') return false;
  if (bDef?.opaque === false) return false;
  if (bDef?.shape === 'slab') {
    return (meta & 3) >= 2;
  }
  if (bDef?.shape && bDef.shape !== 'cube') return false;
  if (bDef?.model) {
    const lm = modelCache.get(bDef.model);
    const body = lm ? getBedrockGeoBody(lm) : null;
    if (body && Array.isArray(body.bones) && body.bones.length > 0) return false;
  }
  return true;
}

export function addCulledCubeFaces(
  buckets: Map<string, CubeFaceBucket>,
  bx: number,
  by: number,
  bz: number,
  bid: string,
  bDef: GameBlockDef | undefined,
  meta: number,
  isDimmed: boolean,
  colorHex: string,
  isOpaqueSelf: boolean,
  hasOpaqueAt: (x: number, y: number, z: number) => boolean,
  getSameBlockAt: (x: number, y: number, z: number) => string | null
): void {
  const facing = (bDef?.shape === 'slab' && (meta & 3) >= 2) ? 0 : (meta & 3);
  const isLit = Boolean(bDef?.emissive || (isBit4Active(meta) && Boolean(bDef?.faces?.on?.texture)));

  for (let i = 0; i < WORLD_FACES.length; i++) {
    const f = WORLD_FACES[i];
    const nx = bx + f.nx;
    const ny = by + f.ny;
    const nz = bz + f.nz;

    if (hasOpaqueAt(nx, ny, nz)) continue;
    // Also cull internal faces between identical transparent cubes (e.g. glass walls)
    if (!isOpaqueSelf && bDef?.opaque === false && getSameBlockAt(nx, ny, nz) === bid) continue;

    const localDir = ROTATED_SIDE_DIRS[f.dir][facing];
    const tf = resolveBlockFaceTexForMeta(bDef, localDir, meta);
    const bucketKey = `${tf ?? `__col_${colorHex}`}::${isDimmed ? '1' : '0'}::${isLit ? '1' : '0'}`;

    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        texFile: tf,
        colorHex,
        isDimmed,
        isLit,
        positions: [],
        normals: [],
        uvs: [],
        indices: [],
      };
      buckets.set(bucketKey, bucket);
    }

    const vBase = bucket.positions.length / 3;
    const isTop = f.dir === 'top';
    const isBot = f.dir === 'bottom';
    for (let c = 0; c < 4; c++) {
      const corner = f.corners[c];
      bucket.positions.push(bx + corner[0], by + corner[1], bz + corner[2]);
      bucket.normals.push(f.nx, f.ny, f.nz);
      if ((isTop || isBot) && facing !== 0) {
        const [ru, rv] = rotateTopBottomUV(corner[3], corner[4], facing, isTop);
        bucket.uvs.push(ru, rv);
      } else {
        bucket.uvs.push(corner[3], corner[4]);
      }
    }
    bucket.indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
  }
}

export function finalizeCubeFaceBucketGeometry(bucket: CubeFaceBucket): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uvs, 2));
  geo.setIndex(bucket.indices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Returns a cache key capturing only the meta bits that affect a .geo.json model's
 * geometry, visibility tags, or texture mapping.
 */
export function getModelCacheKey(bid: string, bDef: GameBlockDef | undefined, meta: number): string {
  const openBit = isBit4Active(meta) ? 1 : 0;
  const topBit = isBit8TopHead(meta) ? 1 : 0;
  const bladeBit = bDef?.shape === 'sword_pedestal' ? (meta & 1) : 0;
  const variant = getModelVariantIndex(bDef, meta);
  const primaryTex = bDef?.entityRender
    ? resolveEntityTextureFile(bDef, meta)
    : resolveBlockPrimaryTex(bDef, meta) || `${bid}.png`;
  return `${bid}::${bDef?.model || ''}::${openBit}:${topBit}:${bladeBit}:${variant}:${primaryTex}`;
}

const _tmpVec = new THREE.Vector3();
const _tmpEuler = new THREE.Euler(0, 0, 0, 'ZYX');
const _tmpTPos = new THREE.Matrix4();
const _tmpRot = new THREE.Matrix4();
const _tmpTNeg = new THREE.Matrix4();

/**
 * Bakes a Bedrock .geo.json block model's entire bone hierarchy into merged
 * local-space BufferGeometries grouped by texture URL so identical blocks
 * can be rendered with InstancedMesh instead of thousands of THREE.Group/Mesh objects.
 */
export function buildMergedModelParts(
  bDef: GameBlockDef,
  loadedModel: BedrockGeometryFile,
  meta: number
): MergedModelPart[] {
  const body = getBedrockGeoBody(loadedModel);
  if (!body || !Array.isArray(body.bones) || body.bones.length === 0) return [];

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

  const renderMode = bDef.entityRender ? 'block_entity' : 'block_model';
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

  const primaryUrl = bDef.entityRender
    ? `/assets/textures/entities/${resolveEntityTextureFile(bDef, meta)}`
    : `/assets/textures/blocks/${resolveBlockPrimaryTex(bDef, meta) || `${bDef.id}.png`}`;

  // Build bone lookup and compute local-to-voxel transform matrix for each bone
  const boneByName = new Map<string, (typeof body.bones)[number]>();
  for (const bone of body.bones) boneByName.set(bone.name, bone);

  const localBoneMats = new Map<string, THREE.Matrix4>();
  const worldBoneMats = new Map<string, THREE.Matrix4>();

  for (const bone of body.bones) {
    const piv = bone.pivot || [0, 0, 0];
    const px = (Number(piv[0]) || 0) / 16;
    const py = (Number(piv[1]) || 0) / 16;
    const pz = (Number(piv[2]) || 0) / 16;
    const rot = bone.rotation || [0, 0, 0];
    _tmpTPos.makeTranslation(px, py, pz);
    _tmpEuler.set(
      (Number(rot[0]) || 0) * DEG_TO_RAD,
      (Number(rot[1]) || 0) * DEG_TO_RAD,
      (Number(rot[2]) || 0) * DEG_TO_RAD,
      'ZYX'
    );
    _tmpRot.makeRotationFromEuler(_tmpEuler);
    _tmpTNeg.makeTranslation(-px, -py, -pz);
    const m = new THREE.Matrix4().multiplyMatrices(_tmpTPos, _tmpRot).multiply(_tmpTNeg);
    localBoneMats.set(bone.name, m);
  }

  const resolveBoneWorldMat = (name: string, depth = 0): THREE.Matrix4 => {
    const cached = worldBoneMats.get(name);
    if (cached) return cached;
    const own = localBoneMats.get(name) || new THREE.Matrix4();
    const bone = boneByName.get(name);
    if (!bone?.parent || !boneByName.has(bone.parent) || depth > 32) {
      const copy = own.clone();
      worldBoneMats.set(name, copy);
      return copy;
    }
    const parentMat = resolveBoneWorldMat(bone.parent, depth + 1);
    const out = new THREE.Matrix4().multiplyMatrices(parentMat, own);
    worldBoneMats.set(name, out);
    return out;
  };

  interface MergedAccum {
    positions: number[];
    uvs: number[];
    shades: number[];
    emissives: number[];
    indices: number[];
  }
  const mergedByUrl = new Map<string, MergedAccum>();

  for (const bone of body.bones) {
    const cubes = bone.cubes;
    if (!cubes || cubes.length === 0) continue;
    const boneMat = resolveBoneWorldMat(bone.name);

    for (const cube of cubes) {
      const buckets = buildCubeGeometryBuckets(
        cube,
        bone,
        texW,
        texH,
        renderMode,
        bDef,
        blockSim,
        modelMaxZ
      );
      for (const [texKey, geom] of buckets.entries()) {
        const url = texKey === '__primary__' ? primaryUrl : `/assets/textures/blocks/${texKey}`;
        let accum = mergedByUrl.get(url);
        if (!accum) {
          accum = { positions: [], uvs: [], shades: [], emissives: [], indices: [] };
          mergedByUrl.set(url, accum);
        }

        const posAttr = geom.getAttribute('position');
        const uvAttr = geom.getAttribute('uv');
        const shadeAttr = geom.getAttribute('aShade');
        const emAttr = geom.getAttribute('aEmissive');
        const idxAttr = geom.getIndex();

        const vBase = accum.positions.length / 3;
        for (let i = 0; i < posAttr.count; i++) {
          _tmpVec.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).applyMatrix4(boneMat);
          accum.positions.push(_tmpVec.x, _tmpVec.y, _tmpVec.z);
          accum.uvs.push(uvAttr.getX(i), uvAttr.getY(i));
          accum.shades.push(shadeAttr ? shadeAttr.getX(i) : 1.0);
          accum.emissives.push(emAttr ? emAttr.getX(i) : 0.0);
        }
        if (idxAttr) {
          for (let i = 0; i < idxAttr.count; i++) {
            accum.indices.push(vBase + idxAttr.getX(i));
          }
        } else {
          for (let i = 0; i < posAttr.count; i++) {
            accum.indices.push(vBase + i);
          }
        }
        geom.dispose();
      }
    }
  }

  const parts: MergedModelPart[] = [];
  for (const [texUrl, accum] of mergedByUrl.entries()) {
    if (accum.positions.length === 0) continue;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(accum.positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(accum.uvs, 2));
    geom.setAttribute('aShade', new THREE.Float32BufferAttribute(accum.shades, 1));
    geom.setAttribute('aEmissive', new THREE.Float32BufferAttribute(accum.emissives, 1));
    geom.setIndex(accum.indices);
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    parts.push({ texUrl, geometry: geom });
  }
  return parts;
}

/**
 * Exact ray vs axis-aligned box intersection (slab method) returning entry t and face normal.
 */
function intersectRayAABB(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
  maxT: number
): { t: number; nx: number; ny: number; nz: number } | null {
  let tMin = 0;
  let tMax = maxT;
  let nx = 0;
  let ny = 0;
  let nz = 0;

  if (Math.abs(dx) < 1e-9) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    let n = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      n = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      nx = n;
      ny = 0;
      nz = 0;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-9) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (minY - oy) * inv;
    let t2 = (maxY - oy) * inv;
    let n = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      n = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      nx = 0;
      ny = n;
      nz = 0;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  if (Math.abs(dz) < 1e-9) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    let n = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      n = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      nx = 0;
      ny = 0;
      nz = n;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }

  return { t: tMin, nx, ny, nz };
}

/**
 * O(1) per-step Amanatides & Woo 3D DDA voxel raycast.
 * Replaces brute-force Three.js triangle raycasting (300k+ tris -> ~60 array reads).
 */
export function raycastVoxelGrid(params: {
  origin: THREE.Vector3;
  direction: THREE.Vector3;
  maxDist: number;
  size: [number, number, number];
  ySlice: number;
  getVoxelAt: (x: number, y: number, z: number) => VoxelEntry | null | undefined;
  blocksById: Map<string, GameBlockDef>;
  includeFloorPlane: boolean;
  outHitPoint?: THREE.Vector3;
}): VoxelRayHit | null {
  const { origin, direction, maxDist, size, ySlice, getVoxelAt, blocksById, includeFloorPlane } = params;
  const [W, H, D] = size;
  const effMaxY = ySlice >= 0 ? Math.min(H, ySlice + 1) : H;

  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;
  const dx = direction.x;
  const dy = direction.y;
  const dz = direction.z;

  const boxEntry = intersectRayAABB(ox, oy, oz, dx, dy, dz, 0, 0, 0, W, effMaxY, D, maxDist);
  if (boxEntry) {
    const startT = Math.max(0, boxEntry.t + (boxEntry.t > 0 ? 1e-5 : 0));
    const sx = ox + dx * startT;
    const sy = oy + dy * startT;
    const sz = oz + dz * startT;

    let x = Math.max(0, Math.min(W - 1, Math.floor(sx)));
    let y = Math.max(0, Math.min(effMaxY - 1, Math.floor(sy)));
    let z = Math.max(0, Math.min(D - 1, Math.floor(sz)));

    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;

    let tMaxX =
      stepX > 0 ? startT + (x + 1 - sx) * tDeltaX : stepX < 0 ? startT + (sx - x) * tDeltaX : Infinity;
    let tMaxY =
      stepY > 0 ? startT + (y + 1 - sy) * tDeltaY : stepY < 0 ? startT + (sy - y) * tDeltaY : Infinity;
    let tMaxZ =
      stepZ > 0 ? startT + (z + 1 - sz) * tDeltaZ : stepZ < 0 ? startT + (sz - z) * tDeltaZ : Infinity;

    let nx = boxEntry.nx;
    let ny = boxEntry.ny;
    let nz = boxEntry.nz;
    let curT = startT;
    const maxSteps = Math.min(2048, W + H + D + Math.ceil(maxDist) + 8);

    for (let step = 0; step < maxSteps; step++) {
      if (x < 0 || y < 0 || z < 0 || x >= W || y >= effMaxY || z >= D || curT > maxDist) {
        break;
      }

      const entry = getVoxelAt(x, y, z);
      if (entry && entry.blockId && entry.blockId !== 'air') {
        const bDef = blocksById.get(entry.blockId);
        const isHalfSlab = isSlabBlock(bDef) && (entry.meta & 3) < 2;
        if (isHalfSlab) {
          const isTop = (entry.meta & 3) === 1;
          const slabHit = intersectRayAABB(
            ox,
            oy,
            oz,
            dx,
            dy,
            dz,
            x,
            y + (isTop ? 0.5 : 0),
            z,
            x + 1,
            y + (isTop ? 1.0 : 0.5),
            z + 1,
            maxDist
          );
          if (slabHit) {
            const hp = (params.outHitPoint || new THREE.Vector3()).set(
              ox + dx * slabHit.t,
              oy + dy * slabHit.t,
              oz + dz * slabHit.t
            );
            // If ray started inside the slab, fall back to DDA entry normal
            const useN = slabHit.nx !== 0 || slabHit.ny !== 0 || slabHit.nz !== 0;
            return {
              bx: x,
              by: y,
              bz: z,
              nx: useN ? slabHit.nx : nx,
              ny: useN ? slabHit.ny : ny,
              nz: useN ? slabHit.nz : nz,
              blockId: entry.blockId,
              meta: entry.meta,
              hitPoint: hp,
              isFloorPlane: false,
            };
          }
        } else {
          // If the camera started strictly inside a voxel block, skip reporting 0,0,0 normal
          const hp = (params.outHitPoint || new THREE.Vector3()).set(
            ox + dx * curT,
            oy + dy * curT,
            oz + dz * curT
          );
          return {
            bx: x,
            by: y,
            bz: z,
            nx,
            ny,
            nz,
            blockId: entry.blockId,
            meta: entry.meta,
            hitPoint: hp,
            isFloorPlane: false,
          };
        }
      }

      if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
        curT = tMaxX;
        tMaxX += tDeltaX;
        x += stepX;
        nx = -stepX;
        ny = 0;
        nz = 0;
      } else if (tMaxY <= tMaxZ) {
        curT = tMaxY;
        tMaxY += tDeltaY;
        y += stepY;
        nx = 0;
        ny = -stepY;
        nz = 0;
      } else {
        curT = tMaxZ;
        tMaxZ += tDeltaZ;
        z += stepZ;
        nx = 0;
        ny = 0;
        nz = -stepZ;
      }
    }
  }

  // Analytical floor-plane fallback
  if (includeFloorPlane && Math.abs(dy) > 1e-6) {
    const gy = ySlice >= 0 ? ySlice : 0;
    const tPlane = (gy - oy) / dy;
    if (tPlane > 0 && tPlane <= maxDist) {
      const px = ox + dx * tPlane;
      const pz = oz + dz * tPlane;
      const fx = Math.floor(px);
      const fz = Math.floor(pz);
      if (fx >= 0 && fz >= 0 && fx < W && fz < D) {
        const hp = (params.outHitPoint || new THREE.Vector3()).set(px, gy, pz);
        return {
          bx: fx,
          by: gy - 1,
          bz: fz,
          nx: 0,
          ny: 1,
          nz: 0,
          blockId: 'floor_plane',
          meta: 0,
          hitPoint: hp,
          isFloorPlane: true,
        };
      }
    }
  }

  return null;
}
