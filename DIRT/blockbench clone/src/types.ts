export type FaceDir = 'north' | 'south' | 'east' | 'west' | 'up' | 'down';

export interface GeoFaceUV {
  uv: [number, number];
  uv_size: [number, number];
  uv_rotation?: number;
  emissive?: boolean;
  face?: string;
  state?: string;
  useOnTexture?: boolean;
  [key: string]: unknown;
}

export type GeoUVMap = Partial<Record<FaceDir, GeoFaceUV>>;

export interface GeoCube {
  origin: [number, number, number];
  size: [number, number, number];
  pivot?: [number, number, number];
  rotation?: [number, number, number];
  inflate?: number;
  mirror?: boolean;
  uv?: [number, number] | GeoUVMap;
  emissive?: boolean;
  face?: string;
  state?: string;
  useOnTexture?: boolean;
  /** Editor-only internal ID (stripped on export) */
  _uid?: string;
  [key: string]: unknown;
}

export interface GeoBone {
  name: string;
  parent?: string;
  pivot?: [number, number, number];
  rotation?: [number, number, number];
  bind_pose_rotation?: [number, number, number];
  cubes?: GeoCube[];
  emissive?: boolean;
  face?: string;
  state?: string;
  useOnTexture?: boolean;
  _uid?: string;
  [key: string]: unknown;
}

export interface BedrockGeometryBody {
  description?: {
    identifier?: string;
    texture_width?: number;
    texture_height?: number;
    visible_bounds_width?: number;
    visible_bounds_height?: number;
    visible_bounds_offset?: [number, number, number];
    [key: string]: unknown;
  };
  texturewidth?: number;
  textureheight?: number;
  bones: GeoBone[];
  [key: string]: unknown;
}

export interface BedrockGeometryFile {
  format_version?: string;
  'velum:geometry'?: BedrockGeometryBody[];
  [key: string]: unknown;
}

export type Vec3Descriptor =
  | [number | string, number | string, number | string]
  | number
  | string;

export interface KeyframeObject {
  pre?: Vec3Descriptor;
  post?: Vec3Descriptor;
  vector?: Vec3Descriptor;
  lerp_mode?: 'linear' | 'catmullrom' | 'step';
  [key: string]: unknown;
}

export type TrackValue =
  | Vec3Descriptor
  | Record<string, Vec3Descriptor | KeyframeObject>;

export interface AnimBoneTracks {
  rotation?: TrackValue;
  position?: TrackValue;
  scale?: TrackValue;
  [key: string]: unknown;
}

export interface AnimationClip {
  loop?: boolean | 'hold_on_last_frame';
  animation_length?: number;
  override_previous_animation?: boolean;
  bones?: Record<string, AnimBoneTracks>;
  [key: string]: unknown;
}

export interface AnimationFile {
  format_version?: string;
  animations: Record<string, AnimationClip>;
  [key: string]: unknown;
}

export interface BlockFaceSpec {
  color?: [number, number, number];
  texture?: string;
}

export interface GameBlockDef {
  id: string;
  numericId?: number;
  name: string;
  shape?: string;
  model?: string;
  solid?: boolean;
  opaque?: boolean;
  entityRender?: boolean;
  entityTexture?: string;
  customMesh?: string;
  multiBlockCollision?: boolean;
  renderBounds?: number[];
  animation?: string;
  directional?: boolean;
  emissive?: boolean;
  flashing?: boolean;
  lightsOutOff?: boolean;
  offTexture?: string;
  lightLevel?: number;
  lightColor?: [number, number, number];
  maxStack?: number;
  breakTime?: number;
  defaultBreakTime?: number;
  tool?: string;
  requiresTool?: boolean;
  dropSelf?: boolean;
  heal?: number;
  damage_block?: number;
  fluid?: boolean;
  ambient_particle?: string;
  ambient_sound?: string;
  collisionBox?: number[] | number[][] | null;
  selectionBox?: number[] | number[][] | null;
  texture?: string;
  color?: [number, number, number];
  faces?: Record<string, BlockFaceSpec>;
  sounds?: Record<string, string>;
  transformType?: string;
  [key: string]: unknown;
}

export interface EntityLootEntry {
  itemId: string;
  min?: number;
  max?: number;
  chance?: number;
}

export interface GameEntityDef {
  id: string;
  name: string;
  hostile?: boolean;
  maxHealth?: number;
  speed?: number;
  chaseSpeed?: number;
  hitbox?: { width: number; height: number };
  aggroRange?: number;
  leashRange?: number;
  attack?: {
    damage?: number;
    range?: number;
    cooldown?: number;
    knockback?: number;
  };
  lookReaction?: {
    behavior?: string;
    fovDot?: number;
    maxDistance?: number;
    chaseSpeedMult?: number;
    hurtOnLook?: number;
  };
  lightReaction?: {
    behavior?: string;
    threshold?: number;
    burnDamagePerSec?: number;
    fleeSpeedMult?: number;
  };
  spawnRules?: {
    biomes?: string[];
    maxCount?: number;
    minDistFromPlayer?: number;
    maxDistFromPlayer?: number;
    minDistFromSpawn?: number;
    maxLightLevel?: number;
  };
  lootTable?: EntityLootEntry[];
  model?: string;
  animation?: string;
  texture?: string;
  emissiveAlpha?: boolean | 'cutout' | 'alpha_test';
  emissiveIntensity?: number;
  emissiveAnim?: {
    style?: string;
    speed?: number;
    activeChance?: number;
    minBrightness?: number;
  } | boolean;
  variants?: Array<string | { texture?: string; weight?: number }>;
  animations?: Record<string, string>;
  sounds?: Record<string, string>;
  [key: string]: unknown;
}

export interface GameItemDef {
  id: string;
  name?: string;
  category?: string;
  maxStack?: number;
  model?: string;
  modelTexture?: string;
  texture?: string;
  color?: [number, number, number];
  heal?: number;
  alwaysConsumable?: boolean;
  clearsNegativeEffects?: boolean;
  toolType?: string;
  breakingTool?: boolean;
  miningSpeed?: number;
  damage?: number;
  attackCooldown?: number;
  maxCharge?: number;
  keepOnDeath?: boolean;
  armorSlot?: string;
  defense?: number;
  transformType?: string;
  viewmodelTransform?: {
    offset?: [number, number, number];
    rotation?: [number, number, number];
    scale?: [number, number, number];
    postOffset?: [number, number, number];
  };
  thirdPersonTransform?: {
    offset?: [number, number, number];
    rotation?: [number, number, number];
    scale?: [number, number, number];
    postOffset?: [number, number, number];
    holdPose?: string;
    holdWeight?: number;
  };
  [key: string]: unknown;
}

export interface ItemTransformEntry {
  offset?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
  postOffset?: [number, number, number];
  holdPose?: string;
  holdWeight?: number;
}

export interface ItemTransformsSection {
  types: Record<string, ItemTransformEntry>;
  items: Record<string, ItemTransformEntry>;
}

export interface ItemTransformsConfig {
  rotationOrder?: 'YXZ' | 'XYZ';
  firstPerson: ItemTransformsSection;
  thirdPerson: ItemTransformsSection;
}

export interface GameItemFileGroup {
  file: string;
  isArray?: boolean;
  items: GameItemDef[];
}

export interface GameCatalog {
  modelFiles: string[];
  animFiles: string[];
  blocks: GameBlockDef[];
  entities: GameEntityDef[];
  items: GameItemDef[];
  itemFiles?: GameItemFileGroup[];
  textures: {
    entities: string[];
    blocks: string[];
    items: string[];
    particles?: string[];
  };
}

export interface GameConfigInfo {
  gameRoot: string;
  hasModels: boolean;
  canSwitchRoot: boolean;
  canBrowseNative: boolean;
  recentRoots?: string[];
}

export type RenderPipelineMode = 'entity_bedrock' | 'block_entity' | 'block_model';
export type EditorMode = 'geometry' | 'animation';
export type StudioModule = 'models' | 'transforms' | 'content' | 'structures' | 'vhs' | 'worlds' | 'ui' | 'events' | 'audio';
export type GizmoMode = 'select' | 'translate' | 'rotate' | 'scale' | 'pivot';
export type AmbientPreset = 'studio' | 'backrooms' | 'dream' | 'lights_out';

export interface MolangContext {
  animTime: number;
  lifeTime: number;
  groundSpeed: number;
  movementSpeed: number;
  modifiedMoveSpeed: number;
  walkDistance: number;
  verticalSpeed: number;
  isOnGround: boolean;
  isMoving: boolean;
  isInWater: boolean;
  isFrozen: boolean;
  isAggro: boolean;
  hurtTime: number;
  yawSpeed: number;
  aimPitch?: number;
}

export interface SimSettings {
  renderMode: RenderPipelineMode;
  ambientPreset: AmbientPreset;
  ambientBrightness: number;
  lightsOut: boolean;
  retroPosterize: boolean;
  flashlightOn: boolean;
  facing: number;
  isOpen: boolean;
  isTopPart: boolean;
  isPoweredOn: boolean;
  hasBlade: boolean;
  variantIndex: number;
  showWireframe: boolean;
  showPivots: boolean;
  showGrid: boolean;
  showBlockBounds: boolean;
  viewmodelPreview: boolean;
  firstPersonCamera: boolean;
  viewmodelLayerIdle: boolean;
  viewmodelWalkBob: boolean;
  heldItemId: string;
}

export interface StructurePaletteEntry {
  id?: string;
  block?: string;
  meta?: number;
  facing?: number;
}

export interface StructurePlacementRule {
  enabled?: boolean;
  biomes?: string[];
  chance?: number;
  yOffset?: number;
  dimension?: string;
  dimensions?: string[];
  [key: string]: unknown;
}

export interface StructureDef {
  id: string;
  kind?: string;
  origin?: [number, number, number];
  size: [number, number, number];
  palette: Record<string, StructurePaletteEntry>;
  blocks: Array<{ pos: [number, number, number]; key: string }>;
  placement?: StructurePlacementRule;
  proceduralConfig?: Record<string, unknown>;
}

export type BiomeArchetype =
  | 'corridor_maze'
  | 'open_hall'
  | 'colonnade'
  | 'partitioned'
  | 'pitfall_grid'
  | 'void_chasm'
  | 'vaulted_atrium'
  | 'pool_basin'
  | 'hypostyle_flood'
  | 'mezzanine_loft'
  | 'banquet_hall'
  | 'substation_bay'
  | 'woodland_clearing'
  | 'suburb_lot'
  | 'citadel_keep';

export interface BiomeArchitectureRule {
  id: string;
  label: string;
  archetype: BiomeArchetype;
  enabled: boolean;
  weight: number;
  cellSize: number;
  corridorWidth?: number;
  ceilingHeight?: number;
  floorBlock?: string;
  wallBlock?: string;
  ceilingBlock?: string;
  lightBlock?: string;
  pillarBlock?: string;
  trimBlock?: string;
  fluidBlock?: string;
  wallDensity?: number;
  pillarDensity?: number;
  waterDepth?: number;
  voidChance?: number;
  hasBridge?: boolean;
  hasMezzanine?: boolean;
  structurePool?: string[];
}

export interface BiomeDecoratorRule {
  id: string;
  kind: 'block' | 'structure' | 'tree' | 'puddle';
  targetId: string;
  chance: number;
  spacing: number;
  placement: 'floor' | 'wall' | 'ceiling' | 'center';
  facingMode?: 'random' | 'north' | 'east' | 'south' | 'west';
}

export interface BiomeLayerProfile {
  floorY?: number;
  subfloorBlock?: string;
  subfloorDepth?: number;
  roofThickness?: number;
}

export interface BiomeDef {
  id: string;
  name: string;
  dimension: string;
  builtin?: boolean;
  enabled?: boolean;
  floorBlock: string;
  wallBlock: string;
  ceilingBlock: string;
  lightBlock: string;
  pillarBlock?: string;
  trimBlock?: string;
  fluidBlock?: string;
  ceilingHeight: number;
  corridorScale: number;
  corridorWidth?: number;
  wallDensity: number;
  roomChance?: number;
  pillarDensity?: number;
  voidChance?: number;
  lightSpacing?: number;
  propDensity?: number;
  waterLevel?: number;
  enabledVariations?: string[];
  architectures?: BiomeArchitectureRule[];
  decorators?: BiomeDecoratorRule[];
  layerProfile?: BiomeLayerProfile;
  regionScale: number;
  spawnThreshold: number;
  minDistFromSpawn?: number;
  priority?: number;
  noiseOctaves?: number;
  weatherMode?: 'none' | 'rain' | 'spore' | 'static';
  allowEntities?: boolean;
  outdoor: boolean;
  ambientColor: [number, number, number];
  fogColor: [number, number, number];
  ambientMinGap: number;
  ambientMaxGap: number;
  ambientVolMin: number;
  ambientVolMax: number;
  ambientFallback?: string;
  notes?: string;
}

export interface DimensionDef {
  id: string;
  name: string;
  builtin?: boolean;
  halfExtent: number | null;
  defaultBiome: string;
  outdoor: boolean;
  lightsOutEnabled: boolean;
  rainEnabled: boolean;
  fogColor: [number, number, number];
  ambientColor: [number, number, number];
  notes?: string;
}

export interface UIScreenElement {
  id: string;
  type:
    | 'panel'
    | 'label'
    | 'button'
    | 'bar'
    | 'slot'
    | 'input'
    | 'tabs'
    | 'barcode'
    | 'oscilloscope';
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  scale?: number;
  align?: 'left' | 'center';
  color?: [number, number, number];
  value?: number;
  danger?: boolean;
  active?: boolean;
  tabs?: string[];
  slotLabel?: string;
  badge?: string;
  subText?: string;
  visibleTab?: string;
  varKey?: string;
  action?: 'none' | 'close' | 'back' | 'heal' | 'toast' | 'trigger_event' | 'open_screen' | 'command' | 'set_var';
  actionArg?: string;
}

export interface UIScreenDef {
  id: string;
  title: string;
  subtitle?: string;
  width: number;
  height: number;
  builtin?: boolean;
  theme?: 'terminal' | 'danger' | 'hud' | 'backpack';
  elements: UIScreenElement[];
}

export interface GameEventDef {
  id: string;
  name: string;
  builtinKey?: string;
  enabled: boolean;
  triggerType: 'interval' | 'biome_enter' | 'manual';
  dimensions: string[];
  biomes: string[];
  intervalMinSec: number;
  intervalMaxSec: number;
  durationSec: number;
  soundKey: string;
  toastText: string;
  particleEffect: string;
  screenEffect: 'none' | 'lights_out' | 'rain' | 'glitch';
  healPerSec: number;
  damagePerSec: number;
  rewardItem: string;
  rewardCount: number;
  openScreen: string;
  notes?: string;
}

export type AchievementTriggerType =
  | 'builtin'
  | 'biome'
  | 'dimension'
  | 'feature'
  | 'item'
  | 'craft'
  | 'break_block'
  | 'place_block'
  | 'kill_mob'
  | 'event'
  | 'sys_log'
  | 'manual';

export interface AchievementTrigger {
  type: AchievementTriggerType;
  target?: string;
  count?: number;
  dimension?: string;
  biome?: string;
}

export interface AchievementDef {
  id: string;
  title: string;
  desc: string;
  category: string;
  progressKey?: string;
  target?: number;
  targetKey?: string;
  trigger?: AchievementTrigger;
}

export interface SoundAssetInfo {
  file: string;
  key: string;
  size: number;
}

export interface SysLogsData {
  dimensions: Array<{ id: string; name: string }>;
  logs: Array<{
    id: string;
    label: string;
    alwaysUnlocked?: boolean;
    dimension: string;
    biome?: string;
    kind?: string;
    unlock?: Record<string, unknown>;
    lockedTitle?: string;
    lockedHint?: string;
    title: string;
    lines: string[];
  }>;
}

export interface VhsRoomSpec {
  min: [number, number, number];
  max: [number, number, number];
  floor?: string;
  wall?: string;
  ceil?: string;
  trim?: string;
}

export interface VhsBoxSpec {
  min: [number, number, number];
  max: [number, number, number];
  block: string;
  meta?: number;
  fluid?: number;
}

export interface VhsBlockSpec {
  pos: [number, number, number];
  block: string;
  meta?: number;
  fluid?: number;
}

export interface VhsStructureStamp {
  id: string;
  pos: [number, number, number];
  rot?: number;
}

export interface VhsDoorSpec {
  id: string;
  pos: [number, number, number];
  block: string;
  facing?: number;
  open?: boolean;
}

export interface VhsLightGroupEntry {
  pos: [number, number, number];
  onBlock: string;
  offBlock?: string;
  meta?: number;
}

export interface VhsActorKeyframe {
  t: number;
  pos: [number, number, number];
  yaw: number;
  headYaw?: number;
  aimPitch?: number;
  animState?: string;
  speed?: number;
  onGround?: boolean;
  frozen?: boolean;
  aggro?: boolean;
  attack?: number;
  shoot?: number;
  staticBurst?: number;
  ease?: 'smooth' | 'linear' | 'step';
}

export interface VhsActorSpec {
  id: string;
  entityId: string;
  pos: [number, number, number];
  yaw?: number;
  headYaw?: number;
  weapon?: string;
  onGround?: boolean;
  animState?: string;
  frozen?: boolean;
  keyframes: VhsActorKeyframe[];
}

export interface VhsCameraShot {
  t: number;
  end: number;
  label: string;
  pos: [number, number, number];
  posEnd?: [number, number, number];
  target: [number, number, number];
  targetMid?: [number, number, number];
  targetEnd?: [number, number, number];
  followActor?: string;
  shake?: number;
  glitch?: number;
}

export interface VhsTimelineEvent {
  t: number;
  kind: 'sound' | 'particle' | 'door' | 'light_group' | 'blocks';
  sound?: string;
  volume?: number;
  effect?: string;
  pos?: [number, number, number];
  doorId?: string;
  open?: boolean;
  groupId?: string;
  on?: boolean;
  changes?: VhsBlockSpec[];
}

export interface VhsCueSpec {
  t: number;
  end: number;
  key?: string;
  text: string;
}

export interface VhsClipDef {
  id: string;
  tapeId: number;
  code: string;
  shortKey?: string;
  shortFallback: string;
  titleKey?: string;
  titleFallback: string;
  channel: string;
  dateStamp: string;
  duration: number;
  lockTime: number;
  anomalyTime?: number;
  stage: {
    rooms?: VhsRoomSpec[];
    boxes?: VhsBoxSpec[];
    blocks?: VhsBlockSpec[];
    structures?: VhsStructureStamp[];
    doors?: VhsDoorSpec[];
    lightGroups?: Record<string, VhsLightGroupEntry[]>;
  };
  actors: VhsActorSpec[];
  cameras: VhsCameraShot[];
  events: VhsTimelineEvent[];
  cues: VhsCueSpec[];
}

export interface ModCatalog {
  structures: Array<{ file: string; data: StructureDef }>;
  vhsTapes: Array<{ file: string; data: VhsClipDef }>;
  biomes: Array<{ file: string; data: BiomeDef }>;
  dimensions: Array<{ file: string; data: DimensionDef }>;
  uiScreens: Array<{ file: string; data: UIScreenDef }>;
  events: Array<{ file: string; data: GameEventDef }>;
  particles: Array<{ file: string; data: Record<string, unknown> }>;
  recipes: Array<{ file: string; data: Record<string, unknown> }>;
  sysLogs: SysLogsData | null;
  achievements: AchievementDef[] | null;
  sounds: SoundAssetInfo[];
  langFiles: string[];
}
