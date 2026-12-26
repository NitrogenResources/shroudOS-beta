import type { GameBlockDef, StructureDef } from './types';

export interface MaterializedVoxel {
  pos: [number, number, number];
  blockId: string;
  meta: number;
}

export function isProceduralStructure(struct: StructureDef): boolean {
  return (
    struct.kind === 'procedural' ||
    ((!struct.blocks || struct.blocks.length === 0) && Boolean(struct.proceduralConfig))
  );
}

function hash2D(x: number, z: number, seed = 1337): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const RUN_BIOME_PALETTES: Record<
  string,
  {
    floor: string;
    wall: string;
    ceiling: string;
    trim: string;
    propHurdle: string;
    propTall: string;
    propAccent: string;
    centerFloor?: string;
    centerAbsX?: number;
    centerStripeMod?: number;
    edgeFloor?: string;
    edgeAbsX?: number;
    altWall?: string;
    light?: string;
    outdoor?: boolean;
  }
> = {
  default: {
    floor: 'yellow_floor',
    wall: 'yellow_wall',
    ceiling: 'yellow_ceiling',
    trim: 'yellow_wall',
    propHurdle: 'oak_planks',
    propTall: 'yellow_wall',
    propAccent: 'desk',
  },
  red: {
    floor: 'red_floor',
    wall: 'red_wall',
    ceiling: 'red_ceiling',
    trim: 'red_wall',
    propHurdle: 'red_wall',
    propTall: 'red_wall',
    propAccent: 'red_flashing_light',
  },
  pool: {
    floor: 'white_tile',
    centerFloor: 'blue_tile',
    centerStripeMod: 3,
    wall: 'white_tile',
    ceiling: 'white_tile',
    trim: 'blue_tile',
    propHurdle: 'blue_tile',
    propTall: 'pillar',
    propAccent: 'white_tile',
  },
  library: {
    floor: 'oak_planks',
    wall: 'bookshelf',
    ceiling: 'oak_planks',
    trim: 'wooden_pillar',
    propHurdle: 'desk',
    propTall: 'bookshelf',
    propAccent: 'bookshelf',
  },
  party: {
    floor: 'white_tile',
    wall: 'yellow_wall',
    ceiling: 'yellow_ceiling',
    trim: 'bricks',
    propHurdle: 'oak_planks',
    propTall: 'bricks',
    propAccent: 'cake',
  },
  power: {
    floor: 'concrete',
    edgeFloor: 'hazard_stripe',
    edgeAbsX: 4,
    wall: 'bricks',
    ceiling: 'power_ceiling',
    trim: 'rusted_metal',
    propHurdle: 'pipe',
    propTall: 'rusted_metal',
    propAccent: 'workstation',
  },
  forest: {
    floor: 'grass',
    centerFloor: 'forest_path',
    centerAbsX: 1,
    wall: 'pine_log',
    ceiling: 'pine_leaves',
    trim: 'pine_log',
    propHurdle: 'pine_log',
    propTall: 'pine_log',
    propAccent: 'pine_leaves',
    outdoor: true,
  },
  suburb: {
    floor: 'sidewalk',
    centerFloor: 'asphalt',
    centerAbsX: 2,
    wall: 'pink_concrete',
    altWall: 'blue_concrete',
    ceiling: 'concrete',
    trim: 'bricks',
    propHurdle: 'sidewalk',
    propTall: 'pink_concrete',
    propAccent: 'mailbox',
    outdoor: true,
  },
  hotel: {
    floor: 'hotel_carpet',
    wall: 'hotel_wall',
    ceiling: 'hotel_ceiling',
    trim: 'hotel_trim',
    propHurdle: 'desk',
    propTall: 'hotel_trim',
    propAccent: 'tv',
  },
  arcade: {
    floor: 'arcade_floor',
    wall: 'arcade_wall',
    ceiling: 'arcade_ceiling',
    trim: 'arcade_trim',
    propHurdle: 'arcade_trim',
    propTall: 'arcade_wall',
    propAccent: 'arcade_machine',
  },
  office: {
    floor: 'office_carpet',
    wall: 'office_wall',
    ceiling: 'office_ceiling',
    trim: 'cubicle_wall',
    propHurdle: 'desk',
    propTall: 'cubicle_wall',
    propAccent: 'filing_cabinet',
  },
  server_room: {
    floor: 'concrete',
    wall: 'bricks',
    ceiling: 'power_ceiling',
    trim: 'rusted_metal',
    propHurdle: 'pipe',
    propTall: 'server_rack',
    propAccent: 'floppy_console',
  },
  control_panel: {
    floor: 'security_floor',
    wall: 'security_wall',
    ceiling: 'security_ceiling',
    trim: 'security_trim',
    propHurdle: 'desk',
    propTall: 'server_rack',
    propAccent: 'control_monitor',
  },
  power_room: {
    floor: 'cracked_concrete',
    edgeFloor: 'hazard_stripe',
    edgeAbsX: 4,
    wall: 'bricks',
    ceiling: 'power_ceiling',
    trim: 'rusted_metal',
    propHurdle: 'pipe',
    propTall: 'rusted_metal',
    propAccent: 'power_calibrator',
  },
  castle: {
    floor: 'castle_brick',
    centerFloor: 'castle_carpet',
    centerAbsX: 1,
    wall: 'castle_brick',
    ceiling: 'castle_brick',
    trim: 'castle_pillar',
    propHurdle: 'oak_slab',
    propTall: 'castle_pillar',
    propAccent: 'castle_pillar',
    outdoor: true,
  },
};

export function materializeProceduralStructure(
  struct: StructureDef,
  allStructures: StructureDef[],
  blocksById: Map<string, GameBlockDef>
): { voxels: MaterializedVoxel[]; size: [number, number, number] } {
  const rawW = Math.max(1, Number(struct.size?.[0]) || 16);
  const rawH = Math.max(1, Number(struct.size?.[1]) || 8);
  const rawD = Math.max(1, Number(struct.size?.[2]) || 16);
  let size: [number, number, number] = [rawW, rawH, rawD];

  const hasCatalog = blocksById.size > 0;
  const pickBlock = (preferred: string, ...fallbacks: string[]): string => {
    if (!hasCatalog) return preferred;
    if (blocksById.has(preferred)) return preferred;
    for (const fb of fallbacks) {
      if (fb && blocksById.has(fb)) return fb;
    }
    return preferred;
  };

  const structById = new Map<string, StructureDef>();
  for (const s of allStructures) {
    if (s?.id) structById.set(s.id, s);
  }

  const voxelMap = new Map<string, MaterializedVoxel>();

  const setVoxel = (x: number, y: number, z: number, blockId: string, meta = 0) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    const iz = Math.round(z);
    if (ix < 0 || iy < 0 || iz < 0 || ix >= size[0] || iy >= size[1] || iz >= size[2]) return;
    const key = `${ix},${iy},${iz}`;
    if (!blockId || blockId === 'air') {
      voxelMap.delete(key);
      return;
    }
    voxelMap.set(key, { pos: [ix, iy, iz], blockId, meta });
  };

  const fillCol = (x: number, y0: number, y1: number, z: number, blockId: string, meta = 0) => {
    for (let y = y0; y <= y1; y++) setVoxel(x, y, z, blockId, meta);
  };

  const stampStruct = (subId: string | undefined, ax: number, ay: number, az: number, rot = 0) => {
    if (!subId) return;
    const sub = structById.get(subId);
    if (!sub || !sub.blocks || sub.blocks.length === 0) return;
    const [sw = 1, , sd = 1] = sub.size || [1, 1, 1];
    const r = rot & 3;
    for (const entry of sub.blocks) {
      const pal = sub.palette?.[entry.key];
      const bid = pal?.id || pal?.block || '';
      if (!bid || bid === 'air') continue;
      const [px, py, pz] = entry.pos;
      let rx = px;
      let rz = pz;
      if (r === 1) {
        rx = sd - 1 - pz;
        rz = px;
      } else if (r === 2) {
        rx = sw - 1 - px;
        rz = sd - 1 - pz;
      } else if (r === 3) {
        rx = pz;
        rz = sw - 1 - px;
      }
      const bDef = blocksById.get(bid);
      let meta = Number(pal?.meta ?? pal?.facing ?? 0);
      if (bDef?.directional || meta !== 0) {
        meta = (meta & ~3) | ((meta + r) & 3);
      }
      setVoxel(ax + rx, ay + py, az + rz, bid, meta);
    }
  };

  const cfg = (struct.proceduralConfig || {}) as Record<string, unknown>;
  const id = struct.id;

  // -------------------------------------------------------------------------
  // 1. ARMORY VAULT (22x11x22 -> 21x21 room inside)
  // -------------------------------------------------------------------------
  if (id === 'armory_vault') {
    const concrete = pickBlock('concrete', 'stone');
    const bricks = pickBlock('bricks', 'concrete');
    const powerCeil = pickBlock('power_ceiling', 'concrete');
    const pipeId = pickBlock('pipe', 'rusted_metal');
    const flashLight = pickBlock('red_flashing_light', 'flashing_light');
    const hazard = pickBlock('hazard_stripe', 'concrete');
    const cracked = pickBlock('cracked_concrete', 'concrete');
    const rusted = pickBlock('rusted_metal', 'concrete');
    const wires = pickBlock('hanging_wires', pipeId);
    const hotelWall = pickBlock('hotel_wall', 'concrete');
    const hotelTrim = pickBlock('hotel_trim', 'rusted_metal');
    const hotelCarpet = pickBlock('hotel_carpet', 'hazard_stripe');

    const cx = 10;
    const cz = 10;
    const ceilY = 6;
    for (let x = 0; x <= 20; x++) {
      const dx = x - cx;
      const absX = Math.abs(dx);
      for (let z = 0; z <= 20; z++) {
        const dz = z - cz;
        const absZ = Math.abs(dz);
        const isOuterWall = absX === 10 || absZ === 10;
        const isPortal = (absZ === 10 && absX <= 2) || (absX === 10 && absZ <= 2);

        if (isOuterWall && !isPortal) {
          setVoxel(x, 0, z, hotelTrim);
          const isCornerCol = (absX === 10 && absZ === 10) || (absX === 10 && absZ === 3) || (absZ === 10 && absX === 3);
          const blend = hash2D(x, z, 9767);
          for (let y = 1; y <= 8; y++) {
            let mat = concrete;
            if (isCornerCol) mat = y <= 2 ? hazard : hotelTrim;
            else if (y === 1) mat = blend < 0.58 ? hazard : hotelTrim;
            else if (y >= ceilY - 1) mat = blend < 0.65 ? hotelWall : cracked;
            else if (y === 5) mat = blend < 0.55 ? bricks : hotelWall;
            else mat = blend < 0.44 ? hotelWall : blend < 0.76 ? cracked : rusted;
            setVoxel(x, y, z, mat);
          }
          continue;
        }
        if (isPortal) {
          setVoxel(x, 0, z, absX <= 1 || absZ <= 1 ? hazard : hotelTrim);
          setVoxel(x, 4, z, hazard);
          setVoxel(x, 5, z, hotelTrim);
          for (let y = 6; y <= 8; y++) setVoxel(x, y, z, hotelWall);
          continue;
        }

        let floorBlk = concrete;
        if (absX === 9 || absZ === 9) floorBlk = hash2D(x, z, 9769) < 0.35 ? hotelTrim : cracked;
        else if ((absX === 4 && absZ <= 4) || (absZ === 4 && absX <= 4)) floorBlk = hazard;
        else if (absX >= 4 && absZ >= 7) floorBlk = rusted;
        else if (hash2D(x, z, 9773) < 0.42) floorBlk = cracked;
        setVoxel(x, 0, z, floorBlk);

        const isLight =
          (((absX === 4 || absX === 0) && (absZ === 4 || absZ === 0)) && !(absX === 4 && absZ === 0) && !(absZ === 4 && absX === 0)) ||
          (absX === 0 && absZ === 0) ||
          (absX === 5 && absZ === 5);
        const isGirder = absX === 7 || absZ === 7;
        setVoxel(x, ceilY, z, isLight ? flashLight : isGirder ? rusted : powerCeil);
        for (let y = ceilY + 1; y <= 8; y++) setVoxel(x, y, z, hotelWall);

        if (absX === 6 && absZ === 5) {
          for (let y = 1; y < ceilY; y++) setVoxel(x, y, z, y === 1 ? hazard : rusted);
          continue;
        }
        if (absZ === 6 && absX >= 2 && absX <= 8) setVoxel(x, ceilY - 1, z, pipeId, 1);
        else if (absX === 6 && absZ >= 2 && absZ <= 8 && absZ !== 5) setVoxel(x, ceilY - 1, z, pipeId, 2);
        else if (!isLight && absX >= 2 && absX <= 8 && absZ >= 2 && absZ <= 8 && hash2D(x, z, 9777) < 0.12) {
          setVoxel(x, ceilY - 1, z, wires);
        }
      }
    }
    const stamps = Array.isArray(cfg.stamps) ? (cfg.stamps as Array<Record<string, unknown>>) : null;
    if (stamps && stamps.length > 0) {
      for (const st of stamps) {
        stampStruct(
          String(st.structure || ''),
          cx + (Number(st.dx) || 0),
          1 + (Number(st.dy) || 0),
          cz + (Number(st.dz) || 0),
          Number(st.rot) || 0
        );
      }
    } else {
      stampStruct('armory_weapon_rack', cx - 8, 1, cz - 9, 0);
      stampStruct('armory_ammo_depot', cx + 5, 1, cz - 9, 0);
      stampStruct('armory_supply_bench', cx - 8, 1, cz + 8, 2);
      stampStruct('armory_security_post', cx + 4, 1, cz + 8, 2);
    }
    // Keep hotelCarpet referenced cleanly
    void hotelCarpet;
  }

  // -------------------------------------------------------------------------
  // 2. SECURITY BUNKER (21x9x21)
  // -------------------------------------------------------------------------
  else if (id === 'security_bunker') {
    const floorId = pickBlock('security_floor', 'concrete');
    const wallId = pickBlock('security_wall', 'concrete');
    const ceilId = pickBlock('security_ceiling', 'concrete');
    const trimId = pickBlock('security_trim', 'rusted_metal');
    const flash = pickBlock('flashing_light', 'red_flashing_light');
    const redFlash = pickBlock('red_flashing_light', flash);
    const pipeId = pickBlock('pipe', trimId);
    const wiresId = pickBlock('hanging_wires', pipeId);
    const rackId = pickBlock('server_rack', trimId);
    const chestId = pickBlock('chest');

    const cx = 10;
    const cz = 10;
    const ceilY = 7;
    for (let x = 0; x <= 20; x++) {
      const dx = x - cx;
      const absX = Math.abs(dx);
      for (let z = 0; z <= 20; z++) {
        const dz = z - cz;
        const absZ = Math.abs(dz);
        const isOuter = absX === 10 || absZ === 10;
        const isPortal = (absZ === 10 && absX <= 2) || (absX === 10 && absZ <= 2);
        const isTrimTile = (absX === 6 && absZ <= 6) || (absZ === 6 && absX <= 6);
        setVoxel(x, 0, z, isTrimTile ? trimId : floorId);
        setVoxel(x, ceilY + 1, z, wallId);

        if (isOuter && !isPortal) {
          const isCornerCol = (absX === 10 && absZ === 10) || (absX === 10 && absZ === 3) || (absZ === 10 && absX === 3);
          for (let y = 1; y <= ceilY; y++) {
            const bandTrim = isCornerCol || y === 1 || y === ceilY - 1;
            setVoxel(x, y, z, bandTrim ? trimId : wallId);
          }
          continue;
        }
        if (isPortal) {
          setVoxel(x, 5, z, trimId);
          setVoxel(x, 6, z, wallId);
          setVoxel(x, ceilY, z, wallId);
          continue;
        }
        const isLightStrip = (absX === 4 && (absZ === 4 || absZ === 0)) || (absZ === 4 && absX === 0);
        const isRedAlert = absX === 0 && dz === -4;
        setVoxel(x, ceilY, z, isRedAlert ? redFlash : isLightStrip ? flash : ceilId);

        if (absX === 7 && absZ === 7) {
          fillCol(x, 1, ceilY - 1, z, trimId);
          continue;
        }
        if ((absX === 8 || absZ === 8) && ((x + z) & 1) === 0 && !(absX <= 3 && absZ <= 3)) {
          if ((x + z) % 4 === 0) setVoxel(x, ceilY - 1, z, pipeId, absX === 8 ? 2 : 1);
          else setVoxel(x, ceilY - 1, z, wiresId);
        }
        if (absX === 8 && (dz === -4 || dz === -3 || dz === 3 || dz === 4)) {
          const fd = dx < 0 ? 3 : 1;
          setVoxel(x, 1, z, rackId, fd);
          setVoxel(x, 2, z, rackId, fd);
          continue;
        }
        if (dx === -7 && dz === 5) setVoxel(x, 1, z, chestId, 1);
      }
    }
    stampStruct(String(cfg.commandBayStructure || 'security_command_bay'), cx - 4, 1, cz - 6, 0);
    const opStruct = String(cfg.operatorStationStructure || 'security_operator_station');
    stampStruct(opStruct, cx - 5, 1, cz - 1, 0);
    stampStruct(opStruct, cx + 4, 1, cz - 1, 2);
  }

  // -------------------------------------------------------------------------
  // 3. HOTEL LOBBY (23x13x23)
  // -------------------------------------------------------------------------
  else if (id === 'hotel_lobby') {
    const carpet = pickBlock('hotel_carpet', 'yellow_floor');
    const wall = pickBlock('hotel_wall', 'yellow_wall');
    const ceil = pickBlock('hotel_ceiling', 'yellow_ceiling');
    const trim = pickBlock('hotel_trim', 'oak_planks');
    const oak = pickBlock('oak_planks', 'hotel_carpet');
    const sconce = pickBlock('wall_sconce', 'flashing_light');
    const bookshelf = pickBlock('bookshelf');
    const desk = pickBlock('desk', trim);
    const chair = pickBlock('chair', oak);
    const computer = pickBlock('computer');
    const cand = pickBlock('candelabra');
    const chest = pickBlock('chest');
    const painting = pickBlock('painting');
    const vend = pickBlock('vending_machine');
    const flash = pickBlock('flashing_light', ceil);

    const cx = 11;
    const cz = 11;
    for (let x = 0; x <= 22; x++) {
      const wx = x - cx;
      for (let z = 0; z <= 22; z++) {
        const wz = z - cz;
        const onPerimeter = wx === -11 || wx === 11 || wz === -11 || wz === 11;
        const isExitArch =
          (wx === 11 && wz >= -3 && wz <= 2) ||
          (wx === -11 && wz >= -3 && wz <= 2) ||
          (wz === 11 && wx >= -3 && wx <= 2);
        const onRunner = Math.abs(wx) <= 3 || (wz >= -3 && wz <= 2);
        setVoxel(x, 0, z, onRunner ? carpet : oak);

        if (onPerimeter) {
          if (isExitArch) {
            fillCol(x, 4, 8, z, trim);
            continue;
          }
          const isCorner = Math.abs(wx) === 11 && Math.abs(wz) === 11;
          const isArchFrame =
            ((wx === -11 || wx === 11) && (wz === -4 || wz === 3)) ||
            (wz === 11 && (wx === -4 || wx === 3));
          fillCol(x, 1, 8, z, isCorner || isArchFrame ? trim : wall);
          continue;
        }

        const isLobbyLight = (wx === -5 || wx === 5) && (wz === -5 || wz === 5);
        setVoxel(x, 6, z, isLobbyLight ? flash : ceil);
        setVoxel(x, 7, z, wall);
        setVoxel(x, 8, z, wall);

        if ((wx === -5 || wx === 5) && (wz === -5 || wz === 5)) {
          fillCol(x, 1, 5, z, trim);
          continue;
        }
        if (wz === -10 && (wx === -4 || wx === 4)) setVoxel(x, 2, z, sconce, 0);
        else if (wz === 10 && (wx === -7 || wx === 7)) setVoxel(x, 2, z, sconce, 2);
        else if (wx === -10 && (wz === -7 || wz === 6)) setVoxel(x, 2, z, sconce, 3);
        else if (wx === 10 && (wz === -7 || wz === 6)) setVoxel(x, 2, z, sconce, 1);
        else if (wz === -10 && (wx === -8 || wx === 7)) setVoxel(x, 2, z, painting, 0);

        if (wx === -6 && wz >= -4 && wz <= 2) {
          setVoxel(x, 1, z, trim);
          if (wz === -4 || wz === 2) setVoxel(x, 2, z, cand);
          continue;
        }
        if ((wx === -7 || wx === -8) && wz === 2) {
          setVoxel(x, 1, z, trim);
          continue;
        }
        if (wx === -7 && wz === -1) {
          setVoxel(x, 1, z, desk, 1);
          setVoxel(x, 2, z, computer, 3);
          continue;
        }
        if (wx === -8 && wz === -1) {
          setVoxel(x, 1, z, chair, 1);
          continue;
        }
        if (wx === -9 && wz === -3) {
          setVoxel(x, 1, z, chest, 1);
          continue;
        }
        if (wx === -10 && wz >= -3 && wz <= 1) {
          fillCol(x, 1, 3, z, bookshelf, 3);
          continue;
        }
        if (wx === 10 && (wz === -8 || wz === -7 || wz === 6 || wz === 7)) {
          fillCol(x, 1, 2, z, bookshelf, 1);
          continue;
        }
        if (wx === 9 && wz === -10) {
          setVoxel(x, 1, z, vend, 0);
          setVoxel(x, 2, z, vend, 8);
        }
      }
    }
    stampStruct('hotel_concierge_lounge', cx + 8, 1, cz - 2, 0);
  }

  // -------------------------------------------------------------------------
  // 4 & 5. HOTEL SUITE DELUXE & PARLOR (7x6x7)
  // -------------------------------------------------------------------------
  else if (id === 'hotel_suite_deluxe' || id === 'hotel_suite_parlor') {
    const carpet = pickBlock('hotel_carpet', 'oak_planks');
    const oak = pickBlock('oak_planks');
    const ceil = pickBlock('hotel_ceiling', oak);
    const door = pickBlock('wooden_door');
    const bed = pickBlock('bed');
    const desk = pickBlock('desk');
    const cand = pickBlock('candelabra');
    const sconce = pickBlock('wall_sconce');
    const painting = pickBlock('painting');
    const computer = pickBlock('computer');
    const chair = pickBlock('chair');
    const bookshelf = pickBlock('bookshelf');
    const chest = pickBlock('chest');
    const safe = pickBlock('safe');
    const tv = pickBlock('tv');
    const cake = pickBlock('cake');

    for (let x = 0; x < 7; x++) {
      for (let z = 0; z < 7; z++) {
        const isRug = x >= 1 && x <= 5 && z >= 2 && z <= 5;
        setVoxel(x, 0, z, isRug ? carpet : oak);
        setVoxel(x, 5, z, ceil);
      }
    }
    setVoxel(3, 1, 6, door, 2);
    setVoxel(3, 2, 6, door, 10);

    if (id === 'hotel_suite_deluxe') {
      setVoxel(1, 1, 1, bed, 2);
      setVoxel(1, 1, 0, bed, 10);
      setVoxel(2, 1, 0, desk, 0);
      setVoxel(2, 2, 0, cand, 0);
      setVoxel(3, 3, 0, sconce, 0);
      setVoxel(1, 3, 0, painting, 0);
      setVoxel(5, 1, 0, desk, 0);
      setVoxel(5, 2, 0, computer, 2);
      setVoxel(5, 1, 1, chair, 0);
      setVoxel(0, 1, 3, bookshelf, 3);
      setVoxel(0, 2, 3, bookshelf, 3);
      setVoxel(0, 1, 4, bookshelf, 3);
      setVoxel(0, 2, 4, bookshelf, 3);
      const stand = String(cfg.tvStandStructure || 'hotel_tv_stand');
      if (structById.has(stand)) stampStruct(stand, 3, 1, 0, 0);
      else setVoxel(3, 1, 0, desk, 0);
      setVoxel(3, 2, 0, tv, 8);
      setVoxel(6, 1, 4, chest, 3);
      setVoxel(6, 1, 2, safe, 1);
    } else {
      setVoxel(5, 1, 1, bed, 2);
      setVoxel(5, 1, 0, bed, 10);
      setVoxel(4, 1, 0, desk, 0);
      setVoxel(4, 2, 0, cand, 0);
      setVoxel(3, 3, 0, sconce, 0);
      setVoxel(5, 3, 0, painting, 0);
      setVoxel(1, 1, 3, oak, 0);
      setVoxel(1, 2, 3, cake, 0);
      setVoxel(1, 1, 2, chair, 2);
      setVoxel(1, 1, 4, chair, 0);
      const stand = String(cfg.tvStandStructure || 'hotel_tv_stand');
      if (structById.has(stand)) stampStruct(stand, 3, 1, 0, 0);
      else setVoxel(3, 1, 0, desk, 0);
      setVoxel(3, 2, 0, tv, 8);
      setVoxel(0, 1, 0, bookshelf, 3);
      setVoxel(0, 2, 0, bookshelf, 3);
      setVoxel(1, 1, 0, bookshelf, 0);
      setVoxel(6, 1, 5, chest, 3);
      setVoxel(6, 1, 2, safe, 1);
    }
  }

  // -------------------------------------------------------------------------
  // 6 & 7. ELEVATOR MAIN & SUBSTRUCTURE (11x10x11)
  // -------------------------------------------------------------------------
  else if (id === 'elevator_main' || id === 'elevator_substructure') {
    const isSub = id === 'elevator_substructure';
    const floorBlk = isSub ? pickBlock('hotel_carpet', 'oak_planks') : pickBlock('yellow_floor');
    const trimBlk = isSub ? pickBlock('oak_planks', 'hotel_trim') : pickBlock('yellow_floor');
    const wallBlk = isSub ? pickBlock('hotel_wall', 'concrete') : pickBlock('yellow_wall');
    const ceilBlk = isSub ? pickBlock('hotel_ceiling', 'concrete') : pickBlock('yellow_ceiling');
    const eFloor = pickBlock('elevator_floor', 'rusted_metal');
    const eWall = pickBlock('elevator_wall', 'concrete');
    const eDoor = pickBlock('elevator_door', 'wooden_door');
    const eBtn = pickBlock('elevator_button');
    const sconce = pickBlock('wall_sconce', 'flashing_light');
    const flash = pickBlock('flashing_light', ceilBlk);

    for (let z = 0; z <= 10; z++) {
      const along = z - 2; // -2..8
      for (let x = 0; x <= 10; x++) {
        const side = x - 5; // -5..5
        if (along <= 2 && Math.abs(side) <= 2) {
          const isInt = Math.abs(along) <= 1 && Math.abs(side) <= 1;
          const isDoor = along === 2 && side === 0;
          setVoxel(x, 0, z, isInt || isDoor ? eFloor : eWall);
          if (isDoor) {
            setVoxel(x, 1, z, eDoor, 0);
            setVoxel(x, 2, z, eDoor, 8);
            fillCol(x, 3, 6, z, eWall);
          } else if (isInt) {
            if (along === -1 && side === 0) setVoxel(x, 3, z, sconce, 0);
            fillCol(x, 4, 6, z, eWall);
          } else {
            fillCol(x, 1, 6, z, eWall);
          }
        } else if (along >= 3) {
          setVoxel(x, 0, z, Math.abs(side) <= 2 ? floorBlk : trimBlk);
          if (along === 3 && side === 1) setVoxel(x, 2, z, eBtn, 0);
          if (Math.abs(side) === 5) fillCol(x, 1, 6, z, wallBlk);
          else setVoxel(x, 6, z, side === 0 && along === 6 ? flash : ceilBlk);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 8. SPAWN ROOM (32x12x32)
  // -------------------------------------------------------------------------
  else if (id === 'spawn_room') {
    const floorBlk = pickBlock('yellow_floor');
    const wallBlk = pickBlock('yellow_wall');
    const ceilBlk = pickBlock('yellow_ceiling');
    const lightBlk = pickBlock('flashing_light', ceilBlk);
    const h = 7;

    for (let x = 0; x < 32; x++) {
      for (let z = 0; z < 32; z++) {
        setVoxel(x, 0, z, floorBlk);
        const onEdge = x === 0 || x === 31 || z === 0 || z === 31;
        const inExit = (x >= 13 && x <= 17) || (z >= 13 && z <= 17);
        const onPillar = (x === 6 || x === 7 || x === 24 || x === 25) && (z === 6 || z === 7 || z === 24 || z === 25);
        if (onEdge && !inExit) {
          fillCol(x, 1, h, z, wallBlk);
        } else if (onEdge && inExit) {
          fillCol(x, 4, h, z, wallBlk);
        } else if (onPillar) {
          fillCol(x, 1, h, z, wallBlk);
        } else {
          const isLight = x % 8 === 4 && z % 8 === 4;
          setVoxel(x, h + 1, z, isLight ? lightBlk : ceilBlk);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 9. DREAM CASTLE (43x18x43)
  // -------------------------------------------------------------------------
  else if (id === 'dream_castle') {
    const castle = pickBlock('castle_brick', 'stone');
    const pillar = pickBlock('castle_pillar', castle);
    const carpet = pickBlock('castle_carpet', castle);
    const cand = pickBlock('candelabra', 'flashing_light');
    const pedestal = pickBlock('black_blade_pedestal', 'sword_pedestal');
    const glass = pickBlock('glass');
    const oak = pickBlock('oak_planks');
    const bookshelf = pickBlock('bookshelf');
    const bed = pickBlock('bed');
    const desk = pickBlock('desk');
    const chair = pickBlock('chair');
    const chest = pickBlock('chest');
    const cake = pickBlock('cake');
    const ladder = pickBlock('ladder');

    for (let x = 0; x <= 42; x++) {
      const wx = x - 21;
      const absX = Math.abs(wx);
      for (let z = 0; z <= 42; z++) {
        const wz = z - 21;
        const absZ = Math.abs(wz);
        const inNave = absX <= 2 && wz >= -17;
        const inCross = absZ <= 2 && absX <= 15;
        const inRoyal = absX <= 5 && wz >= -18 && wz <= -11;
        setVoxel(x, 0, z, inNave || inCross || inRoyal ? carpet : castle);

        const inTurret = absX >= 16 && absZ >= 16;
        if (inTurret) {
          const onW = absX === 16 || absX === 21 || absZ === 16 || absZ === 21;
          const door = absX === 16 && absZ === 18;
          if (onW) {
            for (let y = 1; y <= 16; y++) {
              if (door && y <= 3) continue;
              setVoxel(x, y, z, absX === 21 && absZ === 21 ? pillar : castle);
            }
            if (((wx + wz) & 1) === 0) setVoxel(x, 17, z, castle);
          } else {
            setVoxel(x, 11, z, castle);
            if (absX === 18 && absZ === 18) setVoxel(x, 12, z, cand);
            if (absX === 20 && absZ === 17) fillCol(x, 1, 11, z, ladder, wx < 0 ? 3 : 1);
          }
          continue;
        }

        if (absX === 21 || absZ === 21) {
          if (wz === 21 && absX <= 2) {
            fillCol(x, 7, 11, z, castle);
            continue;
          }
          const buttress = (absX === 21 && absZ % 6 === 0) || (absZ === 21 && absX % 6 === 0) || (wz === 21 && absX === 3);
          const win = (absX === 21 && (absZ === 9 || absZ === 3)) || (absZ === 21 && (absX === 9 || absX === 13));
          for (let y = 1; y <= 11; y++) {
            setVoxel(x, y, z, win && y >= 4 && y <= 6 ? glass : buttress ? pillar : castle);
          }
          if (buttress || ((wx + wz) & 1) === 0) setVoxel(x, 12, z, castle);
          continue;
        }

        const cY = absX <= 7 ? 12 : 10;
        const sky = absX <= 1 && (wz === -14 || wz === 0 || wz === 10);
        setVoxel(x, cY, z, sky ? glass : castle);

        if (wz === -10) {
          if (absX === 4 || absX === 7 || absX === 14) fillCol(x, 1, 9, z, pillar);
          else if (absX > 3) fillCol(x, 1, 9, z, castle);
          else fillCol(x, 7, 11, z, castle);
          continue;
        }
        if (absX === 6 && (wz === -16 || wz === -4 || wz === 4 || wz === 10 || wz === 16)) {
          fillCol(x, 1, 11, z, pillar);
          continue;
        }
        if (absX <= 1 && absZ <= 1) {
          setVoxel(x, 1, z, castle);
          if (wx === 0 && wz === 0) setVoxel(x, 2, z, pedestal, 1);
          continue;
        }
        if (absX === 2 && absZ === 2) {
          setVoxel(x, 1, z, castle);
          setVoxel(x, 2, z, cand);
          continue;
        }
        if (wz < -10) {
          if (wx === 0 && wz === -14) setVoxel(x, 1, z, bed, 2);
          else if (wx === 0 && wz === -15) setVoxel(x, 1, z, bed, 10);
          else if (absX === 1 && wz === -16) fillCol(x, 1, 3, z, bookshelf);
          else if (absX === 2 && wz === -15) setVoxel(x, 1, z, cand);
          else if (absX === 4 && wz === -15) setVoxel(x, 1, z, chest, 0);
          else if (absX >= 11 && absX <= 13 && wz === -15) {
            setVoxel(x, 1, z, desk, 0);
            if (absX === 12) setVoxel(x, 2, z, cand);
          } else if (absX === 12 && wz === -14) setVoxel(x, 1, z, chair, 0);
          else if (absX === 15 && wz >= -18 && wz <= -13) fillCol(x, 1, 3, z, bookshelf, wx < 0 ? 3 : 1);
        }
        if (wz >= -6 && wz <= 8 && (wx === -15 || wx === 15) && wz !== 0 && wz !== 1) {
          fillCol(x, 1, 3, z, bookshelf, wx < 0 ? 3 : 1);
        }
        if (wx === -12 && wz >= -5 && wz <= 5 && wz !== 0) {
          setVoxel(x, 1, z, oak);
          if (wz === -3 || wz === 3) setVoxel(x, 2, z, cand);
          else if (wz === 1) setVoxel(x, 2, z, cake);
        } else if (wx === -10 && (wz === -4 || wz === -2 || wz === 2 || wz === 4)) setVoxel(x, 1, z, chair, 3);
        else if (wx === 12 && (wz === -4 || wz === 4)) {
          setVoxel(x, 1, z, desk, 1);
          setVoxel(x, 2, z, cand);
        } else if (wx === 11 && (wz === -4 || wz === 4)) setVoxel(x, 1, z, chair, 1);
        else if ((wx === -18 || wx === 18) && (wz === -6 || wz === 6)) setVoxel(x, 1, z, chest, wx < 0 ? 3 : 1);
      }
    }
  }

  // -------------------------------------------------------------------------
  // 10. DREAM SANCTUARY (19x10x19)
  // -------------------------------------------------------------------------
  else if (id === 'dream_sanctuary') {
    const castle = pickBlock('castle_brick', 'stone');
    const pillar = pickBlock('castle_pillar', castle);
    const carpet = pickBlock('castle_carpet', castle);
    const cand = pickBlock('candelabra', 'flashing_light');
    const slab = pickBlock('oak_slab', castle);
    const chest = pickBlock('chest');

    for (let x = 0; x <= 18; x++) {
      const wx = x - 9;
      const ax = Math.abs(wx);
      for (let z = 0; z <= 18; z++) {
        const wz = z - 9;
        setVoxel(x, 0, z, ax <= 1 || Math.abs(wz) <= 1 ? carpet : castle);
        if ((ax === 9 || Math.abs(wz) === 9) && !(ax <= 2 && wz >= 8)) {
          setVoxel(x, 1, z, ax === 9 && Math.abs(wz) === 9 ? pillar : slab);
        }
        if (ax === 4 && Math.abs(wz) === 4) {
          fillCol(x, 1, 5, z, pillar);
          setVoxel(x, 6, z, castle);
        } else if (ax <= 4 && Math.abs(wz) <= 4) {
          setVoxel(x, 6, z, castle);
        }
        if (ax === 2 && wz === -6) setVoxel(x, 1, z, cand);
        if (wx === 0 && wz === -4) setVoxel(x, 1, z, chest, 0);
      }
    }
  }

  // -------------------------------------------------------------------------
  // 11. FOREST OUTPOST (21x8x21)
  // -------------------------------------------------------------------------
  else if (id === 'forest_outpost') {
    const grass = pickBlock('grass');
    const path = pickBlock('forest_path', grass);
    const slab = pickBlock('oak_slab');
    const oak = pickBlock('oak_planks');
    const campfire = pickBlock('campfire');
    const workstation = pickBlock('workstation', oak);
    const tallGrass = pickBlock('tall_grass', 'forest_fern');

    const cx = 10;
    const cz = 10;
    for (let x = 0; x <= 20; x++) {
      const dx = x - cx;
      for (let z = 0; z <= 20; z++) {
        const dz = z - cz;
        const dist = Math.hypot(dx, dz);
        const onPath = dist <= 3.8 || (dist <= 9.5 && (Math.abs(dx) <= 1 || Math.abs(dz) <= 1));
        setVoxel(x, 0, z, onPath ? path : grass);
        if (dist > 9.5 && hash2D(x, z, 1409) < 0.22) {
          setVoxel(x, 1, z, tallGrass);
        }
      }
    }
    if (structById.has(String(cfg.campfireStructure || 'forest_campfire'))) {
      stampStruct(String(cfg.campfireStructure || 'forest_campfire'), cx, 1, cz, 0);
    } else {
      setVoxel(cx, 1, cz, campfire);
    }
    setVoxel(cx - 2, 1, cz, slab);
    setVoxel(cx + 2, 1, cz, slab);
    setVoxel(cx, 1, cz + 2, slab);
    setVoxel(cx + 4, 1, cz + 4, workstation, 0);
    setVoxel(cx + 4, 1, cz + 5, oak);
    setVoxel(cx + 5, 1, cz + 5, oak);

    stampStruct(String(cfg.tentLargeStructure || 'camp_tent_large'), cx - 2, 1, cx - 9, 0);
    stampStruct(String(cfg.tentSmallStructure || 'camp_tent_small'), cx - 9, 1, cx - 2, 3);
    stampStruct(String(cfg.tentSmallStructure || 'camp_tent_small'), cx + 6, 1, cx - 2, 1);
    stampStruct(String(cfg.cartStructure || 'camp_cart'), cx - 2, 1, cx + 5, 0);
  }

  // -------------------------------------------------------------------------
  // 12. OFFICE COMPLEX (56x7x50)
  // -------------------------------------------------------------------------
  else if (id === 'office_complex') {
    const W = 56;
    const D = 50;
    size = [W, Math.max(7, rawH), D];
    const floorBlk = pickBlock('office_carpet', 'white_tile');
    const wallBlk = pickBlock('office_wall', 'concrete');
    const ceilBlk = pickBlock('office_ceiling', 'concrete');
    const lightBlk = pickBlock('flashing_light', ceilBlk);
    const cubBlk = pickBlock('cubicle_wall', wallBlk);
    const pilBlk = pickBlock('pillar', wallBlk);
    const whiteTile = pickBlock('white_tile', floorBlk);
    const blueTile = pickBlock('blue_tile', whiteTile);
    const oak = pickBlock('oak_planks', floorBlk);
    const glass = pickBlock('glass', wallBlk);

    const gridSz = W * D;
    const fType = new Uint8Array(gridSz).fill(1);
    const wType = new Uint8Array(gridSz);
    const lMask = new Uint8Array(gridSz);
    const idx = (ox: number, oz: number) => oz * W + ox;
    const fillRect = (arr: Uint8Array, x0: number, z0: number, x1: number, z1: number, val: number) => {
      for (let oz = z0; oz <= z1; oz++) for (let ox = x0; ox <= x1; ox++) arr[idx(ox, oz)] = val;
    };

    for (let oz = 27; oz <= 38; oz++) for (let ox = 13; ox <= 25; ox++) fType[idx(ox, oz)] = ((ox + oz) & 1) === 0 ? 2 : 3;
    fillRect(fType, 13, 39, 25, 48, 2);
    fillRect(fType, 45, 41, 52, 46, 4);

    fillRect(wType, 0, 0, W - 1, 0, 1);
    fillRect(wType, 0, D - 1, W - 1, D - 1, 1);
    fillRect(wType, 0, 0, 0, D - 1, 1);
    fillRect(wType, W - 1, 0, W - 1, D - 1, 1);
    fillRect(wType, 26, 0, 29, 0, 6);
    fillRect(wType, 26, D - 1, 29, D - 1, 6);
    fillRect(wType, 0, 23, 0, 26, 6);
    fillRect(wType, W - 1, 23, W - 1, 26, 6);
    for (const [px, pz] of [[25, 0], [30, 0], [25, D - 1], [30, D - 1], [0, 22], [0, 27], [W - 1, 22], [W - 1, 27]]) wType[idx(px, pz)] = 2;

    fillRect(wType, 12, 1, 12, 22, 1);
    fillRect(wType, 12, 3, 12, 6, 3);
    fillRect(wType, 12, 10, 12, 12, 3);
    wType[idx(12, 8)] = 5;
    fillRect(wType, 1, 14, 12, 14, 1);
    wType[idx(12, 17)] = 3;
    wType[idx(12, 18)] = 5;
    wType[idx(12, 19)] = 3;
    fillRect(wType, 25, 10, 25, 12, 3);
    for (const [px, pz] of [[17, 5], [17, 17], [22, 5], [22, 17], [25, 2], [25, 9], [25, 13], [25, 21]]) wType[idx(px, pz)] = 2;

    fillRect(wType, 30, 1, 30, 22, 4);
    fillRect(wType, 30, 3, 30, 6, 0);
    fillRect(wType, 30, 15, 30, 18, 0);
    for (const pz of [2, 7, 14, 19]) wType[idx(30, pz)] = 2;
    fillRect(wType, 30, 22, 54, 22, 4);
    fillRect(wType, 34, 22, 37, 22, 0);
    fillRect(wType, 45, 22, 48, 22, 0);

    fillRect(wType, 12, 27, 12, 48, 1);
    fillRect(wType, 1, 38, 11, 38, 1);
    fillRect(wType, 13, 39, 25, 39, 1);
    fillRect(wType, 13, 27, 25, 27, 1);
    fillRect(wType, 14, 27, 16, 27, 3);
    fillRect(wType, 17, 27, 20, 27, 6);
    fillRect(wType, 21, 27, 23, 27, 3);
    wType[idx(12, 31)] = 5;
    wType[idx(8, 38)] = 5;
    wType[idx(12, 43)] = 5;
    fillRect(wType, 25, 27, 25, 48, 1);
    fillRect(wType, 25, 30, 25, 35, 0);
    wType[idx(25, 43)] = 5;
    fillRect(wType, 13, 43, 21, 43, 1);
    fillRect(wType, 17, 44, 17, 48, 1);
    fillRect(wType, 21, 44, 21, 48, 1);
    wType[idx(15, 43)] = 5;
    wType[idx(19, 43)] = 5;

    fillRect(wType, 30, 27, 54, 27, 1);
    fillRect(wType, 41, 27, 43, 27, 6);
    fillRect(wType, 40, 28, 40, 35, 1);
    fillRect(wType, 44, 28, 44, 35, 1);
    fillRect(wType, 30, 35, 39, 35, 1);
    fillRect(wType, 45, 35, 54, 35, 1);
    fillRect(wType, 30, 39, 54, 39, 1);
    fillRect(wType, 42, 40, 42, 48, 1);
    for (const [dx, dz, g0, g1] of [[35, 35, 33, 37], [49, 35, 47, 51], [35, 39, 33, 37], [48, 39, 46, 50]]) {
      wType[idx(g0, dz)] = 3;
      wType[idx(g0 + 1, dz)] = 3;
      wType[idx(dx, dz)] = 5;
      wType[idx(dx + 1, dz)] = 3;
      wType[idx(g1, dz)] = 3;
    }

    for (let oz = 2; oz < D - 1; oz++) {
      for (let ox = 2; ox < W - 1; ox++) {
        if (wType[idx(ox, oz)] === 1 || wType[idx(ox, oz)] === 2) continue;
        const inSpine = ox >= 26 && ox <= 29 && oz % 6 === 2 && ox === 27;
        const inCross = oz >= 23 && oz <= 26 && ox % 6 === 2 && oz === 24;
        const inBullpen = ox >= 32 && ox <= 52 && oz >= 2 && oz <= 20 && (ox - 33) % 5 === 2 && (oz - 3) % 5 === 1;
        const inRoomGrid = !inBullpen && ox % 6 === 3 && oz % 6 === 3;
        if (inSpine || inCross || inBullpen || inRoomGrid) lMask[idx(ox, oz)] = 1;
      }
    }

    const offH = 6;
    for (let oz = 0; oz < D; oz++) {
      for (let ox = 0; ox < W; ox++) {
        const fc = fType[idx(ox, oz)];
        const wc = wType[idx(ox, oz)];
        setVoxel(ox, 0, oz, fc === 2 ? whiteTile : fc === 3 ? blueTile : fc === 4 ? oak : floorBlk);
        if (wc === 1) fillCol(ox, 1, offH, oz, wallBlk);
        else if (wc === 2) {
          fillCol(ox, 1, offH - 1, oz, pilBlk);
          setVoxel(ox, offH, oz, wallBlk);
        } else if (wc === 3) {
          setVoxel(ox, 1, oz, wallBlk);
          setVoxel(ox, 2, oz, glass);
          setVoxel(ox, 3, oz, glass);
          fillCol(ox, 4, offH, oz, wallBlk);
        } else if (wc === 4) {
          setVoxel(ox, 1, oz, cubBlk);
          setVoxel(ox, 2, oz, glass);
          setVoxel(ox, offH, oz, ceilBlk);
        } else if (wc === 5) {
          fillCol(ox, 3, offH, oz, wallBlk);
        } else if (wc === 6) {
          setVoxel(ox, 4, oz, glass);
          fillCol(ox, 5, offH, oz, wallBlk);
        } else {
          setVoxel(ox, offH, oz, lMask[idx(ox, oz)] === 1 ? lightBlk : ceilBlk);
        }
      }
    }

    const addDesk = (dx: number, dz: number, side: 'N' | 'S' | 'E' | 'W', comp = true) => {
      const f = side === 'N' ? 0 : side === 'E' ? 1 : side === 'S' ? 2 : 3;
      const opp = (f + 2) & 3;
      setVoxel(dx, 1, dz, 'desk', f);
      if (comp) setVoxel(dx, 2, dz, 'computer', f);
      setVoxel(
        dx + (side === 'E' ? 1 : side === 'W' ? -1 : 0),
        1,
        dz + (side === 'S' ? 1 : side === 'N' ? -1 : 0),
        'chair',
        opp
      );
    };

    setVoxel(15, 1, 9, 'desk', 1);
    addDesk(16, 9, 'S');
    setVoxel(17, 1, 9, 'desk', 2);
    setVoxel(20, 1, 3, 'chair', 2);
    setVoxel(21, 1, 3, 'chair', 2);
    setVoxel(14, 1, 2, 'water_cooler', 2);
    setVoxel(24, 1, 2, 'vending_machine', 1);
    setVoxel(24, 2, 2, 'vending_machine', 9);
    for (let tx = 4; tx <= 8; tx++) {
      setVoxel(tx, 1, 6, 'desk', 2);
      setVoxel(tx, 1, 7, 'desk', 0);
    }
    setVoxel(4, 2, 6, 'computer', 1);
    for (let cx = 5; cx <= 8; cx++) {
      setVoxel(cx, 1, 5, 'chair', 2);
      setVoxel(cx, 1, 8, 'chair', 0);
    }
    setVoxel(4, 1, 18, 'desk', 1);
    setVoxel(4, 2, 18, 'computer', 3);
    setVoxel(3, 1, 18, 'chair', 1);

    for (const pz0 of [3, 9, 15]) {
      for (const px0 of [33, 39, 45]) {
        for (let dpz = 0; dpz < 4; dpz++) {
          for (let dpx = 0; dpx < 5; dpx++) {
            const onEdge = dpx === 0 || dpx === 4 || dpz === 0 || dpz === 3;
            const gap = dpz === 3 && (dpx === 2 || dpx === 3);
            if (onEdge && !gap) {
              setVoxel(px0 + dpx, 1, pz0 + dpz, cubBlk);
              if ((dpx === 0 || dpx === 4) && (dpz === 0 || dpz === 3)) setVoxel(px0 + dpx, 2, pz0 + dpz, cubBlk);
            }
          }
        }
        setVoxel(px0 + 1, 1, pz0 + 1, 'desk', 2);
        addDesk(px0 + 2, pz0 + 1, 'S');
        setVoxel(px0 + 3, 1, pz0 + 1, 'filing_cabinet', 2);
      }
    }
    setVoxel(54, 1, 7, 'water_cooler', 3);
    setVoxel(54, 1, 15, 'water_cooler', 3);
    setVoxel(24, 1, 30, 'vending_machine', 1);
    setVoxel(24, 2, 30, 'vending_machine', 9);
    setVoxel(24, 1, 32, 'vending_machine', 1);
    setVoxel(24, 2, 32, 'vending_machine', 9);
    setVoxel(16, 1, 32, 'desk', 1);
    setVoxel(15, 1, 32, 'chair', 1);
    setVoxel(17, 1, 32, 'chair', 3);
    for (let cx = 15; cx <= 19; cx++) setVoxel(cx, 1, 37, oak);
    setVoxel(17, 2, 37, 'cake');
    for (const sz of [41, 43, 45]) {
      setVoxel(3, 1, sz, 'server_rack', 3);
      setVoxel(3, 2, sz, 'server_rack', 3);
      setVoxel(7, 1, sz, 'server_rack', 1);
      setVoxel(7, 2, sz, 'server_rack', 1);
    }
    addDesk(34, 30, 'S');
    addDesk(51, 30, 'W');
    addDesk(34, 45, 'N');
    addDesk(50, 44, 'W');
    setVoxel(45, 1, 32, 'safe', 3);
    setVoxel(39, 1, 31, 'chest', 1);
  }

  // -------------------------------------------------------------------------
  // 13. SUBURB HOUSE (15x11x15)
  // -------------------------------------------------------------------------
  else if (id === 'suburb_house') {
    const houseWall = pickBlock('pink_concrete', 'yellow_wall');
    const yFloor = pickBlock('oak_planks', 'yellow_floor');
    const roof = pickBlock('roof_shingles', 'bricks');
    const grass = pickBlock('grass');
    const glass = pickBlock('glass');
    const door = pickBlock('wooden_door');

    for (let x = 0; x < 15; x++) {
      const u = x + 10;
      for (let z = 0; z < 15; z++) {
        const v = z + 12;
        const inHouse = u >= 11 && u <= 22 && v >= 13 && v <= 24;
        setVoxel(x, 0, z, inHouse ? yFloor : grass);

        if (inHouse) {
          const onOuter = u === 11 || u === 22 || v === 13 || v === 24;
          if (onOuter) {
            const isDoor = (v === 13 || v === 24) && u === 16;
            const isWin =
              (v === 13 && ((u >= 13 && u <= 14) || (u >= 19 && u <= 20))) ||
              (v === 24 && u >= 19 && u <= 20) ||
              ((u === 11 || u === 22) && (v === 16 || v === 17 || v === 21 || v === 22));
            if (isDoor) {
              const df = v === 13 ? 2 : 0;
              setVoxel(x, 1, z, door, df);
              setVoxel(x, 2, z, door, df | 8);
              setVoxel(x, 3, z, houseWall);
              setVoxel(x, 4, z, houseWall);
            } else if (isWin) {
              setVoxel(x, 1, z, houseWall);
              setVoxel(x, 2, z, glass);
              setVoxel(x, 3, z, glass);
              setVoxel(x, 4, z, houseWall);
            } else {
              fillCol(x, 1, 4, z, houseWall);
            }
          } else {
            const onHallWall = v === 19 && !(u === 16 || u === 17);
            const onBedSplit = u === 17 && v >= 20 && v <= 23 && !(v === 21 || v === 22);
            if (onHallWall || onBedSplit) {
              fillCol(x, 1, 4, z, houseWall);
            } else {
              if (u === 13 && v === 22) setVoxel(x, 1, z, 'bed', 0);
              else if (u === 13 && v === 23) setVoxel(x, 1, z, 'bed', 8);
              else if (u === 15 && v === 23) setVoxel(x, 1, z, 'safe', 2);
              else if (u === 21 && v === 23) setVoxel(x, 1, z, 'chest', 2);
              else if (u === 13 && v === 15) {
                setVoxel(x, 1, z, 'desk', 2);
                setVoxel(x, 2, z, 'computer', 2);
              } else if (u === 14 && v === 15) setVoxel(x, 1, z, 'desk', 2);
              else if (u === 13 && v === 16) setVoxel(x, 1, z, 'chair', 0);
              else if ((u === 19 || u === 20) && v === 18) {
                setVoxel(x, 1, z, 'bookshelf');
                setVoxel(x, 2, z, 'bookshelf');
              } else if (u === 20 && v === 22) setVoxel(x, 1, z, 'desk', 0);
            }
            const isLight = (u === 16 && v === 16) || (u === 14 && v === 21) || (u === 20 && v === 21);
            setVoxel(x, 5, z, isLight ? 'flashing_light' : 'oak_planks');
          }
        }
        if (u >= 10 && u <= 23 && v >= 12 && v <= 25) {
          const dv = Math.min(v - 12, 25 - v);
          const roofY = 5 + Math.min(4, Math.floor(dv * 0.68));
          if (u === 11 || u === 22) for (let y = 5; y < roofY; y++) setVoxel(x, y, z, houseWall);
          setVoxel(x, roofY, z, roof);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 14. SUBURB GAS STATION (18x9x18)
  // -------------------------------------------------------------------------
  else if (id === 'suburb_gas_station') {
    const asphalt = pickBlock('asphalt', 'concrete');
    const sidewalk = pickBlock('sidewalk', 'concrete');
    const whiteTile = pickBlock('white_tile', 'concrete');
    const bricks = pickBlock('bricks');
    const concrete = pickBlock('concrete');
    const hazard = pickBlock('hazard_stripe', concrete);
    const glass = pickBlock('glass');
    const door = pickBlock('wooden_door');
    const vend = pickBlock('vending_machine');
    const light = pickBlock('flashing_light');

    for (let x = 0; x < 18; x++) {
      for (let z = 0; z < 18; z++) {
        // Front forecourt (z: 0..7) with fuel canopy + pump island
        if (z <= 8) {
          const isStall = z >= 1 && z <= 4 && (x === 2 || x === 6 || x === 11 || x === 15);
          const isApron = z === 8 && x >= 3 && x <= 14;
          setVoxel(x, 0, z, isStall || isApron ? sidewalk : asphalt);

          if (x >= 2 && x <= 13 && z >= 1 && z <= 7) {
            const isPillar = (x === 3 || x === 12) && (z === 2 || z === 6);
            if (isPillar) fillCol(x, 1, 4, z, concrete);
            if ((x === 6 || x === 9) && z === 4) {
              setVoxel(x, 1, z, hazard);
              setVoxel(x, 2, z, bricks);
            }
            const onRim = x === 2 || x === 13 || z === 1 || z === 7;
            setVoxel(x, 5, z, x === 7 && z === 4 ? light : onRim ? bricks : whiteTile);
            setVoxel(x, 6, z, onRim ? bricks : concrete);
          }
          continue;
        }

        // Convenience Storefront (x: 1..16, z: 9..17)
        if (x >= 1 && x <= 16 && z >= 9 && z <= 17) {
          setVoxel(x, 0, z, whiteTile);
          const onPerim = x === 1 || x === 16 || z === 9 || z === 17;
          if (onPerim) {
            const isDoor = z === 9 && (x === 8 || x === 9);
            const isWin =
              (z === 9 && ((x >= 3 && x <= 6) || (x >= 11 && x <= 14))) ||
              ((x === 1 || x === 16) && z >= 11 && z <= 14);
            if (isDoor) {
              setVoxel(x, 1, z, door, 2);
              setVoxel(x, 2, z, door, 10);
              fillCol(x, 3, 5, z, concrete);
              setVoxel(x, 6, z, bricks);
            } else if (isWin) {
              setVoxel(x, 1, z, bricks);
              setVoxel(x, 2, z, glass);
              setVoxel(x, 3, z, glass);
              setVoxel(x, 4, z, concrete);
              setVoxel(x, 5, z, concrete);
              setVoxel(x, 6, z, bricks);
            } else {
              setVoxel(x, 1, z, bricks);
              fillCol(x, 2, 5, z, concrete);
              setVoxel(x, 6, z, bricks);
            }
          } else {
            const isLight = (x === 5 || x === 12) && (z === 12 || z === 14);
            setVoxel(x, 5, z, isLight ? light : whiteTile);
            setVoxel(x, 6, z, concrete);
            if (z === 16 && (x === 4 || x === 6 || x === 11)) {
              setVoxel(x, 1, z, vend, 2);
              setVoxel(x, 2, z, vend, 10);
            } else if (x >= 13 && x <= 15 && z === 11) {
              setVoxel(x, 1, z, 'oak_planks');
            } else if (x === 2 && z >= 13 && z <= 15) {
              setVoxel(x, 1, z, 'bookshelf');
              setVoxel(x, 2, z, 'bookshelf');
            }
          }
        } else {
          setVoxel(x, 0, z, asphalt);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 15, 16, 17. TECH SITES (server_room, control_panel, power_room)
  // -------------------------------------------------------------------------
  else if (id === 'tech_server_room' || id === 'tech_control_panel' || id === 'tech_power_room') {
    const dimSize = id === 'tech_server_room' ? 20 : 22;
    const maxR = dimSize - 1;
    const mid = Math.floor(dimSize / 2);
    const doorMin = mid - 2;
    const doorMax = mid + 1;
    const ceilH = id === 'tech_server_room' ? 6 : 7;

    const conc = pickBlock('concrete', 'stone');
    const cracked = pickBlock('cracked_concrete', conc);
    const bricks = pickBlock('bricks', conc);
    const powerCeil = pickBlock('power_ceiling', conc);
    const pipeBlk = pickBlock('pipe', bricks);
    const wireBlk = pickBlock('hanging_wires', pipeBlk);
    const hazard = pickBlock('hazard_stripe', conc);
    const rusted = pickBlock('rusted_metal', conc);
    const secWall = pickBlock('security_wall', conc);
    const secFloor = pickBlock('security_floor', conc);
    const waterId = pickBlock('water');
    const lightBlk = pickBlock('flashing_light', powerCeil);
    const redLight = pickBlock('red_flashing_light', lightBlk);

    for (let rx = 0; rx < dimSize; rx++) {
      for (let rz = 0; rz < dimSize; rz++) {
        const inDoorX = rx >= doorMin && rx <= doorMax;
        const inDoorZ = rz >= doorMin && rz <= doorMax;
        const isWall = rx === 0 || rx === maxR || rz === 0 || rz === maxR;
        const isDoor = ((rx === 0 || rx === maxR) && inDoorZ) || ((rz === 0 || rz === maxR) && inDoorX);
        const onAisle = inDoorX || inDoorZ;

        if (id === 'tech_power_room') {
          const calDx = Math.abs(rx - mid);
          const calDz = Math.abs(rz - mid);
          const isJamb =
            isWall &&
            !isDoor &&
            (((rx === 0 || rx === maxR) && (rz === doorMin - 1 || rz === doorMax + 1)) ||
              ((rz === 0 || rz === maxR) && (rx === doorMin - 1 || rx === doorMax + 1)));

          if (isWall && !isDoor) {
            setVoxel(rx, 0, rz, cracked);
            for (let y = 1; y <= ceilH; y++) {
              let wb = bricks;
              if (isJamb && y <= 4) wb = (y & 1) === 1 ? hazard : rusted;
              else if (y === 1) wb = hash2D(rx, rz, 9601) < 0.78 ? hazard : cracked;
              else if (y === 5 || y === 6) wb = (rx + rz) % 2 === 0 ? rusted : bricks;
              setVoxel(rx, y, rz, wb);
            }
            continue;
          }
          if (isDoor) {
            setVoxel(rx, 0, rz, hazard);
            setVoxel(rx, 5, rz, hazard);
            fillCol(rx, 6, ceilH, rz, rusted);
            continue;
          }
          const isPuddle =
            !onAisle &&
            (((rx === 4 || rx === 5) && (rz === 15 || rz === 16)) || ((rx === 16 || rx === 17) && (rz === 4 || rz === 5)));
          if (isPuddle) setVoxel(rx, 0, rz, waterId);
          else if (calDx <= 1 && calDz <= 1) setVoxel(rx, 0, rz, rusted);
          else if (Math.max(calDx, calDz) === 2) setVoxel(rx, 0, rz, hazard);
          else setVoxel(rx, 0, rz, cracked);

          const isRed = (rx === 3 || rx === maxR - 3) && (rz === 3 || rz === maxR - 3);
          const isFix = ((rx === 7 || rx === maxR - 7) && (rz === 7 || rz === maxR - 7)) || (rx === mid && rz === mid - 1);
          setVoxel(rx, ceilH, rz, isRed ? redLight : isFix ? lightBlk : rx === 6 || rx === maxR - 6 ? rusted : powerCeil);

          let hasPipe = false;
          if ((rz === 4 || rz === maxR - 4 || rx === 4 || rx === maxR - 4) && rx >= 1 && rx <= maxR - 1 && rz >= 1 && rz <= maxR - 1) {
            setVoxel(rx, ceilH - 2, rz, pipeBlk, rz === 4 || rz === maxR - 4 ? 1 : 2);
            hasPipe = true;
            if ((rx === 4 && rz === 15) || (rx === 16 && rz === 5)) {
              setVoxel(rx, ceilH - 1, rz, pipeBlk, 0);
              setVoxel(rx, ceilH - 3, rz, pipeBlk, 0);
            }
          }

          let placed = isPuddle;
          const nearCal = calDx <= 2 && calDz <= 2;
          if (rx === mid && rz === mid) {
            setVoxel(rx, 1, rz, 'power_calibrator', 2);
            placed = true;
          } else if ((rx === mid - 1 || rx === mid + 1) && rz === mid) {
            setVoxel(rx, 1, rz, rusted);
            setVoxel(rx, 2, rz, hazard);
            placed = true;
          } else if (rx >= mid - 1 && rx <= mid + 1 && rz === mid + 1) {
            if (rx === mid) {
              setVoxel(rx, 1, rz, rusted);
              setVoxel(rx, 2, rz, 'control_monitor', 2);
            } else {
              setVoxel(rx, 1, rz, hazard);
              setVoxel(rx, 2, rz, rusted);
              setVoxel(rx, 3, rz, rusted);
            }
            for (let py = 3 + (rx === mid ? 0 : 1); py < ceilH; py++) setVoxel(rx, py, rz, pipeBlk, 0);
            placed = true;
          } else if ((rx === 1 || rx === maxR - 1) && (rz === 1 || rz === maxR - 1)) {
            setVoxel(rx, 1, rz, hazard);
            for (let py = 2; py <= ceilH - 2; py++) setVoxel(rx, py, rz, pipeBlk, 0);
            placed = true;
          } else if (!onAisle && !nearCal && !isPuddle) {
            const inBay =
              ((rx === 2 || rx === 3) && rz >= 2 && rz <= 4) ||
              ((rx === maxR - 3 || rx === maxR - 2) && rz >= 2 && rz <= 4) ||
              ((rx === 2 || rx === 3) && rz >= maxR - 4 && rz <= maxR - 2) ||
              ((rx === maxR - 3 || rx === maxR - 2) && rz >= maxR - 4 && rz <= maxR - 2);
            if (inBay) {
              const front = rx === 3 || rx === maxR - 3 || rz === 4 || rz === maxR - 4;
              const riser = (rx === 2 || rx === maxR - 2) && (rz === 3 || rz === maxR - 3);
              setVoxel(rx, 1, rz, front ? hazard : rusted);
              setVoxel(rx, 2, rz, rusted);
              setVoxel(rx, 3, rz, rusted);
              if (riser) for (let py = 4; py <= ceilH - 2; py++) setVoxel(rx, py, rz, pipeBlk, 0);
              placed = true;
            } else if ((rx === 6 && rz === 3) || (rx === maxR - 6 && rz === maxR - 3)) {
              setVoxel(rx, 1, rz, 'workstation', rz < 10 ? 0 : 2);
              placed = true;
            } else if (rx === 6 && rz === maxR - 5) {
              setVoxel(rx, 1, rz, 'desk', 1);
              setVoxel(rx, 2, rz, 'computer', 1);
              placed = true;
            } else if (rx === 7 && rz === maxR - 5) {
              setVoxel(rx, 1, rz, 'chair', 3);
              placed = true;
            } else if (rx === maxR - 5 && (rz === 6 || rz === 7)) {
              for (let h = 0; h < (rz === 6 ? 3 : 2); h++) setVoxel(rx, 1 + h, rz, 'server_rack', 1);
              placed = true;
            }
          }
          if (!isRed && !isFix && !hasPipe && !nearCal && !placed && hash2D(rx, rz, 9501) < 0.35) {
            setVoxel(rx, ceilH - 1, rz, wireBlk);
          }
          continue;
        }

        // tech_server_room & tech_control_panel
        setVoxel(rx, 0, rz, id === 'tech_control_panel' ? secFloor : conc);
        const wMat = id === 'tech_control_panel' ? conc : bricks;
        if (isWall && !isDoor) {
          for (let y = 1; y <= ceilH; y++) setVoxel(rx, y, rz, y === 1 || y === 5 ? bricks : id === 'tech_control_panel' ? secWall : conc);
          continue;
        }
        if (isDoor) {
          fillCol(rx, 5, ceilH, rz, wMat);
          continue;
        }
        const isLight = (rx - 4) % 6 === 0 && (rz - 4) % 6 === 0 && rx > 1 && rx < maxR - 1 && rz > 1 && rz < maxR - 1;
        setVoxel(rx, ceilH, rz, isLight ? lightBlk : powerCeil);
        let hasPipe = false;
        if ((rz === 4 || rz === maxR - 4 || rx === 4 || rx === maxR - 4) && rx >= 1 && rx <= maxR - 1 && rz >= 1 && rz <= maxR - 1) {
          setVoxel(rx, ceilH - 2, rz, pipeBlk, rz === 4 || rz === maxR - 4 ? 1 : 2);
          hasPipe = true;
        }

        let placed = false;
        if (id === 'tech_server_room') {
          const nearC = Math.abs(rx - 10) <= 1 && Math.abs(rz - 9) <= 1;
          if (rx === 10 && rz === 9) {
            setVoxel(rx, 1, rz, 'floppy_console', 2);
            placed = true;
          } else if (rx === 10 && rz === 10) {
            fillCol(rx, 1, 3, rz, 'server_rack', 2);
            placed = true;
          } else if (!onAisle && !nearC && rx >= 2 && rx <= maxR - 2 && rz >= 2 && rz <= maxR - 2) {
            const rackCol = rx === 2 || rx === 5 || rx === 6 || rx === 13 || rx === 14 || rx === 17;
            const gapRoll = hash2D(rx, rz, 9301);
            if (rackCol && rz !== 9 && rz !== 10 && gapRoll < 0.78) {
              const rf = rx < 10 ? 3 : 1;
              for (let h = 0; h < (gapRoll < 0.25 ? 2 : 3); h++) setVoxel(rx, 1 + h, rz, 'server_rack', rf);
              placed = true;
            } else if (rx === 3 && (rz === 3 || rz === 16)) {
              setVoxel(rx, 1, rz, 'desk', 1);
              setVoxel(rx, 2, rz, 'computer', 1);
              placed = true;
            } else if (rx === 4 && (rz === 3 || rz === 16)) {
              setVoxel(rx, 1, rz, 'chair', 3);
              placed = true;
            } else if (rx === 16 && rz === 16) {
              setVoxel(rx, 1, rz, 'desk', 3);
              setVoxel(rx, 2, rz, 'computer', 3);
              placed = true;
            } else if (rx === 15 && rz === 16) {
              setVoxel(rx, 1, rz, 'chair', 1);
              placed = true;
            }
          }
          if (!isLight && !hasPipe && !nearC && !placed && hash2D(rx, rz, 9501) < 0.25) setVoxel(rx, ceilH - 1, rz, wireBlk);
        } else {
          if (rx === mid && rz === mid) {
            setVoxel(rx, 1, rz, 'control_panel', 2);
            placed = true;
          } else if ((rx === mid - 1 || rx === mid + 1) && rz === mid) {
            setVoxel(rx, 1, rz, 'control_monitor', 2);
            placed = true;
          } else if (rx >= mid - 1 && rx <= mid + 1 && rz === mid + 1) {
            setVoxel(rx, 1, rz, 'server_rack', 2);
            setVoxel(rx, 2, rz, 'control_monitor', 2);
            placed = true;
          } else if (!onAisle) {
            const perim = (rx === 2 || rx === maxR - 2 || rz === 2 || rz === maxR - 2) && rx >= 2 && rx <= maxR - 2 && rz >= 2 && rz <= maxR - 2;
            if (perim && hash2D(rx, rz, 9401) < 0.72) {
              const facing = rx === 2 ? 3 : rx === maxR - 2 ? 1 : rz === 2 ? 0 : 2;
              for (let h = 0; h < (hash2D(rx, rz, 9402) < 0.45 ? 3 : 2); h++) setVoxel(rx, 1 + h, rz, 'server_rack', facing);
              placed = true;
            } else if ((rx === 5 || rx === maxR - 5) && (rz === 5 || rz === maxR - 5)) {
              const f = rx < 10 ? 1 : 3;
              setVoxel(rx, 1, rz, 'desk', f);
              setVoxel(rx, 2, rz, 'computer', f);
              placed = true;
            } else if ((rx === 6 || rx === maxR - 6) && (rz === 5 || rz === maxR - 5)) {
              setVoxel(rx, 1, rz, 'chair', rx < 10 ? 3 : 1);
              placed = true;
            }
          }
          if (!isLight && !hasPipe && !placed && hash2D(rx, rz, 9501) < 0.14) setVoxel(rx, ceilH - 1, rz, wireBlk);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 18. RUN GAUNTLET (13x12x238)
  // -------------------------------------------------------------------------
  else if (id === 'run_gauntlet') {
    const seq = Array.isArray(cfg.segmentSequence)
      ? (cfg.segmentSequence as string[])
      : ['default', 'red', 'pool', 'library', 'party', 'power', 'forest', 'suburb', 'hotel', 'arcade', 'office', 'server_room', 'control_panel', 'power_room', 'castle'];
    const segLen = Math.max(1, Number(cfg.segmentLength) || 14);
    const segStartZ = Number.isFinite(cfg.startZ) ? Number(cfg.startZ) : 2;
    const segEndZ = Number.isFinite(cfg.endZ) ? Number(cfg.endZ) : -209;
    const exitDoor = Array.isArray(cfg.exitDoorPos) ? (cfg.exitDoorPos as number[]) : [0, 5, -221];

    const secFloor = pickBlock('security_floor', 'concrete');
    const secWall = pickBlock('security_wall', 'concrete');
    const secCeil = pickBlock('security_ceiling', 'concrete');
    const secTrim = pickBlock('security_trim', 'rusted_metal');
    const rLight = pickBlock('red_flashing_light', 'flashing_light');
    const gLight = pickBlock('green_flashing_light', 'flashing_light');
    const runDoor = pickBlock('run_door', 'wooden_door');
    const carpet = pickBlock('castle_carpet', 'red_floor');
    const whiteTile = pickBlock('white_tile', 'concrete');
    const water = pickBlock('water');

    const minWorldZ = -225;
    const maxWorldZ = 12;
    const totalD = maxWorldZ - minWorldZ + 1; // 238
    size = [13, Math.max(8, rawH), totalD];
    const FLOOR_Y = 4;

    for (let z = 0; z < totalD; z++) {
      const wz = minWorldZ + z;
      for (let x = 0; x < 13; x++) {
        const wx = x - 6;
        const absX = Math.abs(wx);

        // 1. Start landing chamber (wz 2..12)
        if (wz >= segStartZ && wz <= 12) {
          if (absX > 5) continue;
          const onEdge = absX === 5 || wz === 12;
          setVoxel(x, 0, z, onEdge ? secTrim : secFloor);
          if (onEdge) {
            for (let y = 1; y <= 5; y++) {
              setVoxel(x, y, z, y === 5 || (absX === 5 && (wz === segStartZ || wz === 12)) ? secTrim : secWall);
            }
          }
          setVoxel(x, 6, z, absX <= 1 && (wz === 4 || wz === 7 || wz === 10) ? rLight : secCeil);
          continue;
        }

        // 2. End Sanctuary Chamber & Exit Doorway (wz -225..segEndZ)
        if (wz >= minWorldZ && wz <= segEndZ) {
          const onWall = absX === 6 || wz === minWorldZ;
          const isAisle = absX <= 1 && wz >= -222;
          setVoxel(x, 0, z, onWall ? secTrim : isAisle ? carpet : secFloor);
          if (wz <= -219 && wz >= -224 && absX <= 3) {
            setVoxel(x, 1, z, isAisle ? carpet : secTrim);
          }
          if (onWall) {
            for (let y = 1; y <= 6; y++) {
              setVoxel(x, y, z, absX === 6 && wz % 4 === 0 ? secTrim : secWall);
            }
          } else {
            setVoxel(x, 6, z, absX <= 1 && (wz === -212 || wz === -216) ? rLight : secCeil);
            if (wz === exitDoor[2]) {
              const doorY = Math.max(1, (Number(exitDoor[1]) || 5) - FLOOR_Y);
              if (wx === (Number(exitDoor[0]) || 0)) {
                setVoxel(x, doorY, z, runDoor, 0);
                setVoxel(x, doorY + 1, z, runDoor, 8);
              } else if (absX === 1) {
                fillCol(x, 1, 4, z, secTrim);
              } else if (absX === 2) {
                setVoxel(x, 1, z, secTrim);
                setVoxel(x, 2, z, gLight);
              }
              if (absX <= 1) setVoxel(x, 3, z, gLight);
            }
          }
          continue;
        }

        // 3. Corridor segments (wz in segEndZ+1 .. segStartZ-1)
        const segIdx = Math.floor((segStartZ - wz) / segLen);
        const segBiome = seq[segIdx % seq.length] || 'default';
        const segLocalZ = (((segStartZ - wz) % segLen) + segLen) % segLen;
        const segHash = hash2D(segIdx, 419, 8831);
        const segHash2 = hash2D(segIdx, 911, 4723);
        const openLane = (Math.floor(segHash * 3) % 3) - 1;
        const altLane = openLane === 0 ? (segHash2 < 0.5 ? -1 : 1) : -openLane;
        const segPattern = (segIdx + Math.floor(segHash2 * 4)) % 4;
        const rp = RUN_BIOME_PALETTES[segBiome] || RUN_BIOME_PALETTES.default;

        let fBlk = rp.floor;
        let wBlk = rp.wall;
        if (rp.centerFloor) {
          if (rp.centerStripeMod) {
            if (absX <= 1 && segLocalZ % rp.centerStripeMod === 1) fBlk = rp.centerFloor;
          } else if (typeof rp.centerAbsX === 'number' && absX <= rp.centerAbsX) {
            fBlk = rp.centerFloor;
          }
        }
        if (rp.edgeFloor && typeof rp.edgeAbsX === 'number' && absX === rp.edgeAbsX) fBlk = rp.edgeFloor;
        if (rp.altWall && (wz & 4) !== 0) wBlk = rp.altWall;

        if (absX === 5) {
          if (rp.outdoor) {
            if (segLocalZ % 4 === 0 || segLocalZ % 4 === 2) {
              const topY = segLocalZ % 4 === 2 ? 6 : 5;
              fillCol(x, 0, topY, z, rp.trim);
              if (segBiome === 'forest' && topY === 5) setVoxel(x, 6, z, 'pine_leaves');
            } else {
              setVoxel(x, 0, z, rp.trim);
              setVoxel(x, 1, z, segBiome === 'forest' ? 'dirt' : rp.trim);
            }
          } else {
            setVoxel(x, 0, z, fBlk);
            for (let y = 1; y <= 6; y++) {
              setVoxel(x, y, z, segLocalZ % 4 === 0 && y < 6 ? rp.trim : wBlk);
            }
          }
          continue;
        }
        if (absX > 5) continue;

        const laneCenterX = openLane * 2;
        const altCenterX = altLane * 2;
        const isGapRowA = segLocalZ === 6;
        const isGapRowB = segLocalZ === 12;
        let hasFloor = absX <= 4;
        let dyFloor = 0;

        if (isGapRowA) {
          hasFloor = (wx >= laneCenterX - 1 && wx <= laneCenterX) || wx === altCenterX;
        } else if (isGapRowB) {
          hasFloor = (wx >= altCenterX - 1 && wx <= altCenterX) || (absX === 4 && (segIdx & 1) === 1);
        } else if (segLocalZ === 9 || segLocalZ === 10) {
          if (Math.abs(wx - laneCenterX) <= 1) dyFloor = 1;
          else if (absX >= 2 && segLocalZ === 10) hasFloor = false;
        } else if (segLocalZ === 8 || segLocalZ === 11) {
          if (absX >= 3 && Math.abs(wx - laneCenterX) > 2 && hash2D(wx, wz, 7109) < 0.45) hasFloor = false;
        } else if (wz <= -2 && absX >= 2 && hash2D(wx, wz, 7109) < 0.24) {
          hasFloor = false;
        }

        if (hasFloor) {
          if (segBiome === 'pool' && absX >= 2 && !isGapRowA && !isGapRowB && segLocalZ >= 3 && segLocalZ <= 8) {
            setVoxel(x, 0, z, whiteTile);
            setVoxel(x, 1, z, water);
          } else {
            setVoxel(x, dyFloor, z, fBlk);
            if (dyFloor > 0) setVoxel(x, 0, z, fBlk);
          }
        }

        if (!rp.outdoor) {
          const isLit = segLocalZ % 7 === 0 && absX <= 1;
          setVoxel(x, 6, z, isLit ? rp.light || rLight : rp.ceiling);
        }

        if (hasFloor && wz <= -1 && segLocalZ !== 6 && segLocalZ !== 12 && dyFloor === 0) {
          const openStart = laneCenterX - 1;
          const openEnd = laneCenterX + 1;
          if (segLocalZ === 2) {
            if (segPattern === 0) {
              if (wx < openStart || wx > openEnd) {
                for (let y = 1; y <= 4; y++) setVoxel(x, y, z, y === 4 ? rp.trim : rp.propTall);
              } else if ((segIdx & 1) === 1) {
                setVoxel(x, 1, z, rp.propHurdle, rp.propHurdle === 'pipe' ? 1 : 0);
              }
            } else if (segPattern === 1) {
              if (wx === -3 || wx === 0 || wx === 3) {
                for (let y = 1; y <= 4; y++) setVoxel(x, y, z, y === 1 ? rp.trim : rp.propTall);
              } else if (wx === altCenterX) {
                setVoxel(x, 1, z, rp.propHurdle, rp.propHurdle === 'pipe' ? 1 : 0);
              }
            } else if (segPattern === 2) {
              if (absX >= 3) fillCol(x, 1, 4, z, rp.propTall);
              else if (absX <= 1) setVoxel(x, 1, z, rp.propHurdle, rp.propHurdle === 'pipe' ? 1 : 0);
            } else {
              if (Math.sign(wx) === (altLane || 1) || (wx === 0 && segHash2 > 0.45)) {
                setVoxel(x, 1, z, rp.propTall);
                setVoxel(x, 2, z, absX === 2 ? rp.propAccent : rp.propTall, rp.propAccent === 'arcade_machine' ? 8 : 0);
                setVoxel(x, 3, z, rp.trim);
              } else if (wx >= openStart && wx <= openEnd) {
                setVoxel(x, 1, z, rp.propHurdle, rp.propHurdle === 'pipe' ? 1 : 0);
              }
            }
          } else if (segLocalZ === 4) {
            if (wx === altCenterX) {
              for (let y = 1; y <= 3; y++) setVoxel(x, y, z, y === 1 ? rp.propAccent : rp.propTall);
            } else if (wx !== altCenterX + 1 || absX <= 3) {
              if (wx !== (openLane === 0 ? 4 : -openLane * 4)) {
                const m = rp.propHurdle === 'pipe' ? 1 : rp.propHurdle === 'desk' || rp.propHurdle === 'tv' ? 2 : 0;
                setVoxel(x, 1, z, rp.propHurdle, m);
              }
            }
          } else if (segLocalZ === 7) {
            if (Math.abs(wx - altCenterX) <= 1 && wx !== 0 && wx === altCenterX) {
              if (segBiome === 'arcade') {
                setVoxel(x, 1, z, 'arcade_machine', 2);
                setVoxel(x, 2, z, 'arcade_machine', 10);
              } else if (segBiome === 'forest') {
                fillCol(x, 1, 2, z, 'pine_log');
                fillCol(x, 3, 4, z, 'pine_leaves');
              } else if (segBiome === 'party') {
                setVoxel(x, 1, z, 'oak_planks');
                setVoxel(x, 2, z, 'cake');
              } else if (segBiome === 'hotel') {
                setVoxel(x, 1, z, 'desk');
                setVoxel(x, 2, z, 'tv', 6);
              } else {
                setVoxel(x, 1, z, rp.propAccent);
                setVoxel(x, 2, z, rp.propTall);
              }
            }
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 19. ARCADE COMPLEX (52x8x52)
  // -------------------------------------------------------------------------
  else if (id === 'arcade_complex') {
    const floorBlk = pickBlock('arcade_floor', 'concrete');
    const wallBlk = pickBlock('arcade_wall', 'concrete');
    const ceilBlk = pickBlock('arcade_ceiling', 'concrete');
    const trimBlk = pickBlock('arcade_trim', wallBlk);
    const lightBlk = pickBlock('flashing_light', ceilBlk);
    const wires = pickBlock('hanging_wires', 'pipe');
    const ox = 25;
    const oz = 18;
    const ceilH = 6;

    const rooms = [
      { x0: -8, x1: 8, z0: -7, z1: 7 },
      { x0: -19, x1: -10, z0: -5, z1: 5 },
      { x0: -6, x1: 7, z0: 9, z1: 18 },
      { x0: 10, x1: 18, z0: -4, z1: 4 },
    ];
    const portals = [
      { x0: -9, x1: -9, z0: -2, z1: 2 },
      { x0: -2, x1: 2, z0: 8, z1: 8 },
      { x0: 9, x1: 9, z0: -1, z1: 2 },
    ];
    const inFloor = (x: number, z: number) =>
      rooms.some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) ||
      portals.some((p) => x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1);

    for (let x = -20; x <= 19; x++) {
      for (let z = -8; z <= 19; z++) {
        const floor = inFloor(x, z);
        let adj = false;
        if (!floor) {
          for (let dx = -1; dx <= 1 && !adj; dx++) {
            for (let dz = -1; dz <= 1; dz++) {
              if (inFloor(x + dx, z + dz)) {
                adj = true;
                break;
              }
            }
          }
        }
        if (adj) {
          for (let y = 0; y <= ceilH; y++) {
            setVoxel(ox + x, y, oz + z, y === ceilH - 1 ? trimBlk : wallBlk);
          }
        } else if (floor) {
          setVoxel(ox + x, 0, oz + z, floorBlk);
          const isLight = x % 6 === 0 && z % 6 === 0;
          setVoxel(ox + x, ceilH, oz + z, isLight ? lightBlk : ceilBlk);
          if (!isLight && hash2D(x, z, 9671) < 0.09) {
            setVoxel(ox + x, ceilH - 1, oz + z, wires);
          }
        }
      }
    }

    const addCab = (x: number, z: number, facing: number, variant: number) => {
      const m = (facing & 3) | ((variant & 3) << 4);
      setVoxel(ox + x, 1, oz + z, 'arcade_machine', m);
      setVoxel(ox + x, 2, oz + z, 'arcade_machine', m | 8);
    };
    const addVend = (x: number, z: number, facing: number) => {
      setVoxel(ox + x, 1, oz + z, 'vending_machine', facing & 3);
      setVoxel(ox + x, 2, oz + z, 'vending_machine', (facing & 3) | 8);
    };

    for (const dx of [-3, 3]) {
      addCab(dx, -1, 2, Math.abs(dx));
      addCab(dx, 0, 0, Math.abs(dx) + 1);
    }
    for (let x = -6; x <= 6; x += 2) {
      if (Math.abs(x) <= 2) continue;
      addCab(x, -7, 0, Math.abs(x));
      addCab(x, 7, 2, Math.abs(x) + 2);
    }
    addVend(-19, -3, 3);
    addVend(-19, -1, 3);
    addCab(-19, 3, 3, 2);
    addCab(-16, -5, 0, 1);
    addCab(-14, -5, 0, 3);
    setVoxel(ox - 15, 1, oz + 5, 'desk', 2);
    setVoxel(ox - 13, 1, oz + 5, 'chair', 1);
    setVoxel(ox - 17, 1, oz + 4, 'chest', 0);
    for (let x = -4; x <= 5; x += 2) {
      if (Math.abs(x) <= 2) continue;
      addCab(x, 18, 2, Math.abs(x));
    }
    addCab(-3, 13, 3, 0);
    addCab(-2, 13, 1, 2);
    addCab(3, 13, 3, 1);
    addCab(4, 13, 1, 3);
    addCab(18, -3, 1, 0);
    addCab(18, -1, 1, 1);
    addCab(18, 1, 1, 2);
    addVend(18, 3, 1);
  }

  // -------------------------------------------------------------------------
  // 20. GENERIC PROCEDURAL FALLBACK FOR NEW/CUSTOM PROCEDURAL STRUCTURES
  // -------------------------------------------------------------------------
  else {
    const W = size[0];
    const H = size[1];
    const D = size[2];
    const pal = struct.palette || {};
    const palEntries = Object.entries(pal);
    const getPalBlock = (keys: string[]): string | null => {
      for (const k of keys) {
        const entry = pal[k];
        const bid = entry?.id || entry?.block;
        if (bid && bid !== 'air') return bid;
      }
      return null;
    };
    const floorBlk = getPalBlock(['F', 'O', 'P', 'G', 'B']) || palEntries[0]?.[1]?.id || palEntries[0]?.[1]?.block || 'concrete';
    const wallBlk = getPalBlock(['W', 'B', 'M']) || floorBlk;
    const trimBlk = getPalBlock(['T', 'P', 'H', 'R']) || wallBlk;
    const ceilBlk = getPalBlock(['C', 'R', 'G']) || wallBlk;
    const lightBlk = getPalBlock(['L', 'S']);

    const cx = Math.floor(W / 2);
    const cz = Math.floor(D / 2);
    for (let x = 0; x < W; x++) {
      for (let z = 0; z < D; z++) {
        const onEdge = x === 0 || z === 0 || x === W - 1 || z === D - 1;
        const onDoor = (x >= cx - 1 && x <= cx + 1 && (z === 0 || z === D - 1)) || (z >= cz - 1 && z <= cz + 1 && (x === 0 || x === W - 1));
        setVoxel(x, 0, z, floorBlk);
        if (onEdge && !onDoor && H >= 3) {
          const isCorner = (x === 0 || x === W - 1) && (z === 0 || z === D - 1);
          fillCol(x, 1, H - 1, z, isCorner ? trimBlk : wallBlk);
        } else if (H >= 5) {
          const isLight = lightBlk && x === cx && z === cz;
          setVoxel(x, H - 1, z, isLight ? lightBlk : ceilBlk);
        }
      }
    }

    // Stamp any referenced structures from proceduralConfig
    if (Array.isArray(cfg.stamps)) {
      for (const st of cfg.stamps as Array<Record<string, unknown>>) {
        stampStruct(
          String(st.structure || ''),
          cx + (Number(st.dx) || 0),
          1 + (Number(st.dy) || 0),
          cz + (Number(st.dz) || 0),
          Number(st.rot) || 0
        );
      }
    }
    let propOffsetX = 2;
    for (const [k, val] of Object.entries(cfg)) {
      if (k.endsWith('Structure') && typeof val === 'string' && structById.has(val)) {
        stampStruct(val, Math.min(W - 2, propOffsetX), 1, Math.min(D - 2, 2), 0);
        propOffsetX += 3;
      }
    }

    // Scatter any remaining palette props cleanly along the center line if no sub-structures stamped
    const usedIds = new Set([floorBlk, wallBlk, trimBlk, ceilBlk, lightBlk].filter(Boolean));
    const props = palEntries
      .map(([, e]) => ({ id: e.id || e.block || '', meta: Number(e.meta ?? e.facing ?? 0) }))
      .filter((p) => p.id && p.id !== 'air' && !usedIds.has(p.id));
    props.forEach((p, idx) => {
      const px = Math.max(1, Math.min(W - 2, cx - Math.floor(props.length / 2) + idx));
      setVoxel(px, 1, cz, p.id, p.meta);
    });
  }

  return {
    voxels: Array.from(voxelMap.values()),
    size,
  };
}
