import type { BiomeDef, DimensionDef } from './types';

export const DEV_SEED = 3151998;
const TECH_INDOOR_BUFFER = 42;
const TECH_BUCKET_SIZE = 32;
const SR_CELL = 240;
const CP_CELL = 560;
const PR_CELL = 520;
const SUBSTRUCTURE_HOTEL_CELL = 24;
const SUBSTRUCTURE_EXIT_CELL = 96;
const SUBSTRUCTURE_ARCADE_CELL = 96;
const SUBSTRUCTURE_OFFICE_CELL = 144;
const SUBSTRUCTURE_SECURITY_CELL = 384;

export const BIOME_MAP_COLORS: Record<string, string> = {
  default: '#d8be64',
  red: '#b91c1c',
  pool: '#38bdf8',
  library: '#92400e',
  party: '#f472b6',
  power: '#64748b',
  forest: '#2e7d32',
  suburb: '#9ca3af',
  server_room: '#0f766e',
  control_panel: '#06b6d4',
  power_room: '#f59e0b',
  dream: '#7c3aed',
  hotel: '#881337',
  arcade: '#c026d3',
  office: '#6b7280',
  security: '#dc2626',
  run: '#991b1b',
  castle: '#cbd5e1',
  __void__: '#07090d',
};

export function getBiomeMapColor(biomeId: string, biomesById?: Map<string, BiomeDef>): string {
  if (BIOME_MAP_COLORS[biomeId]) return BIOME_MAP_COLORS[biomeId];
  const def = biomesById?.get(biomeId);
  if (def) {
    const c = def.fogColor || def.ambientColor;
    if (c && c.length >= 3) {
      const r = Math.min(255, Math.max(48, Math.round(c[0] * 255 * 2.2)));
      const g = Math.min(255, Math.max(48, Math.round(c[1] * 255 * 2.2)));
      const b = Math.min(255, Math.max(48, Math.round(c[2] * 255 * 2.2)));
      if (r + g + b > 180) {
        return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
      }
    }
  }
  let h = 2166136261;
  for (let i = 0; i < biomeId.length; i++) {
    h ^= biomeId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hue = (h >>> 0) % 360;
  return `hsl(${hue}, 68%, 54%)`;
}

export interface WorldMapMarker {
  id: string;
  x: number;
  z: number;
  tag: string;
  label: string;
  biomeId: string;
  color: string;
}

export interface WorldMapSample {
  biomeId: string;
  isVoid?: boolean;
}

interface TechSiteRect {
  id: string;
  biome: 'server_room' | 'control_panel' | 'power_room';
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
}

interface BoxBounds {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
  rooms?: Array<{ x0: number; x1: number; z0: number; z1: number }>;
}

interface ExitSite {
  ex: number;
  ez: number;
  hx: number;
  hz: number;
}

function hash2D(x: number, z: number, seed: number, salt = 0): number {
  let h =
    Math.imul(x, 374761393) +
    Math.imul(z, 668265263) +
    Math.imul((seed | 0) + (salt | 0), 1442695041);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export interface WorldMapSampler {
  sampleAt: (wx: number, wz: number) => WorldMapSample;
  collectMarkers: (minX: number, maxX: number, minZ: number, maxZ: number) => WorldMapMarker[];
}

export function createWorldMapSampler(
  dimensionId: string,
  dimensionDef: DimensionDef | undefined,
  seed: number,
  biomes: BiomeDef[]
): WorldMapSampler {
  const s1 = (seed % 9973) * 0.13;
  const s2 = (Math.floor(seed / 97) % 9973) * 0.17;
  const biomesById = new Map<string, BiomeDef>();
  for (const b of biomes) biomesById.set(b.id, b);

  const halfExtent =
    typeof dimensionDef?.halfExtent === 'number' && dimensionDef.halfExtent > 0
      ? Math.max(16, Math.floor(dimensionDef.halfExtent))
      : dimensionId === 'dream'
        ? 250
        : dimensionId === 'run'
          ? 230
          : Infinity;

  // --- MAIN DIMENSION TECH SITE CACHE ---
  const techSites: TechSiteRect[] = [];
  const serverRoomSites: TechSiteRect[] = [];
  const controlPanelSites: TechSiteRect[] = [];
  const powerRoomSites: TechSiteRect[] = [];
  const techSiteIds = new Set<string>();
  const techCellBuckets = new Map<string, TechSiteRect[]>();
  const techBufferBuckets = new Map<string, TechSiteRect[]>();
  const genCpCells = new Set<string>();
  const genSrCells = new Set<string>();
  const genPrCells = new Set<string>();

  const registerTechSite = (site: TechSiteRect) => {
    if (techSiteIds.has(site.id)) return;
    techSiteIds.add(site.id);
    techSites.push(site);
    if (site.biome === 'control_panel') controlPanelSites.push(site);
    else if (site.biome === 'power_room') powerRoomSites.push(site);
    else serverRoomSites.push(site);

    const bMinX = Math.floor(site.minX / TECH_BUCKET_SIZE);
    const bMaxX = Math.floor(site.maxX / TECH_BUCKET_SIZE);
    const bMinZ = Math.floor(site.minZ / TECH_BUCKET_SIZE);
    const bMaxZ = Math.floor(site.maxZ / TECH_BUCKET_SIZE);
    for (let bx = bMinX; bx <= bMaxX; bx++) {
      for (let bz = bMinZ; bz <= bMaxZ; bz++) {
        const k = `${bx},${bz}`;
        let arr = techCellBuckets.get(k);
        if (!arr) {
          arr = [];
          techCellBuckets.set(k, arr);
        }
        arr.push(site);
      }
    }

    const pMinX = Math.floor((site.minX - TECH_INDOOR_BUFFER) / TECH_BUCKET_SIZE);
    const pMaxX = Math.floor((site.maxX + TECH_INDOOR_BUFFER) / TECH_BUCKET_SIZE);
    const pMinZ = Math.floor((site.minZ - TECH_INDOOR_BUFFER) / TECH_BUCKET_SIZE);
    const pMaxZ = Math.floor((site.maxZ + TECH_INDOOR_BUFFER) / TECH_BUCKET_SIZE);
    for (let bx = pMinX; bx <= pMaxX; bx++) {
      for (let bz = pMinZ; bz <= pMaxZ; bz++) {
        const k = `${bx},${bz}`;
        let arr = techBufferBuckets.get(k);
        if (!arr) {
          arr = [];
          techBufferBuckets.set(k, arr);
        }
        arr.push(site);
      }
    }
  };

  const genCpCell = (gx: number, gz: number) => {
    const k = `${gx},${gz}`;
    if (genCpCells.has(k)) return;
    genCpCells.add(k);
    const offX = 120 + Math.floor(hash2D(gx, gz, seed, 9101) * (CP_CELL - 240));
    const offZ = 120 + Math.floor(hash2D(gx, gz, seed, 9102) * (CP_CELL - 240));
    const cx = gx * CP_CELL + offX;
    const cz = gz * CP_CELL + offZ;
    if ((cx - 8) * (cx - 8) + (cz - 8) * (cz - 8) < 200 * 200) return;
    registerTechSite({
      id: `cp_${gx}_${gz}`,
      biome: 'control_panel',
      minX: cx - 11,
      maxX: cx + 10,
      minZ: cz - 11,
      maxZ: cz + 10,
      cx,
      cz,
    });
  };

  const genSrCell = (gx: number, gz: number) => {
    const k = `${gx},${gz}`;
    if (genSrCells.has(k)) return;
    genSrCells.add(k);
    if (hash2D(gx, gz, seed, 9200) >= 0.72) return;
    const offX = 48 + Math.floor(hash2D(gx, gz, seed, 9201) * (SR_CELL - 96));
    const offZ = 48 + Math.floor(hash2D(gx, gz, seed, 9202) * (SR_CELL - 96));
    const cx = gx * SR_CELL + offX;
    const cz = gz * SR_CELL + offZ;
    if ((cx - 8) * (cx - 8) + (cz - 8) * (cz - 8) < 135 * 135) return;

    const cpGx = Math.floor(cx / CP_CELL);
    const cpGz = Math.floor(cz / CP_CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) genCpCell(cpGx + dx, cpGz + dz);
    }
    for (let i = 0; i < controlPanelSites.length; i++) {
      const cp = controlPanelSites[i];
      if (Math.hypot(cx - cp.cx, cz - cp.cz) < 96) return;
    }

    registerTechSite({
      id: `sr_${gx}_${gz}`,
      biome: 'server_room',
      minX: cx - 10,
      maxX: cx + 9,
      minZ: cz - 10,
      maxZ: cz + 9,
      cx,
      cz,
    });
  };

  const genPrCell = (gx: number, gz: number) => {
    const k = `${gx},${gz}`;
    if (genPrCells.has(k)) return;
    genPrCells.add(k);
    const offX = 110 + Math.floor(hash2D(gx, gz, seed, 9311) * (PR_CELL - 220));
    const offZ = 110 + Math.floor(hash2D(gx, gz, seed, 9312) * (PR_CELL - 220));
    const cx = gx * PR_CELL + offX;
    const cz = gz * PR_CELL + offZ;
    if ((cx - 8) * (cx - 8) + (cz - 8) * (cz - 8) < 185 * 185) return;

    const cpGx = Math.floor(cx / CP_CELL);
    const cpGz = Math.floor(cz / CP_CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) genCpCell(cpGx + dx, cpGz + dz);
    }
    for (let i = 0; i < controlPanelSites.length; i++) {
      const cp = controlPanelSites[i];
      if (Math.hypot(cx - cp.cx, cz - cp.cz) < 44) return;
    }

    const srGx = Math.floor(cx / SR_CELL);
    const srGz = Math.floor(cz / SR_CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) genSrCell(srGx + dx, srGz + dz);
    }
    for (let i = 0; i < serverRoomSites.length; i++) {
      const sr = serverRoomSites[i];
      if (Math.hypot(cx - sr.cx, cz - sr.cz) < 44) return;
    }
    for (let i = 0; i < powerRoomSites.length; i++) {
      const pr = powerRoomSites[i];
      if (Math.hypot(cx - pr.cx, cz - pr.cz) < 44) return;
    }

    registerTechSite({
      id: `pr_${gx}_${gz}`,
      biome: 'power_room',
      minX: cx - 11,
      maxX: cx + 10,
      minZ: cz - 11,
      maxZ: cz + 10,
      cx,
      cz,
    });
  };

  if (dimensionId === 'main') {
    if (seed === DEV_SEED) {
      registerTechSite({ id: 'dev_sr_0', biome: 'server_room', minX: 28, maxX: 47, minZ: -2, maxZ: 17, cx: 38, cz: 8 });
      registerTechSite({ id: 'dev_cp_0', biome: 'control_panel', minX: 28, maxX: 49, minZ: 18, maxZ: 39, cx: 39, cz: 29 });
      registerTechSite({ id: 'dev_sr_1', biome: 'server_room', minX: -32, maxX: -13, minZ: -2, maxZ: 17, cx: -22, cz: 8 });
      registerTechSite({ id: 'dev_sr_2', biome: 'server_room', minX: -2, maxX: 17, minZ: 28, maxZ: 47, cx: 8, cz: 38 });
      registerTechSite({ id: 'dev_sr_3', biome: 'server_room', minX: -2, maxX: 17, minZ: -32, maxZ: -13, cx: 8, cz: -22 });
      registerTechSite({ id: 'dev_pr_0', biome: 'power_room', minX: -34, maxX: -13, minZ: 18, maxZ: 39, cx: -23, cz: 29 });
    } else {
      for (let gx = -2; gx <= 2; gx++) {
        for (let gz = -2; gz <= 2; gz++) {
          genCpCell(gx, gz);
          genPrCell(gx, gz);
        }
      }
      for (let gx = -4; gx <= 4; gx++) {
        for (let gz = -4; gz <= 4; gz++) genSrCell(gx, gz);
      }
    }
  }

  const ensureMainTechAround = (wx: number, wz: number) => {
    if (seed === DEV_SEED) return;
    const cpGx = Math.floor(wx / CP_CELL);
    const cpGz = Math.floor(wz / CP_CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) genCpCell(cpGx + dx, cpGz + dz);
    const prGx = Math.floor(wx / PR_CELL);
    const prGz = Math.floor(wz / PR_CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) genPrCell(prGx + dx, prGz + dz);
    const srGx = Math.floor(wx / SR_CELL);
    const srGz = Math.floor(wz / SR_CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) genSrCell(srGx + dx, srGz + dz);
  };

  const getMainTechAt = (wx: number, wz: number): TechSiteRect | null => {
    ensureMainTechAround(wx, wz);
    const bx = Math.floor(wx / TECH_BUCKET_SIZE);
    const bz = Math.floor(wz / TECH_BUCKET_SIZE);
    const list = techCellBuckets.get(`${bx},${bz}`);
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (wx >= s.minX && wx <= s.maxX && wz >= s.minZ && wz <= s.maxZ) return s;
    }
    return null;
  };

  const isNearTechSite = (wx: number, wz: number): boolean => {
    const bx = Math.floor(wx / TECH_BUCKET_SIZE);
    const bz = Math.floor(wz / TECH_BUCKET_SIZE);
    const list = techBufferBuckets.get(`${bx},${bz}`);
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (
        wx >= s.minX - TECH_INDOOR_BUFFER &&
        wx <= s.maxX + TECH_INDOOR_BUFFER &&
        wz >= s.minZ - TECH_INDOOR_BUFFER &&
        wz <= s.maxZ + TECH_INDOOR_BUFFER
      ) {
        return true;
      }
    }
    return false;
  };

  // --- CUSTOM BIOME SAMPLER ---
  const customBiomesForDim = biomes
    .filter((b) => b && !b.builtin && b.enabled !== false && (b.dimension || 'main') === dimensionId)
    .sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0));

  const sampleCustomBiome = (cb: BiomeDef, wx: number, wz: number, distSq: number): boolean => {
    const minDist = Math.max(24, Number(cb.minDistFromSpawn ?? 104));
    if (distSq < minDist * minDist) return false;
    const freq = Math.max(0.001, Math.min(0.03, Number(cb.regionScale) || 0.0048));
    const threshold = Math.max(-0.5, Math.min(0.95, Number(cb.spawnThreshold) || 0.56));
    const octaves = Math.max(1, Math.min(4, Math.floor(Number(cb.noiseOctaves) || 2)));
    let idHash = 0;
    for (let k = 0; k < cb.id.length; k++) idHash = (idHash * 31 + cb.id.charCodeAt(k)) | 0;
    const h1 = ((Math.abs(idHash) % 97) + 1) * 1.37;
    let field =
      Math.sin((wx * 0.72 + wz * 0.69 + s1 * h1) * freq) *
      Math.cos((wx * 0.69 - wz * 0.72 - s2 * h1) * freq);
    if (octaves >= 2) {
      field += 0.32 * Math.sin((wx * 1.05 - wz * 0.95 + h1) * freq * 1.6);
    }
    if (octaves >= 3) {
      field += 0.16 * Math.cos((wx * 1.41 + wz * 1.27 - s1 * 0.5) * freq * 2.4);
    }
    if (octaves >= 4) {
      field += 0.08 * Math.sin((wx * 0.4 - wz * 1.7 + s2 * 0.4) * freq * 3.5);
    }
    return field > threshold;
  };

  // --- SUBSTRUCTURE CACHES ---
  const exitCache = new Map<string, ExitSite | null>();
  const arcadeCache = new Map<string, BoxBounds | null>();
  const officeCache = new Map<string, BoxBounds | null>();
  const securityCache = new Map<string, BoxBounds | null>();

  const getExitElevatorForCell = (egx: number, egz: number): ExitSite | null => {
    if (egx === 0 && egz === 0) return null;
    const key = `${egx},${egz}`;
    if (exitCache.has(key)) return exitCache.get(key) || null;
    const cellsPerExit = Math.max(1, Math.round(SUBSTRUCTURE_EXIT_CELL / SUBSTRUCTURE_HOTEL_CELL));
    const subX = Math.floor(hash2D(egx, egz, seed, 9401) * (cellsPerExit / 2)) * 2;
    const subZ = Math.floor(hash2D(egx, egz, seed, 9407) * (cellsPerExit / 2)) * 2;
    const hx = egx * cellsPerExit + subX;
    const hz = egz * cellsPerExit + subZ;
    const ox = hx * SUBSTRUCTURE_HOTEL_CELL - 12;
    const oz = hz * SUBSTRUCTURE_HOTEL_CELL - 12;
    const site: ExitSite = { ex: ox + 17, ez: oz + 11, hx, hz };
    exitCache.set(key, site);
    return site;
  };

  const getArcadeForSector = (agx: number, agz: number): BoxBounds | null => {
    const key = `${agx},${agz}`;
    if (arcadeCache.has(key)) return arcadeCache.get(key) || null;
    const isOrigin = agx === 0 && agz === 0;
    if (!isOrigin && hash2D(agx, agz, seed, 9601) >= 0.70) {
      arcadeCache.set(key, null);
      return null;
    }
    const cellsPerSector = Math.max(2, Math.round(SUBSTRUCTURE_ARCADE_CELL / SUBSTRUCTURE_HOTEL_CELL));
    const exitSite = getExitElevatorForCell(agx, agz);
    let hx: number | null = null;
    let hz: number | null = null;
    if (isOrigin) {
      hx = 2;
      hz = 0;
    } else {
      const candPairs = [
        [agx * cellsPerSector + 2, agz * cellsPerSector + 2],
        [agx * cellsPerSector + 0, agz * cellsPerSector + 2],
        [agx * cellsPerSector + 2, agz * cellsPerSector + 0],
        [agx * cellsPerSector + 0, agz * cellsPerSector + 0],
      ];
      const startRot = Math.floor(hash2D(agx, agz, seed, 9613) * candPairs.length);
      for (let k = 0; k < candPairs.length; k++) {
        const [chx, chz] = candPairs[(startRot + k) % candPairs.length];
        if (Math.abs(chx) <= 1 && Math.abs(chz) <= 1) continue;
        if (exitSite && Math.abs(chx - exitSite.hx) <= 1 && Math.abs(chz - exitSite.hz) <= 1) continue;
        hx = chx;
        hz = chz;
        break;
      }
    }
    if (hx === null || hz === null) {
      arcadeCache.set(key, null);
      return null;
    }

    const cx = hx * SUBSTRUCTURE_HOTEL_CELL;
    const cz = hz * SUBSTRUCTURE_HOTEL_CELL;
    const jx = isOrigin ? 1 : Math.floor(hash2D(hx, hz, seed, 9621) * 5) - 2;
    const jz = isOrigin ? -1 : Math.floor(hash2D(hx, hz, seed, 9629) * 5) - 2;
    const flipX = !isOrigin && hash2D(hx, hz, seed, 9631) < 0.5 ? -1 : 1;
    const flipZ = !isOrigin && hash2D(hx, hz, seed, 9637) < 0.5 ? -1 : 1;

    const rooms: Array<{ x0: number; x1: number; z0: number; z1: number }> = [];
    const mainR = { x0: cx - 8 + jx, x1: cx + 8 + jx, z0: cz - 7 + jz, z1: cz + 7 + jz };
    rooms.push(mainR);
    const loungeZOff = Math.floor(hash2D(hx, hz, seed, 9643) * 5) - 2;
    rooms.push(
      flipX > 0
        ? { x0: mainR.x0 - 11, x1: mainR.x0 - 2, z0: cz - 5 + loungeZOff, z1: cz + 5 + loungeZOff }
        : { x0: mainR.x1 + 2, x1: mainR.x1 + 11, z0: cz - 5 + loungeZOff, z1: cz + 5 + loungeZOff }
    );
    const vipXOff = Math.floor(hash2D(hx, hz, seed, 9649) * 5) - 2;
    rooms.push(
      flipZ > 0
        ? { x0: cx - 6 + vipXOff, x1: cx + 7 + vipXOff, z0: mainR.z1 + 2, z1: mainR.z1 + 11 }
        : { x0: cx - 6 + vipXOff, x1: cx + 7 + vipXOff, z0: mainR.z0 - 11, z1: mainR.z0 - 2 }
    );
    if (isOrigin || hash2D(hx, hz, seed, 9661) < 0.80) {
      rooms.push(
        flipX > 0
          ? { x0: mainR.x1 + 2, x1: mainR.x1 + 10, z0: cz - 4 - jz, z1: cz + 4 - jz }
          : { x0: mainR.x0 - 10, x1: mainR.x0 - 2, z0: cz - 4 - jz, z1: cz + 4 - jz }
      );
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const r of rooms) {
      if (r.x0 < minX) minX = r.x0;
      if (r.x1 > maxX) maxX = r.x1;
      if (r.z0 < minZ) minZ = r.z0;
      if (r.z1 > maxZ) maxZ = r.z1;
    }

    const site: BoxBounds = { id: `arc_${agx}_${agz}`, minX, maxX, minZ, maxZ, cx, cz, rooms };
    arcadeCache.set(key, site);
    return site;
  };

  const getOfficeForSector = (ogx: number, ogz: number): BoxBounds | null => {
    const key = `${ogx},${ogz}`;
    if (officeCache.has(key)) return officeCache.get(key) || null;
    const isOrigin = ogx === 0 && ogz === 0;
    if (!isOrigin && hash2D(ogx, ogz, seed, 9801) >= 0.78) {
      officeCache.set(key, null);
      return null;
    }

    const overlapsClearance = (cx: number, cz: number): boolean => {
      const bMinX = cx - 28;
      const bMaxX = cx + 27;
      const bMinZ = cz - 25;
      const bMaxZ = cz + 24;
      if (bMaxX >= -16 && bMinX <= 15 && bMaxZ >= -16 && bMinZ <= 15) return true;
      const egxMin = Math.floor((bMinX - 16 + 12) / SUBSTRUCTURE_EXIT_CELL);
      const egxMax = Math.floor((bMaxX + 16 + 12) / SUBSTRUCTURE_EXIT_CELL);
      const egzMin = Math.floor((bMinZ - 16 + 12) / SUBSTRUCTURE_EXIT_CELL);
      const egzMax = Math.floor((bMaxZ + 16 + 12) / SUBSTRUCTURE_EXIT_CELL);
      for (let egz = egzMin; egz <= egzMax; egz++) {
        for (let egx = egxMin; egx <= egxMax; egx++) {
          const exSite = getExitElevatorForCell(egx, egz);
          if (!exSite) continue;
          const eOx = exSite.hx * SUBSTRUCTURE_HOTEL_CELL - 12;
          const eOz = exSite.hz * SUBSTRUCTURE_HOTEL_CELL - 12;
          if (
            bMaxX + 4 >= eOx &&
            bMinX - 4 <= eOx + SUBSTRUCTURE_HOTEL_CELL - 1 &&
            bMaxZ + 4 >= eOz &&
            bMinZ - 4 <= eOz + SUBSTRUCTURE_HOTEL_CELL - 1
          ) {
            return true;
          }
        }
      }

      const agxMin = Math.floor((bMinX - 32 + 12) / SUBSTRUCTURE_ARCADE_CELL);
      const agxMax = Math.floor((bMaxX + 32 + 12) / SUBSTRUCTURE_ARCADE_CELL);
      const agzMin = Math.floor((bMinZ - 32 + 12) / SUBSTRUCTURE_ARCADE_CELL);
      const agzMax = Math.floor((bMaxZ + 32 + 12) / SUBSTRUCTURE_ARCADE_CELL);
      for (let agz = agzMin; agz <= agzMax; agz++) {
        for (let agx = agxMin; agx <= agxMax; agx++) {
          const arc = getArcadeForSector(agx, agz);
          if (!arc) continue;
          if (bMaxX + 4 >= arc.minX && bMinX - 4 <= arc.maxX && bMaxZ + 4 >= arc.minZ && bMinZ - 4 <= arc.maxZ) {
            return true;
          }
        }
      }
      return false;
    };

    const cellsPerSector = Math.max(4, Math.round(SUBSTRUCTURE_OFFICE_CELL / SUBSTRUCTURE_HOTEL_CELL));
    let hx: number | null = null;
    let hz: number | null = null;
    if (isOrigin) {
      hx = 0;
      hz = 2;
    } else {
      const baseHx = ogx * cellsPerSector;
      const baseHz = ogz * cellsPerSector;
      const offsets = [
        [2, 2],
        [4, 4],
        [4, 2],
        [2, 4],
        [0, 2],
        [2, 0],
        [0, 4],
        [4, 0],
      ];
      const startRot = Math.floor(hash2D(ogx, ogz, seed, 9811) * offsets.length);
      for (let i = 0; i < offsets.length; i++) {
        const [oxOff, ozOff] = offsets[(startRot + i) % offsets.length];
        const chx = baseHx + oxOff;
        const chz = baseHz + ozOff;
        if (!overlapsClearance(chx * SUBSTRUCTURE_HOTEL_CELL, chz * SUBSTRUCTURE_HOTEL_CELL)) {
          hx = chx;
          hz = chz;
          break;
        }
      }
    }

    if (hx === null || hz === null) {
      officeCache.set(key, null);
      return null;
    }

    const cx = hx * SUBSTRUCTURE_HOTEL_CELL;
    const cz = hz * SUBSTRUCTURE_HOTEL_CELL;
    const site: BoxBounds = {
      id: `off_${ogx}_${ogz}`,
      minX: cx - 28,
      maxX: cx + 27,
      minZ: cz - 25,
      maxZ: cz + 24,
      cx,
      cz,
    };
    officeCache.set(key, site);
    return site;
  };

  const getSecurityForSector = (sgx: number, sgz: number): BoxBounds | null => {
    const key = `${sgx},${sgz}`;
    if (securityCache.has(key)) return securityCache.get(key) || null;
    const isOrigin = sgx === 0 && sgz === 0;
    if (!isOrigin && hash2D(sgx, sgz, seed, 9911) >= 0.72) {
      securityCache.set(key, null);
      return null;
    }
    const cellsPerSector = Math.max(4, Math.round(SUBSTRUCTURE_SECURITY_CELL / SUBSTRUCTURE_HOTEL_CELL));
    const halfSpan = 10;

    const overlapsClearance = (cx: number, cz: number): boolean => {
      const bMinX = cx - halfSpan;
      const bMaxX = cx + halfSpan;
      const bMinZ = cz - halfSpan;
      const bMaxZ = cz + halfSpan;
      if (bMaxX >= -16 && bMinX <= 15 && bMaxZ >= -24 && bMinZ <= 15) return true;
      const egxMin = Math.floor((bMinX - 14 + 12) / SUBSTRUCTURE_EXIT_CELL);
      const egxMax = Math.floor((bMaxX + 14 + 12) / SUBSTRUCTURE_EXIT_CELL);
      const egzMin = Math.floor((bMinZ - 14 + 12) / SUBSTRUCTURE_EXIT_CELL);
      const egzMax = Math.floor((bMaxZ + 14 + 12) / SUBSTRUCTURE_EXIT_CELL);
      for (let egz = egzMin; egz <= egzMax; egz++) {
        for (let egx = egxMin; egx <= egxMax; egx++) {
          const exSite = getExitElevatorForCell(egx, egz);
          if (!exSite) continue;
          const eOx = exSite.hx * SUBSTRUCTURE_HOTEL_CELL - 12;
          const eOz = exSite.hz * SUBSTRUCTURE_HOTEL_CELL - 12;
          if (
            bMaxX + 4 >= eOx &&
            bMinX - 4 <= eOx + SUBSTRUCTURE_HOTEL_CELL - 1 &&
            bMaxZ + 4 >= eOz &&
            bMinZ - 4 <= eOz + SUBSTRUCTURE_HOTEL_CELL - 1
          ) {
            return true;
          }
        }
      }

      const agxMin = Math.floor((bMinX - 28 + 12) / SUBSTRUCTURE_ARCADE_CELL);
      const agxMax = Math.floor((bMaxX + 28 + 12) / SUBSTRUCTURE_ARCADE_CELL);
      const agzMin = Math.floor((bMinZ - 28 + 12) / SUBSTRUCTURE_ARCADE_CELL);
      const agzMax = Math.floor((bMaxZ + 28 + 12) / SUBSTRUCTURE_ARCADE_CELL);
      for (let agz = agzMin; agz <= agzMax; agz++) {
        for (let agx = agxMin; agx <= agxMax; agx++) {
          const arc = getArcadeForSector(agx, agz);
          if (!arc) continue;
          if (bMaxX + 4 >= arc.minX && bMinX - 4 <= arc.maxX && bMaxZ + 4 >= arc.minZ && bMinZ - 4 <= arc.maxZ) {
            return true;
          }
        }
      }

      const ogxMin = Math.floor((bMinX - 32 + 12) / SUBSTRUCTURE_OFFICE_CELL);
      const ogxMax = Math.floor((bMaxX + 32 + 12) / SUBSTRUCTURE_OFFICE_CELL);
      const ogzMin = Math.floor((bMinZ - 32 + 12) / SUBSTRUCTURE_OFFICE_CELL);
      const ogzMax = Math.floor((bMaxZ + 32 + 12) / SUBSTRUCTURE_OFFICE_CELL);
      for (let ogz = ogzMin; ogz <= ogzMax; ogz++) {
        for (let ogx = ogxMin; ogx <= ogxMax; ogx++) {
          const off = getOfficeForSector(ogx, ogz);
          if (!off) continue;
          if (bMaxX + 4 >= off.minX && bMinX - 4 <= off.maxX && bMaxZ + 4 >= off.minZ && bMinZ - 4 <= off.maxZ) {
            return true;
          }
        }
      }
      return false;
    };

    let hx: number | null = null;
    let hz: number | null = null;
    if (isOrigin) {
      const originCands =
        seed === DEV_SEED
          ? [
              [-2, 0],
              [-4, 0],
              [-4, -2],
              [-2, -2],
              [-6, 0],
              [-6, -2],
            ]
          : [
              [-4, 0],
              [-2, 0],
              [-4, -2],
              [-2, -2],
              [-6, 0],
              [-6, -2],
            ];
      for (const [chx, chz] of originCands) {
        if (!overlapsClearance(chx * SUBSTRUCTURE_HOTEL_CELL, chz * SUBSTRUCTURE_HOTEL_CELL)) {
          hx = chx;
          hz = chz;
          break;
        }
      }
      if (hx === null) {
        hx = seed === DEV_SEED ? -2 : -4;
        hz = 0;
      }
    } else {
      const baseHx = sgx * cellsPerSector;
      const baseHz = sgz * cellsPerSector;
      const candOffsets = [
        [4, 4],
        [8, 4],
        [4, 8],
        [8, 8],
        [12, 4],
        [4, 12],
        [2, 6],
        [6, 2],
      ];
      const rot = Math.floor(hash2D(sgx, sgz, seed, 9923) * candOffsets.length);
      for (let i = 0; i < candOffsets.length; i++) {
        const [ox, oz] = candOffsets[(rot + i) % candOffsets.length];
        const chx = baseHx + ((ox + 1) & ~1);
        const chz = baseHz + ((oz + 1) & ~1);
        if (!overlapsClearance(chx * SUBSTRUCTURE_HOTEL_CELL, chz * SUBSTRUCTURE_HOTEL_CELL)) {
          hx = chx;
          hz = chz;
          break;
        }
      }
    }

    if (hx === null || hz === null) {
      securityCache.set(key, null);
      return null;
    }

    const cx = hx * SUBSTRUCTURE_HOTEL_CELL;
    const cz = hz * SUBSTRUCTURE_HOTEL_CELL;
    const site: BoxBounds = {
      id: `sec_${sgx}_${sgz}`,
      minX: cx - halfSpan,
      maxX: cx + halfSpan,
      minZ: cz - halfSpan,
      maxZ: cz + halfSpan,
      cx,
      cz,
    };
    securityCache.set(key, site);
    return site;
  };

  // --- VANILLA MAIN BIOME DEFS ---
  const defDefault = biomesById.get('default');
  const fDef = biomesById.get('forest');
  const pDef = biomesById.get('pool');
  const lDef = biomesById.get('library');
  const partyDef = biomesById.get('party');
  const powerDef = biomesById.get('power');
  const subDef = biomesById.get('suburb');
  const rDef = biomesById.get('red');

  const sampleAt = (wx: number, wz: number): WorldMapSample => {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);

    if (Number.isFinite(halfExtent)) {
      if (ix < -halfExtent || ix >= halfExtent || iz < -halfExtent || iz >= halfExtent) {
        return { biomeId: '__void__', isVoid: true };
      }
    }

    if (dimensionId === 'run') {
      const absX = Math.abs(ix);
      if (iz > 12 || iz < -225 || absX > 6) {
        return { biomeId: '__void__', isVoid: true };
      }
      if (iz >= 2) return { biomeId: absX <= 5 ? 'security' : '__void__', isVoid: absX > 5 };
      if (iz <= -209) return { biomeId: 'security' };
      const segIdx = Math.floor((2 - iz) / 14);
      const seq = [
        'default',
        'red',
        'pool',
        'library',
        'party',
        'power',
        'forest',
        'suburb',
        'hotel',
        'arcade',
        'office',
        'server_room',
        'control_panel',
        'power_room',
        'castle',
      ];
      return { biomeId: seq[Math.max(0, Math.min(seq.length - 1, segIdx))] };
    }

    if (dimensionId === 'dream') {
      const inCastle = (Math.abs(ix) <= 22 && Math.abs(iz) <= 22) || (Math.abs(ix) <= 4 && iz >= 22 && iz <= 27);
      if (inCastle) return { biomeId: 'castle' };
      const inSpawn = (Math.abs(ix) <= 9 && iz >= 103 && iz <= 121) || (Math.abs(ix) <= 2 && iz >= 95 && iz <= 102);
      if (inSpawn) return { biomeId: 'dream' };

      const warpX = ix + Math.sin(iz * 0.085 + s1) * 5.2;
      const warpZ = iz + Math.cos(ix * 0.082 - s2) * 5.2;
      const abyssA =
        Math.sin(warpX * 0.072 + s1 * 1.3) * Math.cos(warpZ * 0.068 - s2 * 1.1) +
        0.42 * Math.sin((warpX - warpZ) * 0.11 + s2);
      const cellX = Math.floor(warpX / 15);
      const cellZ = Math.floor(warpZ / 15);
      const cellVoid = hash2D(cellX, cellZ, seed, 7701) < 0.34;
      const inCellCore =
        warpX - cellX * 15 >= 3 &&
        warpX - cellX * 15 <= 11 &&
        warpZ - cellZ * 15 >= 3 &&
        warpZ - cellZ * 15 <= 11;
      if (abyssA > 0.34 || (cellVoid && inCellCore)) {
        return { biomeId: '__void__', isVoid: true };
      }
      const micro = Math.sin(ix * 0.21 + s2) * Math.cos(iz * 0.19 - s1);
      if (micro > 0.72 && hash2D(ix >> 2, iz >> 2, seed, 7717) < 0.65) {
        return { biomeId: '__void__', isVoid: true };
      }

      const amWarpX = ix + Math.sin(iz * 0.11 + s1) * 7.5;
      const amWarpZ = iz + Math.cos(ix * 0.11 - s2) * 7.5;
      const agx = Math.floor(amWarpX / 18);
      const agz = Math.floor(amWarpZ / 18);
      const list = [
        'default',
        'red',
        'pool',
        'library',
        'party',
        'power',
        'forest',
        'suburb',
        'server_room',
        'control_panel',
        'power_room',
      ];
      return { biomeId: list[Math.floor(hash2D(agx, agz, seed, 7801) * list.length) % list.length] };
    }

    if (dimensionId === 'substructure') {
      const sgx = Math.floor((ix + 12) / SUBSTRUCTURE_SECURITY_CELL);
      const sgz = Math.floor((iz + 12) / SUBSTRUCTURE_SECURITY_CELL);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const site = getSecurityForSector(sgx + dx, sgz + dz);
          if (site && ix >= site.minX && ix <= site.maxX && iz >= site.minZ && iz <= site.maxZ) {
            return { biomeId: 'security' };
          }
        }
      }

      const agx = Math.floor((ix + 12) / SUBSTRUCTURE_ARCADE_CELL);
      const agz = Math.floor((iz + 12) / SUBSTRUCTURE_ARCADE_CELL);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const site = getArcadeForSector(agx + dx, agz + dz);
          if (site?.rooms) {
            for (const r of site.rooms) {
              if (ix >= r.x0 && ix <= r.x1 && iz >= r.z0 && iz <= r.z1) {
                return { biomeId: 'arcade' };
              }
            }
          }
        }
      }

      const ogx = Math.floor((ix + 12) / SUBSTRUCTURE_OFFICE_CELL);
      const ogz = Math.floor((iz + 12) / SUBSTRUCTURE_OFFICE_CELL);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const site = getOfficeForSector(ogx + dx, ogz + dz);
          if (site && ix >= site.minX && ix <= site.maxX && iz >= site.minZ && iz <= site.maxZ) {
            return { biomeId: 'office' };
          }
        }
      }

      const distSq = ix * ix + iz * iz;
      for (const cb of customBiomesForDim) {
        if (sampleCustomBiome(cb, ix, iz, distSq)) return { biomeId: cb.id };
      }

      return { biomeId: dimensionDef?.defaultBiome || 'hotel' };
    }

    if (dimensionId !== 'main') {
      const distSq = ix * ix + iz * iz;
      for (const cb of customBiomesForDim) {
        if (sampleCustomBiome(cb, ix, iz, distSq)) return { biomeId: cb.id };
      }
      return { biomeId: dimensionDef?.defaultBiome || 'default' };
    }

    // MAIN DIMENSION
    if (ix >= -8 && ix <= 23 && iz >= -8 && iz <= 23) return { biomeId: 'default' };
    const techSite = getMainTechAt(ix, iz);
    if (techSite && biomesById.get(techSite.biome)?.enabled !== false) {
      return { biomeId: techSite.biome };
    }

    const dx = ix - 8;
    const dz = iz - 8;
    const distSq = dx * dx + dz * dz;
    if (distSq < 88 * 88) return { biomeId: 'default' };

    const isEligible = (def: BiomeDef | undefined, fallbackMin = 88) => {
      if (def && def.enabled === false) return false;
      const md = Number(def?.minDistFromSpawn);
      const minD = Number.isFinite(md) ? Math.max(24, md) : fallbackMin;
      return distSq >= minD * minD;
    };

    const fScale = Number(fDef?.regionScale) || 0.0025;
    const fThresh = Number.isFinite(Number(fDef?.spawnThreshold)) ? Number(fDef!.spawnThreshold) : 0.14;
    const forestV =
      Math.sin((ix * 0.78 - iz * 0.62 - s1 * 1.4) * fScale) *
        Math.cos((ix * 0.61 + iz * 0.79 + s2 * 1.8) * fScale) +
      0.34 * Math.sin((ix * 1.08 - iz * 0.85 + s2 * 0.9) * fScale * 1.65);

    const pScale = Number(pDef?.regionScale) || 0.0045;
    const pThresh = Number.isFinite(Number(pDef?.spawnThreshold)) ? Number(pDef!.spawnThreshold) : 0.26;
    const poolV =
      Math.sin((ix * 0.86 + iz * 0.34 + s2 * 1.9) * pScale) *
        Math.cos((iz * 0.91 - ix * 0.29 - s1 * 1.5) * pScale) +
      0.38 * Math.sin((ix + iz * 1.12 + s1) * pScale * 1.75);

    const lScale = Number(lDef?.regionScale) || 0.0052;
    const lThresh = Number.isFinite(Number(lDef?.spawnThreshold)) ? Number(lDef!.spawnThreshold) : 0.24;
    const libV =
      Math.sin((ix * 0.42 - iz * 0.89 + s1 * 2.1) * lScale) *
        Math.cos((ix * 0.88 + iz * 0.44 - s2 * 1.4) * lScale) +
      0.32 * Math.cos((ix * 1.15 - iz * 0.92 + s2) * lScale * 1.7);

    const partyScale = Number(partyDef?.regionScale) || 0.0046;
    const partyThresh = Number.isFinite(Number(partyDef?.spawnThreshold))
      ? Number(partyDef!.spawnThreshold)
      : 0.2;
    const partyV =
      Math.sin((ix * 0.68 + iz * 0.73 - s1 * 1.7) * partyScale) *
        Math.cos((ix * 0.73 - iz * 0.68 + s2 * 1.6) * partyScale) +
      0.35 * Math.sin((ix * 1.09 + iz * 0.88 - s2 * 1.1) * partyScale * 1.68);

    const powerScale = Number(powerDef?.regionScale) || 0.0044;
    const powerThresh = Number.isFinite(Number(powerDef?.spawnThreshold))
      ? Number(powerDef!.spawnThreshold)
      : 0.2;
    const powerV =
      Math.sin((ix * 0.54 - iz * 0.84 + s2 * 1.5) * powerScale) *
        Math.cos((ix * 0.84 + iz * 0.54 - s1 * 1.8) * powerScale) +
      0.36 * Math.sin((ix * 1.07 - iz * 0.91 + s1 * 1.2) * powerScale * 1.72);

    const subScale = Number(subDef?.regionScale) || 0.004;
    const subThresh = Number.isFinite(Number(subDef?.spawnThreshold)) ? Number(subDef!.spawnThreshold) : 0.22;
    const suburbV =
      Math.sin((ix * 0.63 + iz * 0.77 + s1 * 1.6) * subScale) *
        Math.cos((ix * 0.77 - iz * 0.63 - s2 * 1.4) * subScale) +
      0.35 * Math.sin((ix * 1.04 - iz * 0.96 - s1 * 0.8) * subScale * 1.7);

    const forestMargin = isEligible(fDef, 88) ? (forestV - fThresh) * 1.32 : -99;
    const poolMargin = isEligible(pDef, 88) ? poolV - pThresh : -99;
    const libMargin = isEligible(lDef, 88) ? libV - lThresh : -99;
    const partyMargin = isEligible(partyDef, 88) ? partyV - partyThresh : -99;
    const powerMargin = isEligible(powerDef, 88) ? powerV - powerThresh : -99;

    const maxOtherMargin = Math.max(0, poolMargin, libMargin, partyMargin, powerMargin);
    const forestWinMargin = forestMargin - maxOtherMargin;
    const forceIndoor = isNearTechSite(ix, iz);

    if (customBiomesForDim.length > 0 && !forceIndoor) {
      for (let ci = 0; ci < customBiomesForDim.length; ci++) {
        const cb = customBiomesForDim[ci];
        if ((Number(cb.priority) || 0) > 10 && sampleCustomBiome(cb, ix, iz, distSq)) {
          return { biomeId: cb.id };
        }
      }
    }

    if (forestWinMargin > 0 && !forceIndoor) {
      if (isEligible(subDef, 112) && forestWinMargin > 0.14 && suburbV > subThresh) {
        return { biomeId: 'suburb' };
      }
      return { biomeId: 'forest' };
    }
    if (powerMargin > 0 && powerMargin >= partyMargin && powerMargin >= poolMargin && powerMargin >= libMargin) {
      return { biomeId: 'power' };
    }
    if (partyMargin > 0 && partyMargin >= poolMargin && partyMargin >= libMargin) return { biomeId: 'party' };
    if (poolMargin > 0 && poolMargin >= libMargin) return { biomeId: 'pool' };
    if (libMargin > 0) return { biomeId: 'library' };
    if (forceIndoor && forestWinMargin > 0) {
      return { biomeId: powerMargin > -0.25 && isEligible(powerDef, 88) ? 'power' : 'default' };
    }

    if (customBiomesForDim.length > 0 && !forceIndoor) {
      for (let ci = 0; ci < customBiomesForDim.length; ci++) {
        const cb = customBiomesForDim[ci];
        if ((Number(cb.priority) || 0) <= 10 && sampleCustomBiome(cb, ix, iz, distSq)) {
          return { biomeId: cb.id };
        }
      }
    }

    if (isEligible(rDef, 88)) {
      const rScale = Number(rDef?.regionScale) || 0.011;
      const rThresh = Number.isFinite(Number(rDef?.spawnThreshold)) ? Number(rDef!.spawnThreshold) : 0.42;
      const v =
        Math.sin((ix + s1) * rScale) * Math.cos((iz + s2) * rScale) +
        0.5 * Math.sin((ix - iz + s1 * 1.3) * rScale * 1.9) +
        0.25 * Math.cos((ix + iz * 0.7 - s2) * rScale * 3.1);
      if (v > rThresh) return { biomeId: 'red' };
    }
    if (defDefault && defDefault.enabled === false) {
      return { biomeId: customBiomesForDim[0]?.id || 'default' };
    }
    return { biomeId: 'default' };
  };

  const collectMarkers = (minX: number, maxX: number, minZ: number, maxZ: number): WorldMapMarker[] => {
    const out: WorldMapMarker[] = [];

    if (dimensionId === 'main') {
      if (8 >= minX && 8 <= maxX && 8 >= minZ && 8 <= maxZ) {
        out.push({ id: 'spawn', x: 8, z: 8, tag: 'SPN', label: 'Manila Spawn Room', biomeId: 'default', color: '#fef08a' });
      }
      if (seed !== DEV_SEED) {
        const cpMinX = Math.floor(minX / CP_CELL) - 1;
        const cpMaxX = Math.floor(maxX / CP_CELL) + 1;
        const cpMinZ = Math.floor(minZ / CP_CELL) - 1;
        const cpMaxZ = Math.floor(maxZ / CP_CELL) + 1;
        for (let gx = cpMinX; gx <= cpMaxX; gx++) for (let gz = cpMinZ; gz <= cpMaxZ; gz++) genCpCell(gx, gz);

        const prMinX = Math.floor(minX / PR_CELL) - 1;
        const prMaxX = Math.floor(maxX / PR_CELL) + 1;
        const prMinZ = Math.floor(minZ / PR_CELL) - 1;
        const prMaxZ = Math.floor(maxZ / PR_CELL) + 1;
        for (let gx = prMinX; gx <= prMaxX; gx++) for (let gz = prMinZ; gz <= prMaxZ; gz++) genPrCell(gx, gz);

        const srMinX = Math.floor(minX / SR_CELL) - 1;
        const srMaxX = Math.floor(maxX / SR_CELL) + 1;
        const srMinZ = Math.floor(minZ / SR_CELL) - 1;
        const srMaxZ = Math.floor(maxZ / SR_CELL) + 1;
        for (let gx = srMinX; gx <= srMaxX; gx++) for (let gz = srMinZ; gz <= srMaxZ; gz++) genSrCell(gx, gz);
      }

      for (const s of techSites) {
        if (s.cx < minX || s.cx > maxX || s.cz < minZ || s.cz > maxZ) continue;
        const tag = s.biome === 'control_panel' ? 'CP' : s.biome === 'power_room' ? 'PR' : 'SR';
        const label =
          s.biome === 'control_panel'
            ? 'Control Panel Hub'
            : s.biome === 'power_room'
              ? 'Power Sub-Station'
              : 'Server Room Outpost';
        out.push({
          id: s.id,
          x: s.cx,
          z: s.cz,
          tag,
          label,
          biomeId: s.biome,
          color: BIOME_MAP_COLORS[s.biome] || '#38bdf8',
        });
      }
    } else if (dimensionId === 'substructure') {
      if (0 >= minX && 0 <= maxX && -8 >= minZ && -8 <= maxZ) {
        out.push({
          id: 'sub_entry',
          x: 0,
          z: -8,
          tag: 'LOBBY',
          label: 'Hotel Entry Lobby & Elevator',
          biomeId: 'hotel',
          color: '#fbbf24',
        });
      }
      const exMinX = Math.floor((minX + 12) / SUBSTRUCTURE_EXIT_CELL) - 1;
      const exMaxX = Math.floor((maxX + 12) / SUBSTRUCTURE_EXIT_CELL) + 1;
      const exMinZ = Math.floor((minZ + 12) / SUBSTRUCTURE_EXIT_CELL) - 1;
      const exMaxZ = Math.floor((maxZ + 12) / SUBSTRUCTURE_EXIT_CELL) + 1;
      for (let gx = exMinX; gx <= exMaxX; gx++) {
        for (let gz = exMinZ; gz <= exMaxZ; gz++) {
          const ex = getExitElevatorForCell(gx, gz);
          if (ex && ex.ex >= minX && ex.ex <= maxX && ex.ez >= minZ && ex.ez <= maxZ) {
            out.push({
              id: `exit_${gx}_${gz}`,
              x: ex.ex,
              z: ex.ez,
              tag: 'EXIT',
              label: 'Return Elevator',
              biomeId: 'hotel',
              color: '#34d399',
            });
          }
        }
      }

      const arcMinX = Math.floor((minX + 12) / SUBSTRUCTURE_ARCADE_CELL) - 1;
      const arcMaxX = Math.floor((maxX + 12) / SUBSTRUCTURE_ARCADE_CELL) + 1;
      const arcMinZ = Math.floor((minZ + 12) / SUBSTRUCTURE_ARCADE_CELL) - 1;
      const arcMaxZ = Math.floor((maxZ + 12) / SUBSTRUCTURE_ARCADE_CELL) + 1;
      for (let gx = arcMinX; gx <= arcMaxX; gx++) {
        for (let gz = arcMinZ; gz <= arcMaxZ; gz++) {
          const a = getArcadeForSector(gx, gz);
          if (a && a.cx >= minX && a.cx <= maxX && a.cz >= minZ && a.cz <= maxZ) {
            out.push({
              id: a.id,
              x: a.cx,
              z: a.cz,
              tag: 'ARC',
              label: 'Neon Arcade Pocket',
              biomeId: 'arcade',
              color: '#e879f9',
            });
          }
        }
      }

      const offMinX = Math.floor((minX + 12) / SUBSTRUCTURE_OFFICE_CELL) - 1;
      const offMaxX = Math.floor((maxX + 12) / SUBSTRUCTURE_OFFICE_CELL) + 1;
      const offMinZ = Math.floor((minZ + 12) / SUBSTRUCTURE_OFFICE_CELL) - 1;
      const offMaxZ = Math.floor((maxZ + 12) / SUBSTRUCTURE_OFFICE_CELL) + 1;
      for (let gx = offMinX; gx <= offMaxX; gx++) {
        for (let gz = offMinZ; gz <= offMaxZ; gz++) {
          const o = getOfficeForSector(gx, gz);
          if (o && o.cx >= minX && o.cx <= maxX && o.cz >= minZ && o.cz <= maxZ) {
            out.push({
              id: o.id,
              x: o.cx,
              z: o.cz,
              tag: 'OFF',
              label: 'Corporate Office Complex',
              biomeId: 'office',
              color: '#94a3b8',
            });
          }
        }
      }

      const secMinX = Math.floor((minX + 12) / SUBSTRUCTURE_SECURITY_CELL) - 1;
      const secMaxX = Math.floor((maxX + 12) / SUBSTRUCTURE_SECURITY_CELL) + 1;
      const secMinZ = Math.floor((minZ + 12) / SUBSTRUCTURE_SECURITY_CELL) - 1;
      const secMaxZ = Math.floor((maxZ + 12) / SUBSTRUCTURE_SECURITY_CELL) + 1;
      for (let gx = secMinX; gx <= secMaxX; gx++) {
        for (let gz = secMinZ; gz <= secMaxZ; gz++) {
          const sec = getSecurityForSector(gx, gz);
          if (sec && sec.cx >= minX && sec.cx <= maxX && sec.cz >= minZ && sec.cz <= maxZ) {
            out.push({
              id: sec.id,
              x: sec.cx,
              z: sec.cz,
              tag: 'SEC',
              label: 'Security Control Room',
              biomeId: 'security',
              color: '#f87171',
            });
          }
        }
      }
    } else if (dimensionId === 'run') {
      if (0 >= minX && 0 <= maxX && 8 >= minZ && 8 <= maxZ) {
        out.push({ id: 'run_start', x: 0, z: 8, tag: 'START', label: 'Run Start Chamber', biomeId: 'security', color: '#fbbf24' });
      }
      if (0 >= minX && 0 <= maxX && -221 >= minZ && -221 <= maxZ) {
        out.push({ id: 'run_exit', x: 0, z: -221, tag: 'EXIT', label: 'Exit Run Door', biomeId: 'security', color: '#34d399' });
      }
    } else if (dimensionId === 'dream') {
      if (0 >= minX && 0 <= maxX && 0 >= minZ && 0 <= maxZ) {
        out.push({ id: 'dream_castle', x: 0, z: 0, tag: 'KEEP', label: 'Citadel Keep', biomeId: 'castle', color: '#e2e8f0' });
      }
      if (0 >= minX && 0 <= maxX && 112 >= minZ && 112 <= maxZ) {
        out.push({ id: 'dream_spawn', x: 0, z: 112, tag: 'SPN', label: 'Dream Sanctuary', biomeId: 'dream', color: '#c4b5fd' });
      }
    }

    return out;
  };

  return { sampleAt, collectMarkers };
}
