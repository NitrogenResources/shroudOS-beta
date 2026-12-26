import type { MaterializedVoxel } from './proceduralStructures';
import type { GameBlockDef, StructureDef } from './types';

export interface VoxelEntry {
  blockId: string;
  meta: number;
}

export interface VoxelDelta {
  x: number;
  y: number;
  z: number;
  before: VoxelEntry | null;
  after: VoxelEntry | null;
}

export interface HistoryBatch {
  label: string;
  deltas: VoxelDelta[];
}

export interface HotbarSlot {
  blockId: string;
  meta: number;
}

export interface BoxBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  volume: number;
}

export const MAX_UNDO_HISTORY = 150;
export const MAX_BOX_VOLUME = 150_000;
export const HOTBAR_SIZE = 9;

export const FACING_NAMES = ['N', 'E', 'S', 'W'] as const;
export const FACING_LABELS = ['0 · N', '1 · E', '2 · S', '3 · W'] as const;
export const PIPE_AXIS_LABELS = ['0 · Y', '1 · X', '2 · Z'] as const;
export const SLAB_STATE_LABELS = ['0 · Bottom', '1 · Top', '2 · Double'] as const;

export function coordKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export function parseCoordKey(key: string): [number, number, number] {
  const parts = key.split(',');
  return [Number(parts[0]) || 0, Number(parts[1]) || 0, Number(parts[2]) || 0];
}

export const CHUNK_SIZE = 16;

/** Packs non-negative coords (each < 1024) into a single 30-bit integer key (zero string alloc). */
export function packVoxelPos(x: number, y: number, z: number): number {
  return ((y & 1023) << 20) | ((z & 1023) << 10) | (x & 1023);
}

export function unpackVoxelX(packed: number): number {
  return packed & 1023;
}

export function unpackVoxelY(packed: number): number {
  return (packed >> 20) & 1023;
}

export function unpackVoxelZ(packed: number): number {
  return (packed >> 10) & 1023;
}

export function chunkCoordKey(cx: number, cz: number): number {
  return ((cz & 4095) << 12) | (cx & 4095);
}

export function getPlacementSpec(bDef?: GameBlockDef | null): Record<string, unknown> {
  const raw = bDef?.placement;
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
}

export function isSlabBlock(bDef?: GameBlockDef | null): boolean {
  return bDef?.shape === 'slab';
}

export function isPipeOrAxisBlock(bDef?: GameBlockDef | null): boolean {
  if (!bDef) return false;
  const pSpec = getPlacementSpec(bDef);
  return bDef.shape === 'pipe' || Boolean(bDef.axisRotatable) || Boolean(pSpec.axisRotatable);
}

export function isClimbableOrWallBlock(bDef?: GameBlockDef | null): boolean {
  if (!bDef) return false;
  const pSpec = getPlacementSpec(bDef);
  return Boolean(pSpec.attachWallFace || bDef.climbable || bDef.shape === 'ladder');
}

/** Horizontal partner offset per facing (0:+Z, 1:-X, 2:-Z, 3:+X) — matches index.js FACING_OFFSETS. */
export const BED_FACING_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 0],
];

export function isTallTwoBlock(bDef?: GameBlockDef | null): boolean {
  if (!bDef) return false;
  const pSpec = getPlacementSpec(bDef);
  return Boolean(
    pSpec.tallTwoBlock ||
    bDef.shape === 'door' ||
    bDef.shape === 'run_door' ||
    bDef.shape === 'vending_machine' ||
    bDef.shape === 'arcade_machine'
  );
}

export function isHorizontalPairBlock(bDef?: GameBlockDef | null): boolean {
  if (!bDef) return false;
  const pSpec = getPlacementSpec(bDef);
  return Boolean(pSpec.horizontalPair || bDef.shape === 'bed');
}

export function isMultiBlockPair(bDef?: GameBlockDef | null): boolean {
  return isTallTwoBlock(bDef) || isHorizontalPairBlock(bDef);
}

/** Returns the paired cell offset for a 2-block voxel (tall upper/lower or horizontal bed head/foot). */
export function getPairedBlockOffset(
  bDef: GameBlockDef | undefined | null,
  meta: number
): [number, number, number] | null {
  if (isTallTwoBlock(bDef)) {
    return [0, isBit8TopHead(meta) ? -1 : 1, 0];
  }
  if (isHorizontalPairBlock(bDef)) {
    const off = BED_FACING_OFFSETS[meta & 3] || BED_FACING_OFFSETS[0];
    const dir = isBit8TopHead(meta) ? -1 : 1;
    return [off[0] * dir, 0, off[1] * dir];
  }
  return null;
}

export function getOnPlaceMetaMask(bDef?: GameBlockDef | null): number {
  const pSpec = getPlacementSpec(bDef);
  return typeof pSpec.onPlaceMetaMask === 'number' ? pSpec.onPlaceMetaMask : 0;
}

export function getRandomVariantShift(bDef?: GameBlockDef | null): number | null {
  const pSpec = getPlacementSpec(bDef);
  return typeof pSpec.randomVariantShift === 'number' ? pSpec.randomVariantShift : null;
}

export function getLowTwoBits(meta: number): number {
  return meta & 3;
}

export function setLowTwoBits(meta: number, value: number): number {
  return (meta & ~3) | (value & 3);
}

export function isBit4Active(meta: number): boolean {
  return (meta & 4) !== 0;
}

export function setBit4Active(meta: number, active: boolean): number {
  return active ? meta | 4 : meta & ~4;
}

export function isBit8TopHead(meta: number): boolean {
  return (meta & 8) !== 0;
}

export function setBit8TopHead(meta: number, top: boolean): number {
  return top ? meta | 8 : meta & ~8;
}

export function getVariantBits45(meta: number): number {
  return (meta >> 4) & 3;
}

export function setVariantBits45(meta: number, variant: number): number {
  return (meta & ~(3 << 4)) | ((variant & 3) << 4);
}

export function getVariantBits47(meta: number): number {
  return (meta >> 4) & 15;
}

export function setVariantBits47(meta: number, variant: number): number {
  return (meta & 15) | ((variant & 15) << 4);
}

export function getModelVariantIndex(bDef: GameBlockDef | undefined, meta: number): number {
  if (bDef?.customMesh === 'classic_car') {
    return (meta >> 4) & 15;
  }
  if (bDef?.shape === 'painting') {
    return (meta >> 2) & 15;
  }
  return (meta >> 4) & 3;
}

export function resolveEntityTextureFile(bDef: GameBlockDef | undefined, meta: number): string {
  if (!bDef) return '';
  const variants = bDef.entityTextures;
  if (Array.isArray(variants) && variants.length > 0) {
    const idx = ((meta >> 4) & 3) % variants.length;
    const picked = variants[idx];
    if (typeof picked === 'string' && picked) return picked;
  }
  return bDef.entityTexture || `${bDef.id}.png`;
}

export function formatMetaBadge(meta: number, bDef?: GameBlockDef | null): string {
  const parts: string[] = [];
  if (isSlabBlock(bDef)) {
    const s = meta & 3;
    parts.push(s === 1 ? 'Top' : s === 2 ? 'Dbl' : s === 3 ? 'Mix' : 'Bot');
  } else if (bDef?.shape === 'stairs') {
    parts.push(FACING_NAMES[meta & 3], (meta & 4) !== 0 ? 'Inv' : 'Up');
    return parts.join('·');
  } else if (isPipeOrAxisBlock(bDef)) {
    const a = meta & 3;
    parts.push(a === 1 ? 'Axis X' : a === 2 ? 'Axis Z' : 'Axis Y');
  } else {
    parts.push(FACING_NAMES[meta & 3]);
  }
  if (bDef?.customMesh === 'classic_car') {
    const carTag = ['SED', 'CPE', 'SUV', 'TRK'][(meta >> 2) & 3];
    parts.push(carTag, `C${getVariantBits47(meta)}`);
    return parts.join('·');
  }
  if (bDef?.customMesh === 'mail_truck' || bDef?.customMesh === 'velum_utility_truck') {
    return parts.join('·');
  }
  if (isBit4Active(meta)) parts.push('On');
  if (isBit8TopHead(meta)) parts.push('Top');
  const v = getVariantBits45(meta);
  if (v > 0 && bDef?.shape !== 'painting') {
    parts.push(`V${v}`);
  }
  if (bDef?.shape === 'painting') {
    const pv = (meta >> 2) & 15;
    if (pv > 0) parts.push(`P${pv}`);
  }
  return parts.join('·');
}

export function formatShortMetaTag(meta: number, bDef?: GameBlockDef | null): string {
  if (isSlabBlock(bDef)) {
    const s = meta & 3;
    return s === 1 ? 'TOP' : s === 2 ? 'DBL' : s === 3 ? 'MIX' : '';
  }
  if (isPipeOrAxisBlock(bDef)) {
    const a = meta & 3;
    return a === 1 ? 'X' : a === 2 ? 'Z' : '';
  }
  if (meta === 0) return '';
  const tags: string[] = [];
  if ((meta & 3) !== 0) tags.push(FACING_NAMES[meta & 3]);
  if (isBit4Active(meta)) tags.push('O');
  if (isBit8TopHead(meta)) tags.push('T');
  const v = getVariantBits45(meta);
  if (v > 0) tags.push(`V${v}`);
  return tags.join('');
}

export function buildVoxelMap(voxels: MaterializedVoxel[]): Map<string, VoxelEntry> {
  const map = new Map<string, VoxelEntry>();
  for (const v of voxels) {
    if (!v.blockId || v.blockId === 'air') continue;
    map.set(coordKey(v.pos[0], v.pos[1], v.pos[2]), {
      blockId: v.blockId,
      meta: Number(v.meta || 0),
    });
  }
  return map;
}

export function voxelMapToVoxels(map: Map<string, VoxelEntry>): MaterializedVoxel[] {
  const voxels: MaterializedVoxel[] = [];
  for (const [key, entry] of map.entries()) {
    if (!entry.blockId || entry.blockId === 'air') continue;
    const pos = parseCoordKey(key);
    voxels.push({ pos, blockId: entry.blockId, meta: Number(entry.meta || 0) });
  }
  return voxels;
}

export function bakeVoxelMapToStructure(
  source: StructureDef,
  map: Map<string, VoxelEntry>,
  resolvedSize: [number, number, number]
): StructureDef {
  const palette: StructureDef['palette'] = {};
  const blocks: StructureDef['blocks'] = [];
  const keyLookup = new Map<string, string>();
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz';
  let seqIdx = 0;

  const getOrCreateKey = (blockId: string, meta: number): string => {
    const m = Number(meta || 0);
    const sig = `${blockId}::${m}`;
    let k = keyLookup.get(sig);
    if (!k) {
      k = Array.from(letters).find((ch) => !palette[ch]) || `B${++seqIdx}`;
      palette[k] = m ? { id: blockId, meta: m } : { id: blockId };
      keyLookup.set(sig, k);
    }
    return k;
  };

  for (const [ck, entry] of map.entries()) {
    if (!entry.blockId || entry.blockId === 'air') continue;
    const k = getOrCreateKey(entry.blockId, Number(entry.meta || 0));
    blocks.push({ pos: parseCoordKey(ck), key: k });
  }

  // Preserve explicit 'air' carving entries from source when not replaced by a solid block
  const [maxX, maxY, maxZ] = resolvedSize;
  const seenAir = new Set<string>();
  for (const blk of source.blocks) {
    const spec = source.palette[blk.key];
    const bid = spec?.id || spec?.block;
    if (bid !== 'air') continue;
    const [ax, ay, az] = blk.pos;
    if (ax < 0 || ay < 0 || az < 0 || ax >= maxX || ay >= maxY || az >= maxZ) continue;
    const ck = coordKey(ax, ay, az);
    if (map.has(ck) || seenAir.has(ck)) continue;
    seenAir.add(ck);
    const k = getOrCreateKey('air', 0);
    blocks.push({ pos: [ax, ay, az], key: k });
  }

  const out: StructureDef = {
    id: source.id,
    size: [...resolvedSize] as [number, number, number],
    palette,
    blocks,
    placement: source.placement ? structuredClone(source.placement) : undefined,
  };
  if (source.kind) out.kind = source.kind;
  if (Array.isArray(source.origin) && source.origin.length === 3) {
    out.origin = [...source.origin] as [number, number, number];
  }
  return out;
}

export function applyDeltasToStructure(
  cur: StructureDef,
  deltas: VoxelDelta[],
  direction: 'undo' | 'redo'
): StructureDef {
  if (deltas.length === 0) return cur;
  const map = new Map<string, VoxelEntry>();
  for (const blk of cur.blocks) {
    const spec = cur.palette[blk.key];
    const bid = spec?.id || spec?.block || 'air';
    if (!bid || bid === 'air') continue;
    map.set(coordKey(blk.pos[0], blk.pos[1], blk.pos[2]), {
      blockId: bid,
      meta: Number(spec?.meta ?? spec?.facing ?? 0),
    });
  }
  for (let i = 0; i < deltas.length; i++) {
    const d = deltas[direction === 'undo' ? deltas.length - 1 - i : i];
    const target = direction === 'undo' ? d.before : d.after;
    const k = coordKey(d.x, d.y, d.z);
    if (!target || !target.blockId || target.blockId === 'air') {
      map.delete(k);
    } else {
      map.set(k, { blockId: target.blockId, meta: target.meta });
    }
  }
  return bakeVoxelMapToStructure(cur, map, cur.size);
}

/**
 * Matches BETTER SUBURB/index.js:14986–15165 placement meta rules so FPS mode
 * places slabs, pipes, wall-attached blocks, and directional props identically to the game.
 */
export function computeSmartPlacementMeta(params: {
  blockDef?: GameBlockDef | null;
  cameraForward: { x: number; z: number };
  hitNormal?: { x: number; y: number; z: number } | null;
  hitPoint?: { x: number; y: number; z: number } | null;
  placePos: [number, number, number];
  baseMeta: number;
  applyOnPlaceMask?: boolean;
}): number {
  const {
    blockDef,
    cameraForward,
    hitNormal,
    hitPoint,
    placePos,
    baseMeta,
    applyOnPlaceMask = true,
  } = params;

  const pSpec = getPlacementSpec(blockDef);
  const highBits = baseMeta & ~3;
  let meta = baseMeta;

  if (isSlabBlock(blockDef)) {
    let slabState = 0;
    if (hitNormal && hitNormal.y === -1) {
      slabState = 1;
    } else if (hitNormal && hitNormal.y === 1) {
      slabState = 0;
    } else if (hitPoint && hitPoint.y - placePos[1] >= 0.5) {
      slabState = 1;
    } else {
      slabState = 0;
    }
    meta = highBits | slabState;
  } else if (isPipeOrAxisBlock(blockDef)) {
    let axis = 0;
    if (hitNormal && Math.abs(hitNormal.y) > 0) axis = 0;
    else if (hitNormal && Math.abs(hitNormal.x) > 0) axis = 1;
    else axis = 2;
    meta = highBits | axis;
  } else if (blockDef?.directional) {
    let facing = baseMeta & 3;
    if (isClimbableOrWallBlock(blockDef) && hitNormal && (hitNormal.x !== 0 || hitNormal.z !== 0)) {
      if (pSpec.wallAttachFlip) {
        if (hitNormal.z === 1) facing = 0;
        else if (hitNormal.x === -1) facing = 1;
        else if (hitNormal.z === -1) facing = 2;
        else facing = 3;
      } else {
        if (hitNormal.z === -1) facing = 0;
        else if (hitNormal.x === 1) facing = 1;
        else if (hitNormal.z === 1) facing = 2;
        else facing = 3;
      }
    } else {
      const fx = cameraForward.x;
      const fz = cameraForward.z;
      if (Math.abs(fx) >= Math.abs(fz)) {
        facing = fx > 0 ? 3 : 1;
      } else {
        facing = fz > 0 ? 0 : 2;
      }
      if (pSpec.faceTowardPlayer) {
        facing = (facing + 2) & 3;
      }
    }
    meta = highBits | facing;
  }

  if (applyOnPlaceMask) {
    const mask = getOnPlaceMetaMask(blockDef);
    if (mask) meta |= mask;
  }

  return meta;
}

/**
 * Checks whether placing a slab onto an existing matching half-slab combines it into a
 * same-type double slab (meta & 3 === 2). Mixed double slabs (meta === 3) rely on a separate
 * world.slabData map not yet represented in StructureDef JSON.
 */
export function canCombineSameSlab(
  existingEntry: VoxelEntry | undefined,
  existingDef: GameBlockDef | undefined,
  incomingBlockId: string,
  incomingDef: GameBlockDef | undefined,
  normalY: number
): boolean {
  if (!existingEntry || !isSlabBlock(existingDef) || !isSlabBlock(incomingDef)) return false;
  if (existingEntry.blockId !== incomingBlockId) return false;
  const st = existingEntry.meta & 3;
  if (st === 0 && normalY === 1) return true;
  if (st === 1 && normalY === -1) return true;
  return false;
}

export function computeBoxBounds(
  pos1: [number, number, number] | null,
  pos2: [number, number, number] | null
): BoxBounds | null {
  if (!pos1 || !pos2) return null;
  const minX = Math.min(pos1[0], pos2[0]);
  const minY = Math.min(pos1[1], pos2[1]);
  const minZ = Math.min(pos1[2], pos2[2]);
  const maxX = Math.max(pos1[0], pos2[0]);
  const maxY = Math.max(pos1[1], pos2[1]);
  const maxZ = Math.max(pos1[2], pos2[2]);
  const sizeX = maxX - minX + 1;
  const sizeY = maxY - minY + 1;
  const sizeZ = maxZ - minZ + 1;
  return {
    minX,
    minY,
    minZ,
    maxX,
    maxY,
    maxZ,
    sizeX,
    sizeY,
    sizeZ,
    volume: sizeX * sizeY * sizeZ,
  };
}

export function buildDefaultHotbar(
  structure: StructureDef,
  blocks: GameBlockDef[],
  fallbackBlockId: string
): HotbarSlot[] {
  const slots: HotbarSlot[] = [];
  const seen = new Set<string>();
  const blockSet = new Set(blocks.map((b) => b.id));

  for (const spec of Object.values(structure.palette)) {
    if (slots.length >= HOTBAR_SIZE) break;
    const bid = spec.id || spec.block || '';
    if (!bid || bid === 'air' || (blockSet.size > 0 && !blockSet.has(bid))) continue;
    const meta = Number(spec.meta ?? spec.facing ?? 0);
    const sig = `${bid}::${meta}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    slots.push({ blockId: bid, meta });
  }

  for (const b of blocks) {
    if (slots.length >= HOTBAR_SIZE) break;
    if (!b.id || b.id === 'air') continue;
    const sig = `${b.id}::0`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    slots.push({ blockId: b.id, meta: 0 });
  }

  while (slots.length < HOTBAR_SIZE) {
    slots.push({ blockId: fallbackBlockId || 'yellow_wall', meta: 0 });
  }

  return slots;
}

export function resolveBlockPrimaryTex(b?: GameBlockDef | null, meta = 0): string | null {
  if (!b) return null;
  if (b.entityRender) {
    return resolveEntityTextureFile(b, meta);
  }
  if (b.faces) {
    if (isBit4Active(meta) && b.faces.on?.texture) return b.faces.on.texture;
    const tex =
      b.faces.front?.texture ||
      b.faces.all?.texture ||
      b.faces.side?.texture ||
      b.faces.top?.texture ||
      Object.values(b.faces)[0]?.texture;
    if (tex) return tex;
  }
  return b.texture || (!b.faces && b.model ? `${b.id}.png` : null);
}

export function resolveBlockFaceTexForMeta(
  b: GameBlockDef | undefined,
  dir: 'east' | 'west' | 'top' | 'bottom' | 'front' | 'back',
  meta = 0
): string | null {
  if (!b) return null;
  const fallback = b.texture || (!b.faces && b.model ? `${b.id}.png` : null);
  if (!b.faces) return fallback;
  const isPoweredOrOpen = isBit4Active(meta);
  if (dir === 'front' && b.shape === 'painting') {
    const pv = (meta >> 2) & 15;
    const vKey = `variant${pv}`;
    if (b.faces[vKey]?.texture) return b.faces[vKey].texture!;
  }
  if (isPoweredOrOpen && dir === 'front') {
    if (b.faces.on?.texture) return b.faces.on.texture!;
    if (b.faces.open?.texture) return b.faces.open.texture!;
  }
  if (dir === 'top') return b.faces.top?.texture || b.faces.all?.texture || b.faces.side?.texture || fallback;
  if (dir === 'bottom') return b.faces.bottom?.texture || b.faces.all?.texture || b.faces.top?.texture || b.faces.side?.texture || fallback;
  if (dir === 'front') return b.faces.front?.texture || b.faces.side?.texture || b.faces.all?.texture || fallback;
  if (dir === 'back') return b.faces.back?.texture || b.faces.side?.texture || b.faces.all?.texture || fallback;
  return b.faces[dir]?.texture || b.faces.side?.texture || b.faces.all?.texture || fallback;
}
