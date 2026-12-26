import type {
  BiomeArchetype,
  BiomeArchitectureRule,
  BiomeDecoratorRule,
  BiomeDef,
  GameBlockDef,
  StructureDef,
} from './types';

export interface PlacedSimVoxel {
  x: number;
  y: number;
  z: number;
  blockId: string;
  meta: number;
  forceEmissive?: boolean;
}

export interface BiomeSectionSpec {
  id: string;
  label: string;
  category: 'overview' | 'room' | 'variation' | 'feature';
  sizeLabel: string;
  description: string;
  variationKey?: string;
  archId?: string;
}

export interface BiomeLayoutResult {
  voxels: PlacedSimVoxel[];
  stampedNames: string[];
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  previewHeight: number;
}

export function hash2D(x: number, z: number, seed: number): number {
  let h = (x * 374761393 + z * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

export function getDefaultArchitecturesForBiome(biome: BiomeDef): BiomeArchitectureRule[] {
  const baseCell = Math.max(8, Math.min(28, Math.round(biome.corridorScale || 8)));
  const ceilH = Math.max(4, Math.min(18, Math.round(biome.ceilingHeight || 7)));
  const id = biome.id;
  if (id === 'pool') {
    return [
      {
        id: 'pool_basin_main',
        label: 'Grand Basin Hall',
        archetype: 'pool_basin',
        enabled: true,
        weight: 0.5,
        cellSize: 24,
        ceilingHeight: ceilH,
        waterDepth: biome.waterLevel ?? 2,
        pillarDensity: biome.pillarDensity ?? 0.4,
        hasBridge: true,
      },
      {
        id: 'pool_hypostyle',
        label: 'Hypostyle Flood',
        archetype: 'hypostyle_flood',
        enabled: true,
        weight: 0.3,
        cellSize: 24,
        ceilingHeight: ceilH,
        waterDepth: biome.waterLevel ?? 2,
        pillarDensity: 0.65,
      },
      {
        id: 'pool_mezzanine',
        label: 'Mezzanine Plunge',
        archetype: 'mezzanine_loft',
        enabled: true,
        weight: 0.2,
        cellSize: 22,
        ceilingHeight: ceilH + 2,
        waterDepth: biome.waterLevel ?? 2,
        hasMezzanine: true,
      },
    ];
  }
  if (id === 'library') {
    return [
      {
        id: 'lib_lofts',
        label: 'Archive Mezzanine',
        archetype: 'mezzanine_loft',
        enabled: true,
        weight: 0.6,
        cellSize: 24,
        ceilingHeight: Math.max(ceilH, 9),
        hasMezzanine: true,
        structurePool: ['tall_bookcase', 'study_table'],
      },
      {
        id: 'lib_colonnade',
        label: 'Reading Colonnade',
        archetype: 'colonnade',
        enabled: true,
        weight: 0.4,
        cellSize: 20,
        ceilingHeight: ceilH,
        pillarDensity: 0.55,
        structurePool: ['bookshelf_row', 'librarian_counter'],
      },
    ];
  }
  if (id === 'party') {
    return [
      {
        id: 'party_banquet',
        label: 'Banquet Hall',
        archetype: 'banquet_hall',
        enabled: true,
        weight: 0.6,
        cellSize: 24,
        ceilingHeight: ceilH,
        structurePool: ['party_table', 'party_snack_table'],
      },
      {
        id: 'party_maze',
        label: 'Booth Corridors',
        archetype: 'corridor_maze',
        enabled: true,
        weight: 0.4,
        cellSize: 12,
        corridorWidth: 5,
        ceilingHeight: ceilH,
        wallDensity: 0.32,
      },
    ];
  }
  if (id === 'forest') {
    return [
      {
        id: 'forest_glade',
        label: 'Woodland Clearing',
        archetype: 'woodland_clearing',
        enabled: true,
        weight: 0.75,
        cellSize: 24,
        ceilingHeight: ceilH,
        structurePool: ['camp_tent_small'],
      },
      {
        id: 'forest_camp',
        label: 'Outpost Keep',
        archetype: 'banquet_hall',
        enabled: true,
        weight: 0.25,
        cellSize: 22,
        ceilingHeight: 6,
        structurePool: ['camp_tent_large', 'camp_cart'],
      },
    ];
  }
  if (id === 'suburb') {
    return [
      {
        id: 'suburb_lot_main',
        label: 'Suburban Street Lot',
        archetype: 'suburb_lot',
        enabled: true,
        weight: 1.0,
        cellSize: 24,
        ceilingHeight: ceilH,
      },
    ];
  }
  if (id === 'dream') {
    return [
      {
        id: 'dream_citadel',
        label: 'Citadel Keep',
        archetype: 'citadel_keep',
        enabled: true,
        weight: 0.65,
        cellSize: 24,
        ceilingHeight: Math.max(ceilH, 9),
        hasBridge: true,
      },
      {
        id: 'dream_chasm',
        label: 'Astral Void Chasm',
        archetype: 'void_chasm',
        enabled: true,
        weight: 0.35,
        cellSize: 20,
        voidChance: 0.55,
        hasBridge: true,
      },
    ];
  }
  return [
    {
      id: 'corridor_maze',
      label: 'Corridor Maze',
      archetype: 'corridor_maze',
      enabled: true,
      weight: 0.55,
      cellSize: baseCell,
      corridorWidth: biome.corridorWidth ?? 4,
      ceilingHeight: ceilH,
      wallDensity: biome.wallDensity ?? 0.36,
    },
    {
      id: 'open_hall',
      label: 'Open Chamber',
      archetype: 'open_hall',
      enabled: true,
      weight: 0.25,
      cellSize: Math.max(16, baseCell),
      ceilingHeight: ceilH,
      pillarDensity: biome.pillarDensity ?? 0.35,
      waterDepth: biome.waterLevel ?? 0,
    },
    {
      id: 'colonnade',
      label: 'Pillared Colonnade',
      archetype: 'colonnade',
      enabled: true,
      weight: 0.2,
      cellSize: Math.max(16, baseCell),
      ceilingHeight: ceilH + 1,
      pillarDensity: Math.max(0.3, biome.pillarDensity ?? 0.45),
    },
  ];
}

export function getBiomeSections(biomeOrId: string | BiomeDef): BiomeSectionSpec[] {
  const biomeObj = typeof biomeOrId === 'string' ? null : biomeOrId;
  const biomeId = typeof biomeOrId === 'string' ? biomeOrId : biomeOrId.id;

  if (biomeObj && Array.isArray(biomeObj.architectures) && biomeObj.architectures.length > 0) {
    const out: BiomeSectionSpec[] = [
      {
        id: 'overview',
        label: 'Sector Overview',
        category: 'overview',
        sizeLabel: '32×32',
        description: `Composite preview stitching active Architecture Rules (${biomeObj.architectures.filter((a) => a.enabled).length} active) & Decorators.`,
      },
    ];
    for (const arch of biomeObj.architectures) {
      out.push({
        id: `arch:${arch.id}`,
        archId: arch.id,
        label: arch.label || arch.archetype,
        category: 'variation',
        sizeLabel: `${arch.cellSize || 20}×${arch.cellSize || 20}`,
        description: `${arch.archetype.replace('_', ' ')} rule · weight ${Math.round((arch.weight || 0) * 100)}%${arch.enabled ? '' : ' (disabled)'}`,
      });
    }
    return out;
  }

  switch (biomeId) {
    case 'default':
      return [
        {
          id: 'overview',
          label: 'Sector Overview',
          category: 'overview',
          sizeLabel: '32×32',
          description: 'Stitched 8×8 macro corridor maze alongside a 20×20 merged Backrooms hall.',
        },
        {
          id: 'spawn_room',
          label: 'Spawn Room',
          category: 'room',
          sizeLabel: '32×32',
          description: 'Exact 32×32 Level 0 arrival room with 4 corner 2×2 pillars and 5-wide cardinal exits.',
        },
        {
          id: 'corridor_maze',
          label: '8×8 Macro Maze',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'corridor_maze',
          description: 'Standard 8×8 macro cell corridor grid with drop bulkheads, light shafts, and small rooms.',
        },
        {
          id: 'merged_0',
          label: 'Open Atrium (0)',
          category: 'variation',
          sizeLabel: '20×20',
          variationKey: 'merged_0',
          description: '20×20 open merged chamber with optional computer desk, bookshelf row, or study table.',
        },
        {
          id: 'merged_1',
          label: 'Colonnade (1)',
          category: 'variation',
          sizeLabel: '20×20',
          variationKey: 'merged_1',
          description: '20×20 chamber punctuated by repeating 2×2 yellow_wall structural columns.',
        },
        {
          id: 'merged_2',
          label: 'Partitioned (2)',
          category: 'variation',
          sizeLabel: '20×20',
          variationKey: 'merged_2',
          description: '20×20 subdivided partition room with broken drywall wings.',
        },
        {
          id: 'merged_3',
          label: 'Pitfalls Grid (3)',
          category: 'variation',
          sizeLabel: '20×20',
          variationKey: 'merged_3',
          description: '20×20 abyssal pitfall room with 4×4 sub-grid void drops and narrow walkways.',
        },
        {
          id: 'merged_4',
          label: 'Void Chasm (4)',
          category: 'variation',
          sizeLabel: '20×20',
          variationKey: 'merged_4',
          description: '20×20 jagged void fissure bisected by a narrow 3-wide bridge.',
        },
        {
          id: 'merged_5',
          label: 'Vaulted Atrium (5)',
          category: 'variation',
          sizeLabel: '20×20',
          variationKey: 'merged_5',
          description: 'High vaulted chamber with hanging ceiling columns and stepped oak_slab dais.',
        },
      ];
    case 'red':
      return [
        {
          id: 'overview',
          label: 'Sector Overview',
          category: 'overview',
          sizeLabel: '32×32',
          description: 'Stitched 16×16 arterial Sector ! hallways and colonnaded Grand Halls.',
        },
        {
          id: 'arterial',
          label: 'Arterial Cross',
          category: 'variation',
          sizeLabel: '16×16',
          variationKey: 'arterial',
          description: 'Wide 6-block high-speed chase intersection with central 2×2 divider pillar.',
        },
        {
          id: 'grand_hall',
          label: 'Colonnaded Grand Hall',
          category: 'variation',
          sizeLabel: '16×16',
          variationKey: 'grand_hall',
          description: '12×12 open red hall framed by corner 2×2 pillars and red flashing fixtures.',
        },
      ];
    case 'pool':
      return [
        {
          id: 'overview',
          label: 'Sector Overview',
          category: 'overview',
          sizeLabel: '32×32',
          description: '32×32 Poolrooms chamber with wet/dry portal connectors and customizable water depth.',
        },
        {
          id: 'style_0',
          label: 'Grand Basin Hall (0)',
          category: 'variation',
          sizeLabel: '32×32',
          variationKey: 'style_0',
          description: 'Sunken blue_tile pool, corner terrace stairs, 3×3 pillars, arched bridge & slide.',
        },
        {
          id: 'style_1',
          label: 'Dual-Slide Atrium (1)',
          category: 'variation',
          sizeLabel: '32×32',
          variationKey: 'style_1',
          description: 'Deep plunge pool fed by an elevated +X mezzanine deck and cascading water slide.',
        },
        {
          id: 'style_2',
          label: 'Hypostyle Flood (2)',
          category: 'variation',
          sizeLabel: '32×32',
          variationKey: 'style_2',
          description: 'Vast flooded hall filled with 2×2 architectural pillars, central island & catwalk.',
        },
        {
          id: 'style_3',
          label: '4 Pool Chambers (3)',
          category: 'variation',
          sizeLabel: '32×32',
          variationKey: 'style_3',
          description: 'Four quadrant tiled rooms divided by white_tile partitions and sub-tunnels.',
        },
        {
          id: 'style_4',
          label: 'Mezzanine Plunge (4)',
          category: 'variation',
          sizeLabel: '32×32',
          variationKey: 'style_4',
          description: 'L-shaped elevated promenade deck with staircase and +Z plunge water slide.',
        },
        {
          id: 'tunnels',
          label: 'Canal & Portals',
          category: 'feature',
          sizeLabel: '28×16',
          description: 'Side-by-side comparison of narrow wet canal tunnels and wide dry portals.',
        },
      ];
    case 'library':
      return [
        {
          id: 'overview',
          label: 'Sector Overview',
          category: 'overview',
          sizeLabel: '24×24',
          description: 'The End archive chamber with yellow carpet/walls/ceiling, wooden pillars, bookshelves & terminals.',
        },
        {
          id: 'style_0',
          label: 'Dual Grand Lofts (0)',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'style_0',
          description: 'West & East elevated yellow_floor lofts with climbable ladders, tall bookcases & counter.',
        },
        {
          id: 'style_1',
          label: 'Corner Galleries (1)',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'style_1',
          description: 'SW & NE upper reading galleries, twin study tables, and central librarian desk.',
        },
        {
          id: 'style_2',
          label: 'Mezzanine Ring (2)',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'style_2',
          description: 'Full 2-story perimeter balcony ring, oak_slab staircase, East ladder & soaring ceiling.',
        },
        {
          id: 'style_3',
          label: 'NW/SE Reading Lofts (3)',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'style_3',
          description: 'Opposite NW & SE upper lofts with N/S-facing ladders and dense bookshelf aisles.',
        },
      ];
    case 'party':
      return [
        {
          id: 'overview',
          label: 'Sector Overview',
          category: 'overview',
          sizeLabel: '24×24',
          description: 'Level Fun :) confetti room with stamped banquet cake tables and bright ceiling lights.',
        },
        {
          id: 'style_0',
          label: 'Grand Banquet (0)',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'style_0',
          description: 'Open party hall with 4 corner columns, long banquet party_table & snack station.',
        },
        {
          id: 'style_1',
          label: 'Corridor & Booths (1)',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'style_1',
          description: '6-wide intersecting corridors connecting private corner snack booths.',
        },
        {
          id: 'style_2',
          label: 'Divided Lounge (2)',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'style_2',
          description: 'Central party_wall divider with dual archways separating banquet & snack bays.',
        },
      ];
    case 'power':
      return [
        {
          id: 'overview',
          label: 'Sector Overview',
          category: 'overview',
          sizeLabel: '24×24',
          description: 'Power Station 24×24 cell with overhead & vertical pipe runs, consoles & workstations.',
        },
        {
          id: 'style_0',
          label: 'E-W Pipe Tunnel (0)',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'style_0',
          description: 'Open E-W industrial pipe tunnel, T-joint pipe risers, workstation & power console.',
        },
        {
          id: 'style_1',
          label: 'Security Airlock (1)',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'style_1',
          description: 'SE security vault sealed by 2-tall locked_door and wall-mounted power_box wire puzzle.',
        },
        {
          id: 'style_2',
          label: 'N-S Pipe Junction (2)',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'style_2',
          description: 'Enlarged North-South brick pipe corridor with workstation & side console bay.',
        },
      ];
    case 'forest':
      return [
        {
          id: 'woodland',
          label: 'Pine Woodland',
          category: 'overview',
          sizeLabel: '32×32',
          description: 'Open woodland terrain with sinuous forest_path trail, tall conical pines, ferns & berry bushes.',
        },
        {
          id: 'outpost',
          label: 'Survivor Outpost',
          category: 'room',
          sizeLabel: '26×26',
          variationKey: 'outpost',
          description: 'Flattened glade with central campfire, oak_slab benches, workstation, tents & supply cart.',
        },
      ];
    case 'suburb':
      return [
        {
          id: 'house_pink',
          label: 'Furnished House',
          category: 'variation',
          sizeLabel: '32×32',
          variationKey: 'house_pink',
          description: 'Exact 32×32 suburban lot: asphalt road, streetlamp, mailbox, pitched roof & furnished interior.',
        },
        {
          id: 'house_blue',
          label: 'Blue House Variant',
          category: 'variation',
          sizeLabel: '32×32',
          variationKey: 'house_blue',
          description: 'Mirrored blue_concrete house variant with yard trees, bushes & unfurnished liminal interior.',
        },
        {
          id: 'gas_station',
          label: 'Gas Station & Mart',
          category: 'variation',
          sizeLabel: '32×32',
          variationKey: 'gas_station',
          description: 'Exact 32×32 gas station with fuel pump canopy, parking lot & convenience store vending bank.',
        },
        {
          id: 'lawn',
          label: 'Corner Park Lawn',
          category: 'variation',
          sizeLabel: '32×32',
          variationKey: 'lawn',
          description: 'Edge lot bordering another biome featuring manicured grass, trees, bushes & tall grass.',
        },
      ];
    case 'server_room':
      return [
        {
          id: 'exact_room',
          label: 'Encrypted Server Room',
          category: 'room',
          sizeLabel: '20×20',
          description: 'Exact 20×20 server facility: Floppy Console, stacked server_racks, desks, pipes & ceiling wires.',
        },
      ];
    case 'control_panel':
      return [
        {
          id: 'exact_room',
          label: 'Control Panel Hub',
          category: 'room',
          sizeLabel: '22×22',
          description: 'Exact 22×22 4-Bay Controller hub with control_monitors, perimeter racks & operator desks.',
        },
      ];
    case 'power_room':
      return [
        {
          id: 'exact_room',
          label: 'Power Room Substation',
          category: 'room',
          sizeLabel: '22×22',
          description: 'Exact 22×22 dilapidated substation with Power Calibrator, hazard bays, coolant puddles & strobes.',
        },
      ];
    case 'dream':
      return [
        {
          id: 'castle_keep',
          label: 'Dream Citadel Keep',
          category: 'room',
          sizeLabel: '43×49',
          description: 'Exact 43×43 astral keep: south carpet bridge, 4 turrets, sword_pedestal dais, royal bed & banquet.',
        },
        {
          id: 'spawn_sanctuary',
          label: 'Spawn Sanctuary',
          category: 'room',
          sizeLabel: '19×25',
          variationKey: 'spawn_sanctuary',
          description: 'Exact 19×25 arrival plaza with north stone causeway, shelter roof, supply chest & candelabras.',
        },
        {
          id: 'amalgam_void',
          label: 'Amalgam Void Ruins',
          category: 'variation',
          sizeLabel: '28×28',
          variationKey: 'amalgam_void',
          description: 'Corrupted patchwork of main-world biome fragments suspended over jagged dream void chasms.',
        },
      ];
    case 'hotel':
      return [
        {
          id: 'lobby',
          label: 'Grand Lobby',
          category: 'room',
          sizeLabel: '23×23',
          description: 'Exact 23×23 Substructure Hotel Lobby with front desk, concierge lounge, chandeliers & paintings.',
        },
        {
          id: 'suites',
          label: 'Corridor & Suites',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'suites',
          description: 'Exact 24×24 hotel cell with carpet runner, wall sconces & 4 furnished guest suites.',
        },
        {
          id: 'elevator',
          label: 'Exit Elevator',
          category: 'feature',
          sizeLabel: '11×15',
          description: 'Exact 5×5 return elevator shaft with elevator_door, call button & hotel corridor approach.',
        },
      ];
    case 'arcade':
      return [
        {
          id: 'arcade_complex',
          label: 'Neon Arcade Complex',
          category: 'room',
          sizeLabel: '40×34',
          description: 'Exact multi-room Neon Arcade: Main Hall, Prize Vending Lounge, VIP Pit & Side Cabinet Bay.',
        },
      ];
    case 'office':
      return [
        {
          id: 'full_floor',
          label: 'Full 56×50 Office',
          category: 'overview',
          sizeLabel: '56×50',
          description: 'Complete 56×50 Corporate Office floor with spine hallways and all 4 furnished wings.',
        },
        {
          id: 'wing_bullpen',
          label: 'NE Cubicle Bullpen',
          category: 'room',
          sizeLabel: '28×25',
          description: 'Close-up of the 9-pod NE cubicle bullpen, glass rails, filing cabinets & water coolers.',
        },
        {
          id: 'wing_reception',
          label: 'NW Reception & Conf',
          category: 'room',
          sizeLabel: '27×25',
          description: 'NW Reception Atrium, Glass Conference Room, and Director Corner Office.',
        },
        {
          id: 'wing_break',
          label: 'SW Breakroom & Server',
          category: 'room',
          sizeLabel: '27×24',
          description: 'Checkered Breakroom with vending & cake, Restroom stalls, Archive & Server Closet.',
        },
        {
          id: 'wing_exec',
          label: 'SE Executive Suites',
          category: 'room',
          sizeLabel: '27×24',
          description: 'Executive hallway, 4 private glass-front offices, safes, chests & wood accent rug.',
        },
      ];
    default:
      return [
        {
          id: 'overview',
          label: 'Sector Overview',
          category: 'overview',
          sizeLabel: '32×32',
          description: 'Live 32×32 procedural sector combining corridors, chambers, pillars & stamped structures.',
        },
        {
          id: 'corridors',
          label: 'Corridor Grid',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'corridors',
          description: 'Pure corridor cell preview driven by Corridor Scale, Corridor Width & Wall Density.',
        },
        {
          id: 'hall_room',
          label: 'Chamber & Basin',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'hall_room',
          description: 'Large merged chamber driven by Pillar Density, Water Level & Void Chance.',
        },
        {
          id: 'prop_cluster',
          label: 'Props & Structures',
          category: 'variation',
          sizeLabel: '24×24',
          variationKey: 'prop_cluster',
          description: 'Open gallery showcasing biome lighting, trim, props, and matching stamped structures.',
        },
      ];
  }
}

// Fallback compact blueprints for built-in structures if user runs standalone without game folder loaded
const FALLBACK_STRUCTURES: Record<string, StructureDef> = {
  tall_bookcase: {
    id: 'tall_bookcase',
    size: [3, 5, 2],
    palette: {
      B: { id: 'bookshelf', meta: 0 },
      P: { id: 'wooden_pillar', meta: 0 },
      L: { id: 'ladder', meta: 2 },
    },
    blocks: [
      ...[0, 1, 2].flatMap((x) =>
        [0, 1, 2, 3, 4].map((y) => ({ pos: [x, y, 0] as [number, number, number], key: x === 0 || x === 2 ? (y === 4 ? 'P' : 'B') : 'B' }))
      ),
      ...[0, 1, 2, 3].map((y) => ({ pos: [1, y, 1] as [number, number, number], key: 'L' })),
    ],
  },
  bookshelf_row: {
    id: 'bookshelf_row',
    size: [5, 4, 1],
    palette: { B: { id: 'bookshelf', meta: 0 }, P: { id: 'wooden_pillar', meta: 0 } },
    blocks: [
      ...[0, 1, 2, 3, 4].flatMap((x) =>
        [0, 1, 2, 3].map((y) => ({ pos: [x, y, 0] as [number, number, number], key: (x === 0 || x === 4) && y === 3 ? 'P' : 'B' }))
      ),
    ],
  },
  computer_desk: {
    id: 'computer_desk',
    size: [3, 2, 2],
    palette: {
      D: { id: 'desk', meta: 2 },
      C: { id: 'computer', meta: 2 },
      H: { id: 'chair', meta: 0 },
    },
    blocks: [
      { pos: [0, 0, 0], key: 'D' },
      { pos: [1, 0, 0], key: 'D' },
      { pos: [2, 0, 0], key: 'D' },
      { pos: [1, 1, 0], key: 'C' },
      { pos: [1, 0, 1], key: 'H' },
    ],
  },
  study_table: {
    id: 'study_table',
    size: [5, 2, 3],
    palette: {
      D: { id: 'desk', meta: 2 },
      S: { id: 'desk', meta: 0 },
      C: { id: 'candelabra', meta: 0 },
      H: { id: 'chair', meta: 0 },
      N: { id: 'chair', meta: 2 },
    },
    blocks: [
      { pos: [1, 0, 1], key: 'D' },
      { pos: [2, 0, 1], key: 'S' },
      { pos: [3, 0, 1], key: 'D' },
      { pos: [2, 1, 1], key: 'C' },
      { pos: [1, 0, 0], key: 'N' },
      { pos: [3, 0, 0], key: 'N' },
      { pos: [1, 0, 2], key: 'H' },
      { pos: [3, 0, 2], key: 'H' },
    ],
  },
  librarian_counter: {
    id: 'librarian_counter',
    size: [5, 2, 3],
    palette: {
      P: { id: 'wooden_pillar', meta: 0 },
      O: { id: 'oak_planks', meta: 0 },
      C: { id: 'computer', meta: 2 },
      H: { id: 'chair', meta: 0 },
    },
    blocks: [
      { pos: [0, 0, 0], key: 'P' },
      { pos: [1, 0, 0], key: 'O' },
      { pos: [2, 0, 0], key: 'O' },
      { pos: [3, 0, 0], key: 'O' },
      { pos: [4, 0, 0], key: 'P' },
      { pos: [0, 0, 1], key: 'O' },
      { pos: [4, 0, 1], key: 'O' },
      { pos: [2, 1, 0], key: 'C' },
      { pos: [2, 0, 2], key: 'H' },
    ],
  },
  party_table: {
    id: 'party_table',
    size: [5, 2, 3],
    palette: {
      O: { id: 'oak_planks', meta: 0 },
      K: { id: 'cake', meta: 0 },
      H: { id: 'chair', meta: 0 },
      N: { id: 'chair', meta: 2 },
    },
    blocks: [
      ...[0, 1, 2, 3, 4].map((x) => ({ pos: [x, 0, 1] as [number, number, number], key: 'O' })),
      { pos: [2, 1, 1], key: 'K' },
      { pos: [1, 0, 0], key: 'N' },
      { pos: [3, 0, 0], key: 'N' },
      { pos: [1, 0, 2], key: 'H' },
      { pos: [3, 0, 2], key: 'H' },
    ],
  },
  party_snack_table: {
    id: 'party_snack_table',
    size: [3, 2, 2],
    palette: {
      O: { id: 'oak_planks', meta: 0 },
      K: { id: 'cake', meta: 0 },
      H: { id: 'chair', meta: 0 },
    },
    blocks: [
      { pos: [0, 0, 0], key: 'O' },
      { pos: [1, 0, 0], key: 'O' },
      { pos: [2, 0, 0], key: 'O' },
      { pos: [1, 1, 0], key: 'K' },
      { pos: [0, 0, 1], key: 'H' },
      { pos: [2, 0, 1], key: 'H' },
    ],
  },
  power_workstation: {
    id: 'power_workstation',
    size: [4, 3, 3],
    palette: {
      W: { id: 'workstation', meta: 0 },
      B: { id: 'bricks', meta: 0 },
      P: { id: 'pipe', meta: 0 },
      C: { id: 'chest', meta: 0 },
    },
    blocks: [
      { pos: [0, 0, 0], key: 'B' },
      { pos: [0, 1, 0], key: 'P' },
      { pos: [0, 2, 0], key: 'P' },
      { pos: [1, 0, 0], key: 'W' },
      { pos: [2, 0, 0], key: 'C' },
      { pos: [3, 0, 0], key: 'B' },
    ],
  },
  power_console: {
    id: 'power_console',
    size: [4, 3, 2],
    palette: {
      D: { id: 'desk', meta: 2 },
      M: { id: 'control_monitor', meta: 2 },
      C: { id: 'chair', meta: 0 },
      P: { id: 'pipe', meta: 0 },
    },
    blocks: [
      { pos: [0, 0, 0], key: 'P' },
      { pos: [0, 1, 0], key: 'P' },
      { pos: [1, 0, 0], key: 'D' },
      { pos: [2, 0, 0], key: 'D' },
      { pos: [1, 1, 0], key: 'M' },
      { pos: [2, 1, 0], key: 'M' },
      { pos: [1, 0, 1], key: 'C' },
    ],
  },
  camp_tent_small: {
    id: 'camp_tent_small',
    size: [4, 3, 4],
    palette: {
      L: { id: 'oak_planks', meta: 0 },
      S: { id: 'oak_slab', meta: 0 },
      B: { id: 'bed', meta: 2 },
      H: { id: 'bed', meta: 10 },
    },
    blocks: [
      ...[0, 1, 2, 3].flatMap((z) => [
        { pos: [0, 0, z] as [number, number, number], key: 'L' },
        { pos: [3, 0, z] as [number, number, number], key: 'L' },
        { pos: [0, 1, z] as [number, number, number], key: 'S' },
        { pos: [3, 1, z] as [number, number, number], key: 'S' },
        { pos: [1, 2, z] as [number, number, number], key: 'L' },
        { pos: [2, 2, z] as [number, number, number], key: 'L' },
      ]),
      { pos: [1, 0, 1], key: 'B' },
      { pos: [1, 0, 0], key: 'H' },
    ],
  },
  camp_tent_large: {
    id: 'camp_tent_large',
    size: [6, 4, 6],
    palette: {
      L: { id: 'oak_planks', meta: 0 },
      S: { id: 'oak_slab', meta: 0 },
      C: { id: 'chest', meta: 0 },
      B: { id: 'bed', meta: 2 },
      H: { id: 'bed', meta: 10 },
    },
    blocks: [
      ...[0, 1, 2, 3, 4, 5].flatMap((z) => [
        { pos: [0, 0, z] as [number, number, number], key: 'L' },
        { pos: [5, 0, z] as [number, number, number], key: 'L' },
        { pos: [0, 1, z] as [number, number, number], key: 'L' },
        { pos: [5, 1, z] as [number, number, number], key: 'L' },
        { pos: [1, 2, z] as [number, number, number], key: 'L' },
        { pos: [4, 2, z] as [number, number, number], key: 'L' },
        { pos: [2, 3, z] as [number, number, number], key: 'S' },
        { pos: [3, 3, z] as [number, number, number], key: 'S' },
      ]),
      { pos: [1, 0, 1], key: 'B' },
      { pos: [1, 0, 0], key: 'H' },
      { pos: [4, 0, 1], key: 'C' },
    ],
  },
  camp_cart: {
    id: 'camp_cart',
    size: [4, 2, 3],
    palette: {
      O: { id: 'oak_planks', meta: 0 },
      C: { id: 'chest', meta: 0 },
      P: { id: 'pine_log', meta: 1 },
    },
    blocks: [
      { pos: [0, 0, 0], key: 'P' },
      { pos: [3, 0, 0], key: 'P' },
      { pos: [0, 0, 2], key: 'P' },
      { pos: [3, 0, 2], key: 'P' },
      { pos: [1, 0, 1], key: 'O' },
      { pos: [2, 0, 1], key: 'O' },
      { pos: [1, 1, 1], key: 'C' },
      { pos: [2, 1, 1], key: 'C' },
    ],
  },
};

export function generateBiomeSectionVoxels(
  biome: BiomeDef,
  sectionId: string,
  seed: number,
  showCeiling: boolean,
  stampStructures: boolean,
  allStructures: StructureDef[],
  blocksById: Map<string, GameBlockDef>
): BiomeLayoutResult {
  const gridMap = new Map<string, PlacedSimVoxel>();
  const stampedNames: string[] = [];
  const hasCatalogBlocks = blocksById.size > 0;

  const setVoxel = (x: number, y: number, z: number, blockId: string, meta = 0, forceEmissive = false) => {
    if (!blockId || blockId === 'air' || y < 0) return;
    if (hasCatalogBlocks && !blocksById.has(blockId)) return;
    gridMap.set(`${x},${y},${z}`, { x, y, z, blockId, meta, forceEmissive });
  };
  const delVoxel = (x: number, y: number, z: number) => {
    gridMap.delete(`${x},${y},${z}`);
  };
  const fillCol = (x: number, y0: number, y1: number, z: number, blockId: string, meta = 0) => {
    for (let y = y0; y <= y1; y++) setVoxel(x, y, z, blockId, meta);
  };

  const getStruct = (id: string): StructureDef | null => {
    return allStructures.find((s) => s.id === id) || FALLBACK_STRUCTURES[id] || null;
  };

  const stampStruct = (
    struct: StructureDef | null,
    ax: number,
    ay: number,
    az: number,
    rot = 0,
    minClipX = -999,
    maxClipX = 999,
    minClipZ = -999,
    maxClipZ = 999
  ) => {
    if (!struct?.blocks || !struct.palette) return;
    if (!stampedNames.includes(struct.id)) stampedNames.push(struct.id);
    const r = ((rot % 4) + 4) % 4;
    const [W = 1, , D = 1] = struct.size || [1, 1, 1];
    for (const entry of struct.blocks) {
      const [bx, by, bz] = entry.pos;
      let rx = bx;
      let rz = bz;
      if (r === 1) {
        rx = D - 1 - bz;
        rz = bx;
      } else if (r === 2) {
        rx = W - 1 - bx;
        rz = D - 1 - bz;
      } else if (r === 3) {
        rx = bz;
        rz = W - 1 - bx;
      }
      const wx = ax + rx;
      const wy = ay + by;
      const wz = az + rz;
      if (wx < minClipX || wx > maxClipX || wz < minClipZ || wz > maxClipZ) continue;
      const pal = struct.palette[entry.key];
      const bidEntry = pal?.id || pal?.block || 'air';
      if (bidEntry === 'air') {
        delVoxel(wx, wy, wz);
        continue;
      }
      const bDef = blocksById.get(bidEntry);
      let blockMeta = 0;
      if (bDef?.shape === 'pipe') {
        const m = Number(pal?.facing ?? pal?.meta ?? 0) & 3;
        blockMeta = (r & 1) === 1 && (m === 1 || m === 2) ? (m === 1 ? 2 : 1) : m;
      } else if (bDef?.directional) {
        const base = Number(pal?.facing ?? pal?.meta ?? 0) & 255;
        blockMeta = (base & ~3) | ((base + r) & 3);
      } else if (pal?.meta !== undefined) {
        blockMeta = Number(pal.meta) & 255;
      } else if (pal?.facing !== undefined) {
        blockMeta = Number(pal.facing) & 255;
      }
      setVoxel(wx, wy, wz, bidEntry, blockMeta);
    }
  };

  // Resolved palette blocks respecting user's edits
  const bid = biome.id;
  const ceilH = Math.max(4, Math.min(20, Math.round(biome.ceilingHeight || 7)));
  const floorBlk = biome.floorBlock || 'yellow_floor';
  const wallBlk = biome.wallBlock || 'yellow_wall';
  const ceilBlk = biome.ceilingBlock || 'yellow_ceiling';
  const lightBlk = biome.lightBlock || 'flashing_light';
  const pillarBlk = biome.pillarBlock || wallBlk;
  const trimBlk = biome.trimBlock || pillarBlk;
  const fluidBlk = biome.fluidBlock || 'water';
  const wallDensity = Math.max(0.05, Math.min(0.95, biome.wallDensity ?? 0.36));
  const pillarDensity = Math.max(0, Math.min(1, biome.pillarDensity ?? 0.35));
  const voidChance = Math.max(0, Math.min(1, biome.voidChance ?? 0.2));
  const propDensity = Math.max(0, Math.min(1, biome.propDensity ?? 0.65));
  const waterLevel = Math.max(0, Math.min(6, Math.round(biome.waterLevel ?? 2)));
  const lightSpacing = Math.max(3, Math.min(16, Math.round(biome.lightSpacing || 6)));
  const corridorScale = Math.max(6, Math.min(36, Math.round(biome.corridorScale || 8)));
  const corridorW = Math.max(2, Math.min(10, Math.round(biome.corridorWidth || 4)));

  const renderArchitectureRule = (
    rule: BiomeArchitectureRule,
    ox0: number,
    oz0: number,
    W: number,
    D: number
  ) => {
    const rFloor = rule.floorBlock || floorBlk;
    const rWall = rule.wallBlock || wallBlk;
    const rCeil = rule.ceilingBlock || ceilBlk;
    const rLight = rule.lightBlock || lightBlk;
    const rPillar = rule.pillarBlock || pillarBlk;
    const rTrim = rule.trimBlock || trimBlk || rFloor;
    const rFluid = blocksById.has(rule.fluidBlock || fluidBlk) ? (rule.fluidBlock || fluidBlk) : 'water';
    const rH = Math.max(4, Math.min(18, Math.round(rule.ceilingHeight ?? ceilH)));
    const rCell = Math.max(4, Math.min(28, Math.round(rule.cellSize || corridorScale)));
    const rCorrW = Math.max(2, Math.min(rCell - 2, Math.round(rule.corridorWidth ?? corridorW)));
    const rWallDen = Math.max(0.02, Math.min(0.95, rule.wallDensity ?? wallDensity));
    const rPilDen = Math.max(0, Math.min(1, rule.pillarDensity ?? pillarDensity));
    const rWater = Math.max(0, Math.min(4, Math.round(rule.waterDepth ?? waterLevel)));
    const rVoid = Math.max(0, Math.min(1, rule.voidChance ?? voidChance));
    const subDepth = Math.max(0, Math.min(4, Math.round(biome.layerProfile?.subfloorDepth ?? 0)));
    const subBlk = biome.layerProfile?.subfloorBlock || 'stone';
    const floorOffsetY = subDepth;
    const arch: BiomeArchetype = rule.archetype;

    for (let x = 0; x < W; x++) {
      for (let z = 0; z < D; z++) {
        const wx = ox0 + x;
        const wz = oz0 + z;
        const onRim = x === 0 || z === 0 || x === W - 1 || z === D - 1;
        const door =
          (x >= Math.floor(W / 2) - 2 && x <= Math.floor(W / 2) + 1) ||
          (z >= Math.floor(D / 2) - 2 && z <= Math.floor(D / 2) + 1);
        const cx = x - W / 2 + 0.5;
        const cz = z - D / 2 + 0.5;
        const distC = Math.hypot(cx, cz);

        let isWall = false;
        let isPillar = false;
        let isVoid = false;
        let isWater = false;
        let hasMezz = false;
        let bridgeTile = false;
        let customSurface: string | null = null;

        if (arch === 'corridor_maze') {
          const gx = Math.floor(x / rCell);
          const gz = Math.floor(z / rCell);
          const lx = x % rCell;
          const lz = z % rCell;
          const cMin = Math.max(1, Math.floor((rCell - rCorrW) / 2));
          const cMax = Math.min(rCell - 2, cMin + rCorrW - 1);
          const inCorr = (lx >= cMin && lx <= cMax) || (lz >= cMin && lz <= cMax);
          isWall = !inCorr && hash2D(gx + ox0, gz + oz0, seed + 101) < rWallDen * 1.45;
        } else if (arch === 'open_hall') {
          isWall = onRim && !door;
          isPillar = !onRim && x % 7 === 4 && z % 7 === 4 && hash2D(x, z, seed + 202) < rPilDen + 0.25;
        } else if (arch === 'colonnade') {
          isWall = onRim && !door;
          isPillar = !onRim && (x % 5 === 2 || x % 5 === 3) && (z % 5 === 2 || z % 5 === 3);
        } else if (arch === 'partitioned') {
          isWall =
            (onRim && !door) ||
            ((x === Math.floor(W / 2) || z === Math.floor(D / 2)) &&
              !(Math.abs(x - W / 2) <= 2 && Math.abs(z - D / 2) <= 2) &&
              hash2D(Math.floor(x / 3), Math.floor(z / 3), seed + 303) > 0.35);
        } else if (arch === 'pitfall_grid') {
          isWall = onRim && !door;
          const onWalk = x <= 2 || x >= W - 3 || z <= 2 || z >= D - 3 || x % 5 === 2 || z % 5 === 2;
          isVoid = !onWalk && hash2D(Math.floor(x / 5), Math.floor(z / 5), seed + 404) < Math.max(0.35, rVoid);
        } else if (arch === 'void_chasm') {
          isWall = onRim && !door;
          const bridge = rule.hasBridge !== false && Math.abs(z - Math.floor(D / 2)) <= 1;
          bridgeTile = bridge && !onRim;
          isVoid = !onRim && !bridge && Math.abs(x - Math.floor(W / 2)) < Math.max(3, Math.floor(W * 0.28));
        } else if (arch === 'vaulted_atrium') {
          isWall = onRim && !door;
          isPillar = !onRim && (x === 4 || x === W - 5) && (z === 4 || z === D - 5);
          if (!onRim && distC < 3.4) customSurface = rTrim;
        } else if (arch === 'pool_basin' || arch === 'hypostyle_flood') {
          isWall = onRim && !door;
          const step = arch === 'hypostyle_flood' ? 5 : 7;
          isPillar = !onRim && (x % step === 3 && z % step === 3) && hash2D(x, z, seed + 505) < rPilDen + 0.35;
          const inPool = arch === 'hypostyle_flood' ? !onRim && !isPillar && distC > 2.2 : !onRim && !isPillar && x >= 3 && x <= W - 4 && z >= 3 && z <= D - 4;
          bridgeTile = Boolean(rule.hasBridge) && Math.abs(z - Math.floor(D / 2)) <= 1 && !onRim;
          isWater = inPool && !bridgeTile;
        } else if (arch === 'mezzanine_loft') {
          isWall = onRim && !door;
          isPillar = !onRim && (x === 4 || x === W - 5) && (z === 4 || z === D - 5);
          hasMezz = !onRim && (x <= 5 || x >= W - 6);
        } else if (arch === 'banquet_hall') {
          isWall = onRim && !door;
          isPillar = !onRim && (x === 3 || x === W - 4) && (z === 3 || z === D - 4);
        } else if (arch === 'substation_bay') {
          isWall = onRim && !door;
          isPillar = !onRim && x % 6 === 3 && z % 6 === 3;
          isWater = !onRim && !isPillar && rWater > 0 && distC < 2.8;
        } else if (arch === 'woodland_clearing') {
          const trail = Math.abs(x - (W / 2 + Math.sin(z * 0.25) * 3)) < 1.8;
          customSurface = trail ? rTrim : rFloor;
          if (!trail && distC > 4 && hash2D(x, z, seed + 606) < 0.045) {
            for (let ty = 1; ty <= 4; ty++) setVoxel(wx, floorOffsetY + ty, wz, 'pine_log');
            setVoxel(wx, floorOffsetY + 5, wz, 'pine_leaves');
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              setVoxel(wx + dx, floorOffsetY + 4, wz + dz, 'pine_leaves');
            }
          }
        } else if (arch === 'suburb_lot') {
          const road = z <= 4;
          const house = x >= 6 && x <= W - 7 && z >= 8 && z <= D - 5;
          const onHouseWall = house && (x === 6 || x === W - 7 || z === 8 || z === D - 5);
          const houseDoor = x === Math.floor(W / 2) && z === 8;
          customSurface = road ? 'asphalt' : house ? rTrim : rFloor;
          isWall = onHouseWall && !houseDoor;
        } else if (arch === 'citadel_keep') {
          const outer = onRim && !door;
          const tower = (x <= 3 || x >= W - 4) && (z <= 3 || z >= D - 4);
          isWall = outer || tower;
          bridgeTile = !isWall && Math.abs(x - Math.floor(W / 2)) <= 1;
          if (bridgeTile) customSurface = rTrim;
        }

        if (isVoid) continue;
        for (let sy = 0; sy < subDepth; sy++) {
          setVoxel(wx, sy, wz, subBlk);
        }

        if (isWater) {
          setVoxel(wx, floorOffsetY, wz, rTrim);
          const depth = Math.max(1, rWater);
          for (let wy = 1; wy <= depth; wy++) {
            setVoxel(wx, floorOffsetY + wy, wz, rFluid);
          }
        } else {
          setVoxel(wx, floorOffsetY, wz, bridgeTile ? rTrim : customSurface || rFloor);
        }

        if (isWall) {
          const wallTop = biome.outdoor && arch === 'woodland_clearing' ? 3 : rH - 1;
          fillCol(wx, floorOffsetY + 1, floorOffsetY + wallTop, wz, rWall);
        } else if (isPillar) {
          fillCol(wx, floorOffsetY + 1, floorOffsetY + rH - 1, wz, rPillar);
        }

        if (hasMezz && !isWall && !isPillar) {
          const mezzY = floorOffsetY + Math.max(3, Math.floor(rH / 2));
          setVoxel(wx, mezzY, wz, rTrim);
        }

        if (showCeiling && !biome.outdoor) {
          const isL = !isWall && !isPillar && x % lightSpacing === 2 && z % lightSpacing === 2;
          setVoxel(wx, floorOffsetY + rH, wz, isL ? rLight : rCeil, 0, isL);
        }
      }
    }

    // Rule structure pool stamp inside center
    const poolIds = (rule.structurePool || []).filter(Boolean);
    if (stampStructures && poolIds.length > 0) {
      const pickedId = poolIds[Math.abs(seed + ox0) % poolIds.length];
      const st = getStruct(pickedId);
      if (st) {
        const [sW = 1, , sD = 1] = st.size || [1, 1, 1];
        stampStruct(
          st,
          ox0 + Math.floor((W - sW) / 2),
          floorOffsetY + 1,
          oz0 + Math.floor((D - sD) / 2),
          0,
          ox0 + 1,
          ox0 + W - 2,
          oz0 + 1,
          oz0 + D - 2
        );
      }
    }
  };

  const applyDecorators = (minX: number, maxX: number, minZ: number, maxZ: number, floorY: number, roomTopY: number) => {
    const decs: BiomeDecoratorRule[] = biome.decorators || [];
    for (let di = 0; di < decs.length; di++) {
      const dec = decs[di];
      if (!dec.targetId) continue;
      const step = Math.max(3, Math.min(20, Math.round(dec.spacing || 7)));
      for (let x = minX + 2; x <= maxX - 2; x += step) {
        for (let z = minZ + 2; z <= maxZ - 2; z += step) {
          if (hash2D(x + di * 31, z - di * 17, seed + 909) > dec.chance) continue;
          const rot =
            dec.facingMode === 'east' ? 1 : dec.facingMode === 'south' ? 2 : dec.facingMode === 'west' ? 3 : dec.facingMode === 'north' ? 0 : Math.floor(hash2D(x, z, seed + di) * 4) & 3;
          if (dec.kind === 'structure') {
            if (!stampStructures) continue;
            const st = getStruct(dec.targetId);
            if (st) stampStruct(st, x, floorY + 1, z, rot, minX + 1, maxX - 1, minZ + 1, maxZ - 1);
          } else if (dec.kind === 'tree') {
            for (let ty = 1; ty <= 4; ty++) setVoxel(x, floorY + ty, z, dec.targetId || 'pine_log');
            setVoxel(x, floorY + 5, z, 'pine_leaves');
          } else if (dec.kind === 'puddle') {
            setVoxel(x, floorY, z, dec.targetId || fluidBlk);
          } else {
            const py = dec.placement === 'ceiling' ? roomTopY - 1 : floorY + 1;
            setVoxel(x, py, z, dec.targetId, rot);
          }
        }
      }
    }
  };

  // Advanced Architecture Rules path: executes whenever user switches biome to Advanced Architecture Rules
  const hasArchRules = Array.isArray(biome.architectures) && biome.architectures.length > 0;
  if (hasArchRules && (sectionId.startsWith('arch:') || sectionId === 'overview')) {
    const archs = biome.architectures!;
    const subDepth = Math.max(0, Math.min(4, Math.round(biome.layerProfile?.subfloorDepth ?? 0)));
    if (sectionId.startsWith('arch:')) {
      const targetId = sectionId.slice(5);
      const found = archs.find((a) => a.id === targetId) || archs[0];
      const W = Math.max(12, Math.min(28, Math.round(found.cellSize || 20)));
      renderArchitectureRule(found, 0, 0, W, W);
      applyDecorators(0, W - 1, 0, W - 1, subDepth, subDepth + (found.ceilingHeight || ceilH));
    } else {
      const enabledArch = archs.filter((a) => a.enabled);
      const list = enabledArch.length > 0 ? enabledArch : archs;
      const first = list[0];
      const second = list[1];
      if (second) {
        renderArchitectureRule(first, 0, 0, 16, 24);
        renderArchitectureRule(second, 16, 0, 16, 24);
        applyDecorators(0, 31, 0, 23, subDepth, subDepth + ceilH);
      } else {
        renderArchitectureRule(first, 0, 0, 24, 24);
        applyDecorators(0, 23, 0, 23, subDepth, subDepth + (first.ceilingHeight || ceilH));
      }
    }
  } else
  // =========================================================================
  // 1. DEFAULT LEVEL 0 (overview, spawn_room, corridor_maze, merged_0..5)
  // =========================================================================
  if (bid === 'default') {
    const slabBlk = trimBlk && trimBlk !== wallBlk ? trimBlk : 'oak_slab';
    if (sectionId === 'spawn_room') {
      // Exact 32x32 Spawn Room (-16..15 mapped from -8..23)
      const h = Math.max(6, ceilH);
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
            fillCol(x, 1, h, z, pillarBlk);
          } else if (showCeiling) {
            const lx = x % 8;
            const lz = z % 8;
            const isLight = lx === 4 && lz === 4;
            setVoxel(x, h + 1, z, isLight ? lightBlk : ceilBlk, 0, isLight);
          }
        }
      }
    } else if (sectionId.startsWith('merged_')) {
      const style = Number(sectionId.split('_')[1] || '0');
      const W = 20;
      const roomH = style === 5 ? Math.max(ceilH, 9) : style >= 3 ? Math.max(ceilH, 8) : ceilH;
      for (let x = 0; x < W; x++) {
        for (let z = 0; z < W; z++) {
          let isWall = false;
          let isVoid = false;
          let hasSlab = false;
          let hangFromY = 0;

          if (style === 1) {
            isWall = (x % 6 === 3 || x % 6 === 4) && (z % 6 === 3 || z % 6 === 4);
          } else if (style === 2) {
            const midWall = (x === 9 || z === 9) && !(x >= 7 && x <= 11 && z >= 7 && z <= 11);
            isWall = midWall && hash2D(Math.floor(x / 3), Math.floor(z / 3), seed + 303) > 0.35;
          } else if (style === 3) {
            const onOuterRim = x <= 1 || x >= 18 || z <= 1 || z >= 18;
            if (!onOuterRim) {
              const px = Math.floor((x - 2) / 4);
              const pz = Math.floor((z - 2) / 4);
              const sx = (x - 2) % 4;
              const sz = (z - 2) % 4;
              const pitRoll = hash2D(px, pz, seed + 411);
              if (pitRoll < 0.72) {
                isVoid = pitRoll < 0.3 ? sx >= 1 && sx <= 3 && sz >= 1 && sz <= 3 : sx >= 1 && sx <= 2 && sz >= 1 && sz <= 2;
              }
            }
          } else if (style === 4) {
            const onBridge = z >= 8 && z <= 10;
            const inBounds = z >= 2 && z <= 17;
            const jitter = hash2D(x, z, seed + 517);
            const halfSpan = jitter < 0.3 ? 3 : jitter < 0.8 ? 2 : 1;
            if (inBounds && !onBridge && Math.abs(x - 9.5) <= halfSpan) isVoid = true;
          } else if (style === 5) {
            const isHangCol = (x % 6 === 3 || x % 6 === 4) && (z % 6 === 3 || z % 6 === 4);
            if (isHangCol) {
              hangFromY = 3 + Math.floor(hash2D(x, z, seed + 613) * 2);
            } else if (x >= 6 && x <= 13 && z >= 6 && z <= 13 && (x === 6 || x === 13 || z === 6 || z === 13)) {
              hasSlab = true;
            }
          }

          if (!isVoid) setVoxel(x, 0, z, floorBlk);
          if (isWall) {
            fillCol(x, 1, roomH, z, style === 1 ? pillarBlk : wallBlk);
          } else if (hangFromY > 0) {
            fillCol(x, hangFromY, roomH, z, wallBlk);
          } else if (hasSlab && !isVoid) {
            setVoxel(x, 1, z, slabBlk);
          }
          if (showCeiling && !isWall) {
            const isLight = x % 6 === 1 && z % 6 === 1;
            setVoxel(x, roomH + 1, z, isLight ? lightBlk : ceilBlk, 0, isLight);
          }
        }
      }
      if (stampStructures && style <= 1) {
        if (style === 0) {
          stampStruct(getStruct('bookshelf_row'), 4, 1, 3, 0, 0, 19, 0, 19);
          stampStruct(getStruct('study_table'), 8, 1, 8, 0, 0, 19, 0, 19);
          stampStruct(getStruct('computer_desk'), 11, 1, 13, 2, 0, 19, 0, 19);
        } else {
          stampStruct(getStruct('computer_desk'), 10, 1, 10, 0, 0, 19, 0, 19);
        }
      }
    } else if (sectionId === 'corridor_maze') {
      const CELL = 8;
      for (let x = 0; x < 24; x++) {
        for (let z = 0; z < 24; z++) {
          const gx = Math.floor(x / CELL);
          const gz = Math.floor(z / CELL);
          const lx = x % CELL;
          const lz = z % CELL;
          const openE = hash2D(gx, gz, seed + 21) < 0.64;
          const openN = hash2D(gx, gz, seed + 31) < 0.64;
          const openW = hash2D(gx - 1, gz, seed + 21) < 0.64;
          const openS = hash2D(gx, gz - 1, seed + 31) < 0.64;
          const isRoomCell = hash2D(gx, gz, seed + 11) < 0.34;
          const cMin = 2;
          const cMax = 5;
          let isOpen = lx >= cMin && lx <= cMax && lz >= cMin && lz <= cMax;
          if (openE && lx >= cMin && lz >= cMin && lz <= cMax) isOpen = true;
          if (openW && lx <= cMax && lz >= cMin && lz <= cMax) isOpen = true;
          if (openN && lz >= cMin && lx >= cMin && lx <= cMax) isOpen = true;
          if (openS && lz <= cMax && lx >= cMin && lx <= cMax) isOpen = true;
          if (isRoomCell && lx >= 1 && lx <= 6 && lz >= 1 && lz <= 6) isOpen = true;

          const weirdRoll = hash2D(gx, gz, seed + 99);
          const localCeil = weirdRoll > 0.85 ? ceilH + 2 : weirdRoll < 0.12 ? Math.max(4, ceilH - 3) : ceilH;
          setVoxel(x, 0, z, floorBlk);
          if (!isOpen) {
            fillCol(x, 1, localCeil, z, wallBlk);
          } else if (showCeiling) {
            const isLight = lx === 4 && lz === 4;
            setVoxel(x, localCeil + 1, z, isLight ? lightBlk : ceilBlk, 0, isLight);
          }
        }
      }
    } else {
      // Overview 32x32: stitched 8x8 corridor maze + merged 20x20 atrium with void corner
      const CELL = Math.max(6, Math.min(12, corridorScale));
      for (let x = 0; x < 32; x++) {
        for (let z = 0; z < 32; z++) {
          const inMerged = x >= 12 && x <= 30 && z >= 12 && z <= 30;
          if (inMerged) {
            const mx = x - 12;
            const mz = z - 12;
            const inBridge = mz >= 8 && mz <= 10;
            const isChasm = !inBridge && mx >= 10 && mx <= 15 && mz >= 4 && mz <= 14;
            const isPillar = (mx === 4 || mx === 5) && (mz === 4 || mz === 5 || mz === 13 || mz === 14);
            if (!isChasm) setVoxel(x, 0, z, floorBlk);
            if (isPillar) fillCol(x, 1, ceilH, z, pillarBlk);
            if (mx === 11 && mz >= 6 && mz <= 7 && !isChasm) setVoxel(x, 1, z, slabBlk);
            if (showCeiling && !isPillar) {
              const isLight = mx % lightSpacing === 2 && mz % lightSpacing === 2;
              setVoxel(x, ceilH + 1, z, isLight ? lightBlk : ceilBlk, 0, isLight);
            }
          } else {
            const gx = Math.floor(x / CELL);
            const gz = Math.floor(z / CELL);
            const lx = x % CELL;
            const lz = z % CELL;
            const cMin = Math.max(1, Math.floor((CELL - corridorW) / 2));
            const cMax = Math.min(CELL - 2, cMin + corridorW - 1);
            const openE = hash2D(gx, gz, seed + 21) < 1 - wallDensity * 0.8;
            const openN = hash2D(gx, gz, seed + 31) < 1 - wallDensity * 0.8;
            const openW = hash2D(gx - 1, gz, seed + 21) < 1 - wallDensity * 0.8;
            const openS = hash2D(gx, gz - 1, seed + 31) < 1 - wallDensity * 0.8;
            let isOpen = lx >= cMin && lx <= cMax && lz >= cMin && lz <= cMax;
            if (openE && lx >= cMin && lz >= cMin && lz <= cMax) isOpen = true;
            if (openW && lx <= cMax && lz >= cMin && lz <= cMax) isOpen = true;
            if (openN && lz >= cMin && lx >= cMin && lx <= cMax) isOpen = true;
            if (openS && lz <= cMax && lx >= cMin && lx <= cMax) isOpen = true;
            if (x === 0 || z === 0) isOpen = false;
            setVoxel(x, 0, z, floorBlk);
            if (!isOpen) fillCol(x, 1, ceilH, z, wallBlk);
            else if (showCeiling) {
              const isLight = lx === Math.floor(CELL / 2) && lz === Math.floor(CELL / 2);
              setVoxel(x, ceilH + 1, z, isLight ? lightBlk : ceilBlk, 0, isLight);
            }
          }
        }
      }
      if (stampStructures) {
        stampStruct(getStruct('computer_desk'), 15, 1, 20, 1, 0, 31, 0, 31);
      }
    }
  }

  // =========================================================================
  // 2. RED CORRIDORS ("red")
  // =========================================================================
  else if (bid === 'red') {
    const h = Math.max(5, ceilH);
    const renderCell = (cx0: number, cz0: number, isGrandHall: boolean) => {
      for (let rx = 0; rx < 16; rx++) {
        for (let rz = 0; rz < 16; rz++) {
          const x = cx0 + rx;
          const z = cz0 + rz;
          setVoxel(x, 0, z, floorBlk);
          let isWall = false;
          if (isGrandHall) {
            const onOuter = (rx <= 1 || rx >= 14) && !(rz >= 5 && rz <= 10) || (rz <= 1 || rz >= 14) && !(rx >= 5 && rx <= 10);
            const onPillar = (rx === 4 || rx === 5 || rx === 10 || rx === 11) && (rz === 4 || rz === 5 || rz === 10 || rz === 11);
            isWall = onOuter || onPillar;
          } else {
            const inH = rx >= 5 && rx <= 10;
            const inV = rz >= 5 && rz <= 10;
            const centerPillar = (rx === 7 || rx === 8) && (rz === 7 || rz === 8);
            isWall = (!inH && !inV) || centerPillar;
          }
          if (isWall) {
            fillCol(x, 1, h, z, wallBlk);
          } else if (showCeiling) {
            const isLight = (rx === 7 || rx === 8) && rz % 4 === 0 || (rz === 7 || rz === 8) && rx % 4 === 0;
            setVoxel(x, h + 1, z, isLight ? lightBlk : ceilBlk, 0, isLight);
          }
        }
      }
    };
    if (sectionId === 'overview') {
      renderCell(0, 0, false);
      renderCell(16, 0, true);
      renderCell(0, 16, true);
      renderCell(16, 16, false);
    } else if (sectionId === 'grand_hall') {
      renderCell(0, 0, true);
    } else {
      renderCell(0, 0, false);
    }
  }

  // =========================================================================
  // 3. POOLROOMS ("pool") — exact 32x32 styles 0..4 + canal tunnels
  // =========================================================================
  else if (bid === 'pool') {
    const whiteTile = floorBlk;
    const blueTile = trimBlk || 'blue_tile';
    const pillar = pillarBlk || 'pillar';
    const waterId = blocksById.has(fluidBlk) ? fluidBlk : 'water';
    const roomCeilY = Math.max(8, ceilH + 2);

    if (sectionId === 'tunnels') {
      // 28x16 side-by-side comparison: West half = Narrow Wet Canal, East half = Dry Portal
      for (let x = 0; x < 28; x++) {
        for (let z = 0; z < 16; z++) {
          const isWet = x < 14;
          const across = z;
          if (isWet) {
            const sideWall = across <= 5 || across >= 10;
            if (sideWall) {
              fillCol(x, 0, 8, z, wallBlk);
            } else {
              setVoxel(x, 0, z, blueTile);
              for (let wy = 1; wy <= Math.max(1, waterLevel); wy++) setVoxel(x, wy, z, waterId);
              if (showCeiling) {
                const tLight = (x % 6 === 2) && across === 7;
                setVoxel(x, 8, z, tLight ? lightBlk : ceilBlk, 0, tLight);
              }
            }
          } else {
            const sideWall = across <= 4 || across >= 11;
            if (sideWall) {
              fillCol(x, 0, 10, z, wallBlk);
            } else {
              fillCol(x, 0, 2, z, whiteTile);
              if (showCeiling) {
                const tLight = (x % 6 === 2) && (across === 7 || across === 8);
                setVoxel(x, 10, z, tLight ? lightBlk : ceilBlk, 0, tLight);
              }
            }
          }
        }
      }
    } else {
      const style = sectionId.startsWith('style_') ? Number(sectionId.split('_')[1] || '0') : 0;
      const openW = true;
      const openE = true;
      const openN = true;
      const openS = true;

      for (let rxX = 0; rxX < 32; rxX++) {
        for (let rxZ = 0; rxZ < 32; rxZ++) {
          const isOuterE = rxX >= 30;
          const isOuterW = rxX <= 1;
          const isOuterN = rxZ >= 30;
          const isOuterS = rxZ <= 1;
          const onBorder = isOuterE || isOuterW || isOuterN || isOuterS;
          const isTunnelX = ((isOuterE && openE) || (isOuterW && openW)) && rxZ >= 13 && rxZ <= 18;
          const isTunnelZ = ((isOuterN && openN) || (isOuterS && openS)) && rxX >= 13 && rxX <= 18;

          if (onBorder) {
            if (isTunnelX || isTunnelZ) {
              const across = isTunnelX ? rxZ : rxX;
              const isWetTunnel = isTunnelZ;
              if (isWetTunnel && (across === 13 || across === 18)) {
                fillCol(rxX, 0, roomCeilY, rxZ, wallBlk);
              } else if (isWetTunnel) {
                setVoxel(rxX, 0, rxZ, 'stone');
                setVoxel(rxX, 1, rxZ, blueTile);
                setVoxel(rxX, 2, rxZ, waterId);
                if (showCeiling) setVoxel(rxX, 7, rxZ, across === 15 ? lightBlk : ceilBlk, 0, across === 15);
              } else {
                fillCol(rxX, 0, 2, rxZ, whiteTile);
                if (showCeiling) setVoxel(rxX, 10, rxZ, across === 15 ? lightBlk : ceilBlk, 0, across === 15);
              }
            } else if (rxZ >= 2 && rxX >= 2) {
              // Cutaway West & South outer perimeter wall slightly so camera sees inside clearly; keep N & E walls tall
              fillCol(rxX, 0, rxX >= 30 || rxZ >= 30 ? roomCeilY : 2, rxZ, wallBlk);
            } else {
              fillCol(rxX, 0, 2, rxZ, wallBlk);
            }
            continue;
          }

          const inVestibule =
            (rxX <= 4 && rxZ >= 13 && rxZ <= 18) ||
            (rxX >= 27 && rxZ >= 13 && rxZ <= 18) ||
            (rxZ <= 4 && rxX >= 13 && rxX <= 18) ||
            (rxZ >= 27 && rxX >= 13 && rxX <= 18);

          let solidTopY = 2;
          let waterTopY = 0;
          let isPool = false;
          let isPillar = false;
          let isPartition = false;
          let bridgeY = 0;

          if (style === 0) {
            const onOuterDeck = rxX <= 5 || rxX >= 26 || rxZ <= 5 || rxZ >= 26;
            const onCornerDeck = rxX >= 2 && rxX <= 8 && rxZ >= 2 && rxZ <= 8;
            const onCornerStairs = rxX >= 2 && rxX <= 4 && rxZ >= 9 && rxZ <= 10;
            const onPillar = (rxX >= 8 && rxX <= 10 || rxX >= 21 && rxX <= 23) && (rxZ >= 8 && rxZ <= 10 || rxZ >= 21 && rxZ <= 23);
            if (onPillar && !inVestibule) isPillar = true;
            else if (onCornerDeck && !inVestibule) solidTopY = 5;
            else if (onCornerStairs && !inVestibule) solidTopY = rxZ === 9 ? 4 : 3;
            else if (!onOuterDeck) {
              isPool = true;
              waterTopY = waterLevel;
              if (rxX >= 14 && rxX <= 17) bridgeY = rxZ <= 7 || rxZ >= 24 ? 3 : 4;
            }
          } else if (style === 1) {
            const inDeepPool = rxX >= 8 && rxX <= 24 && rxZ >= 7 && rxZ <= 24;
            const onWestDeck = rxX >= 2 && rxX <= 7 && rxZ >= 5 && rxZ <= 26;
            const onWestStairs = rxX >= 2 && rxX <= 5 && rxZ >= 22 && rxZ <= 25;
            const onPillar = (rxX >= 9 && rxX <= 10 || rxX >= 22 && rxX <= 23) && (rxZ >= 8 && rxZ <= 9 || rxZ >= 22 && rxZ <= 23);
            if (onPillar && !inVestibule) isPillar = true;
            else if (onWestDeck && !inVestibule) solidTopY = onWestStairs ? 3 + (25 - rxZ) : 7;
            else if (inDeepPool) {
              isPool = true;
              waterTopY = waterLevel + 1;
            } else {
              solidTopY = rxX <= 3 || rxX >= 28 || rxZ <= 3 || rxZ >= 28 ? 2 : 3;
            }
          } else if (style === 2) {
            const inFlood = rxX >= 4 && rxX <= 27 && rxZ >= 4 && rxZ <= 27;
            const pModX = (rxX - 5) % 6;
            const pModZ = (rxZ - 5) % 6;
            const onGridPillar = rxX >= 5 && rxX <= 26 && rxZ >= 5 && rxZ <= 26 && (pModX === 0 || pModX === 1) && (pModZ === 0 || pModZ === 1);
            const onIsland = rxX >= 14 && rxX <= 17 && rxZ >= 14 && rxZ <= 17;
            if (onGridPillar && !inVestibule) isPillar = true;
            else if (onIsland) solidTopY = 3;
            else if (inFlood && !inVestibule) {
              isPool = true;
              waterTopY = waterLevel;
              if ((rxZ === 15 || rxZ === 16) && rxX >= 5 && rxX <= 26) bridgeY = 3;
            }
          } else if (style === 3) {
            const onDivX = rxX === 15 || rxX === 16;
            const onDivZ = rxZ === 15 || rxZ === 16;
            const doorOnDivX = (rxZ >= 7 && rxZ <= 9) || (rxZ >= 22 && rxZ <= 24);
            const doorOnDivZ = (rxX >= 7 && rxX <= 9) || (rxX >= 22 && rxX <= 24);
            if ((onDivX && !doorOnDivX) || (onDivZ && !doorOnDivZ)) {
              isPartition = true;
            } else {
              const qx = rxX < 15 ? rxX - 2 : rxX - 17;
              const qz = rxZ < 15 ? rxZ - 2 : rxZ - 17;
              const inChamberCenter = qx >= 3 && qx <= 9 && qz >= 3 && qz <= 9 && !inVestibule;
              if (qx === 6 && qz === 6) isPillar = true;
              else if (inChamberCenter && !onDivX && !onDivZ) {
                isPool = true;
                waterTopY = waterLevel;
              }
            }
          } else {
            const onMezz = rxZ >= 2 && rxZ <= 7 && rxX >= 2 && rxX <= 26 && !inVestibule;
            const onMezzStair = rxZ >= 3 && rxZ <= 6 && rxX >= 25 && rxX <= 28 && !inVestibule;
            const inBigPool = rxX >= 5 && rxX <= 24 && rxZ >= 9 && rxZ <= 26 && !inVestibule;
            const onPillar = (rxX === 7 || rxX === 8 || rxX === 22 || rxX === 23) && (rxZ === 11 || rxZ === 12 || rxZ === 24 || rxZ === 25);
            if (onPillar && !inVestibule) isPillar = true;
            else if (onMezzStair) solidTopY = 2 + Math.max(0, 28 - rxX);
            else if (onMezz) solidTopY = 6;
            else if (inBigPool) {
              isPool = true;
              waterTopY = waterLevel;
            }
          }

          if (isPartition) {
            fillCol(rxX, 0, roomCeilY - 1, rxZ, wallBlk);
            continue;
          }
          if (isPillar) {
            fillCol(rxX, 0, roomCeilY - 2, rxZ, pillar);
            setVoxel(rxX, roomCeilY - 1, rxZ, wallBlk);
            continue;
          }
          if (isPool) {
            setVoxel(rxX, 0, rxZ, blueTile);
            for (let y = 1; y <= waterTopY; y++) setVoxel(rxX, y, rxZ, waterId);
            if (bridgeY > waterTopY) setVoxel(rxX, bridgeY, rxZ, whiteTile);
          } else {
            fillCol(rxX, 0, solidTopY, rxZ, whiteTile);
          }

          // Water slide overlay
          let slideSpec: { t: number; across: number; topBaseY: number; maxT: number } | null = null;
          if (style === 1 && rxX >= 7 && rxX <= 13 && rxZ >= 13 && rxZ <= 18) {
            slideSpec = { t: rxX - 8, across: rxZ - 14, topBaseY: 7, maxT: 5 };
          } else if (style === 4 && rxZ >= 6 && rxZ <= 12 && rxX >= 13 && rxX <= 18) {
            slideSpec = { t: rxZ - 7, across: rxX - 14, topBaseY: 6, maxT: 5 };
          } else if (style === 0 && rxX >= 7 && rxX <= 12 && rxZ >= 5 && rxZ <= 8) {
            slideSpec = { t: rxX - 8, across: rxZ - 6, topBaseY: 5, maxT: 4 };
          }
          if (slideSpec && slideSpec.t >= -1 && slideSpec.t <= slideSpec.maxT) {
            const { t, across, topBaseY, maxT } = slideSpec;
            const inSideRail = across === -1 || across === 2;
            const inTrough = across === 0 || across === 1;
            if (t === -1 && (inTrough || inSideRail)) {
              setVoxel(rxX, topBaseY, rxZ, whiteTile);
              setVoxel(rxX, topBaseY + 1, rxZ, whiteTile);
            } else if (t >= 0 && t <= maxT) {
              const sfy = topBaseY - t;
              if (inSideRail) {
                if (t === 0 || t === maxT) for (let y = 1; y < sfy; y++) setVoxel(rxX, y, rxZ, whiteTile);
                setVoxel(rxX, sfy, rxZ, whiteTile);
                setVoxel(rxX, sfy + 1, rxZ, whiteTile);
                if (t < maxT) setVoxel(rxX, sfy + 2, rxZ, whiteTile);
              } else if (inTrough) {
                if (t === 0) for (let y = 1; y < sfy; y++) setVoxel(rxX, y, rxZ, whiteTile);
                setVoxel(rxX, sfy, rxZ, blueTile);
                setVoxel(rxX, sfy + 1, rxZ, waterId);
              }
            }
          }

          if (showCeiling) {
            const skylight =
              ((rxX % 10 === 6 || rxX % 10 === 7) && (rxZ % 10 === 6 || rxZ % 10 === 7)) ||
              (rxX >= 14 && rxX <= 15 && rxZ >= 14 && rxZ <= 15);
            setVoxel(rxX, roomCeilY, rxZ, skylight && !inVestibule ? lightBlk : ceilBlk, 0, skylight && !inVestibule);
          }
        }
      }
    }
  }

  // =========================================================================
  // 4. ARCHIVE LIBRARY ("library") — 24x24 yellow_floor/wall/ceiling + wooden_pillar + lofts + stamps
  // =========================================================================
  else if (bid === 'library') {
    const style = sectionId.startsWith('style_') ? Number(sectionId.split('_')[1] || '0') : 0;
    const roomCeilH = style === 2 ? Math.max(ceilH + 1, 13) : ceilH;
    const woodPillar = pillarBlk || 'wooden_pillar';
    const shelfBlk = trimBlk || 'bookshelf';
    const ladderBlk = blocksById.has('ladder') ? 'ladder' : woodPillar;
    const slabBlk = blocksById.has('oak_slab') ? 'oak_slab' : 'oak_planks';

    for (let rxX = 0; rxX < 24; rxX++) {
      for (let rxZ = 0; rxZ < 24; rxZ++) {
        setVoxel(rxX, 0, rxZ, floorBlk);

        const isOuterE = rxX === 23;
        const isOuterW = rxX === 0;
        const isOuterN = rxZ === 23;
        const isOuterS = rxZ === 0;
        const onBorder = isOuterE || isOuterW || isOuterN || isOuterS;

        const doorX = (isOuterE || isOuterW) && rxZ >= 10 && rxZ <= 13;
        const doorZ = (isOuterN || isOuterS) && rxX >= 10 && rxX <= 13;
        const doorFrame =
          ((isOuterE || isOuterW) && (rxZ === 9 || rxZ === 14)) ||
          ((isOuterN || isOuterS) && (rxX === 9 || rxX === 14));

        if (onBorder) {
          if (doorX || doorZ) {
            setVoxel(rxX, 6, rxZ, woodPillar);
            fillCol(rxX, 7, roomCeilH, rxZ, wallBlk);
          } else if (doorFrame) {
            fillCol(rxX, 1, roomCeilH - 1, rxZ, woodPillar);
            setVoxel(rxX, roomCeilH, rxZ, wallBlk);
          } else {
            // Bookshelf perimeter shelves y=1..6, wood crown at y=7, yellow_wall above
            fillCol(rxX, 1, 6, rxZ, shelfBlk);
            setVoxel(rxX, 7, rxZ, woodPillar);
            fillCol(rxX, 8, roomCeilH, rxZ, wallBlk);
          }
          continue;
        }

        const onCornerPillar = (rxX === 3 || rxX === 20) && (rxZ === 3 || rxZ === 20);
        const onSupportPillar =
          (style === 0 && ((rxX === 7 && rxZ === 15) || (rxX === 16 && rxZ === 8))) ||
          ((style === 1 || style === 3) && ((rxX === 8 && rxZ === 8) || (rxX === 15 && rxZ === 15)));

        if ((onCornerPillar && style !== 2) || onSupportPillar) {
          fillCol(rxX, 1, roomCeilH - 1, rxZ, woodPillar);
          if (showCeiling) setVoxel(rxX, roomCeilH, rxZ, wallBlk);
          continue;
        }

        if (style === 0) {
          const inWestLoft = rxX >= 1 && rxX <= 7 && rxZ >= 15 && rxZ <= 22;
          const inEastLoft = rxX >= 16 && rxX <= 22 && rxZ >= 1 && rxZ <= 8;
          if (inWestLoft || inEastLoft) {
            if ((rxX === 7 && rxZ === 17) || (rxX === 16 && rxZ === 6)) fillCol(rxX, 1, 4, rxZ, woodPillar);
            setVoxel(rxX, 5, rxZ, floorBlk);
          } else if (rxX === 8 && rxZ === 17) {
            fillCol(rxX, 1, 5, rxZ, ladderBlk, 1);
          } else if (rxX === 15 && rxZ === 6) {
            fillCol(rxX, 1, 5, rxZ, ladderBlk, 3);
          }
        } else if (style === 1) {
          const inSwGallery = rxX >= 1 && rxX <= 8 && rxZ >= 1 && rxZ <= 8;
          const inNeGallery = rxX >= 15 && rxX <= 22 && rxZ >= 15 && rxZ <= 22;
          if (inSwGallery || inNeGallery) {
            if ((rxX === 8 && rxZ === 5) || (rxX === 15 && rxZ === 18)) fillCol(rxX, 1, 4, rxZ, woodPillar);
            setVoxel(rxX, 5, rxZ, floorBlk);
          } else if (rxX === 9 && rxZ === 5) {
            fillCol(rxX, 1, 5, rxZ, ladderBlk, 1);
          } else if (rxX === 14 && rxZ === 18) {
            fillCol(rxX, 1, 5, rxZ, ladderBlk, 3);
          }
        } else if (style === 2) {
          const inBalconyRing = rxX <= 6 || rxX >= 17 || rxZ <= 6 || rxZ >= 17;
          const inStairShaft = rxX >= 1 && rxX <= 4 && rxZ >= 15 && rxZ <= 19;
          const inInnerPillars = (rxX === 6 || rxX === 17) && (rxZ === 6 || rxZ === 17);
          if (inInnerPillars) {
            fillCol(rxX, 1, roomCeilH - 1, rxZ, woodPillar);
            if (showCeiling) setVoxel(rxX, roomCeilH, rxZ, wallBlk);
            continue;
          }
          if (inStairShaft && rxX >= 2 && rxX <= 4) {
            const stepTop = 1 + (19 - rxZ);
            for (let y = 1; y < stepTop; y++) setVoxel(rxX, y, rxZ, woodPillar);
            setVoxel(rxX, stepTop, rxZ, stepTop < 5 ? slabBlk : floorBlk);
          } else if (inBalconyRing) {
            if (rxX === 17 && rxZ === 12) fillCol(rxX, 1, 4, rxZ, woodPillar);
            setVoxel(rxX, 5, rxZ, floorBlk);
          } else if (rxX === 16 && rxZ === 12) {
            fillCol(rxX, 1, 5, rxZ, ladderBlk, 3);
          }
        } else {
          const inNwLoft = rxX >= 1 && rxX <= 8 && rxZ >= 1 && rxZ <= 8;
          const inSeLoft = rxX >= 15 && rxX <= 22 && rxZ >= 15 && rxZ <= 22;
          if (inNwLoft || inSeLoft) {
            if ((rxX === 5 && rxZ === 8) || (rxX === 18 && rxZ === 15)) fillCol(rxX, 1, 4, rxZ, woodPillar);
            setVoxel(rxX, 5, rxZ, floorBlk);
          } else if (rxX === 5 && rxZ === 9) {
            fillCol(rxX, 1, 5, rxZ, ladderBlk, 2);
          } else if (rxX === 18 && rxZ === 14) {
            fillCol(rxX, 1, 5, rxZ, ladderBlk, 0);
          }
        }

        if (showCeiling) {
          const isLight =
            ((style === 1 || style === 2) && (rxX === 11 || rxX === 12) && (rxZ === 11 || rxZ === 12)) ||
            ((style === 0 || style === 3) && (rxX === 6 || rxX === 17) && (rxZ === 6 || rxZ === 17));
          setVoxel(rxX, roomCeilH, rxZ, isLight ? lightBlk : ceilBlk, 0, isLight);
        }
      }
    }

    if (stampStructures) {
      const tallBookcase = getStruct('tall_bookcase');
      const bookshelfRow = getStruct('bookshelf_row');
      const computerDesk = getStruct('computer_desk');
      const studyTable = getStruct('study_table');
      const librarianCounter = getStruct('librarian_counter');
      if (style === 0) {
        stampStruct(tallBookcase, 4, 1, 5, 0, 1, 22, 1, 22);
        stampStruct(tallBookcase, 4, 1, 8, 2, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 15, 1, 15, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 15, 1, 18, 2, 1, 22, 1, 22);
        stampStruct(computerDesk, 10, 1, 5, 0, 1, 22, 1, 22);
        stampStruct(librarianCounter, 9, 1, 17, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 1, 6, 21, 2, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 2, 6, 16, 0, 1, 22, 1, 22);
        stampStruct(computerDesk, 5, 6, 19, 3, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 18, 6, 2, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 17, 6, 7, 2, 1, 22, 1, 22);
        stampStruct(computerDesk, 17, 6, 4, 1, 1, 22, 1, 22);
      } else if (style === 1) {
        stampStruct(librarianCounter, 15, 1, 4, 0, 1, 22, 1, 22);
        stampStruct(studyTable, 4, 1, 15, 0, 1, 22, 1, 22);
        stampStruct(studyTable, 4, 1, 18, 2, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 2, 1, 4, 1, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 2, 6, 2, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 2, 6, 7, 2, 1, 22, 1, 22);
        stampStruct(computerDesk, 5, 6, 4, 1, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 17, 6, 16, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 17, 6, 21, 2, 1, 22, 1, 22);
        stampStruct(computerDesk, 17, 6, 18, 1, 1, 22, 1, 22);
      } else if (style === 2) {
        stampStruct(librarianCounter, 9, 1, 12, 0, 1, 22, 1, 22);
        stampStruct(computerDesk, 8, 1, 8, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 4, 6, 2, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 15, 6, 2, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 4, 6, 21, 2, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 15, 6, 21, 2, 1, 22, 1, 22);
        stampStruct(computerDesk, 18, 6, 5, 3, 1, 22, 1, 22);
      } else {
        stampStruct(librarianCounter, 15, 1, 4, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 3, 1, 15, 1, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 9, 1, 7, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 10, 1, 16, 2, 1, 22, 1, 22);
        stampStruct(computerDesk, 5, 1, 17, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 2, 6, 2, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 2, 6, 6, 2, 1, 22, 1, 22);
        stampStruct(computerDesk, 5, 6, 4, 1, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 17, 6, 17, 0, 1, 22, 1, 22);
        stampStruct(bookshelfRow, 17, 6, 21, 2, 1, 22, 1, 22);
        stampStruct(computerDesk, 16, 6, 18, 1, 1, 22, 1, 22);
      }
    }
  }

  // =========================================================================
  // 5. LEVEL FUN :) ("party") — 24x24 styles 0, 1, 2
  // =========================================================================
  else if (bid === 'party') {
    const style = sectionId.startsWith('style_') ? Number(sectionId.split('_')[1] || '0') : 0;
    const roomCeilH = style === 0 ? ceilH : style === 2 ? Math.max(5, ceilH - 1) : Math.max(4, ceilH - 2);
    for (let rxX = 0; rxX < 24; rxX++) {
      for (let rxZ = 0; rxZ < 24; rxZ++) {
        setVoxel(rxX, 0, rxZ, floorBlk);
        const onBorder = rxX === 0 || rxX === 23 || rxZ === 0 || rxZ === 23;
        const doorX = (rxX === 0 || rxX === 23) && rxZ >= 10 && rxZ <= 13;
        const doorZ = (rxZ === 0 || rxZ === 23) && rxX >= 10 && rxX <= 13;
        if (onBorder) {
          if (doorX || doorZ) fillCol(rxX, 6, roomCeilH, rxZ, wallBlk);
          else fillCol(rxX, 1, roomCeilH, rxZ, wallBlk);
          continue;
        }
        let isWall = false;
        if (style === 0) {
          isWall = (rxX === 5 || rxX === 18) && (rxZ === 5 || rxZ === 18);
        } else if (style === 1) {
          const inHallX = rxZ >= 9 && rxZ <= 14;
          const inHallZ = rxX >= 9 && rxX <= 14;
          const inSwBooth = rxX >= 2 && rxX <= 7 && rxZ >= 2 && rxZ <= 7;
          const inNeBooth = rxX >= 16 && rxX <= 21 && rxZ >= 16 && rxZ <= 21;
          const boothDoor =
            (rxX === 8 && rxZ >= 4 && rxZ <= 5) ||
            (rxZ === 8 && rxX >= 4 && rxX <= 5) ||
            (rxX === 15 && rxZ >= 18 && rxZ <= 19) ||
            (rxZ === 15 && rxX >= 18 && rxX <= 19);
          const inSmallCorner = (rxX >= 2 && rxX <= 6 && rxZ >= 17 && rxZ <= 21) || (rxX >= 17 && rxX <= 21 && rxZ >= 2 && rxZ <= 6);
          const cornerLink = (rxZ === 16 && rxX >= 4 && rxX <= 5) || (rxX === 16 && rxZ >= 4 && rxZ <= 5);
          if (!inHallX && !inHallZ && !inSwBooth && !inNeBooth && !boothDoor && !inSmallCorner && !cornerLink) isWall = true;
        } else {
          const onDivider = rxX === 12 && !(rxZ >= 4 && rxZ <= 7) && !(rxZ >= 16 && rxZ <= 19);
          const onPillar = (rxX === 8 || rxX === 16) && (rxZ === 5 || rxZ === 18);
          isWall = onDivider || onPillar;
        }
        if (isWall) {
          fillCol(rxX, 1, roomCeilH, rxZ, style === 0 ? pillarBlk : wallBlk);
          continue;
        }
        if (showCeiling) {
          const isLight =
            ((rxX === 6 || rxX === 7 || rxX === 16 || rxX === 17) && (rxZ === 6 || rxZ === 7 || rxZ === 16 || rxZ === 17)) ||
            ((rxX === 11 || rxX === 12) && (rxZ === 11 || rxZ === 12));
          setVoxel(rxX, roomCeilH, rxZ, isLight ? lightBlk : ceilBlk, 0, isLight);
        }
      }
    }
    if (stampStructures) {
      const partyTable = getStruct('party_table');
      const partySnack = getStruct('party_snack_table');
      if (style === 0) {
        stampStruct(partyTable, 9, 1, 10, 0, 1, 22, 1, 22);
        stampStruct(partySnack, 2, 1, 10, 1, 1, 22, 1, 22);
      } else if (style === 1) {
        stampStruct(partySnack, 3, 1, 3, 0, 1, 22, 1, 22);
        stampStruct(partySnack, 17, 1, 17, 2, 1, 22, 1, 22);
      } else {
        stampStruct(partyTable, 3, 1, 10, 0, 1, 22, 1, 22);
        stampStruct(partySnack, 16, 1, 10, 1, 1, 22, 1, 22);
      }
    }
  }

  // =========================================================================
  // 6. POWER STATION ("power") — 24x24 styles 0, 1, 2
  // =========================================================================
  else if (bid === 'power') {
    const style = sectionId.startsWith('style_') ? Number(sectionId.split('_')[1] || '0') : 0;
    const hasEW = style !== 2;
    const pipeBlk = trimBlk && blocksById.has(trimBlk) ? trimBlk : 'pipe';
    const powerBoxBlk = blocksById.has('power_box') ? 'power_box' : wallBlk;
    const lockedDoorBlk = blocksById.has('locked_door') ? 'locked_door' : wallBlk;
    const wireBlk = blocksById.has('hanging_wires') ? 'hanging_wires' : pipeBlk;
    const roomCeilH = ceilH;

    for (let rxX = 0; rxX < 24; rxX++) {
      for (let rxZ = 0; rxZ < 24; rxZ++) {
        setVoxel(rxX, 0, rxZ, floorBlk);
        const openE = hasEW;
        const openW = hasEW;
        const openN = !hasEW;
        const openS = !hasEW;
        const inTunnel =
          (rxX >= 9 && rxX <= 14 && rxZ >= 9 && rxZ <= 14) ||
          (openW && rxX <= 14 && rxZ >= 9 && rxZ <= 14) ||
          (openE && rxX >= 9 && rxZ >= 9 && rxZ <= 14) ||
          (openS && rxZ <= 14 && rxX >= 9 && rxX <= 14) ||
          (openN && rxZ >= 9 && rxX >= 9 && rxX <= 14);

        const bigNW = hasEW && style === 1;
        const bigSE = hasEW && style === 1;
        const bigNE_EW = hasEW && style !== 1;
        const inNW = bigNW ? rxX >= 1 && rxX <= 15 && rxZ >= 1 && rxZ <= 7 : rxX >= 1 && rxX <= 7 && rxZ >= 1 && rxZ <= 7;
        const inSE = bigSE ? rxX >= 9 && rxX <= 22 && rxZ >= 16 && rxZ <= 22 : rxX >= 16 && rxX <= 22 && rxZ >= 16 && rxZ <= 22;
        const inSW = rxX >= 1 && rxX <= 7 && rxZ >= 16 && rxZ <= 22;
        const inNE = bigNE_EW ? rxX >= 9 && rxX <= 22 && rxZ >= 1 && rxZ <= 7 : rxX >= 16 && rxX <= 22 && rxZ >= 1 && rxZ <= 14;

        let isOpen = inTunnel;
        let isDoorway = false;
        let isLockedDoor = false;

        if (hasEW) {
          if (inNW) isOpen = true;
          if (rxZ === 8 && (rxX === 4 || rxX === 5)) {
            isOpen = true;
            isDoorway = true;
          }
          if (style === 1) {
            if (inSE) isOpen = true;
            if (rxZ === 15 && rxX === 19) {
              isOpen = true;
              isLockedDoor = true;
            }
          } else {
            if (inNE) isOpen = true;
            if (rxZ === 8 && (rxX === 19 || rxX === 20)) {
              isOpen = true;
              isDoorway = true;
            }
          }
        } else {
          if (inSW) isOpen = true;
          if (rxX === 8 && (rxZ === 18 || rxZ === 19)) {
            isOpen = true;
            isDoorway = true;
          }
          if (inNE) isOpen = true;
          if (rxX === 15 && (rxZ === 4 || rxZ === 5)) {
            isOpen = true;
            isDoorway = true;
          }
        }

        if (!isOpen) {
          fillCol(rxX, 1, roomCeilH, rxZ, wallBlk);
          continue;
        }
        if (isLockedDoor) {
          setVoxel(rxX, 1, rxZ, lockedDoorBlk, 0);
          setVoxel(rxX, 2, rxZ, lockedDoorBlk, 8);
          fillCol(rxX, 3, roomCeilH, rxZ, wallBlk);
          continue;
        }
        if (isDoorway) {
          fillCol(rxX, 4, roomCeilH, rxZ, wallBlk);
          continue;
        }

        // Power box outside locked room
        if (hasEW && style === 1 && rxX === 18 && rxZ === 14) {
          setVoxel(rxX, 2, rxZ, powerBoxBlk, 2, true);
        }

        const isLight =
          ((rxX === 11 || rxX === 12) && (rxZ === 11 || rxZ === 12)) ||
          (inTunnel && ((rxX === 3 && rxZ === 11) || (rxX === 20 && rxZ === 12) || (rxX === 11 && rxZ === 3) || (rxX === 12 && rxZ === 20))) ||
          (inNW && rxX === 4 && rxZ === 4) ||
          (inSE && rxX === 19 && rxZ === 19) ||
          (inNE && rxX === 19 && rxZ === 4) ||
          (inSW && rxX === 4 && rxZ === 19);

        if (showCeiling) setVoxel(rxX, roomCeilH, rxZ, isLight ? lightBlk : ceilBlk, 0, isLight);

        // Pipes
        let placedPipe = false;
        if (hasEW && (rxZ === 9 || rxZ === 14)) {
          setVoxel(rxX, 4, rxZ, pipeBlk, 1);
          placedPipe = true;
          if (rxZ === 9 && (rxX === 6 || rxX === 20)) {
            for (let py = 1; py < roomCeilH; py++) if (py !== 4) setVoxel(rxX, py, rxZ, pipeBlk, 0);
          } else if (rxZ === 9 && rxX === 2) {
            fillCol(rxX, 1, 3, rxZ, pipeBlk, 0);
          } else if (rxZ === 14 && rxX === 21) {
            for (let py = 1; py < roomCeilH; py++) if (py !== 4) setVoxel(rxX, py, rxZ, pipeBlk, 0);
          }
        } else if (!hasEW && (rxX === 9 || rxX === 14)) {
          setVoxel(rxX, 4, rxZ, pipeBlk, 2);
          placedPipe = true;
          if (rxX === 9 && rxZ === 3) {
            for (let py = 1; py < roomCeilH; py++) if (py !== 4) setVoxel(rxX, py, rxZ, pipeBlk, 0);
          } else if (rxX === 14 && rxZ === 18) {
            for (let py = 1; py < roomCeilH; py++) if (py !== 4) setVoxel(rxX, py, rxZ, pipeBlk, 0);
          }
        }

        if (!isLight && !placedPipe && ((rxX + rxZ) & 1) === 0 && hash2D(rxX, rxZ, seed + 1987) < 0.09) {
          setVoxel(rxX, roomCeilH - 1, rxZ, wireBlk);
        }
      }
    }

    if (stampStructures) {
      const pWork = getStruct('power_workstation');
      const pCons = getStruct('power_console');
      if (hasEW) {
        stampStruct(pWork, 2, 1, 1, 0, 1, 22, 1, 22);
        if (style === 1) stampStruct(pWork, 17, 1, 19, 2, 1, 22, 1, 22);
        else stampStruct(pCons, 19, 1, 3, 1, 1, 22, 1, 22);
      } else {
        stampStruct(pWork, 1, 1, 18, 3, 1, 22, 1, 22);
        stampStruct(pCons, 18, 1, 3, 0, 1, 22, 1, 22);
      }
      if (blocksById.has('workstation')) {
        if (hasEW && style === 1) setVoxel(16, 1, 17, 'workstation', 1);
        else if (hasEW) setVoxel(16, 1, 5, 'workstation', 1);
        else setVoxel(5, 1, 21, 'workstation', 0);
      }
    }
  }

  // =========================================================================
  // 7. PINE WOODLAND ("forest") — woodland vs exact survivor outpost
  // =========================================================================
  else if (bid === 'forest') {
    const grass = floorBlk;
    const dirt = blocksById.has('dirt') ? 'dirt' : grass;
    const path = trimBlk || 'forest_path';
    const log = wallBlk;
    const leaf = ceilBlk;

    if (sectionId === 'outpost') {
      for (let x = -13; x <= 12; x++) {
        for (let z = -13; z <= 12; z++) {
          const dist = Math.hypot(x, z);
          const onPath = dist <= 3.8 || (dist <= 9.5 && (Math.abs(x) <= 1 || Math.abs(z) <= 1));
          setVoxel(x, 0, z, onPath ? path : grass);
          if (dist > 11.8 && hash2D(x, z, seed + 1409) < 0.25) {
            setVoxel(x, 1, z, blocksById.has('tall_grass') ? 'tall_grass' : 'forest_fern');
          }
        }
      }
      if (blocksById.has('campfire')) setVoxel(0, 1, 0, 'campfire', 0, true);
      if (blocksById.has('oak_slab')) {
        setVoxel(-2, 1, 0, 'oak_slab');
        setVoxel(2, 1, 0, 'oak_slab');
        setVoxel(0, 1, 2, 'oak_slab');
      }
      if (blocksById.has('workstation')) setVoxel(4, 1, 4, 'workstation', 0);
      setVoxel(4, 1, 5, 'oak_planks');
      setVoxel(5, 1, 5, 'oak_planks');
      if (stampStructures) {
        stampStruct(getStruct('camp_tent_large'), -2, 1, -9, 0);
        stampStruct(getStruct('camp_tent_small'), -9, 1, -2, 3);
        stampStruct(getStruct('camp_tent_small'), 6, 1, -2, 1);
        stampStruct(getStruct('camp_cart'), -2, 1, 5, 0);
      }
    } else {
      const trees: Array<[number, number, number]> = [
        [-11, -11, 11],
        [-3, -12, 9],
        [9, -10, 12],
        [11, 5, 10],
        [-11, 7, 11],
        [-6, 11, 9],
        [6, 11, 10],
      ];
      for (let x = -16; x < 16; x++) {
        for (let z = -16; z < 16; z++) {
          const hill = Math.max(0, Math.min(2, Math.round(0.9 * Math.sin((x + seed) * 0.14) * Math.cos((z - seed) * 0.14) + 0.7)));
          const trailX = Math.round(Math.sin((z + seed) * 0.16) * 4);
          const isTrail = Math.abs(x - trailX) <= 1;
          for (let y = 0; y < hill; y++) setVoxel(x, y, z, dirt);
          setVoxel(x, hill, z, isTrail ? path : grass);

          if (!isTrail && hash2D(x, z, seed + 1409) < propDensity * 0.35) {
            const roll = hash2D(x, z, seed + 1439);
            if (roll < 0.18 && blocksById.has('berry_bush')) setVoxel(x, hill + 1, z, 'berry_bush', 3);
            else if (roll < 0.55 && blocksById.has('tall_grass')) setVoxel(x, hill + 1, z, 'tall_grass', Math.floor(roll * 16) & 3);
            else if (roll < 0.8 && blocksById.has('forest_fern')) setVoxel(x, hill + 1, z, 'forest_fern');
            else if (blocksById.has('forest_brush')) setVoxel(x, hill + 1, z, 'forest_brush');
          }
        }
      }
      // Lantern post on trailside
      const postZ = -4;
      const postX = Math.round(Math.sin((postZ + seed) * 0.16) * 4) + 2;
      setVoxel(postX, 1, postZ, 'wooden_pillar');
      setVoxel(postX, 2, postZ, 'wooden_pillar');
      setVoxel(postX, 3, postZ, 'flashing_light', 0, true);

      // Conical pine trees
      for (const [tx, tz, height] of trees) {
        const baseY = Math.max(0, Math.min(2, Math.round(0.9 * Math.sin((tx + seed) * 0.14) * Math.cos((tz - seed) * 0.14) + 0.7)));
        for (let y = baseY + 1; y <= baseY + height; y++) setVoxel(tx, y, tz, log);
        for (let y = baseY + 4; y <= baseY + height + 2; y++) {
          const fromTop = baseY + height + 2 - y;
          const r = fromTop <= 1 ? 0 : fromTop === 2 ? 1 : fromTop <= 4 ? 2 : 3;
          for (let dx = -r; dx <= r; dx++) {
            for (let dz = -r; dz <= r; dz++) {
              if (r === 0 && (dx !== 0 || dz !== 0)) continue;
              if (dx * dx + dz * dz > r * r + 0.65) continue;
              if (dx === 0 && dz === 0 && y <= baseY + height) continue;
              setVoxel(tx + dx, y, tz + dz, leaf);
            }
          }
        }
      }
    }
  }

  // =========================================================================
  // 8. INFINITE SUBURBIA ("suburb") — house_pink, house_blue, gas_station, lawn
  // =========================================================================
  else if (bid === 'suburb') {
    const asphalt = floorBlk;
    const sidewalk = trimBlk || 'sidewalk';
    const grass = pillarBlk || 'grass';
    const roof = ceilBlk;
    const glass = blocksById.has('glass') ? 'glass' : wallBlk;
    const yFloor = blocksById.has('yellow_floor') ? 'yellow_floor' : 'oak_planks';
    const concrete = blocksById.has('concrete') ? 'concrete' : 'stone';
    const bricks = blocksById.has('bricks') ? 'bricks' : wallBlk;
    const whiteTile = blocksById.has('white_tile') ? 'white_tile' : concrete;

    for (let mx = 0; mx < 32; mx++) {
      for (let mz = 0; mz < 32; mz++) {
        const inRoad = mx < 6 || mz < 6;
        if (inRoad) {
          const isStripe = (mz === 2 && mx >= 6 && (mx & 3) < 2) || (mx === 2 && mz >= 6 && (mz & 3) < 2);
          setVoxel(mx, 0, mz, isStripe && blocksById.has('yellow_concrete') ? 'yellow_concrete' : asphalt);
          continue;
        }
        const onSidewalk = mx <= 7 || mx >= 30 || mz <= 7 || mz >= 30;
        if (onSidewalk) {
          setVoxel(mx, 0, mz, sidewalk);
          if (mx === 6 && mz === 6) {
            fillCol(mx, 1, 3, mz, concrete);
            setVoxel(mx, 4, mz, lightBlk, 0, true);
          }
          continue;
        }

        if (sectionId === 'lawn') {
          setVoxel(mx, 0, mz, grass);
          if (hash2D(mx, mz, seed + 2141) < 0.08 && blocksById.has('tall_grass')) {
            setVoxel(mx, 1, mz, 'tall_grass', Math.floor(hash2D(mx, mz, 2143) * 4));
          }
          continue;
        }

        if (sectionId === 'gas_station') {
          const u = mx;
          const v = mz;
          if (v <= 18) {
            const isWalk = u >= 18 && u <= 19;
            const isApron = v === 18 && u >= 12 && u <= 25;
            const isStall = v >= 9 && v <= 12 && (u === 10 || u === 14 || u === 23 || u === 27);
            setVoxel(mx, 0, mz, isWalk || isApron || isStall ? sidewalk : asphalt);
            if (v >= 10 && v <= 16 && u >= 10 && u <= 20) {
              const isPillar = (u === 11 || u === 19) && (v === 11 || v === 15);
              if (isPillar) fillCol(mx, 1, 4, mz, concrete);
              if ((u === 13 || u === 17) && v === 13) {
                setVoxel(mx, 1, mz, bricks);
                setVoxel(mx, 2, mz, concrete);
              }
              const onRim = u === 10 || u === 20 || v === 10 || v === 16;
              if (u === 15 && v === 13) setVoxel(mx, 5, mz, lightBlk, 0, true);
              else setVoxel(mx, 5, mz, onRim ? bricks : whiteTile);
              setVoxel(mx, 6, mz, onRim ? bricks : concrete);
            }
          } else if (u >= 9 && u <= 28 && v >= 19 && v <= 28) {
            setVoxel(mx, 0, mz, whiteTile);
            const onPerim = u === 9 || u === 28 || v === 19 || v === 28;
            if (onPerim) {
              const isDoor = v === 19 && (u === 18 || u === 19);
              const isWin =
                (v === 19 && ((u >= 12 && u <= 15) || (u >= 22 && u <= 25))) ||
                ((u === 9 || u === 28) && v >= 22 && v <= 25);
              if (isDoor) {
                setVoxel(mx, 1, mz, 'wooden_door', 2);
                setVoxel(mx, 2, mz, 'wooden_door', 10);
                fillCol(mx, 3, 6, mz, concrete);
                setVoxel(mx, 6, mz, bricks);
              } else if (isWin) {
                setVoxel(mx, 1, mz, bricks);
                setVoxel(mx, 2, mz, glass);
                setVoxel(mx, 3, mz, glass);
                setVoxel(mx, 4, mz, concrete);
                setVoxel(mx, 5, mz, concrete);
                setVoxel(mx, 6, mz, bricks);
              } else {
                setVoxel(mx, 1, mz, bricks);
                fillCol(mx, 2, 5, mz, concrete);
                setVoxel(mx, 6, mz, bricks);
              }
            } else {
              if (showCeiling) {
                const isLight = (u === 13 || u === 18 || u === 24) && (v === 22 || v === 25);
                setVoxel(mx, 5, mz, isLight ? lightBlk : whiteTile, 0, isLight);
                setVoxel(mx, 6, mz, concrete);
              }
              if (v === 27 && (u === 13 || u === 15 || u === 20)) {
                setVoxel(mx, 1, mz, 'vending_machine', 2);
                setVoxel(mx, 2, mz, 'vending_machine', 10);
              } else if (u >= 24 && u <= 26 && v === 22) setVoxel(mx, 1, mz, 'oak_planks');
              else if (u === 26 && v === 23) setVoxel(mx, 1, mz, 'oak_planks');
              else if (u === 11 && v >= 24 && v <= 26) {
                setVoxel(mx, 1, mz, 'bookshelf');
                setVoxel(mx, 2, mz, 'bookshelf');
              }
            }
          } else {
            setVoxel(mx, 0, mz, asphalt);
          }
          continue;
        }

        // House (pink furnished vs blue unfurnished)
        const isBlue = sectionId === 'house_blue';
        const houseWall = isBlue ? (blocksById.has('blue_concrete') ? 'blue_concrete' : wallBlk) : wallBlk;
        const u = isBlue ? 37 - mx : mx;
        const v = mz;
        const onDriveway = u >= 24 && u <= 26 && v >= 8 && v <= 21;
        const onFrontWalk = u >= 16 && u <= 17 && v >= 8 && v <= 12;
        const inHouse = u >= 11 && u <= 22 && v >= 13 && v <= 24;

        if (inHouse) setVoxel(mx, 0, mz, yFloor);
        else if (onDriveway || onFrontWalk) setVoxel(mx, 0, mz, sidewalk);
        else setVoxel(mx, 0, mz, grass);

        if (u === 23 && v === 8 && blocksById.has('mailbox')) setVoxel(mx, 1, mz, 'mailbox', 2);
        if ((u === 13 || u === 14) && v === 11) setVoxel(mx, 1, mz, 'pine_leaves');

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
              setVoxel(mx, 1, mz, 'wooden_door', df);
              setVoxel(mx, 2, mz, 'wooden_door', df | 8);
              setVoxel(mx, 3, mz, houseWall);
              setVoxel(mx, 4, mz, houseWall);
            } else if (isWin) {
              setVoxel(mx, 1, mz, houseWall);
              setVoxel(mx, 2, mz, glass);
              setVoxel(mx, 3, mz, glass);
              setVoxel(mx, 4, mz, houseWall);
            } else {
              fillCol(mx, 1, 4, mz, houseWall);
            }
          } else {
            const onHallWall = v === 19 && !(u === 16 || u === 17);
            const onBedSplit = u === 17 && v >= 20 && v <= 23 && !(v === 21 || v === 22);
            if (onHallWall || onBedSplit) {
              fillCol(mx, 1, 4, mz, houseWall);
            } else if (!isBlue) {
              if (u === 13 && v === 22) setVoxel(mx, 1, mz, 'bed', 0);
              else if (u === 13 && v === 23) setVoxel(mx, 1, mz, 'bed', 8);
              else if (u === 15 && v === 23) setVoxel(mx, 1, mz, 'safe', 2);
              else if (u === 21 && v === 23) setVoxel(mx, 1, mz, 'chest', 2);
              else if (u === 13 && v === 15) {
                setVoxel(mx, 1, mz, 'desk', 2);
                setVoxel(mx, 2, mz, 'computer', 2);
              } else if (u === 14 && v === 15) setVoxel(mx, 1, mz, 'desk', 2);
              else if (u === 13 && v === 16) setVoxel(mx, 1, mz, 'chair', 0);
              else if ((u === 19 || u === 20) && v === 18) {
                setVoxel(mx, 1, mz, 'bookshelf');
                setVoxel(mx, 2, mz, 'bookshelf');
              } else if (u === 20 && v === 22) setVoxel(mx, 1, mz, 'desk', 0);
            }
            if (showCeiling) {
              const isLight = (u === 16 && v === 16) || (u === 14 && v === 21) || (u === 20 && v === 21);
              setVoxel(mx, 5, mz, isLight ? lightBlk : 'oak_planks', 0, isLight);
            }
          }
        }
        if (showCeiling && u >= 10 && u <= 23 && v >= 12 && v <= 25) {
          const dv = Math.min(v - 12, 25 - v);
          const roofY = 5 + Math.min(4, Math.floor(dv * 0.68));
          if (u === 11 || u === 22) for (let y = 5; y < roofY; y++) setVoxel(mx, y, mz, houseWall);
          setVoxel(mx, roofY, mz, roof);
        }
      }
    }
    if (sectionId === 'lawn') {
      // Corner park tree + bushes
      for (let y = 1; y <= 3; y++) setVoxel(16, y, 16, 'pine_log');
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          setVoxel(16 + dx, 4, 16 + dz, 'pine_leaves');
          if (Math.abs(dx) + Math.abs(dz) <= 1) setVoxel(16 + dx, 5, 16 + dz, 'pine_leaves');
        }
      }
      setVoxel(16, 6, 16, 'pine_leaves');
      setVoxel(11, 1, 21, 'pine_leaves');
      setVoxel(22, 1, 12, 'pine_leaves');
    } else if (sectionId === 'house_pink' || sectionId === 'house_blue') {
      const tx = sectionId === 'house_blue' ? 10 : 27;
      for (let y = 1; y <= 3; y++) setVoxel(tx, y, 25, 'pine_log');
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          setVoxel(tx + dx, 4, 25 + dz, 'pine_leaves');
          if (Math.abs(dx) + Math.abs(dz) <= 1) setVoxel(tx + dx, 5, 25 + dz, 'pine_leaves');
        }
      }
    }
  }

  // =========================================================================
  // 9. TECH SITES ("server_room", "control_panel", "power_room") — 20x20 / 22x22 exact rooms
  // =========================================================================
  else if (bid === 'server_room' || bid === 'control_panel' || bid === 'power_room') {
    const dimSize = bid === 'server_room' ? 20 : 22;
    const maxR = dimSize - 1;
    const mid = Math.floor(dimSize / 2);
    const doorMin = mid - 2;
    const doorMax = mid + 1;
    const roomCeilH = ceilH;
    const conc = floorBlk;
    const bricks = pillarBlk || 'bricks';
    const powerCeil = ceilBlk;
    const pipeBlk = blocksById.has('pipe') ? 'pipe' : bricks;
    const wireBlk = blocksById.has('hanging_wires') ? 'hanging_wires' : pipeBlk;
    const hazard = trimBlk || 'hazard_stripe';
    const rusted = pillarBlk || 'rusted_metal';
    const cracked = floorBlk;
    const waterId = blocksById.has(fluidBlk) ? fluidBlk : 'water';

    for (let rx = 0; rx < dimSize; rx++) {
      for (let rz = 0; rz < dimSize; rz++) {
        const inDoorX = rx >= doorMin && rx <= doorMax;
        const inDoorZ = rz >= doorMin && rz <= doorMax;
        const isWall = rx === 0 || rx === maxR || rz === 0 || rz === maxR;
        const isDoor = ((rx === 0 || rx === maxR) && inDoorZ) || ((rz === 0 || rz === maxR) && inDoorX);
        const onAisle = inDoorX || inDoorZ;

        if (bid === 'power_room') {
          const px = mid;
          const pz = mid;
          const calDx = Math.abs(rx - px);
          const calDz = Math.abs(rz - pz);
          const isJamb =
            isWall &&
            !isDoor &&
            (((rx === 0 || rx === maxR) && (rz === doorMin - 1 || rz === doorMax + 1)) ||
              ((rz === 0 || rz === maxR) && (rx === doorMin - 1 || rx === doorMax + 1)));

          if (isWall && !isDoor) {
            setVoxel(rx, 0, rz, cracked);
            for (let y = 1; y <= roomCeilH; y++) {
              let wb = wallBlk;
              if (isJamb && y <= 4) wb = (y & 1) === 1 ? hazard : rusted;
              else if (y === 1) wb = hash2D(rx, rz, seed + 9601) < 0.78 ? hazard : cracked;
              else if (y === 5 || y === 6) wb = (rx + rz) % 2 === 0 ? rusted : bricks;
              setVoxel(rx, y, rz, wb);
            }
            continue;
          }
          if (isDoor) {
            setVoxel(rx, 0, rz, hazard);
            setVoxel(rx, 5, rz, hazard);
            fillCol(rx, 6, roomCeilH, rz, rusted);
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
          const isFix = ((rx === 7 || rx === maxR - 7) && (rz === 7 || rz === maxR - 7)) || (rx === px && rz === pz - 1);
          if (showCeiling) {
            const cb = isRed ? 'red_flashing_light' : isFix ? lightBlk : rx === 6 || rx === maxR - 6 ? rusted : powerCeil;
            setVoxel(rx, roomCeilH, rz, cb, 0, isRed || isFix);
          }

          let hasPipe = false;
          if ((rz === 4 || rz === maxR - 4 || rx === 4 || rx === maxR - 4) && rx >= 1 && rx <= maxR - 1 && rz >= 1 && rz <= maxR - 1) {
            setVoxel(rx, roomCeilH - 2, rz, pipeBlk, rz === 4 || rz === maxR - 4 ? 1 : 2);
            hasPipe = true;
            if ((rx === 4 && rz === 15) || (rx === 16 && rz === 5)) {
              setVoxel(rx, roomCeilH - 1, rz, pipeBlk, 0);
              setVoxel(rx, roomCeilH - 3, rz, pipeBlk, 0);
            }
          }

          let placedFloor = isPuddle;
          const nearCal = calDx <= 2 && calDz <= 2;
          if (rx === px && rz === pz) {
            setVoxel(rx, 1, rz, 'power_calibrator', 2);
            placedFloor = true;
          } else if ((rx === px - 1 || rx === px + 1) && rz === pz) {
            setVoxel(rx, 1, rz, rusted);
            setVoxel(rx, 2, rz, hazard);
            placedFloor = true;
          } else if (rx >= px - 1 && rx <= px + 1 && rz === pz + 1) {
            if (rx === px) {
              setVoxel(rx, 1, rz, rusted);
              setVoxel(rx, 2, rz, 'control_monitor', 2);
            } else {
              setVoxel(rx, 1, rz, hazard);
              setVoxel(rx, 2, rz, rusted);
              setVoxel(rx, 3, rz, rusted);
            }
            for (let py = 3 + (rx === px ? 0 : 1); py < roomCeilH; py++) setVoxel(rx, py, rz, pipeBlk, 0);
            placedFloor = true;
          } else if ((rx === 1 || rx === maxR - 1) && (rz === 1 || rz === maxR - 1)) {
            setVoxel(rx, 1, rz, hazard);
            for (let py = 2; py <= roomCeilH - 2; py++) setVoxel(rx, py, rz, pipeBlk, 0);
            placedFloor = true;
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
              if (riser) for (let py = 4; py <= roomCeilH - 2; py++) setVoxel(rx, py, rz, pipeBlk, 0);
              placedFloor = true;
            } else if ((rx === 6 && rz === 3) || (rx === maxR - 6 && rz === maxR - 3)) {
              setVoxel(rx, 1, rz, 'workstation', rz < 10 ? 0 : 2);
              placedFloor = true;
            } else if (rx === 6 && rz === maxR - 5) {
              setVoxel(rx, 1, rz, 'desk', 1);
              setVoxel(rx, 2, rz, 'computer', 1);
              placedFloor = true;
            } else if (rx === 7 && rz === maxR - 5) {
              setVoxel(rx, 1, rz, 'chair', 3);
              placedFloor = true;
            } else if (rx === maxR - 5 && (rz === 6 || rz === 7)) {
              for (let h = 0; h < (rz === 6 ? 3 : 2); h++) setVoxel(rx, 1 + h, rz, 'server_rack', 1);
              placedFloor = true;
            }
          }
          if (!isRed && !isFix && !hasPipe && !nearCal && !placedFloor && hash2D(rx, rz, seed + 9501) < 0.35) {
            setVoxel(rx, roomCeilH - 1, rz, wireBlk);
          }
          continue;
        }

        // server_room & control_panel
        setVoxel(rx, 0, rz, conc);
        if (isWall && !isDoor) {
          for (let y = 1; y <= roomCeilH; y++) setVoxel(rx, y, rz, y === 1 || y === 5 ? bricks : wallBlk);
          continue;
        }
        if (isDoor) {
          fillCol(rx, 5, roomCeilH, rz, wallBlk);
          continue;
        }
        const isLight = (rx - 4) % 6 === 0 && (rz - 4) % 6 === 0 && rx > 1 && rx < maxR - 1 && rz > 1 && rz < maxR - 1;
        if (showCeiling) setVoxel(rx, roomCeilH, rz, isLight ? lightBlk : powerCeil, 0, isLight);
        let hasPipe = false;
        if ((rz === 4 || rz === maxR - 4 || rx === 4 || rx === maxR - 4) && rx >= 1 && rx <= maxR - 1 && rz >= 1 && rz <= maxR - 1) {
          setVoxel(rx, roomCeilH - 2, rz, pipeBlk, rz === 4 || rz === maxR - 4 ? 1 : 2);
          hasPipe = true;
        }
        let placed = false;
        if (bid === 'server_room') {
          const nearC = Math.abs(rx - 10) <= 1 && Math.abs(rz - 9) <= 1;
          if (rx === 10 && rz === 9) {
            setVoxel(rx, 1, rz, 'floppy_console', 2);
            placed = true;
          } else if (rx === 10 && rz === 10) {
            fillCol(rx, 1, 3, rz, 'server_rack', 2);
            placed = true;
          } else if (!onAisle && !nearC && rx >= 2 && rx <= maxR - 2 && rz >= 2 && rz <= maxR - 2) {
            const rackCol = rx === 2 || rx === 5 || rx === 6 || rx === 13 || rx === 14 || rx === 17;
            const gapRoll = hash2D(rx, rz, seed + 9301);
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
          if (!isLight && !hasPipe && !nearC && !placed && hash2D(rx, rz, seed + 9501) < 0.25) setVoxel(rx, roomCeilH - 1, rz, wireBlk);
        } else {
          // control_panel
          const px = 11;
          const pz = 11;
          if (rx === px && rz === pz) {
            setVoxel(rx, 1, rz, 'control_panel', 2);
            placed = true;
          } else if ((rx === px - 1 || rx === px + 1) && rz === pz) {
            setVoxel(rx, 1, rz, 'control_monitor', 2);
            placed = true;
          } else if (rx >= px - 1 && rx <= px + 1 && rz === pz + 1) {
            setVoxel(rx, 1, rz, 'server_rack', 2);
            setVoxel(rx, 2, rz, 'control_monitor', 2);
            placed = true;
          } else if (!onAisle) {
            const perim = (rx === 2 || rx === maxR - 2 || rz === 2 || rz === maxR - 2) && rx >= 2 && rx <= maxR - 2 && rz >= 2 && rz <= maxR - 2;
            if (perim && hash2D(rx, rz, seed + 9401) < 0.72) {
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
          if (!isLight && !hasPipe && !placed && hash2D(rx, rz, seed + 9501) < 0.14) setVoxel(rx, roomCeilH - 1, rz, wireBlk);
        }
      }
    }
  }

  // =========================================================================
  // 10. CORRUPTED DREAM ("dream") — castle_keep, spawn_sanctuary, amalgam_void
  // =========================================================================
  else if (bid === 'dream') {
    const castle = floorBlk;
    const pillar = pillarBlk || 'castle_pillar';
    const carpet = trimBlk || 'castle_carpet';
    const cand = lightBlk;

    if (sectionId === 'spawn_sanctuary') {
      for (let wx = -9; wx <= 9; wx++) {
        for (let wz = -9; wz <= 15; wz++) {
          const ax = Math.abs(wx);
          if (wz >= 9) {
            if (ax > 2) continue;
            setVoxel(wx, 0, wz, ax === 0 ? carpet : castle);
            continue;
          }
          setVoxel(wx, 0, wz, ax <= 1 || Math.abs(wz) <= 1 ? carpet : castle);
          if ((ax === 9 || Math.abs(wz) === 9) && !(ax <= 2 && wz >= 8)) {
            setVoxel(wx, 1, wz, ax === 9 && Math.abs(wz) === 9 ? pillar : 'oak_slab');
          }
          if (ax === 4 && Math.abs(wz) === 4) {
            fillCol(wx, 1, 5, wz, pillar);
            if (showCeiling) setVoxel(wx, 6, wz, castle);
          } else if (showCeiling && ax <= 4 && Math.abs(wz) <= 4) {
            setVoxel(wx, 6, wz, castle);
          }
          if (ax === 2 && wz === -6) setVoxel(wx, 1, wz, cand, 0, true);
          if (wx === 0 && wz === -4) setVoxel(wx, 1, wz, 'chest', 0);
        }
      }
    } else if (sectionId === 'amalgam_void') {
      for (let x = -14; x < 14; x++) {
        for (let z = -14; z < 14; z++) {
          const chasm = Math.sin(x * 0.22 + seed) * Math.cos(z * 0.21 - seed) > 0.34;
          if (chasm) continue;
          const frag = Math.floor(hash2D(Math.floor(x / 7), Math.floor(z / 7), seed) * 4);
          const fB = frag === 0 ? 'yellow_floor' : frag === 1 ? 'red_floor' : frag === 2 ? 'white_tile' : castle;
          const wB = frag === 0 ? 'yellow_wall' : frag === 1 ? 'red_wall' : frag === 2 ? 'blue_tile' : pillar;
          setVoxel(x, 0, z, fB);
          if ((Math.abs(x) % 7 === 0 || Math.abs(z) % 7 === 0) && hash2D(x, z, 7903) < 0.55) {
            fillCol(x, 1, 5, z, wB);
          } else if (showCeiling) {
            setVoxel(x, 6, z, fB);
          }
        }
      }
      setVoxel(0, 1, 0, cand, 0, true);
    } else {
      // Exact 43x43 Dream Castle Keep + South carpet bridge (wz: -21..26)
      for (let wx = -21; wx <= 21; wx++) {
        for (let wz = -21; wz <= 26; wz++) {
          const absX = Math.abs(wx);
          const absZ = Math.abs(wz);
          if (wz >= 22) {
            if (absX > 3) continue;
            setVoxel(wx, 0, wz, absX <= 1 ? carpet : castle);
            if (absX === 3) {
              const isPost = wz === 23 || wz === 26;
              setVoxel(wx, 1, wz, isPost ? castle : 'oak_slab');
              if (isPost) setVoxel(wx, 2, wz, cand, 0, true);
            }
            continue;
          }
          const inNave = absX <= 2 && wz >= -17;
          const inCross = absZ <= 2 && absX <= 15;
          const inRoyal = absX <= 5 && wz >= -18 && wz <= -11;
          setVoxel(wx, 0, wz, inNave || inCross || inRoyal ? carpet : castle);

          const inTurret = absX >= 16 && absZ >= 16;
          if (inTurret) {
            const onW = absX === 16 || absX === 21 || absZ === 16 || absZ === 21;
            const door = absX === 16 && absZ === 18;
            if (onW) {
              for (let y = 1; y <= 17; y++) {
                if (door && y <= 3) continue;
                setVoxel(wx, y, wz, absX === 21 && absZ === 21 ? pillar : castle);
              }
              if (((wx + wz) & 1) === 0) setVoxel(wx, 18, wz, castle);
            } else {
              setVoxel(wx, 11, wz, castle);
              if (absX === 18 && absZ === 18) setVoxel(wx, 12, wz, cand, 0, true);
              if (absX === 20 && absZ === 17) fillCol(wx, 1, 11, wz, 'ladder', wx < 0 ? 3 : 1);
            }
            continue;
          }

          if (absX === 21 || absZ === 21) {
            if (wz === 21 && absX <= 2) {
              fillCol(wx, 7, 11, wz, castle);
              continue;
            }
            const buttress = (absX === 21 && absZ % 6 === 0) || (absZ === 21 && absX % 6 === 0) || (wz === 21 && absX === 3);
            const win = (absX === 21 && (absZ === 9 || absZ === 3)) || (absZ === 21 && (absX === 9 || absX === 13));
            for (let y = 1; y <= 11; y++) {
              setVoxel(wx, y, wz, win && y >= 4 && y <= 6 ? 'glass' : buttress ? pillar : castle);
            }
            if (buttress || ((wx + wz) & 1) === 0) setVoxel(wx, 12, wz, castle);
            continue;
          }

          if (showCeiling) {
            const cY = absX <= 7 ? 12 : 10;
            const sky = absX <= 1 && (wz === -14 || wz === 0 || wz === 10);
            setVoxel(wx, cY, wz, sky ? 'glass' : ceilBlk);
          }

          if (wz === -10) {
            if (absX === 4 || absX === 7 || absX === 14) fillCol(wx, 1, 9, wz, pillar);
            else if (absX > 3) fillCol(wx, 1, 9, wz, castle);
            else fillCol(wx, 7, 11, wz, castle);
            continue;
          }
          if (absX === 6 && (wz === -16 || wz === -4 || wz === 4 || wz === 10 || wz === 16)) {
            fillCol(wx, 1, 11, wz, pillar);
            continue;
          }
          if (absX <= 1 && absZ <= 1) {
            setVoxel(wx, 1, wz, castle);
            if (wx === 0 && wz === 0) setVoxel(wx, 2, wz, 'sword_pedestal', 1);
            continue;
          }
          if (absX === 2 && absZ === 2) {
            setVoxel(wx, 1, wz, castle);
            setVoxel(wx, 2, wz, cand, 0, true);
            continue;
          }
          if (wz < -10) {
            if (wx === 0 && wz === -14) setVoxel(wx, 1, wz, 'bed', 2);
            else if (wx === 0 && wz === -15) setVoxel(wx, 1, wz, 'bed', 10);
            else if (absX === 1 && wz === -16) fillCol(wx, 1, 3, wz, 'bookshelf');
            else if (absX === 2 && wz === -15) setVoxel(wx, 1, wz, cand, 0, true);
            else if (absX === 4 && wz === -15) setVoxel(wx, 1, wz, 'chest', 0);
            else if (absX >= 11 && absX <= 13 && wz === -15) {
              setVoxel(wx, 1, wz, 'desk', 0);
              if (absX === 12) setVoxel(wx, 2, wz, cand, 0, true);
            } else if (absX === 12 && wz === -14) setVoxel(wx, 1, wz, 'chair', 0);
            else if (absX === 15 && wz >= -18 && wz <= -13) fillCol(wx, 1, 3, wz, 'bookshelf', wx < 0 ? 3 : 1);
          }
          if (wz >= -6 && wz <= 8 && (wx === -15 || wx === 15) && wz !== 0 && wz !== 1) fillCol(wx, 1, 3, wz, 'bookshelf', wx < 0 ? 3 : 1);
          if (wx === -12 && wz >= -5 && wz <= 5 && wz !== 0) {
            setVoxel(wx, 1, wz, 'oak_planks');
            if (wz === -3 || wz === 3) setVoxel(wx, 2, wz, cand, 0, true);
            else if (wz === 1) setVoxel(wx, 2, wz, 'cake');
          } else if (wx === -10 && (wz === -4 || wz === -2 || wz === 2 || wz === 4)) setVoxel(wx, 1, wz, 'chair', 3);
          else if (wx === 12 && (wz === -4 || wz === 4)) {
            setVoxel(wx, 1, wz, 'desk', 1);
            setVoxel(wx, 2, wz, cand, 0, true);
          } else if (wx === 11 && (wz === -4 || wz === 4)) setVoxel(wx, 1, wz, 'chair', 1);
          else if ((wx === -18 || wx === 18) && (wz === -6 || wz === 6)) setVoxel(wx, 1, wz, 'chest', wx < 0 ? 3 : 1);
        }
      }
    }
  }

  // =========================================================================
  // 11. GRAND HOTEL ("hotel") — lobby, suites, elevator
  // =========================================================================
  else if (bid === 'hotel') {
    const trim = pillarBlk || 'hotel_trim';
    const oak = trimBlk || 'oak_planks';
    if (sectionId === 'elevator') {
      for (let along = -2; along <= 9; along++) {
        for (let side = -5; side <= 5; side++) {
          if (along <= 2 && Math.abs(side) <= 2) {
            const isInt = Math.abs(along) <= 1 && Math.abs(side) <= 1;
            const isDoor = along === 2 && side === 0;
            setVoxel(side, 0, along, isInt || isDoor ? 'elevator_floor' : 'elevator_wall');
            if (isDoor) {
              setVoxel(side, 1, along, 'elevator_door', 0);
              setVoxel(side, 2, along, 'elevator_door', 8);
              fillCol(side, 3, 6, along, 'elevator_wall');
            } else if (isInt) {
              if (along === -1 && side === 0) setVoxel(side, 3, along, 'wall_sconce', 0, true);
              if (showCeiling) fillCol(side, 4, 6, along, 'elevator_wall');
            } else {
              fillCol(side, 1, 6, along, 'elevator_wall');
            }
          } else if (along >= 3) {
            setVoxel(side, 0, along, Math.abs(side) <= 2 ? floorBlk : oak);
            if (along === 3 && side === 1) setVoxel(side, 2, along, 'elevator_button', 0, true);
            if (Math.abs(side) === 5) fillCol(side, 1, 6, along, wallBlk);
            else if (showCeiling) setVoxel(side, 6, along, side === 0 && along === 6 ? 'flashing_light' : ceilBlk);
          }
        }
      }
    } else if (sectionId === 'suites') {
      // Exact 24x24 cell with intersecting corridors and 4 furnished guest suites
      for (let x = 0; x < 24; x++) {
        for (let z = 0; z < 24; z++) {
          const inNS = x >= 9 && x <= 14;
          const inEW = z >= 9 && z <= 14;
          if (inNS || inEW) {
            const runner = (inNS && x >= 10 && x <= 13) || (inEW && z >= 10 && z <= 13);
            setVoxel(x, 0, z, runner ? floorBlk : oak);
            if (showCeiling) setVoxel(x, ceilH, z, x === 11 && z === 11 ? 'flashing_light' : ceilBlk, 0, x === 11 && z === 11);
            if (inNS && x === 9 && (z === 3 || z === 19)) setVoxel(x, 3, z, lightBlk, 3, true);
            if (inNS && x === 14 && (z === 3 || z === 19)) setVoxel(x, 3, z, lightBlk, 1, true);
            if (inEW && z === 9 && (x === 3 || x === 19)) setVoxel(x, 3, z, lightBlk, 0, true);
            continue;
          }
          const inRoomX = (x >= 1 && x <= 7) || (x >= 16 && x <= 22);
          const inRoomZ = (z >= 1 && z <= 7) || (z >= 16 && z <= 22);
          if (inRoomX && inRoomZ) {
            setVoxel(x, 0, z, oak);
            if (showCeiling) setVoxel(x, Math.max(5, ceilH - 1), z, ceilBlk);
          } else {
            const pil = ((x === 8 || x === 15) && (z === 0 || z === 8 || z === 15 || z === 23)) || ((z === 8 || z === 15) && (x === 0 || x === 23));
            fillCol(x, 1, ceilH, z, pil ? trim : wallBlk);
          }
        }
      }
      // Stamp NW, NE, SW, SE deluxe guest suites
      const stampGuestSuite = (ox: number, oz: number, parlour = false) => {
        for (let rz = 2; rz <= 5; rz++) for (let rx = 1; rx <= 5; rx++) setVoxel(ox + rx, 0, oz + rz, floorBlk);
        delVoxel(ox + 3, 1, oz + 7);
        delVoxel(ox + 3, 2, oz + 7);
        delVoxel(ox + 3, 3, oz + 7);
        setVoxel(ox + 3, 1, oz + 7, 'wooden_door', 2 | 16);
        setVoxel(ox + 3, 2, oz + 7, 'wooden_door', 2 | 8 | 16);
        if (!parlour) {
          setVoxel(ox + 1, 1, oz + 1, 'bed', 2);
          setVoxel(ox + 1, 1, oz + 0, 'bed', 10);
          setVoxel(ox + 2, 1, oz + 0, 'desk', 0);
          setVoxel(ox + 2, 2, oz + 0, 'candelabra', 0, true);
          setVoxel(ox + 3, 3, oz + 0, 'wall_sconce', 0, true);
          setVoxel(ox + 1, 3, oz + 0, 'painting', 4);
          setVoxel(ox + 5, 1, oz + 0, 'desk', 0);
          setVoxel(ox + 5, 2, oz + 0, 'computer', 2);
          setVoxel(ox + 5, 1, oz + 1, 'chair', 0);
          setVoxel(ox + 0, 1, oz + 3, 'bookshelf', 3);
          setVoxel(ox + 0, 2, oz + 3, 'bookshelf', 3);
          setVoxel(ox + 6, 1, oz + 4, 'chest', 1);
          setVoxel(ox + 6, 1, oz + 2, 'safe', 1);
        } else {
          setVoxel(ox + 5, 1, oz + 1, 'bed', 2);
          setVoxel(ox + 5, 1, oz + 0, 'bed', 10);
          setVoxel(ox + 4, 1, oz + 0, 'desk', 0);
          setVoxel(ox + 4, 2, oz + 0, 'candelabra', 0, true);
          setVoxel(ox + 1, 1, oz + 3, oak);
          setVoxel(ox + 1, 2, oz + 3, 'cake');
          setVoxel(ox + 1, 1, oz + 2, 'chair', 2);
          setVoxel(ox + 1, 1, oz + 4, 'chair', 0);
          setVoxel(ox + 6, 1, oz + 5, 'chest', 1);
        }
      };
      stampGuestSuite(1, 1, false);
      stampGuestSuite(16, 1, true);
      stampGuestSuite(1, 16, false);
      stampGuestSuite(16, 16, true);
    } else {
      // Exact 23x23 Grand Hotel Lobby (-11..11)
      const lobbyH = Math.max(7, ceilH + 1);
      for (let wx = -11; wx <= 11; wx++) {
        for (let wz = -11; wz <= 11; wz++) {
          const onRunner = Math.abs(wx) <= 3 || (wz >= -3 && wz <= 2);
          setVoxel(wx, 0, wz, onRunner ? floorBlk : oak);
          const onPerim = wx === -11 || wx === 11 || wz === -11 || wz === 11;
          const isExit = (wx === 11 && wz >= -3 && wz <= 2) || (wx === -11 && wz >= -3 && wz <= 2) || (wz === 11 && wx >= -3 && wx <= 2);
          if (onPerim) {
            if (isExit) {
              fillCol(wx, 5, lobbyH, wz, trim);
            } else {
              const isCorner = Math.abs(wx) === 11 && Math.abs(wz) === 11;
              const isFrame = ((wx === -11 || wx === 11) && (wz === -4 || wz === 3)) || (wz === 11 && (wx === -4 || wx === 3));
              fillCol(wx, 1, lobbyH, wz, isCorner || isFrame ? trim : wallBlk);
            }
            continue;
          }
          if (showCeiling) {
            const isLight = (wx === -5 || wx === 5) && (wz === -5 || wz === 5);
            setVoxel(wx, lobbyH, wz, isLight ? 'flashing_light' : ceilBlk, 0, isLight);
          }
          if ((wx === -5 || wx === 5) && (wz === -5 || wz === 5)) {
            fillCol(wx, 1, lobbyH - 1, wz, trim);
            continue;
          }
          if (wz === -10 && (wx === -4 || wx === 4)) setVoxel(wx, 3, wz, lightBlk, 0, true);
          else if (wz === 10 && (wx === -7 || wx === 7)) setVoxel(wx, 3, wz, lightBlk, 2, true);
          else if (wx === -10 && (wz === -7 || wz === 6)) setVoxel(wx, 3, wz, lightBlk, 3, true);
          else if (wx === 10 && (wz === -7 || wz === 6)) setVoxel(wx, 3, wz, lightBlk, 1, true);
          else if (wz === -10 && (wx === -8 || wx === 7)) setVoxel(wx, 3, wz, 'painting', Math.abs(wx) % 4 << 2);

          if (wx === -6 && wz >= -4 && wz <= 2) {
            setVoxel(wx, 1, wz, trim);
            if (wz === -4 || wz === 2) setVoxel(wx, 2, wz, 'candelabra', 0, true);
          } else if ((wx === -7 || wx === -8) && wz === 2) setVoxel(wx, 1, wz, trim);
          else if (wx === -7 && wz === -1) {
            setVoxel(wx, 1, wz, 'desk', 1);
            setVoxel(wx, 2, wz, 'computer', 3);
          } else if (wx === -8 && wz === -1) setVoxel(wx, 1, wz, 'chair', 1);
          else if (wx === -9 && wz === -3) setVoxel(wx, 1, wz, 'chest', 3);
          else if (wx === -10 && wz >= -3 && wz <= 1) {
            fillCol(wx, 1, 3, wz, 'bookshelf', 3);
          } else if (wx === 8 && wz === 0) {
            setVoxel(wx, 1, wz, 'desk', 0);
            setVoxel(wx, 2, wz, 'candelabra', 0, true);
          } else if (wx === 8 && (wz === -2 || wz === 2)) setVoxel(wx, 1, wz, 'chair', wz < 0 ? 2 : 0);
          else if (wx === 10 && (wz === -8 || wz === -7 || wz === 6 || wz === 7)) fillCol(wx, 1, 2, wz, 'bookshelf', 1);
          else if (wx === 9 && wz === -10) {
            setVoxel(wx, 1, wz, 'vending_machine', 0);
            setVoxel(wx, 2, wz, 'vending_machine', 8);
          }
        }
      }
    }
  }

  // =========================================================================
  // 12. NEON ARCADE ("arcade") — Exact Multi-Room Arcade Complex
  // =========================================================================
  else if (bid === 'arcade') {
    const rooms = [
      { x0: -8, x1: 8, z0: -7, z1: 7 },     // Main hall
      { x0: -19, x1: -10, z0: -5, z1: 5 },  // Prize Lounge
      { x0: -6, x1: 7, z0: 9, z1: 18 },     // VIP Pit
      { x0: 10, x1: 18, z0: -4, z1: 4 },    // Side Cabinet Alcove
    ];
    const portals = [
      { x0: -9, x1: -9, z0: -2, z1: 2 },
      { x0: -2, x1: 2, z0: 8, z1: 8 },
      { x0: 9, x1: 9, z0: -1, z1: 2 },
    ];
    const inFloor = (x: number, z: number) =>
      rooms.some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) ||
      portals.some((p) => x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1);

    const trim = pillarBlk || 'arcade_trim';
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
          for (let y = 0; y <= ceilH; y++) setVoxel(x, y, z, y === ceilH - 1 ? trim : wallBlk);
        } else if (floor) {
          setVoxel(x, 0, z, floorBlk);
          if (showCeiling) {
            const isLight = x % 6 === 0 && z % 6 === 0;
            setVoxel(x, ceilH, z, isLight ? lightBlk : ceilBlk, 0, isLight);
          } else if (hash2D(x, z, seed + 9671) < 0.09 && blocksById.has('hanging_wires')) {
            setVoxel(x, ceilH - 1, z, 'hanging_wires');
          }
        }
      }
    }
    const addCab = (x: number, z: number, facing: number, variant: number) => {
      const m = (facing & 3) | ((variant & 3) << 4);
      setVoxel(x, 1, z, 'arcade_machine', m);
      setVoxel(x, 2, z, 'arcade_machine', m | 8);
    };
    const addVend = (x: number, z: number, facing: number) => {
      setVoxel(x, 1, z, 'vending_machine', facing & 3);
      setVoxel(x, 2, z, 'vending_machine', (facing & 3) | 8);
    };
    // Center island & Main wall cabinets
    for (const dx of [-3, 3]) {
      addCab(dx, -1, 2, Math.abs(dx));
      addCab(dx, 0, 0, Math.abs(dx) + 1);
    }
    for (let x = -6; x <= 6; x += 2) {
      if (Math.abs(x) <= 2) continue;
      addCab(x, -7, 0, Math.abs(x));
      addCab(x, 7, 2, Math.abs(x) + 2);
    }
    // Prize lounge
    addVend(-19, -3, 3);
    addVend(-19, -1, 3);
    addCab(-19, 3, 3, 2);
    addCab(-16, -5, 0, 1);
    addCab(-14, -5, 0, 3);
    setVoxel(-15, 1, 5, 'desk', 2);
    setVoxel(-13, 1, 5, 'chair', 1);
    // VIP pit
    for (let x = -4; x <= 5; x += 2) {
      if (Math.abs(x) <= 2) continue;
      addCab(x, 18, 2, Math.abs(x));
    }
    addCab(-3, 13, 3, 0);
    addCab(-2, 13, 1, 2);
    addCab(3, 13, 3, 1);
    addCab(4, 13, 1, 3);
    // Side bay
    addCab(18, -3, 1, 0);
    addCab(18, -1, 1, 1);
    addCab(18, 1, 1, 2);
    addVend(18, 3, 1);
  }

  // =========================================================================
  // 13. CORPORATE OFFICE ("office") — Full 56x50 + NW / NE / SW / SE Wings
  // =========================================================================
  else if (bid === 'office') {
    const W = 56;
    const D = 50;
    const size = W * D;
    const fType = new Uint8Array(size).fill(1);
    const wType = new Uint8Array(size);
    const lMask = new Uint8Array(size);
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

    let x0 = 0;
    let x1 = W - 1;
    let z0 = 0;
    let z1 = D - 1;
    if (sectionId === 'wing_reception') { x1 = 26; z1 = 24; }
    else if (sectionId === 'wing_bullpen') { x0 = 28; z1 = 24; }
    else if (sectionId === 'wing_break') { x1 = 26; z0 = 25; }
    else if (sectionId === 'wing_exec') { x0 = 28; z0 = 25; }

    const cubBlk = trimBlk || 'cubicle_wall';
    const pilBlk = pillarBlk || 'pillar';
    const offH = ceilH;

    for (let oz = z0; oz <= z1; oz++) {
      for (let ox = x0; ox <= x1; ox++) {
        const fc = fType[idx(ox, oz)];
        const wc = wType[idx(ox, oz)];
        setVoxel(ox, 0, oz, fc === 2 ? 'white_tile' : fc === 3 ? 'blue_tile' : fc === 4 ? 'oak_planks' : floorBlk);
        if (wc === 1) fillCol(ox, 1, offH, oz, wallBlk);
        else if (wc === 2) {
          fillCol(ox, 1, offH - 1, oz, pilBlk);
          if (showCeiling) setVoxel(ox, offH, oz, wallBlk);
        } else if (wc === 3) {
          setVoxel(ox, 1, oz, wallBlk);
          setVoxel(ox, 2, oz, 'glass');
          setVoxel(ox, 3, oz, 'glass');
          fillCol(ox, 4, offH, oz, wallBlk);
        } else if (wc === 4) {
          setVoxel(ox, 1, oz, cubBlk);
          setVoxel(ox, 2, oz, 'glass');
          if (showCeiling) setVoxel(ox, offH, oz, ceilBlk);
        } else if (wc === 5) {
          fillCol(ox, 3, offH, oz, wallBlk);
        } else if (wc === 6) {
          setVoxel(ox, 4, oz, 'glass');
          fillCol(ox, 5, offH, oz, wallBlk);
        } else if (showCeiling) {
          const isLight = lMask[idx(ox, oz)] === 1;
          setVoxel(ox, offH, oz, isLight ? lightBlk : ceilBlk, 0, isLight);
        }
      }
    }

    const pSet = (ox: number, oz: number, y: number, id: string, meta = 0) => {
      if (ox >= x0 && ox <= x1 && oz >= z0 && oz <= z1) setVoxel(ox, y, oz, id, meta);
    };
    const addDesk = (dx: number, dz: number, side: 'N' | 'S' | 'E' | 'W', comp = true) => {
      const f = side === 'N' ? 0 : side === 'E' ? 1 : side === 'S' ? 2 : 3;
      const opp = (f + 2) & 3;
      pSet(dx, dz, 1, 'desk', f);
      if (comp) pSet(dx, dz, 2, 'computer', f);
      pSet(dx + (side === 'E' ? 1 : side === 'W' ? -1 : 0), dz + (side === 'S' ? 1 : side === 'N' ? -1 : 0), 1, 'chair', opp);
    };
    // Reception & Conf & Director (NW)
    pSet(15, 9, 1, 'desk', 1);
    addDesk(16, 9, 'S');
    pSet(17, 9, 1, 'desk', 2);
    pSet(20, 3, 1, 'chair', 2);
    pSet(21, 3, 1, 'chair', 2);
    pSet(14, 2, 1, 'water_cooler', 2);
    pSet(24, 2, 1, 'vending_machine', 1);
    pSet(24, 2, 2, 'vending_machine', 9);
    for (let tx = 4; tx <= 8; tx++) {
      pSet(tx, 6, 1, 'desk', 2);
      pSet(tx, 7, 1, 'desk', 0);
    }
    pSet(4, 6, 2, 'computer', 1);
    for (let cx = 5; cx <= 8; cx++) {
      pSet(cx, 5, 1, 'chair', 2);
      pSet(cx, 8, 1, 'chair', 0);
    }
    pSet(4, 18, 1, 'desk', 1);
    pSet(4, 18, 2, 'computer', 3);
    pSet(3, 18, 1, 'chair', 1);
    // Bullpen 9 pods (NE)
    for (const pz0 of [3, 9, 15]) {
      for (const px0 of [33, 39, 45]) {
        for (let dpz = 0; dpz < 4; dpz++) {
          for (let dpx = 0; dpx < 5; dpx++) {
            const onEdge = dpx === 0 || dpx === 4 || dpz === 0 || dpz === 3;
            const gap = dpz === 3 && (dpx === 2 || dpx === 3);
            if (onEdge && !gap) {
              pSet(px0 + dpx, pz0 + dpz, 1, cubBlk);
              if ((dpx === 0 || dpx === 4) && (dpz === 0 || dpz === 3)) pSet(px0 + dpx, pz0 + dpz, 2, cubBlk);
            }
          }
        }
        pSet(px0 + 1, pz0 + 1, 1, 'desk', 2);
        addDesk(px0 + 2, pz0 + 1, 'S');
        pSet(px0 + 3, pz0 + 1, 1, 'filing_cabinet', 2);
      }
    }
    pSet(54, 7, 1, 'water_cooler', 3);
    pSet(54, 15, 1, 'water_cooler', 3);
    // Breakroom & Server Closet (SW)
    pSet(24, 30, 1, 'vending_machine', 1);
    pSet(24, 30, 2, 'vending_machine', 9);
    pSet(24, 32, 1, 'vending_machine', 1);
    pSet(24, 32, 2, 'vending_machine', 9);
    pSet(16, 32, 1, 'desk', 1);
    pSet(15, 32, 1, 'chair', 1);
    pSet(17, 32, 1, 'chair', 3);
    for (let cx = 15; cx <= 19; cx++) pSet(cx, 37, 1, 'oak_planks');
    pSet(17, 37, 2, 'cake');
    for (const sz of [41, 43, 45]) {
      pSet(3, sz, 1, 'server_rack', 3);
      pSet(3, sz, 2, 'server_rack', 3);
      pSet(7, sz, 1, 'server_rack', 1);
      pSet(7, sz, 2, 'server_rack', 1);
    }
    // Exec Offices (SE)
    addDesk(34, 30, 'S');
    addDesk(51, 30, 'W');
    addDesk(34, 45, 'N');
    addDesk(50, 44, 'W');
    pSet(45, 32, 1, 'safe', 3);
    pSet(39, 31, 1, 'chest', 1);
  }

  // =========================================================================
  // 14. CUSTOM PROCEDURAL BIOMES — driven cleanly by ALL biome parameters
  // =========================================================================
  else {
    const waterId = blocksById.has(fluidBlk) ? fluidBlk : 'water';
    const W = sectionId === 'overview' ? 32 : 24;
    const h = Math.max(4, ceilH);
    const cell = Math.max(5, Math.min(20, corridorScale));

    if (sectionId === 'hall_room') {
      for (let x = 0; x < W; x++) {
        for (let z = 0; z < W; z++) {
          const onRim = x === 0 || z === 0 || x === W - 1 || z === W - 1;
          const door = (x >= 10 && x <= 13) || (z >= 10 && z <= 13);
          const isPillar = pillarDensity > 0.1 && (x % 6 === 5 && z % 6 === 5) && !onRim;
          const inBasin = waterLevel > 0 && x >= 7 && x <= 16 && z >= 7 && z <= 16;
          const isVoid = !inBasin && voidChance > 0.15 && x >= 15 && x <= 18 && z >= 4 && z <= 7;
          if (isVoid) continue;
          if (onRim && !door) fillCol(x, 0, h, z, wallBlk);
          else if (inBasin) {
            setVoxel(x, 0, z, trimBlk || floorBlk);
            if (!biome.outdoor) for (let wy = 1; wy <= Math.min(2, waterLevel); wy++) setVoxel(x, wy, z, waterId);
            else setVoxel(x, 1, z, waterId);
          } else {
            setVoxel(x, 0, z, floorBlk);
            if (isPillar) fillCol(x, 1, h - 1, z, pillarBlk);
          }
          if (showCeiling && !biome.outdoor && !(onRim && !door)) {
            const isL = x % lightSpacing === 2 && z % lightSpacing === 2;
            setVoxel(x, h, z, isL ? lightBlk : ceilBlk, 0, isL);
          }
        }
      }
    } else if (sectionId === 'prop_cluster') {
      for (let x = 0; x < W; x++) {
        for (let z = 0; z < W; z++) {
          setVoxel(x, 0, z, floorBlk);
          if ((x === 0 || z === 0 || x === W - 1 || z === W - 1) && !(x >= 10 && x <= 13) && !(z >= 10 && z <= 13)) {
            fillCol(x, 1, h, z, wallBlk);
          } else if ((x === 4 || x === 19) && (z === 4 || z === 19)) {
            fillCol(x, 1, h - 1, z, pillarBlk);
          } else if (showCeiling && !biome.outdoor) {
            const isL = x % lightSpacing === 2 && z % lightSpacing === 2;
            setVoxel(x, h, z, isL ? lightBlk : ceilBlk, 0, isL);
          }
        }
      }
      if (propDensity > 0.1) {
        if (blocksById.has('chest')) setVoxel(6, 1, 6, 'chest', 0);
        if (blocksById.has('desk')) setVoxel(12, 1, 8, 'desk', 2);
        if (blocksById.has('chair')) setVoxel(12, 1, 9, 'chair', 0);
        if (blocksById.has(trimBlk)) setVoxel(17, 1, 6, trimBlk);
      }
    } else {
      // Overview / Corridors procedural generator driven by wallDensity, corridorScale, corridorWidth, waterLevel, voidChance
      for (let x = 0; x < W; x++) {
        for (let z = 0; z < W; z++) {
          const gx = Math.floor(x / cell);
          const gz = Math.floor(z / cell);
          const lx = x % cell;
          const lz = z % cell;
          const inHall = x >= W - 14 && x <= W - 3 && z >= W - 14 && z <= W - 3 && sectionId === 'overview';
          const isVoid = !inHall && voidChance > 0.2 && x >= 10 && x <= 13 && z >= 4 && z <= 7;
          if (isVoid) continue;
          const isWater = inHall && waterLevel > 0 && x >= W - 11 && x <= W - 6 && z >= W - 11 && z <= W - 6;
          if (isWater) {
            setVoxel(x, 0, z, trimBlk || floorBlk);
            setVoxel(x, 1, z, waterId);
          } else {
            setVoxel(x, 0, z, floorBlk);
          }
          const cMin = Math.max(1, Math.floor((cell - corridorW) / 2));
          const cMax = Math.min(cell - 2, cMin + corridorW - 1);
          const onLine = lx < cMin || lx > cMax || lz < cMin || lz > cMax;
          const isWall = !inHall && !isWater && (x === 0 || z === 0 || (onLine && hash2D(gx, gz, seed + Math.round(wallDensity * 100)) < wallDensity * 1.4));
          if (isWall) {
            fillCol(x, 1, biome.outdoor ? 3 : h - 1, z, wallBlk);
          } else if (inHall && (x === W - 13 || x === W - 4) && (z === W - 13 || z === W - 4)) {
            fillCol(x, 1, h - 1, z, pillarBlk);
          } else if (showCeiling && !biome.outdoor) {
            const isL = x % lightSpacing === 2 && z % lightSpacing === 2;
            setVoxel(x, h, z, isL ? lightBlk : ceilBlk, 0, isL);
          }
        }
      }
    }
  }

  // Stamp any custom/modded structures explicitly targeted at this biome!
  const customBiomesMatches = allStructures.filter(
    (s) =>
      s.placement?.enabled &&
      Array.isArray(s.placement.biomes) &&
      s.placement.biomes.includes(biome.id) &&
      !FALLBACK_STRUCTURES[s.id]
  );
  if (stampStructures && customBiomesMatches.length > 0) {
    const struct = customBiomesMatches[Math.abs(seed) % customBiomesMatches.length];
    if (struct) {
      let sumX = 0;
      let sumZ = 0;
      let cnt = 0;
      for (const v of gridMap.values()) {
        sumX += v.x;
        sumZ += v.z;
        cnt++;
      }
      const cx = cnt > 0 ? Math.round(sumX / cnt) : 12;
      const cz = cnt > 0 ? Math.round(sumZ / cnt) : 12;
      const [W = 1, , D = 1] = struct.size || [1, 1, 1];
      stampStruct(struct, cx - Math.floor(W / 2), 1 + Number(struct.placement?.yOffset || 0), cz - Math.floor(D / 2), 0);
    }
  }

  const voxels = Array.from(gridMap.values());
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const v of voxels) {
    if (v.x < minX) minX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.z < minZ) minZ = v.z;
    if (v.x > maxX) maxX = v.x;
    if (v.y > maxY) maxY = v.y;
    if (v.z > maxZ) maxZ = v.z;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    minZ = 0;
    maxX = 24;
    maxY = ceilH;
    maxZ = 24;
  }

  return {
    voxels,
    stampedNames,
    boundsMin: [minX, minY, minZ],
    boundsMax: [maxX, maxY, maxZ],
    previewHeight: ceilH,
  };
}
