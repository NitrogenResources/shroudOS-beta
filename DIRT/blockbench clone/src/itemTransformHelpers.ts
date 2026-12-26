import type {
  GameBlockDef,
  GameCatalog,
  GameItemDef,
  ItemTransformEntry,
  ItemTransformsConfig,
} from './types';

export type PerspectiveKey = 'firstPerson' | 'thirdPerson';

export type TransformSourceKind = 'override' | 'legacy' | 'group';

export interface ResolvedTransformInfo {
  entry: ItemTransformEntry;
  source: TransformSourceKind;
  typeKey: string;
  assignedTypeKey: string | null;
  hasOverride: boolean;
  hasLegacyInline: boolean;
}

export interface HoldableAsset {
  key: string;
  id: string;
  name: string;
  kind: 'item' | 'block';
  isModel3D: boolean;
  isBlock: boolean;
  isTool: boolean;
  entityTexture: string | null;
  itemDef: GameItemDef | null;
  blockDef: GameBlockDef | null;
  itemFile: string | null;
  thumbUrl: string | null;
  categoryLabel: string;
}

export const DEFAULT_HOLD_POSES = [
  'hold_item',
  'hold_sword',
  'hold_pistol',
  'aim_pistol',
];

export const FP_PREVIEW_ANIMS = [
  { id: 'animation.hand.idle', label: 'Idle' },
  { id: 'animation.hand.swing', label: 'Swing' },
  { id: 'animation.hand.tool_swing', label: 'Tool Swing' },
  { id: 'animation.hand.sword_swing_1', label: 'Sword Swing 1' },
  { id: 'animation.hand.sword_swing_2', label: 'Sword Swing 2' },
  { id: 'animation.hand.sword_swing_3', label: 'Sword Swing 3' },
  { id: 'animation.hand.pistol_shoot', label: 'Pistol Shoot' },
  { id: 'animation.hand.pistol_reload', label: 'Pistol Reload' },
  { id: 'animation.hand.eat', label: 'Eat' },
  { id: 'animation.hand.drink', label: 'Drink' },
  { id: 'animation.hand.climb', label: 'Climb' },
];

export const TP_PREVIEW_ANIMS = [
  { id: 'hold_only', label: 'Hold Pose' },
  { id: 'animation.player.walk', label: 'Walk' },
  { id: 'animation.player.run', label: 'Run' },
  { id: 'animation.player.sneak', label: 'Sneak' },
  { id: 'animation.player.attack', label: 'Attack' },
  { id: 'animation.player.sword_swing_1', label: 'Sword Swing 1' },
  { id: 'animation.player.sword_swing_2', label: 'Sword Swing 2' },
  { id: 'animation.player.sword_swing_3', label: 'Sword Swing 3' },
  { id: 'animation.player.shoot', label: 'Shoot' },
  { id: 'animation.player.reload', label: 'Reload' },
  { id: 'animation.player.eat', label: 'Eat' },
  { id: 'animation.player.drink', label: 'Drink' },
];

export function createDefaultItemTransformsConfig(): ItemTransformsConfig {
  return {
    rotationOrder: 'YXZ',
    firstPerson: {
      types: {
        default: { offset: [0, 0.18, -0.06], rotation: [0, -40, 0], scale: [1, 1, 1] },
        block: { offset: [0, 0.17, -0.06], rotation: [0, -5, 0], scale: [0.85, 0.85, 0.85] },
        entity_block: { offset: [0, 0.14, -0.08], rotation: [0, 0, 0], scale: [0.85, 0.85, 0.85] },
        model3d: { offset: [-0.06, 0.08, -0.18], rotation: [-6, -1, 0], scale: [1, 1, 1] },
        tool: { offset: [0, 0.24, -0.06], rotation: [0, -72, 45], scale: [1, 1, 1] },
        sword: { offset: [0, 0.24, -0.06], rotation: [0, -72, 45], scale: [1, 1, 1] },
        hammer: { offset: [0, 0.24, -0.06], rotation: [0, -72, 45], scale: [1, 1, 1] },
      },
      items: {},
    },
    thirdPerson: {
      types: {
        default: {
          offset: [0.375, 0.87, -0.25],
          rotation: [90, 174, -10],
          scale: [1, 1, 1],
          holdPose: 'hold_item',
          holdWeight: 0.75,
        },
        block: {
          offset: [0.375, 0.88, -0.16],
          rotation: [28, 200, 0],
          scale: [0.75, 0.75, 0.75],
          holdPose: 'hold_item',
          holdWeight: 0.75,
        },
        model3d_block: {
          offset: [0.375, 0.88, -0.16],
          rotation: [16, 198, 0],
          scale: [0.95, 0.95, 0.95],
          holdPose: 'hold_item',
          holdWeight: 0.75,
        },
        model3d: {
          offset: [0.375, 0.88, -0.15],
          rotation: [-8, 0, 0],
          scale: [0.95, 0.95, 0.95],
          holdPose: 'hold_item',
          holdWeight: 0.75,
        },
        tool: {
          offset: [0.375, 0.87, -0.1],
          rotation: [0, -90, 151.2],
          postOffset: [0.14, 0.1, 0],
          scale: [1, 1, 1],
          holdPose: 'hold_item',
          holdWeight: 0.75,
        },
        sword: {
          offset: [0.375, 0.84, -0.04],
          rotation: [0, -90, 136.8],
          postOffset: [0.15, 0.15, 0],
          scale: [1, 1, 1],
          holdPose: 'hold_sword',
          holdWeight: 0.9,
        },
        hammer: {
          offset: [0.375, 0.84, -0.04],
          rotation: [0, -90, 136.8],
          postOffset: [0.15, 0.15, 0],
          scale: [1, 1, 1],
          holdPose: 'hold_sword',
          holdWeight: 0.9,
        },
        gun: {
          offset: [0.375, 0.85, -0.14],
          rotation: [-86, 0, 0],
          scale: [0.92, 0.92, 0.92],
          holdPose: 'hold_pistol',
          holdWeight: 1.0,
        },
      },
      items: {},
    },
  };
}

export function normalizeTransformsConfig(raw: unknown): ItemTransformsConfig {
  const base = createDefaultItemTransformsConfig();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;
  const normalizeEntry = (e: unknown): ItemTransformEntry | null => {
    if (!e || typeof e !== 'object') return null;
    const r = e as Record<string, unknown>;
    const toVec = (v: unknown): [number, number, number] | undefined => {
      if (!Array.isArray(v) || v.length !== 3) return undefined;
      return [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0];
    };
    const out: ItemTransformEntry = {};
    const offset = toVec(r.offset);
    const rotation = toVec(r.rotation);
    const scale = toVec(r.scale);
    const postOffset = toVec(r.postOffset);
    if (offset) out.offset = offset;
    if (rotation) out.rotation = rotation;
    if (scale) out.scale = scale;
    if (postOffset) out.postOffset = postOffset;
    if (typeof r.holdPose === 'string' && r.holdPose.trim()) out.holdPose = r.holdPose.trim();
    if (Number.isFinite(Number(r.holdWeight))) out.holdWeight = Number(r.holdWeight);
    return out;
  };
  const normSec = (sec: unknown, fallback: ItemTransformsConfig['firstPerson']) => {
    const s = (sec && typeof sec === 'object' ? sec : {}) as Record<string, unknown>;
    const rawTypes = (s.types && typeof s.types === 'object' ? s.types : {}) as Record<string, unknown>;
    const rawItems = (s.items && typeof s.items === 'object' ? s.items : {}) as Record<string, unknown>;
    const types: Record<string, ItemTransformEntry> = {};
    const items: Record<string, ItemTransformEntry> = {};
    for (const [k, v] of Object.entries(rawTypes)) {
      const n = normalizeEntry(v);
      if (n) types[k] = n;
    }
    if (!types.default) types.default = structuredClone(fallback.types.default);
    if (!types.block) types.block = structuredClone(fallback.types.block);
    if (!types.model3d) types.model3d = structuredClone(fallback.types.model3d);
    for (const [k, v] of Object.entries(rawItems)) {
      const n = normalizeEntry(v);
      if (n) items[k] = n;
    }
    return { types, items };
  };
  return {
    rotationOrder: obj.rotationOrder === 'XYZ' ? 'XYZ' : 'YXZ',
    firstPerson: normSec(obj.firstPerson, base.firstPerson),
    thirdPerson: normSec(obj.thirdPerson, base.thirdPerson),
  };
}

export function roundNum(val: number, decimals = 3): number {
  const f = Math.pow(10, decimals);
  const r = Math.round(val * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

export function roundVec3(vec: [number, number, number], decimals = 3): [number, number, number] {
  return [roundNum(vec[0], decimals), roundNum(vec[1], decimals), roundNum(vec[2], decimals)];
}

export function cloneEntry(entry: ItemTransformEntry | null | undefined, perspective: PerspectiveKey): ItemTransformEntry {
  const out: ItemTransformEntry = {
    offset: entry?.offset ? [entry.offset[0], entry.offset[1], entry.offset[2]] : [0, 0, 0],
    rotation: entry?.rotation ? [entry.rotation[0], entry.rotation[1], entry.rotation[2]] : [0, 0, 0],
    scale: entry?.scale ? [entry.scale[0], entry.scale[1], entry.scale[2]] : [1, 1, 1],
  };
  if (entry?.postOffset && (entry.postOffset[0] !== 0 || entry.postOffset[1] !== 0 || entry.postOffset[2] !== 0)) {
    out.postOffset = [entry.postOffset[0], entry.postOffset[1], entry.postOffset[2]];
  }
  if (perspective === 'thirdPerson') {
    out.holdPose = entry?.holdPose || 'hold_item';
    out.holdWeight = Number.isFinite(entry?.holdWeight) ? Number(entry?.holdWeight) : 0.75;
  }
  return out;
}

export function sanitizeGroupKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function findItemFileForId(catalog: GameCatalog | null, itemId: string): string | null {
  if (!catalog?.itemFiles) return null;
  for (const grp of catalog.itemFiles) {
    if (grp.items.some((it) => it?.id === itemId)) return grp.file;
  }
  return null;
}

export function buildHoldableAssets(catalog: GameCatalog | null): HoldableAsset[] {
  if (!catalog) return [];
  const out: HoldableAsset[] = [];

  for (const item of catalog.items) {
    if (!item?.id) continue;
    const isTool = item.category === 'tool';
    const isModel3D = Boolean(item.model);
    const thumbFile = item.texture || item.modelTexture || '';
    out.push({
      key: `item:${item.id}`,
      id: item.id,
      name: item.name || item.id,
      kind: 'item',
      isModel3D,
      isBlock: item.category === 'block',
      isTool,
      entityTexture: null,
      itemDef: item,
      blockDef: null,
      itemFile: findItemFileForId(catalog, item.id),
      thumbUrl: thumbFile ? `/assets/textures/items/${thumbFile}` : null,
      categoryLabel: isModel3D ? '3D Item' : isTool ? (item.toolType || 'tool') : item.category || 'item',
    });
  }

  for (const block of catalog.blocks) {
    if (!block?.id || block.id === 'air') continue;
    const entityTex = block.entityRender ? block.entityTexture || `${block.id}.png` : null;
    const faces = block.faces || {};
    const primaryBlockTex =
      block.texture ||
      faces.all?.texture ||
      faces.side?.texture ||
      faces.north?.texture ||
      faces.top?.texture ||
      Object.values(faces)[0]?.texture ||
      (block.model ? `${block.id}.png` : null);
    const thumbUrl = entityTex
      ? `/assets/textures/entities/${entityTex}`
      : primaryBlockTex
        ? `/assets/textures/blocks/${primaryBlockTex}`
        : null;

    out.push({
      key: `block:${block.id}`,
      id: block.id,
      name: block.name || block.id,
      kind: 'block',
      isModel3D: Boolean(block.model || block.entityRender),
      isBlock: true,
      isTool: false,
      entityTexture: entityTex,
      itemDef: null,
      blockDef: block,
      itemFile: null,
      thumbUrl,
      categoryLabel: entityTex ? 'entity block' : block.model ? '3D block' : 'block',
    });
  }

  return out;
}

/** Exact port of Registry.resolveItemTransformTypeKey in scripts/registry.js */
export function resolveTransformTypeKey(
  asset: HoldableAsset,
  config: ItemTransformsConfig,
  perspective: PerspectiveKey
): string {
  const sec = config[perspective];
  const types = sec?.types || {};
  const assigned = asset.itemDef?.transformType || asset.blockDef?.transformType;
  if (assigned && types[assigned]) {
    return assigned;
  }
  const item = asset.itemDef;
  if (perspective === 'firstPerson') {
    if (asset.entityTexture && types.entity_block) return 'entity_block';
    if (asset.isModel3D && types.model3d) return 'model3d';
    if (asset.isBlock && types.block) return 'block';
    if (asset.isTool) {
      if (asset.id === 'hammer' && types.hammer) return 'hammer';
      if (item?.toolType === 'sword' && types.sword) return 'sword';
      if (item?.toolType === 'gun' && types.gun) return 'gun';
      if (types.tool) return 'tool';
    }
    return 'default';
  }
  if (asset.isModel3D && asset.isBlock && types.model3d_block) return 'model3d_block';
  if (asset.isModel3D && types.model3d) return 'model3d';
  if (asset.isBlock && types.block) return 'block';
  if (asset.isTool) {
    if (asset.id === 'hammer' && types.hammer) return 'hammer';
    if (item?.toolType === 'sword' && types.sword) return 'sword';
    if (item?.toolType === 'gun' && types.gun) return 'gun';
    if (types.tool) return 'tool';
  }
  return 'default';
}

/** Exact port of Registry.resolveHeldItemTransform in scripts/registry.js */
export function resolveTransformInfo(
  asset: HoldableAsset,
  config: ItemTransformsConfig,
  perspective: PerspectiveKey
): ResolvedTransformInfo {
  const sec = config[perspective];
  const types = sec?.types || {};
  const items = sec?.items || {};
  const assignedTypeKey = asset.itemDef?.transformType || asset.blockDef?.transformType || null;
  const typeKey = resolveTransformTypeKey(asset, config, perspective);
  const inlineOverride =
    perspective === 'firstPerson' ? asset.itemDef?.viewmodelTransform : asset.itemDef?.thirdPersonTransform;
  const hasOverride = Boolean(items[asset.id]);
  const hasLegacyInline = Boolean(inlineOverride && typeof inlineOverride === 'object');

  if (hasOverride) {
    return {
      entry: cloneEntry(items[asset.id], perspective),
      source: 'override',
      typeKey,
      assignedTypeKey,
      hasOverride,
      hasLegacyInline,
    };
  }
  if (hasLegacyInline) {
    return {
      entry: cloneEntry(inlineOverride, perspective),
      source: 'legacy',
      typeKey,
      assignedTypeKey,
      hasOverride,
      hasLegacyInline,
    };
  }
  return {
    entry: cloneEntry(types[typeKey] || types.default, perspective),
    source: 'group',
    typeKey,
    assignedTypeKey,
    hasOverride,
    hasLegacyInline,
  };
}
