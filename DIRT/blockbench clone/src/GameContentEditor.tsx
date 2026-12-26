import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  ChevronRight,
  Code2,
  Database,
  Download,
  ExternalLink,
  Flame,
  Hammer,
  Package,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Skull,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { downloadJsonFile } from './fileIO';
import type {
  BlockFaceSpec,
  EntityLootEntry,
  GameBlockDef,
  GameCatalog,
  GameEntityDef,
  GameItemDef,
  ModCatalog,
} from './types';

export type ContentSubTab = 'blocks' | 'entities' | 'items' | 'particles' | 'recipes';

export interface ImportedContentItem {
  id: number;
  subTab: ContentSubTab;
  file: string;
  data: unknown;
}

interface GameContentEditorProps {
  catalog: GameCatalog | null;
  modCatalog: ModCatalog | null;
  hasGameFolder: boolean;
  externalSelect?: { subTab: ContentSubTab; id?: string } | null;
  importedItem?: ImportedContentItem | null;
  onShowToast: (text: string, isError?: boolean) => void;
  onRefreshAll: () => Promise<void>;
  onOpenModelInStudio?: (req: {
    label: string;
    modelFile: string;
    animFile?: string;
    blockDef?: GameBlockDef;
    entityDef?: GameEntityDef;
    itemDef?: GameItemDef;
  }) => void;
}

interface RecipeData {
  type: 'velum:crafting_shaped' | 'velum:crafting_shapeless' | string;
  pattern?: string[];
  key?: Record<string, { item: string }>;
  ingredients?: Array<{ item: string }>;
  result: { item: string; count?: number };
  [key: string]: unknown;
}

interface ParticleData {
  format_version?: string;
  particle_effect: {
    description: {
      identifier: string;
      basic_render_parameters?: {
        material?: string;
        texture?: string;
      };
    };
    components: Record<string, any>;
  };
  [key: string]: unknown;
}

function rgb01ToHex(rgb?: [number, number, number]): string {
  if (!rgb || rgb.length < 3) return '#cbd5e1';
  const r = Math.max(0, Math.min(255, Math.round((rgb[0] ?? 0.8) * 255)));
  const g = Math.max(0, Math.min(255, Math.round((rgb[1] ?? 0.8) * 255)));
  const b = Math.max(0, Math.min(255, Math.round((rgb[2] ?? 0.8) * 255)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [1, 1, 1];
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [Number(r.toFixed(3)), Number(g.toFixed(3)), Number(b.toFixed(3))];
}

function argbToCss(hexStr: string): { css: string; alpha: number } {
  const clean = (hexStr || '#ffffffff').replace('#', '');
  if (clean.length === 8) {
    const a = parseInt(clean.slice(0, 2), 16) / 255;
    const r = parseInt(clean.slice(2, 4), 16);
    const g = parseInt(clean.slice(4, 6), 16);
    const b = parseInt(clean.slice(6, 8), 16);
    return { css: `rgba(${r},${g},${b},${a.toFixed(3)})`, alpha: a };
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return { css: `rgb(${r},${g},${b})`, alpha: 1 };
  }
  return { css: 'rgba(255,255,255,1)', alpha: 1 };
}

function normalizeBoxArray(raw?: number[] | number[][] | null): [number, number, number, number, number, number] {
  if (!raw) return [0, 0, 0, 1, 1, 1];
  if (Array.isArray(raw[0])) {
    const first = raw[0] as number[];
    return [first[0] ?? 0, first[1] ?? 0, first[2] ?? 0, first[3] ?? 1, first[4] ?? 1, first[5] ?? 1];
  }
  const flat = raw as number[];
  return [flat[0] ?? 0, flat[1] ?? 0, flat[2] ?? 0, flat[3] ?? 1, flat[4] ?? 1, flat[5] ?? 1];
}

function parseRange(val: unknown, fallbackMin: number, fallbackMax: number): [number, number] {
  if (Array.isArray(val) && val.length >= 2) {
    return [Number(val[0]) || fallbackMin, Number(val[1]) || fallbackMax];
  }
  const n = Number(val);
  if (Number.isFinite(n)) return [n, n];
  return [fallbackMin, fallbackMax];
}

// ============================================================================
// Live Bedrock Particle Canvas Simulator
// ============================================================================
const ParticlePreviewCanvas: React.FC<{ particle: ParticleData }> = ({ particle }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [playing, setPlaying] = useState(true);
  const [burstSeed, setBurstSeed] = useState(1);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const comps = particle.particle_effect?.components || {};
    const mat = particle.particle_effect?.description?.basic_render_parameters?.material || 'particles_alpha';
    const [countMin, countMax] = parseRange(
      comps['velum:emitter_rate_instant']?.num_particles ??
        comps['velum:emitter_rate_steady']?.spawn_rate ??
        [4, 8],
      4,
      8
    );
    const isSteady = Boolean(comps['velum:emitter_rate_steady']);
    const [lifeMin, lifeMax] = parseRange(
      comps['velum:particle_lifetime_expression']?.max_lifetime,
      0.5,
      1.2
    );
    const [spdMin, spdMax] = parseRange(comps['velum:particle_initial_speed'], 1.2, 2.5);
    const accel = (comps['velum:particle_motion_dynamic']?.linear_acceleration || [0, -6, 0]) as [
      number,
      number,
      number,
    ];
    const drag = Number(comps['velum:particle_motion_dynamic']?.linear_drag_coefficient ?? 1.0);
    const colComp = comps['velum:particle_motion_collision'];
    const collideEnabled = Boolean(colComp?.enabled);
    const restitution = Number(colComp?.coefficient_of_restitution ?? 0.4);
    const sizeArr = (comps['velum:particle_appearance_billboard']?.size || [0.15, 0.15]) as [
      number,
      number,
    ];
    const gradObj = comps['velum:particle_appearance_tinting']?.color?.gradient || {
      '0.0': '#ffffffff',
      '1.0': '#00ffffff',
    };
    const stops = Object.entries(gradObj)
      .map(([k, v]) => ({ t: Number(k), c: String(v) }))
      .sort((a, b) => a.t - b.t);

    interface SimParticle {
      x: number;
      y: number;
      vx: number;
      vy: number;
      age: number;
      maxLife: number;
    }

    const particles: SimParticle[] = [];
    const spawnOne = () => {
      const spd = spdMin + Math.random() * Math.max(0.05, spdMax - spdMin);
      const angle = (Math.random() - 0.5) * Math.PI * 1.4 - Math.PI / 2;
      const life = Math.max(0.12, lifeMin + Math.random() * Math.max(0.05, lifeMax - lifeMin));
      particles.push({
        x: (Math.random() - 0.5) * 0.25,
        y: 0.4,
        vx: Math.cos(angle) * spd,
        vy: -Math.sin(angle) * spd,
        age: 0,
        maxLife: life,
      });
    };

    const initialBurst = isSteady ? Math.max(2, Math.round(countMin / 3)) : Math.max(1, Math.round((countMin + countMax) / 2));
    for (let i = 0; i < initialBurst; i++) spawnOne();

    let raf = 0;
    let lastT = performance.now();
    let accumSpawn = 0;
    let burstCooldown = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
      lastT = now;

      if (playing) {
        if (isSteady) {
          accumSpawn += dt * Math.max(2, countMin);
          while (accumSpawn >= 1 && particles.length < 180) {
            spawnOne();
            accumSpawn -= 1;
          }
        } else {
          burstCooldown += dt;
          if (particles.length === 0 || burstCooldown > Math.max(0.9, lifeMax + 0.3)) {
            burstCooldown = 0;
            const n = Math.max(1, Math.round(countMin + Math.random() * (countMax - countMin)));
            for (let i = 0; i < n; i++) spawnOne();
          }
        }

        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i];
          p.age += dt;
          if (p.age >= p.maxLife) {
            particles.splice(i, 1);
            continue;
          }
          p.vx += (accel[0] ?? 0) * dt;
          p.vy += (accel[1] ?? -6) * dt;
          const damp = Math.max(0, 1 - drag * dt);
          p.vx *= damp;
          p.vy *= damp;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (collideEnabled && p.y < 0) {
            p.y = 0;
            p.vy = Math.abs(p.vy) * restitution;
            p.vx *= 0.8;
          }
        }
      }

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#090b10';
      ctx.fillRect(0, 0, w, h);

      // Ground plane grid
      const groundY = h * 0.78;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(24, groundY);
      ctx.lineTo(w - 24, groundY);
      ctx.stroke();

      // Origin marker
      const cx = w * 0.5;
      const scale = 68;
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.4)';
      ctx.beginPath();
      ctx.arc(cx, groundY - 0.4 * scale, 5, 0, Math.PI * 2);
      ctx.stroke();

      ctx.save();
      if (mat === 'particles_add') {
        ctx.globalCompositeOperation = 'lighter';
      }

      for (const p of particles) {
        const u = Math.max(0, Math.min(1, p.age / p.maxLife));
        let chosen = stops[0]?.c || '#ffffffff';
        for (const s of stops) {
          if (u >= s.t) chosen = s.c;
        }
        const { css, alpha } = argbToCss(chosen);
        const fade = stops.length <= 1 ? 1 - u : alpha;
        const px = cx + p.x * scale;
        const py = groundY - p.y * scale;
        const radius = Math.max(2.5, Math.min(28, ((sizeArr[0] + sizeArr[1]) * 0.5) * scale * 0.75));
        ctx.globalAlpha = Math.max(0, Math.min(1, fade));
        ctx.fillStyle = css;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      ctx.fillStyle = 'rgba(148,163,184,0.6)';
      ctx.font = '11px ui-monospace, monospace';
      ctx.fillText(`Active: ${particles.length} · Blend: ${mat}`, 12, 20);

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [particle, playing, burstSeed]);

  return (
    <div className="flex flex-col items-center justify-center w-full max-w-lg gap-3">
      <div className="w-full rounded-xl overflow-hidden border border-white/10 bg-[#090b10] shadow-2xl">
        <canvas ref={canvasRef} width={500} height={320} className="w-full h-auto block" />
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
        >
          {playing ? <Pause className="w-3.5 h-3.5 text-amber-400" /> : <Play className="w-3.5 h-3.5 text-emerald-400" />}
          {playing ? 'Pause' : 'Play'}
        </button>
        <button
          type="button"
          onClick={() => setBurstSeed((s) => s + 1)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
        >
          <RotateCcw className="w-3.5 h-3.5 text-cyan-400" />
          Trigger Burst
        </button>
      </div>
    </div>
  );
};

// ============================================================================
// Main GameContentEditor
// ============================================================================
export const GameContentEditor: React.FC<GameContentEditorProps> = ({
  catalog,
  modCatalog,
  hasGameFolder,
  externalSelect,
  importedItem,
  onShowToast,
  onRefreshAll,
  onOpenModelInStudio,
}) => {
  const [subTab, setSubTab] = useState<ContentSubTab>('blocks');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
  const [rawJsonDraft, setRawJsonDraft] = useState('');

  // Local editable caches so File-Only edits & new creations persist across tab switches
  const [localBlocks, setLocalBlocks] = useState<GameBlockDef[]>([]);
  const [localEntities, setLocalEntities] = useState<GameEntityDef[]>([]);
  const [localItems, setLocalItems] = useState<Array<{ file: string; isArray: boolean; item: GameItemDef }>>([]);
  const [localParticles, setLocalParticles] = useState<Array<{ file: string; data: ParticleData }>>([]);
  const [localRecipes, setLocalRecipes] = useState<Array<{ file: string; data: RecipeData }>>([]);

  const [selectedId, setSelectedId] = useState<string>('');
  const [activeBlockDraft, setActiveBlockDraft] = useState<GameBlockDef | null>(null);
  const [activeEntityDraft, setActiveEntityDraft] = useState<GameEntityDef | null>(null);
  const [activeItemDraft, setActiveItemDraft] = useState<{ file: string; isArray: boolean; item: GameItemDef } | null>(null);
  const [activeParticleDraft, setActiveParticleDraft] = useState<{ file: string; data: ParticleData } | null>(null);
  const [activeRecipeDraft, setActiveRecipeDraft] = useState<{ file: string; data: RecipeData } | null>(null);
  const [activeSymbolBrush, setActiveSymbolBrush] = useState<string>('A');

  // Sync catalog into local lists when refreshed from disk
  useEffect(() => {
    if (catalog?.blocks) {
      setLocalBlocks(structuredClone(catalog.blocks));
    }
    if (catalog?.entities) {
      setLocalEntities(structuredClone(catalog.entities));
    }
    if (catalog?.itemFiles) {
      const flat: Array<{ file: string; isArray: boolean; item: GameItemDef }> = [];
      for (const grp of catalog.itemFiles) {
        for (const it of grp.items) {
          flat.push({ file: grp.file, isArray: grp.isArray !== false, item: structuredClone(it) });
        }
      }
      setLocalItems(flat);
    } else if (catalog?.items) {
      setLocalItems(
        catalog.items.map((it) => ({
          file: `${it.id}.json`,
          isArray: false,
          item: structuredClone(it),
        }))
      );
    }
  }, [catalog]);

  useEffect(() => {
    if (modCatalog?.particles) {
      setLocalParticles(
        modCatalog.particles.map((p) => ({
          file: p.file,
          data: structuredClone(p.data) as ParticleData,
        }))
      );
    }
    if (modCatalog?.recipes) {
      setLocalRecipes(
        modCatalog.recipes.map((r) => ({
          file: r.file,
          data: structuredClone(r.data) as RecipeData,
        }))
      );
    }
  }, [modCatalog]);

  // Handle external selection (e.g. jump from another tab or file drop)
  useEffect(() => {
    if (externalSelect) {
      setSubTab(externalSelect.subTab);
      if (externalSelect.id) setSelectedId(externalSelect.id);
    }
  }, [externalSelect]);

  useEffect(() => {
    if (!importedItem) return;
    setSubTab(importedItem.subTab);
    if (importedItem.subTab === 'blocks') {
      const b = importedItem.data as GameBlockDef;
      setLocalBlocks((prev) => [...prev.filter((x) => x.id !== b.id), b]);
      setSelectedId(b.id);
      setActiveBlockDraft(structuredClone(b));
    } else if (importedItem.subTab === 'entities') {
      const e = importedItem.data as GameEntityDef;
      setLocalEntities((prev) => [...prev.filter((x) => x.id !== e.id), e]);
      setSelectedId(e.id);
      setActiveEntityDraft(structuredClone(e));
    } else if (importedItem.subTab === 'items') {
      const raw = importedItem.data;
      const arr = Array.isArray(raw) ? (raw as GameItemDef[]) : [raw as GameItemDef];
      const isArr = Array.isArray(raw);
      setLocalItems((prev) => {
        const ids = new Set(arr.map((i) => i.id));
        return [
          ...prev.filter((x) => !ids.has(x.item.id)),
          ...arr.map((i) => ({ file: importedItem.file, isArray: isArr, item: i })),
        ];
      });
      if (arr[0]) {
        setSelectedId(arr[0].id);
        setActiveItemDraft({ file: importedItem.file, isArray: isArr, item: structuredClone(arr[0]) });
      }
    } else if (importedItem.subTab === 'particles') {
      const p = importedItem.data as ParticleData;
      setLocalParticles((prev) => [...prev.filter((x) => x.file !== importedItem.file), { file: importedItem.file, data: p }]);
      setSelectedId(importedItem.file);
      setActiveParticleDraft({ file: importedItem.file, data: structuredClone(p) });
    } else if (importedItem.subTab === 'recipes') {
      const r = importedItem.data as RecipeData;
      setLocalRecipes((prev) => [...prev.filter((x) => x.file !== importedItem.file), { file: importedItem.file, data: r }]);
      setSelectedId(importedItem.file);
      setActiveRecipeDraft({ file: importedItem.file, data: structuredClone(r) });
    }
  }, [importedItem]);

  // Select first item automatically when switching tabs or when current ID disappears
  useEffect(() => {
    setShowRawJson(false);
    if (subTab === 'blocks') {
      const match = localBlocks.find((b) => b.id === selectedId) || localBlocks[0] || null;
      if (match) {
        if (match.id !== selectedId) setSelectedId(match.id);
        setActiveBlockDraft(structuredClone(match));
      } else {
        setActiveBlockDraft(null);
      }
    } else if (subTab === 'entities') {
      const match = localEntities.find((e) => e.id === selectedId) || localEntities[0] || null;
      if (match) {
        if (match.id !== selectedId) setSelectedId(match.id);
        setActiveEntityDraft(structuredClone(match));
      } else {
        setActiveEntityDraft(null);
      }
    } else if (subTab === 'items') {
      const match = localItems.find((i) => i.item.id === selectedId) || localItems[0] || null;
      if (match) {
        if (match.item.id !== selectedId) setSelectedId(match.item.id);
        setActiveItemDraft(structuredClone(match));
      } else {
        setActiveItemDraft(null);
      }
    } else if (subTab === 'particles') {
      const match = localParticles.find((p) => p.file === selectedId) || localParticles[0] || null;
      if (match) {
        if (match.file !== selectedId) setSelectedId(match.file);
        setActiveParticleDraft(structuredClone(match));
      } else {
        setActiveParticleDraft(null);
      }
    } else if (subTab === 'recipes') {
      const match = localRecipes.find((r) => r.file === selectedId) || localRecipes[0] || null;
      if (match) {
        if (match.file !== selectedId) setSelectedId(match.file);
        setActiveRecipeDraft(structuredClone(match));
      } else {
        setActiveRecipeDraft(null);
      }
    }
  }, [subTab, selectedId, localBlocks, localEntities, localItems, localParticles, localRecipes]);

  // Helper lookup maps
  const allItemAndBlockIds = useMemo(() => {
    const s = new Set<string>();
    for (const b of localBlocks) s.add(b.id);
    for (const i of localItems) s.add(i.item.id);
    return Array.from(s).sort();
  }, [localBlocks, localItems]);

  const itemTextureMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const it of localItems) {
      const tex = it.item.texture || it.item.modelTexture;
      if (tex) map.set(it.item.id, `/assets/textures/items/${tex}`);
    }
    for (const blk of localBlocks) {
      const tex =
        blk.faces?.front?.texture ||
        blk.faces?.all?.texture ||
        blk.faces?.side?.texture ||
        blk.texture ||
        (!blk.faces && blk.model ? `${blk.id}.png` : undefined);
      if (tex) map.set(blk.id, `/assets/textures/blocks/${tex}`);
    }
    return map;
  }, [localItems, localBlocks]);

  const biomeIds = useMemo(
    () => (modCatalog?.biomes || []).map((b) => b.data.id),
    [modCatalog?.biomes]
  );

  // Filtered Sidebar List
  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (subTab === 'blocks') {
      return localBlocks
        .filter((b) => !q || b.id.toLowerCase().includes(q) || (b.name || '').toLowerCase().includes(q))
        .map((b) => ({
          key: b.id,
          title: b.name || b.id,
          subtitle: b.numericId ? `#${b.numericId} · ${b.id}` : `AUTO · ${b.id}`,
          badge: b.lightLevel ? `L${Math.round(b.lightLevel * 10)}` : b.shape || 'cube',
        }));
    }
    if (subTab === 'entities') {
      return localEntities
        .filter((e) => !q || e.id.toLowerCase().includes(q) || (e.name || '').toLowerCase().includes(q))
        .map((e) => ({
          key: e.id,
          title: e.name || e.id,
          subtitle: `${e.id} · HP ${e.maxHealth ?? 20}`,
          badge: e.hostile ? 'Hostile' : 'Neutral',
        }));
    }
    if (subTab === 'items') {
      return localItems
        .filter((i) => !q || i.item.id.toLowerCase().includes(q) || (i.item.name || '').toLowerCase().includes(q) || i.file.toLowerCase().includes(q))
        .map((i) => ({
          key: i.item.id,
          title: i.item.name || i.item.id,
          subtitle: `${i.item.id} · ${i.file}`,
          badge: i.item.category || 'item',
        }));
    }
    if (subTab === 'particles') {
      return localParticles
        .filter((p) => !q || p.file.toLowerCase().includes(q) || (p.data.particle_effect?.description?.identifier || '').toLowerCase().includes(q))
        .map((p) => ({
          key: p.file,
          title: p.file.replace('.json', ''),
          subtitle: p.data.particle_effect?.description?.identifier || 'velum:particle',
          badge: p.data.particle_effect?.description?.basic_render_parameters?.material === 'particles_add' ? 'Additive' : 'Alpha',
        }));
    }
    return localRecipes
      .filter((r) => !q || r.file.toLowerCase().includes(q) || (r.data.result?.item || '').toLowerCase().includes(q))
      .map((r) => ({
        key: r.file,
        title: r.data.result?.item || r.file.replace('.json', ''),
        subtitle: `${r.file} · ×${r.data.result?.count ?? 1}`,
        badge: r.data.type === 'velum:crafting_shapeless' ? 'Shapeless' : 'Shaped',
      }));
  }, [subTab, search, localBlocks, localEntities, localItems, localParticles, localRecipes]);

  // Create New Entry
  const handleCreateNew = () => {
    const stamp = Math.floor(Math.random() * 900 + 100);
    if (subTab === 'blocks') {
      const newBlock: GameBlockDef = {
        id: `custom_block_${stamp}`,
        name: `CUSTOM BLOCK ${stamp}`,
        solid: true,
        opaque: true,
        shape: 'cube',
        maxStack: 64,
        breakTime: 1.2,
        defaultBreakTime: 2.0,
        faces: { all: { color: [0.68, 0.72, 0.78], texture: 'yellow_wall.png' } },
        sounds: { break: 'stone_break', place: 'stone_place', step: 'stone_step' },
      };
      setLocalBlocks((prev) => [...prev, newBlock]);
      setSelectedId(newBlock.id);
      setActiveBlockDraft(newBlock);
    } else if (subTab === 'entities') {
      const newEntity: GameEntityDef = {
        id: `custom_entity_${stamp}`,
        name: `CUSTOM ENTITY ${stamp}`,
        hostile: true,
        maxHealth: 24,
        speed: 3.0,
        chaseSpeed: 5.0,
        hitbox: { width: 0.75, height: 1.9 },
        aggroRange: 20,
        leashRange: 40,
        attack: { damage: 12, range: 1.9, cooldown: 1.2, knockback: 5 },
        spawnRules: { biomes: ['default'], maxCount: 4, minDistFromPlayer: 14, maxDistFromPlayer: 40, minDistFromSpawn: 24 },
        lootTable: [{ itemId: 'metal_scraps', min: 1, max: 2, chance: 0.6 }],
        sounds: { idle: 'monster_idle', aggro: 'monster_aggro', attack: 'monster_attack', hurt: 'monster_hurt', death: 'monster_death' },
        animations: { idle: 'animation.custom.idle', walk: 'animation.custom.walk' },
      };
      setLocalEntities((prev) => [...prev, newEntity]);
      setSelectedId(newEntity.id);
      setActiveEntityDraft(newEntity);
    } else if (subTab === 'items') {
      const id = `custom_item_${stamp}`;
      const newItem: GameItemDef = {
        id,
        name: `CUSTOM ITEM ${stamp}`,
        category: 'material',
        maxStack: 16,
        color: [0.85, 0.75, 0.35],
      };
      const entry = { file: 'materials.json', isArray: true, item: newItem };
      setLocalItems((prev) => [...prev, entry]);
      setSelectedId(id);
      setActiveItemDraft(entry);
    } else if (subTab === 'particles') {
      const file = `custom_particle_${stamp}.json`;
      const data: ParticleData = {
        format_version: '1.10.0',
        particle_effect: {
          description: {
            identifier: `velum:custom_particle_${stamp}`,
            basic_render_parameters: { material: 'particles_add', texture: 'textures/particles/electrical_spark' },
          },
          components: {
            'velum:emitter_rate_instant': { num_particles: [5, 9] },
            'velum:emitter_shape_point': { offset: [0, 0, 0], direction: 'outwards' },
            'velum:particle_lifetime_expression': { max_lifetime: [0.4, 0.9] },
            'velum:particle_initial_speed': [1.2, 2.6],
            'velum:particle_motion_dynamic': { linear_acceleration: [0, -5.0, 0], linear_drag_coefficient: 1.4 },
            'velum:particle_motion_collision': { enabled: true, collision_drag: 1.5, coefficient_of_restitution: 0.45 },
            'velum:particle_appearance_billboard': { size: [0.14, 0.14], facing_camera_mode: 'lookat_xyz' },
            'velum:particle_appearance_tinting': { color: { gradient: { '0.0': '#fffef08a', '0.5': '#fff59e0b', '1.0': '#00ef4444' } } },
          },
        },
      };
      setLocalParticles((prev) => [...prev, { file, data }]);
      setSelectedId(file);
      setActiveParticleDraft({ file, data });
    } else {
      const file = `custom_recipe_${stamp}.json`;
      const data: RecipeData = {
        type: 'velum:crafting_shaped',
        pattern: [' A ', 'ABA', ' A '],
        key: { A: { item: 'metal_scraps' }, B: { item: 'battery' } },
        result: { item: 'flashlight', count: 1 },
      };
      setLocalRecipes((prev) => [...prev, { file, data }]);
      setSelectedId(file);
      setActiveRecipeDraft({ file, data });
    }
    onShowToast(`Created new ${subTab.slice(0, -1)} template`);
  };

  // Save Active Item
  const handleSave = async () => {
    let category: 'block' | 'entity' | 'item' | 'particle' | 'recipe' = 'block';
    let file = '';
    let payloadData: unknown = null;
    let itemId: string | undefined;

    if (subTab === 'blocks' && activeBlockDraft) {
      category = 'block';
      file = `${activeBlockDraft.id}.json`;
      payloadData = activeBlockDraft;
    } else if (subTab === 'entities' && activeEntityDraft) {
      category = 'entity';
      file = `${activeEntityDraft.id}.json`;
      payloadData = activeEntityDraft;
    } else if (subTab === 'items' && activeItemDraft) {
      category = 'item';
      file = activeItemDraft.file || `${activeItemDraft.item.id}.json`;
      itemId = activeItemDraft.item.id;
      payloadData = activeItemDraft.item;
    } else if (subTab === 'particles' && activeParticleDraft) {
      category = 'particle';
      file = activeParticleDraft.file;
      payloadData = activeParticleDraft.data;
    } else if (subTab === 'recipes' && activeRecipeDraft) {
      category = 'recipe';
      file = activeRecipeDraft.file;
      payloadData = activeRecipeDraft.data;
    } else {
      return;
    }

    if (!hasGameFolder) {
      downloadJsonFile(file.endsWith('.json') ? file : `${file}.json`, payloadData);
      onShowToast(`Exported ${file}`);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/save-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, file, itemId, data: payloadData }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Save failed');
      }
      await onRefreshAll();
      onShowToast(`Saved ${file}${itemId ? ` (${itemId})` : ''}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!hasGameFolder) {
      onShowToast('Delete requires a linked game folder', true);
      return;
    }
    let category: 'block' | 'entity' | 'item' | 'particle' | 'recipe' = 'block';
    let file = '';
    let itemId: string | undefined;

    if (subTab === 'blocks' && activeBlockDraft) {
      category = 'block';
      file = `${activeBlockDraft.id}.json`;
    } else if (subTab === 'entities' && activeEntityDraft) {
      category = 'entity';
      file = `${activeEntityDraft.id}.json`;
    } else if (subTab === 'items' && activeItemDraft) {
      category = 'item';
      file = activeItemDraft.file;
      itemId = activeItemDraft.isArray ? activeItemDraft.item.id : undefined;
    } else if (subTab === 'particles' && activeParticleDraft) {
      category = 'particle';
      file = activeParticleDraft.file;
    } else if (subTab === 'recipes' && activeRecipeDraft) {
      category = 'recipe';
      file = activeRecipeDraft.file;
    } else {
      return;
    }

    try {
      const res = await fetch('/api/delete-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, file, itemId }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Delete failed');
      }
      setSelectedId('');
      await onRefreshAll();
      onShowToast(`Deleted ${itemId || file}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Delete failed', true);
    }
  };

  const handleToggleRawJson = () => {
    if (!showRawJson) {
      const current =
        subTab === 'blocks'
          ? activeBlockDraft
          : subTab === 'entities'
            ? activeEntityDraft
            : subTab === 'items'
              ? activeItemDraft?.item
              : subTab === 'particles'
                ? activeParticleDraft?.data
                : activeRecipeDraft?.data;
      setRawJsonDraft(JSON.stringify(current || {}, null, 2));
      setShowRawJson(true);
    } else {
      setShowRawJson(false);
    }
  };

  const handleApplyRawJson = () => {
    try {
      const parsed = JSON.parse(rawJsonDraft);
      if (subTab === 'blocks') setActiveBlockDraft(parsed as GameBlockDef);
      else if (subTab === 'entities') setActiveEntityDraft(parsed as GameEntityDef);
      else if (subTab === 'items' && activeItemDraft) setActiveItemDraft({ ...activeItemDraft, item: parsed as GameItemDef });
      else if (subTab === 'particles' && activeParticleDraft) setActiveParticleDraft({ ...activeParticleDraft, data: parsed as ParticleData });
      else if (subTab === 'recipes' && activeRecipeDraft) setActiveRecipeDraft({ ...activeRecipeDraft, data: parsed as RecipeData });
      setShowRawJson(false);
      onShowToast('Applied raw JSON edits');
    } catch {
      onShowToast('Invalid JSON syntax', true);
    }
  };

  // Current active object for export
  const exportCurrent = () => {
    if (subTab === 'blocks' && activeBlockDraft) downloadJsonFile(`${activeBlockDraft.id}.json`, activeBlockDraft);
    else if (subTab === 'entities' && activeEntityDraft) downloadJsonFile(`${activeEntityDraft.id}.json`, activeEntityDraft);
    else if (subTab === 'items' && activeItemDraft) downloadJsonFile(`${activeItemDraft.item.id}.json`, activeItemDraft.item);
    else if (subTab === 'particles' && activeParticleDraft) downloadJsonFile(activeParticleDraft.file, activeParticleDraft.data);
    else if (subTab === 'recipes' && activeRecipeDraft) downloadJsonFile(activeRecipeDraft.file, activeRecipeDraft.data);
  };

  const fallbackBlockTex =
    activeBlockDraft?.faces?.front?.texture ||
    activeBlockDraft?.faces?.all?.texture ||
    activeBlockDraft?.faces?.side?.texture ||
    activeBlockDraft?.texture ||
    (!activeBlockDraft?.faces && activeBlockDraft?.model ? `${activeBlockDraft.id}.png` : undefined);

  const primaryBlockTex = activeBlockDraft?.entityRender
    ? activeBlockDraft.entityTexture
      ? `/assets/textures/entities/${activeBlockDraft.entityTexture}`
      : null
    : fallbackBlockTex
      ? `/assets/textures/blocks/${fallbackBlockTex}`
      : null;

  const collisionBox = normalizeBoxArray(activeBlockDraft?.collisionBox);

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[#0d0f13]">
      {/* Left Sidebar: Content Category Tabs + Search + Item List */}
      <aside className="w-72 bg-[#111318] border-r border-white/10 flex flex-col min-h-0 shrink-0">
        <div className="p-2 border-b border-white/10 grid grid-cols-5 gap-1">
          {(
            [
              ['blocks', 'Blks', Box],
              ['entities', 'Mobs', Skull],
              ['items', 'Itms', Package],
              ['particles', 'Fx', Sparkles],
              ['recipes', 'Craft', Hammer],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSubTab(id);
                setSelectedId('');
              }}
              className={`flex flex-col items-center justify-center py-1.5 rounded text-[10px] font-medium transition-colors ${
                subTab === id ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-400 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5 mb-0.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="p-2.5 border-b border-white/10 flex items-center gap-1.5">
          <div className="flex-1 flex items-center gap-1.5 bg-[#090b10] border border-white/10 rounded px-2 py-1">
            <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Filter ${subTab}...`}
              className="w-full bg-transparent text-xs text-slate-200 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={handleCreateNew}
            title={`New ${subTab.slice(0, -1)}`}
            className="flex items-center gap-1 px-2 py-1 rounded bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/30 text-cyan-200 text-[11px] font-semibold shrink-0"
          >
            <Plus className="w-3 h-3" />
            New
          </button>
        </div>

        <div className="px-3 py-1.5 text-[10px] font-mono uppercase tracking-wider text-slate-500 border-b border-white/5 flex justify-between">
          <span>{subTab} Registry</span>
          <span>{filteredEntries.length}</span>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          {filteredEntries.map((entry) => {
            const active = selectedId === entry.key;
            return (
              <button
                key={entry.key}
                type="button"
                onClick={() => setSelectedId(entry.key)}
                className={`w-full text-left px-2.5 py-2 rounded-md border transition-colors ${
                  active
                    ? 'bg-amber-500/15 border-amber-500/40 text-white'
                    : 'bg-transparent border-transparent hover:bg-white/5 text-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate">{entry.title}</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800/80 text-slate-400 shrink-0">
                    {entry.badge}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5">{entry.subtitle}</div>
              </button>
            );
          })}
          {filteredEntries.length === 0 && (
            <div className="text-center py-8 text-xs text-slate-500">
              No matching {subTab} found.
            </div>
          )}
        </div>
      </aside>

      {/* Center Stage: Rich Visual Preview + Quick Summary */}
      <main className="flex-1 flex flex-col min-w-0 bg-[#0d0f13]">
        {/* Top Toolbar */}
        <div className="h-11 px-4 bg-[#14171e] border-b border-white/10 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <Database className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="font-semibold text-slate-100 uppercase tracking-wide">{subTab}</span>
            <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <span className="font-mono text-cyan-300 truncate">{selectedId || 'None Selected'}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleRawJson}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                showRawJson
                  ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                  : 'bg-slate-800 border-white/10 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              {showRawJson ? 'Visual Form' : 'Raw JSON'}
            </button>

            <button
              type="button"
              onClick={exportCurrent}
              title="Download JSON"
              className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
            >
              <Download className="w-3.5 h-3.5" />
            </button>

            {hasGameFolder && (
              <button
                type="button"
                onClick={handleDelete}
                title="Delete from game folder"
                className="p-1.5 rounded bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/20 text-rose-300"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="flex items-center gap-1.5 px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-xs font-semibold"
            >
              {hasGameFolder ? <Save className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
              {saving ? 'Saving...' : hasGameFolder ? 'Save to Game' : 'Export JSON'}
            </button>
          </div>
        </div>

        {/* Center Visual Stage Content */}
        <div className="flex-1 overflow-y-auto p-6 flex flex-col items-center justify-center">
          {/* BLOCK STAGE */}
          {subTab === 'blocks' && activeBlockDraft && (
            <div className="w-full max-w-2xl space-y-5">
              <div className="rounded-xl bg-[#131722] border border-white/10 p-5 flex items-center gap-6">
                <div className="w-28 h-28 rounded-lg bg-[#090b10] border border-white/10 flex items-center justify-center overflow-hidden shrink-0">
                  {primaryBlockTex ? (
                    <img
                      src={primaryBlockTex}
                      alt={activeBlockDraft.id}
                      className="w-20 h-20 object-contain [image-rendering:pixelated]"
                    />
                  ) : (
                    <div
                      className="w-16 h-16 rounded border border-white/20"
                      style={{ backgroundColor: rgb01ToHex(activeBlockDraft.faces?.all?.color || activeBlockDraft.color) }}
                    />
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-bold text-white truncate">{activeBlockDraft.name}</h2>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-xs font-mono text-amber-300">
                      {activeBlockDraft.numericId ? `#${activeBlockDraft.numericId}` : 'AUTO ID'}
                    </span>
                  </div>
                  <div className="text-xs font-mono text-slate-400">
                    id: {activeBlockDraft.id} · shape: {activeBlockDraft.shape || 'cube'} · stack: {activeBlockDraft.maxStack ?? 64}
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {activeBlockDraft.solid !== false && <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-mono">SOLID</span>}
                    {activeBlockDraft.directional && <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[10px] font-mono">DIRECTIONAL</span>}
                    {activeBlockDraft.emissive && <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] font-mono">EMISSIVE</span>}
                    {activeBlockDraft.flashing && <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] font-mono">FLASHING</span>}
                    {Boolean(activeBlockDraft.lightLevel) && (
                      <span className="px-2 py-0.5 rounded bg-yellow-500/15 text-yellow-200 text-[10px] font-mono">
                        LIGHT {activeBlockDraft.lightLevel}
                      </span>
                    )}
                    {activeBlockDraft.fluid && <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 text-[10px] font-mono">FLUID</span>}
                  </div>
                </div>
                {activeBlockDraft.model && onOpenModelInStudio && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenModelInStudio({
                        label: activeBlockDraft.name,
                        modelFile: activeBlockDraft.model!,
                        animFile: activeBlockDraft.animation,
                        blockDef: activeBlockDraft,
                      })
                    }
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-600/25 hover:bg-cyan-600/40 border border-cyan-500/40 text-xs font-semibold text-cyan-200 shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Edit 3D Model
                  </button>
                )}
              </div>

              {/* Face Textures Strip + Hitbox Diagram */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl bg-[#131722] border border-white/10 p-4 space-y-3">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">Face Textures</div>
                  <div className="grid grid-cols-3 gap-2">
                    {['all', 'top', 'bottom', 'side', 'front'].map((faceKey) => {
                      const f = activeBlockDraft.faces?.[faceKey];
                      return (
                        <div key={faceKey} className="rounded bg-[#090b10] border border-white/10 p-2 flex flex-col items-center gap-1.5">
                          <div className="text-[10px] font-mono uppercase text-slate-500">{faceKey}</div>
                          {f?.texture ? (
                            <img
                              src={`/assets/textures/blocks/${f.texture}`}
                              alt={faceKey}
                              className="w-10 h-10 object-contain [image-rendering:pixelated]"
                            />
                          ) : (
                            <div
                              className="w-10 h-10 rounded border border-white/10"
                              style={{ backgroundColor: f?.color ? rgb01ToHex(f.color) : 'rgba(255,255,255,0.03)' }}
                            />
                          )}
                          <div className="text-[9px] font-mono text-slate-400 truncate max-w-full">
                            {f?.texture || (f?.color ? rgb01ToHex(f.color) : '—')}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-xl bg-[#131722] border border-white/10 p-4 space-y-3">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                    Collision Volume (1×1×1 Unit)
                  </div>
                  <div className="flex items-center justify-center py-2">
                    <div className="relative w-32 h-32 border border-dashed border-slate-700 bg-[#090b10]">
                      <div
                        className="absolute bg-cyan-500/25 border border-cyan-400"
                        style={{
                          left: `${Math.max(0, Math.min(1, collisionBox[0])) * 100}%`,
                          width: `${Math.max(0.05, Math.min(1, collisionBox[3] - collisionBox[0])) * 100}%`,
                          bottom: `${Math.max(0, Math.min(1, collisionBox[1])) * 100}%`,
                          height: `${Math.max(0.05, Math.min(1, collisionBox[4] - collisionBox[1])) * 100}%`,
                        }}
                      />
                    </div>
                  </div>
                  <div className="text-[10px] font-mono text-center text-slate-400">
                    [{collisionBox.map((n) => n.toFixed(2)).join(', ')}]
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ENTITY STAGE */}
          {subTab === 'entities' && activeEntityDraft && (
            <div className="w-full max-w-2xl space-y-4">
              <div className="rounded-xl bg-[#131722] border border-white/10 p-5 flex items-center gap-6">
                <div className="w-28 h-28 rounded-lg bg-[#090b10] border border-white/10 flex items-center justify-center overflow-hidden shrink-0">
                  {activeEntityDraft.texture ? (
                    <img
                      src={`/assets/textures/entities/${activeEntityDraft.texture}`}
                      alt={activeEntityDraft.id}
                      className="w-20 h-20 object-contain [image-rendering:pixelated]"
                    />
                  ) : (
                    <Skull className="w-10 h-10 text-slate-600" />
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-bold text-white truncate">{activeEntityDraft.name}</h2>
                    <span
                      className={`px-2 py-0.5 rounded text-xs font-mono ${
                        activeEntityDraft.hostile ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {activeEntityDraft.hostile ? 'HOSTILE' : 'NEUTRAL / STALKER'}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-xs font-mono">
                    <div className="p-2 rounded bg-[#090b10] border border-white/5">
                      <div className="text-[10px] text-slate-500">HP</div>
                      <div className="text-emerald-300 font-bold">{activeEntityDraft.maxHealth ?? 20}</div>
                    </div>
                    <div className="p-2 rounded bg-[#090b10] border border-white/5">
                      <div className="text-[10px] text-slate-500">SPEED / CHASE</div>
                      <div className="text-cyan-300 font-bold">
                        {activeEntityDraft.speed ?? 3} / {activeEntityDraft.chaseSpeed ?? 5}
                      </div>
                    </div>
                    <div className="p-2 rounded bg-[#090b10] border border-white/5">
                      <div className="text-[10px] text-slate-500">DMG</div>
                      <div className="text-rose-300 font-bold">{activeEntityDraft.attack?.damage ?? 0}</div>
                    </div>
                    <div className="p-2 rounded bg-[#090b10] border border-white/5">
                      <div className="text-[10px] text-slate-500">AGGRO / LEASH</div>
                      <div className="text-amber-300 font-bold">
                        {activeEntityDraft.aggroRange ?? 20} / {activeEntityDraft.leashRange ?? 40}
                      </div>
                    </div>
                  </div>
                </div>
                {activeEntityDraft.model && onOpenModelInStudio && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenModelInStudio({
                        label: activeEntityDraft.name,
                        modelFile: activeEntityDraft.model!,
                        animFile: activeEntityDraft.animation,
                        entityDef: activeEntityDraft,
                      })
                    }
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-600/25 hover:bg-cyan-600/40 border border-cyan-500/40 text-xs font-semibold text-cyan-200 shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open Rig
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl bg-[#131722] border border-white/10 p-4 space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                    Special AI Reactions
                  </div>
                  <div className="text-xs text-slate-300 space-y-1 font-mono">
                    <div>
                      Look Reaction:{' '}
                      <span className="text-amber-300">{activeEntityDraft.lookReaction?.behavior || 'none'}</span>
                    </div>
                    <div>
                      Light Reaction:{' '}
                      <span className="text-cyan-300">{activeEntityDraft.lightReaction?.behavior || 'none'}</span>
                    </div>
                    <div>
                      Spawn Biomes:{' '}
                      <span className="text-emerald-300">
                        {(activeEntityDraft.spawnRules?.biomes || []).join(', ') || 'none'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl bg-[#131722] border border-white/10 p-4 space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                    Loot Table Drops ({activeEntityDraft.lootTable?.length || 0})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(activeEntityDraft.lootTable || []).map((drop, i) => (
                      <span
                        key={i}
                        className="px-2 py-1 rounded bg-[#090b10] border border-white/10 text-[11px] font-mono text-slate-200"
                      >
                        {drop.itemId} ({drop.min ?? 1}–{drop.max ?? 1} · {Math.round((drop.chance ?? 1) * 100)}%)
                      </span>
                    ))}
                    {(activeEntityDraft.lootTable?.length || 0) === 0 && (
                      <span className="text-xs text-slate-500">No loot entries configured.</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ITEM STAGE */}
          {subTab === 'items' && activeItemDraft && (
            <div className="w-full max-w-xl rounded-xl bg-[#131722] border border-white/10 p-6 flex items-center gap-6">
              <div className="w-28 h-28 rounded-lg bg-[#090b10] border border-white/10 flex items-center justify-center shrink-0">
                {activeItemDraft.item.texture || activeItemDraft.item.modelTexture ? (
                  <img
                    src={`/assets/textures/items/${activeItemDraft.item.texture || activeItemDraft.item.modelTexture}`}
                    alt={activeItemDraft.item.id}
                    className="w-20 h-20 object-contain [image-rendering:pixelated]"
                  />
                ) : (
                  <div
                    className="w-14 h-14 rounded-lg border border-white/20"
                    style={{ backgroundColor: rgb01ToHex(activeItemDraft.item.color) }}
                  />
                )}
              </div>
              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-white truncate">{activeItemDraft.item.name || activeItemDraft.item.id}</h2>
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-xs font-mono text-amber-300">
                    {activeItemDraft.file}
                  </span>
                </div>
                <div className="text-xs font-mono text-slate-400">
                  id: {activeItemDraft.item.id} · category: {activeItemDraft.item.category || 'material'} · stack: {activeItemDraft.item.maxStack ?? 64}
                </div>
                <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-mono">
                  {activeItemDraft.item.damage !== undefined && (
                    <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300">DMG {activeItemDraft.item.damage}</span>
                  )}
                  {activeItemDraft.item.miningSpeed !== undefined && (
                    <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300">MINE {activeItemDraft.item.miningSpeed}x</span>
                  )}
                  {activeItemDraft.item.heal !== undefined && (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">HEAL +{activeItemDraft.item.heal}</span>
                  )}
                  {activeItemDraft.item.defense !== undefined && (
                    <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300">DEF +{activeItemDraft.item.defense}</span>
                  )}
                  {activeItemDraft.item.keepOnDeath && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300">KEEP ON DEATH</span>
                  )}
                </div>
              </div>
              {activeItemDraft.item.model && onOpenModelInStudio && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenModelInStudio({
                      label: activeItemDraft.item.name || activeItemDraft.item.id,
                      modelFile: activeItemDraft.item.model!,
                      itemDef: activeItemDraft.item,
                    })
                  }
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-600/25 hover:bg-cyan-600/40 border border-cyan-500/40 text-xs font-semibold text-cyan-200 shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  3D Model
                </button>
              )}
            </div>
          )}

          {/* PARTICLE STAGE */}
          {subTab === 'particles' && activeParticleDraft && (
            <ParticlePreviewCanvas particle={activeParticleDraft.data} />
          )}

          {/* RECIPE STAGE */}
          {subTab === 'recipes' && activeRecipeDraft && (
            <div className="w-full max-w-xl rounded-xl bg-[#131722] border border-white/10 p-6 space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <Hammer className="w-4 h-4 text-amber-400" />
                    Crafting Workbench Preview
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {activeRecipeDraft.data.type === 'velum:crafting_shapeless'
                      ? 'Shapeless recipe — arrange ingredients anywhere'
                      : `Click cells below to paint with active key symbol [${activeSymbolBrush}] or right-click to clear`}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-center gap-8 py-3">
                {activeRecipeDraft.data.type === 'velum:crafting_shapeless' ? (
                  <div className="grid grid-cols-3 gap-2 p-3 rounded-lg bg-[#090b10] border border-white/10">
                    {Array.from({ length: 9 }).map((_, idx) => {
                      const ing = activeRecipeDraft.data.ingredients?.[idx];
                      const tex = ing ? itemTextureMap.get(ing.item) : undefined;
                      return (
                        <div
                          key={idx}
                          className="w-16 h-16 rounded bg-[#141722] border border-white/10 flex flex-col items-center justify-center p-1"
                        >
                          {tex && <img src={tex} alt="" className="w-8 h-8 object-contain [image-rendering:pixelated]" />}
                          <span className="text-[9px] font-mono text-slate-300 truncate max-w-full">
                            {ing?.item || '—'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2 p-3 rounded-lg bg-[#090b10] border border-white/10">
                    {[0, 1, 2].map((row) =>
                      [0, 1, 2].map((col) => {
                        const pattern = activeRecipeDraft.data.pattern || ['   ', '   ', '   '];
                        const rowStr = (pattern[row] || '   ').padEnd(3, ' ');
                        const sym = rowStr[col] || ' ';
                        const mappedItem = sym !== ' ' ? activeRecipeDraft.data.key?.[sym]?.item : '';
                        const tex = mappedItem ? itemTextureMap.get(mappedItem) : undefined;

                        return (
                          <button
                            key={`${row}-${col}`}
                            type="button"
                            onClick={() => {
                              const nextPat = [
                                (pattern[0] || '   ').padEnd(3, ' ').slice(0, 3),
                                (pattern[1] || '   ').padEnd(3, ' ').slice(0, 3),
                                (pattern[2] || '   ').padEnd(3, ' ').slice(0, 3),
                              ];
                              const chars = nextPat[row].split('');
                              chars[col] = chars[col] === activeSymbolBrush ? ' ' : activeSymbolBrush;
                              nextPat[row] = chars.join('');
                              setActiveRecipeDraft({
                                ...activeRecipeDraft,
                                data: { ...activeRecipeDraft.data, pattern: nextPat },
                              });
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              const nextPat = [
                                (pattern[0] || '   ').padEnd(3, ' ').slice(0, 3),
                                (pattern[1] || '   ').padEnd(3, ' ').slice(0, 3),
                                (pattern[2] || '   ').padEnd(3, ' ').slice(0, 3),
                              ];
                              const chars = nextPat[row].split('');
                              chars[col] = ' ';
                              nextPat[row] = chars.join('');
                              setActiveRecipeDraft({
                                ...activeRecipeDraft,
                                data: { ...activeRecipeDraft.data, pattern: nextPat },
                              });
                            }}
                            title={mappedItem ? `${sym} -> ${mappedItem}` : 'Empty slot (click to assign brush)'}
                            className={`w-16 h-16 rounded border flex flex-col items-center justify-center p-1 transition-colors ${
                              sym !== ' '
                                ? 'bg-[#171c2b] border-amber-500/40 hover:border-amber-400'
                                : 'bg-[#12151e] border-white/10 hover:border-white/30'
                            }`}
                          >
                            {tex ? (
                              <img src={tex} alt={mappedItem} className="w-8 h-8 object-contain [image-rendering:pixelated]" />
                            ) : (
                              <span className="text-sm font-mono font-bold text-amber-300">{sym === ' ' ? '' : sym}</span>
                            )}
                            <span className="text-[9px] font-mono text-slate-300 truncate max-w-full">
                              {mappedItem || (sym !== ' ' ? `Key ${sym}` : '')}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}

                <ChevronRight className="w-7 h-7 text-amber-400 shrink-0" />

                <div className="w-24 h-24 rounded-xl bg-[#090b10] border-2 border-amber-500/50 flex flex-col items-center justify-center p-2 gap-1">
                  {itemTextureMap.get(activeRecipeDraft.data.result?.item || '') ? (
                    <img
                      src={itemTextureMap.get(activeRecipeDraft.data.result?.item || '')}
                      alt=""
                      className="w-11 h-11 object-contain [image-rendering:pixelated]"
                    />
                  ) : (
                    <Package className="w-8 h-8 text-amber-400" />
                  )}
                  <span className="text-[10px] font-mono text-slate-200 truncate max-w-full">
                    {activeRecipeDraft.data.result?.item || 'item'}
                  </span>
                  <span className="text-[10px] font-mono font-bold text-amber-300">
                    ×{activeRecipeDraft.data.result?.count ?? 1}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Right Inspector */}
      <aside className="w-96 bg-[#111318] border-l border-white/10 overflow-y-auto p-4 space-y-4 shrink-0">
        {showRawJson ? (
          <div className="space-y-3 h-full flex flex-col">
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono uppercase tracking-wider text-cyan-300">Raw JSON Editor</span>
              <button
                type="button"
                onClick={handleApplyRawJson}
                className="px-2.5 py-1 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold"
              >
                Apply JSON
              </button>
            </div>
            <textarea
              value={rawJsonDraft}
              onChange={(e) => setRawJsonDraft(e.target.value)}
              spellCheck={false}
              className="flex-1 min-h-[420px] w-full bg-[#090b10] border border-white/10 rounded p-2.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-cyan-400"
            />
          </div>
        ) : (
          <>
            {/* BLOCK INSPECTOR */}
            {subTab === 'blocks' && activeBlockDraft && (
              <div className="space-y-4 text-xs">
                <div className="text-[11px] font-mono uppercase tracking-wider text-amber-400">
                  Block Definition
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">ID</span>
                    <input
                      type="text"
                      value={activeBlockDraft.id}
                      onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, id: e.target.value.trim().toLowerCase().replace(/\s+/g, '_') })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Numeric ID (Optional)</span>
                    <input
                      type="number"
                      min={1}
                      max={65534}
                      placeholder="Auto"
                      value={activeBlockDraft.numericId ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        if (!raw) {
                          const next = { ...activeBlockDraft };
                          delete next.numericId;
                          setActiveBlockDraft(next);
                          return;
                        }
                        const parsed = Math.floor(Number(raw));
                        if (Number.isFinite(parsed)) {
                          const clamped = Math.max(1, Math.min(65534, parsed));
                          setActiveBlockDraft({ ...activeBlockDraft, numericId: clamped });
                        }
                      }}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[10px] text-slate-400">Display Name</span>
                  <input
                    type="text"
                    value={activeBlockDraft.name || ''}
                    onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, name: e.target.value })}
                    className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1"
                  />
                </label>

                <div className="grid grid-cols-3 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Shape</span>
                    <input
                      type="text"
                      value={activeBlockDraft.shape || 'cube'}
                      onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, shape: e.target.value })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Tool</span>
                    <select
                      value={activeBlockDraft.tool || ''}
                      onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, tool: e.target.value || undefined })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1"
                    >
                      <option value="">Any / Hand</option>
                      <option value="pickaxe">Pickaxe</option>
                      <option value="axe">Axe</option>
                      <option value="sword">Sword</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Max Stack</span>
                    <input
                      type="number"
                      value={activeBlockDraft.maxStack ?? 64}
                      onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, maxStack: Number(e.target.value) })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Break Time (Tool)</span>
                    <input
                      type="number"
                      step="0.1"
                      value={activeBlockDraft.breakTime ?? 1.0}
                      onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, breakTime: Number(e.target.value) })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Default Break Time</span>
                    <input
                      type="number"
                      step="0.1"
                      value={activeBlockDraft.defaultBreakTime ?? 2.0}
                      onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, defaultBreakTime: Number(e.target.value) })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1">
                  {(
                    [
                      ['solid', 'Solid'],
                      ['opaque', 'Opaque'],
                      ['directional', 'Directional'],
                      ['emissive', 'Emissive'],
                      ['flashing', 'Flashing'],
                      ['lightsOutOff', 'LightsOut Off'],
                      ['entityRender', 'Entity Render'],
                      ['requiresTool', 'Needs Tool'],
                      ['fluid', 'Fluid'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(activeBlockDraft[key] ?? (key === 'solid' || key === 'opaque'))}
                        onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, [key]: e.target.checked })}
                      />
                      {label}
                    </label>
                  ))}
                </div>

                <div className="border-t border-white/10 pt-3 space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">Lighting & Hazard</div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Light Level (0–1)</span>
                      <input
                        type="number"
                        step="0.05"
                        min={0}
                        max={1}
                        value={activeBlockDraft.lightLevel ?? 0}
                        onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, lightLevel: Number(e.target.value) || undefined })}
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Light Color</span>
                      <input
                        type="color"
                        value={rgb01ToHex(activeBlockDraft.lightColor)}
                        onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, lightColor: hexToRgb01(e.target.value) })}
                        className="w-full h-7 bg-[#090b10] border border-white/10 rounded px-1"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Damage / Sec</span>
                      <input
                        type="number"
                        value={activeBlockDraft.damage_block ?? 0}
                        onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, damage_block: Number(e.target.value) || undefined })}
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                      />
                    </label>
                  </div>
                </div>

                <div className="border-t border-white/10 pt-3 space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">Model & Textures</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Model (.geo.json)</span>
                      <select
                        value={activeBlockDraft.model || ''}
                        onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, model: e.target.value || undefined })}
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                      >
                        <option value="">None (Standard Block)</option>
                        {(catalog?.modelFiles || []).map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Entity Texture</span>
                      <select
                        value={activeBlockDraft.entityTexture || ''}
                        onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, entityTexture: e.target.value || undefined })}
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                      >
                        <option value="">None</option>
                        {(catalog?.textures.entities || []).map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-[1fr_76px] gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Default Texture (any size)</span>
                      <select
                        value={activeBlockDraft.texture || ''}
                        onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, texture: e.target.value || undefined })}
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                      >
                        <option value="">None / Auto ({activeBlockDraft.model ? `${activeBlockDraft.id}.png` : 'faces'})</option>
                        {(catalog?.textures.blocks || []).map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Base Tint</span>
                      <input
                        type="color"
                        value={rgb01ToHex(activeBlockDraft.color)}
                        onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, color: hexToRgb01(e.target.value) })}
                        className="w-full h-7 bg-[#090b10] border border-white/10 rounded px-1"
                      />
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    {(['all', 'top', 'front', 'side'] as const).map((faceKey) => {
                      const face: BlockFaceSpec = activeBlockDraft.faces?.[faceKey] || {};
                      return (
                        <div key={faceKey} className="grid grid-cols-[54px_1fr_44px] gap-1.5 items-center">
                          <span className="text-[10px] font-mono uppercase text-slate-400">{faceKey}</span>
                          <select
                            value={face.texture || ''}
                            onChange={(e) => {
                              const nextFaces = { ...(activeBlockDraft.faces || {}) };
                              nextFaces[faceKey] = { ...face, texture: e.target.value || undefined };
                              setActiveBlockDraft({ ...activeBlockDraft, faces: nextFaces });
                            }}
                            className="bg-[#090b10] border border-white/10 rounded px-1.5 py-1 text-[11px] font-mono"
                          >
                            <option value="">(Inherit / None)</option>
                            {(catalog?.textures.blocks || []).map((t) => (
                              <option key={t} value={t}>{t}</option>
                            ))}
                          </select>
                          <input
                            type="color"
                            value={rgb01ToHex(face.color)}
                            onChange={(e) => {
                              const nextFaces = { ...(activeBlockDraft.faces || {}) };
                              nextFaces[faceKey] = { ...face, color: hexToRgb01(e.target.value) };
                              setActiveBlockDraft({ ...activeBlockDraft, faces: nextFaces });
                            }}
                            className="w-full h-6 bg-[#090b10] border border-white/10 rounded"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-white/10 pt-3 space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">Sounds & Ambient</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Ambient Particle</span>
                      <select
                        value={activeBlockDraft.ambient_particle || ''}
                        onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, ambient_particle: e.target.value || undefined })}
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                      >
                        <option value="">None</option>
                        {localParticles.map((p) => {
                          const pid = p.data.particle_effect?.description?.identifier || p.file.replace('.json', '');
                          return <option key={p.file} value={pid}>{pid}</option>;
                        })}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Ambient Sound</span>
                      <select
                        value={activeBlockDraft.ambient_sound || ''}
                        onChange={(e) => setActiveBlockDraft({ ...activeBlockDraft, ambient_sound: e.target.value || undefined })}
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                      >
                        <option value="">None</option>
                        {(modCatalog?.sounds || []).map((s) => (
                          <option key={s.key} value={s.key}>{s.key}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* ENTITY INSPECTOR */}
            {subTab === 'entities' && activeEntityDraft && (
              <div className="space-y-4 text-xs">
                <div className="text-[11px] font-mono uppercase tracking-wider text-amber-400">Entity AI & Combat</div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">ID</span>
                    <input
                      type="text"
                      value={activeEntityDraft.id}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, id: e.target.value.trim().toLowerCase().replace(/\s+/g, '_') })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Display Name</span>
                    <input
                      type="text"
                      value={activeEntityDraft.name}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, name: e.target.value })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(activeEntityDraft.hostile)}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, hostile: e.target.checked })}
                    />
                    Hostile AI
                  </label>
                  <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean((activeEntityDraft as any).floating)}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, floating: e.target.checked })}
                    />
                    Floating / Hovering
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Max HP</span>
                    <input
                      type="number"
                      value={activeEntityDraft.maxHealth ?? 20}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, maxHealth: Number(e.target.value) })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Walk Speed</span>
                    <input
                      type="number"
                      step="0.1"
                      value={activeEntityDraft.speed ?? 3.0}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, speed: Number(e.target.value) })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Chase Speed</span>
                    <input
                      type="number"
                      step="0.1"
                      value={activeEntityDraft.chaseSpeed ?? 5.0}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, chaseSpeed: Number(e.target.value) })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Attack Dmg</span>
                    <input
                      type="number"
                      value={activeEntityDraft.attack?.damage ?? 0}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, attack: { ...(activeEntityDraft.attack || {}), damage: Number(e.target.value) } })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Range</span>
                    <input
                      type="number"
                      step="0.1"
                      value={activeEntityDraft.attack?.range ?? 1.8}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, attack: { ...(activeEntityDraft.attack || {}), range: Number(e.target.value) } })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Aggro</span>
                    <input
                      type="number"
                      value={activeEntityDraft.aggroRange ?? 20}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, aggroRange: Number(e.target.value) })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Leash</span>
                    <input
                      type="number"
                      value={activeEntityDraft.leashRange ?? 45}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, leashRange: Number(e.target.value) })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                </div>

                {/* Look & Light Reactions */}
                <div className="border-t border-white/10 pt-3 space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">Perception Reactions</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Look Behavior</span>
                      <select
                        value={activeEntityDraft.lookReaction?.behavior || 'none'}
                        onChange={(e) =>
                          setActiveEntityDraft({
                            ...activeEntityDraft,
                            lookReaction:
                              e.target.value === 'none'
                                ? undefined
                                : { ...(activeEntityDraft.lookReaction || { fovDot: 0.72, maxDistance: 28 }), behavior: e.target.value },
                          })
                        }
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1"
                      >
                        <option value="none">None</option>
                        <option value="freeze">Weeping Angel (Freeze on Look)</option>
                        <option value="enrage">Enderman (Enrage on Look)</option>
                        <option value="hurt_watcher">Hurt Watcher (Damages Player)</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Light Behavior</span>
                      <select
                        value={activeEntityDraft.lightReaction?.behavior || 'none'}
                        onChange={(e) =>
                          setActiveEntityDraft({
                            ...activeEntityDraft,
                            lightReaction:
                              e.target.value === 'none'
                                ? undefined
                                : { ...(activeEntityDraft.lightReaction || { threshold: 0.45 }), behavior: e.target.value },
                          })
                        }
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1"
                      >
                        <option value="none">None</option>
                        <option value="flee">Flee Bright Light</option>
                        <option value="burn">Burn in Bright Light</option>
                        <option value="stun">Stun in Flashlight</option>
                      </select>
                    </label>
                  </div>
                </div>

                {/* Spawn Rules */}
                <div className="border-t border-white/10 pt-3 space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">Spawn Rules</div>
                  <div className="flex flex-wrap gap-1">
                    {biomeIds.map((bId) => {
                      const active = (activeEntityDraft.spawnRules?.biomes || []).includes(bId);
                      return (
                        <button
                          key={bId}
                          type="button"
                          onClick={() => {
                            const cur = activeEntityDraft.spawnRules?.biomes || [];
                            const next = active ? cur.filter((x) => x !== bId) : [...cur, bId];
                            setActiveEntityDraft({
                              ...activeEntityDraft,
                              spawnRules: { ...(activeEntityDraft.spawnRules || {}), biomes: next },
                            });
                          }}
                          className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                            active
                              ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200'
                              : 'bg-[#090b10] border-white/10 text-slate-500 hover:text-slate-300'
                          }`}
                        >
                          {bId}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Max Count</span>
                      <input
                        type="number"
                        value={activeEntityDraft.spawnRules?.maxCount ?? 6}
                        onChange={(e) =>
                          setActiveEntityDraft({
                            ...activeEntityDraft,
                            spawnRules: { ...(activeEntityDraft.spawnRules || {}), maxCount: Number(e.target.value) },
                          })
                        }
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Min Spawn Dist</span>
                      <input
                        type="number"
                        value={activeEntityDraft.spawnRules?.minDistFromSpawn ?? 20}
                        onChange={(e) =>
                          setActiveEntityDraft({
                            ...activeEntityDraft,
                            spawnRules: { ...(activeEntityDraft.spawnRules || {}), minDistFromSpawn: Number(e.target.value) },
                          })
                        }
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Max Light</span>
                      <input
                        type="number"
                        step="0.1"
                        value={activeEntityDraft.spawnRules?.maxLightLevel ?? 1}
                        onChange={(e) =>
                          setActiveEntityDraft({
                            ...activeEntityDraft,
                            spawnRules: { ...(activeEntityDraft.spawnRules || {}), maxLightLevel: Number(e.target.value) },
                          })
                        }
                        className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                      />
                    </label>
                  </div>
                </div>

                {/* Loot Table Editor */}
                <div className="border-t border-white/10 pt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">Loot Table</span>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveEntityDraft({
                          ...activeEntityDraft,
                          lootTable: [...(activeEntityDraft.lootTable || []), { itemId: allItemAndBlockIds[0] || 'metal_scraps', min: 1, max: 1, chance: 0.5 }],
                        })
                      }
                      className="text-[10px] text-cyan-300 hover:underline flex items-center gap-0.5"
                    >
                      <Plus className="w-3 h-3" /> Add Drop
                    </button>
                  </div>
                  {(activeEntityDraft.lootTable || []).map((drop, idx) => (
                    <div key={idx} className="grid grid-cols-[1fr_44px_44px_54px_24px] gap-1 items-center">
                      <select
                        value={drop.itemId}
                        onChange={(e) => {
                          const next = [...(activeEntityDraft.lootTable || [])];
                          next[idx] = { ...drop, itemId: e.target.value };
                          setActiveEntityDraft({ ...activeEntityDraft, lootTable: next });
                        }}
                        className="bg-[#090b10] border border-white/10 rounded px-1.5 py-1 text-[11px] font-mono"
                      >
                        {allItemAndBlockIds.map((id) => (
                          <option key={id} value={id}>{id}</option>
                        ))}
                      </select>
                      <input
                        type="number"
                        value={drop.min ?? 1}
                        onChange={(e) => {
                          const next = [...(activeEntityDraft.lootTable || [])];
                          next[idx] = { ...drop, min: Number(e.target.value) };
                          setActiveEntityDraft({ ...activeEntityDraft, lootTable: next });
                        }}
                        title="Min"
                        className="bg-[#090b10] border border-white/10 rounded px-1 py-1 font-mono text-center"
                      />
                      <input
                        type="number"
                        value={drop.max ?? 1}
                        onChange={(e) => {
                          const next = [...(activeEntityDraft.lootTable || [])];
                          next[idx] = { ...drop, max: Number(e.target.value) };
                          setActiveEntityDraft({ ...activeEntityDraft, lootTable: next });
                        }}
                        title="Max"
                        className="bg-[#090b10] border border-white/10 rounded px-1 py-1 font-mono text-center"
                      />
                      <input
                        type="number"
                        step="0.05"
                        min={0}
                        max={1}
                        value={drop.chance ?? 1}
                        onChange={(e) => {
                          const next = [...(activeEntityDraft.lootTable || [])];
                          next[idx] = { ...drop, chance: Number(e.target.value) };
                          setActiveEntityDraft({ ...activeEntityDraft, lootTable: next });
                        }}
                        title="Chance (0..1)"
                        className="bg-[#090b10] border border-white/10 rounded px-1 py-1 font-mono text-center"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next = (activeEntityDraft.lootTable || []).filter((_, i) => i !== idx);
                          setActiveEntityDraft({ ...activeEntityDraft, lootTable: next as EntityLootEntry[] });
                        }}
                        className="text-rose-400 hover:text-rose-300 flex justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Rig Assets */}
                <div className="border-t border-white/10 pt-3 space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">Model & Texture</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <select
                      value={activeEntityDraft.model || ''}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, model: e.target.value })}
                      className="bg-[#090b10] border border-white/10 rounded px-1.5 py-1 text-[10px] font-mono"
                    >
                      <option value="">Model...</option>
                      {(catalog?.modelFiles || []).map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <select
                      value={activeEntityDraft.animation || ''}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, animation: e.target.value })}
                      className="bg-[#090b10] border border-white/10 rounded px-1.5 py-1 text-[10px] font-mono"
                    >
                      <option value="">Anim...</option>
                      {(catalog?.animFiles || []).map((a) => <option key={a} value={a}>{a}</option>)}
                    </select>
                    <select
                      value={activeEntityDraft.texture || ''}
                      onChange={(e) => setActiveEntityDraft({ ...activeEntityDraft, texture: e.target.value })}
                      className="bg-[#090b10] border border-white/10 rounded px-1.5 py-1 text-[10px] font-mono"
                    >
                      <option value="">Tex...</option>
                      {(catalog?.textures.entities || []).map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* ITEM INSPECTOR */}
            {subTab === 'items' && activeItemDraft && (
              <div className="space-y-4 text-xs">
                <div className="text-[11px] font-mono uppercase tracking-wider text-amber-400">Item Definition</div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">ID</span>
                    <input
                      type="text"
                      value={activeItemDraft.item.id}
                      onChange={(e) =>
                        setActiveItemDraft({
                          ...activeItemDraft,
                          item: { ...activeItemDraft.item, id: e.target.value.trim().toLowerCase().replace(/\s+/g, '_') },
                        })
                      }
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Target File</span>
                    <select
                      value={activeItemDraft.file}
                      onChange={(e) =>
                        setActiveItemDraft({ ...activeItemDraft, file: e.target.value, isArray: e.target.value.endsWith('s.json') || e.target.value === 'food.json' || e.target.value === 'armor.json' })
                      }
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    >
                      {['materials.json', 'tools.json', 'food.json', 'armor.json', 'special.json', 'journals.json', `${activeItemDraft.item.id}.json`].map((f) => (
                        <option key={f} value={f}>{f}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[10px] text-slate-400">Display Name</span>
                  <input
                    type="text"
                    value={activeItemDraft.item.name || ''}
                    onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, name: e.target.value } })}
                    className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1"
                  />
                </label>

                <div className="grid grid-cols-3 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Category</span>
                    <select
                      value={activeItemDraft.item.category || 'material'}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, category: e.target.value } })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1"
                    >
                      <option value="material">material</option>
                      <option value="tool">tool</option>
                      <option value="food">food</option>
                      <option value="armor">armor</option>
                      <option value="special">special</option>
                      <option value="journal">journal</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Max Stack</span>
                    <input
                      type="number"
                      value={activeItemDraft.item.maxStack ?? 64}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, maxStack: Number(e.target.value) } })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Swatch Color</span>
                    <input
                      type="color"
                      value={rgb01ToHex(activeItemDraft.item.color)}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, color: hexToRgb01(e.target.value) } })}
                      className="w-full h-7 bg-[#090b10] border border-white/10 rounded px-1"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Item Texture</span>
                    <select
                      value={activeItemDraft.item.texture || ''}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, texture: e.target.value || undefined } })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    >
                      <option value="">None (Color Swatch)</option>
                      {(catalog?.textures.items || []).map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">3D Held Model</span>
                    <select
                      value={activeItemDraft.item.model || ''}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, model: e.target.value || undefined } })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    >
                      <option value="">2D Sprite / Block</option>
                      {(catalog?.modelFiles || []).map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="border-t border-white/10 pt-3 grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Damage</span>
                    <input
                      type="number"
                      value={activeItemDraft.item.damage ?? ''}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, damage: e.target.value === '' ? undefined : Number(e.target.value) } })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Mining Speed</span>
                    <input
                      type="number"
                      step="0.2"
                      value={activeItemDraft.item.miningSpeed ?? ''}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, miningSpeed: e.target.value === '' ? undefined : Number(e.target.value) } })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Heal Amount</span>
                    <input
                      type="number"
                      value={activeItemDraft.item.heal ?? ''}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, heal: e.target.value === '' ? undefined : Number(e.target.value) } })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Armor Defense</span>
                    <input
                      type="number"
                      value={activeItemDraft.item.defense ?? ''}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, defense: e.target.value === '' ? undefined : Number(e.target.value) } })}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-3 pt-1">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(activeItemDraft.item.keepOnDeath)}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, keepOnDeath: e.target.checked } })}
                    />
                    Keep on Death
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(activeItemDraft.item.breakingTool)}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, breakingTool: e.target.checked } })}
                    />
                    Breaking Tool
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(activeItemDraft.item.alwaysConsumable)}
                      onChange={(e) => setActiveItemDraft({ ...activeItemDraft, item: { ...activeItemDraft.item, alwaysConsumable: e.target.checked } })}
                    />
                    Always Consumable
                  </label>
                </div>
              </div>
            )}

            {/* PARTICLE INSPECTOR */}
            {subTab === 'particles' && activeParticleDraft && (
              <div className="space-y-4 text-xs">
                <div className="text-[11px] font-mono uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5" />
                  Bedrock Particle Effect
                </div>
                <label className="block space-y-1">
                  <span className="text-[10px] text-slate-400">Identifier</span>
                  <input
                    type="text"
                    value={activeParticleDraft.data.particle_effect?.description?.identifier || ''}
                    onChange={(e) => {
                      const next = structuredClone(activeParticleDraft.data);
                      next.particle_effect.description.identifier = e.target.value;
                      setActiveParticleDraft({ ...activeParticleDraft, data: next });
                    }}
                    className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Render Material</span>
                    <select
                      value={activeParticleDraft.data.particle_effect?.description?.basic_render_parameters?.material || 'particles_alpha'}
                      onChange={(e) => {
                        const next = structuredClone(activeParticleDraft.data);
                        if (!next.particle_effect.description.basic_render_parameters) {
                          next.particle_effect.description.basic_render_parameters = {};
                        }
                        next.particle_effect.description.basic_render_parameters.material = e.target.value;
                        setActiveParticleDraft({ ...activeParticleDraft, data: next });
                      }}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    >
                      <option value="particles_alpha">particles_alpha</option>
                      <option value="particles_add">particles_add</option>
                      <option value="particles_blend">particles_blend</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Collision Bounce</span>
                    <input
                      type="number"
                      step="0.05"
                      value={activeParticleDraft.data.particle_effect?.components?.['velum:particle_motion_collision']?.coefficient_of_restitution ?? 0}
                      onChange={(e) => {
                        const next = structuredClone(activeParticleDraft.data);
                        const v = Number(e.target.value);
                        next.particle_effect.components['velum:particle_motion_collision'] = {
                          ...(next.particle_effect.components['velum:particle_motion_collision'] || {}),
                          enabled: v > 0,
                          coefficient_of_restitution: v,
                        };
                        setActiveParticleDraft({ ...activeParticleDraft, data: next });
                      }}
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                </div>

                {(() => {
                  const comps = activeParticleDraft.data.particle_effect?.components || {};
                  const [cMin, cMax] = parseRange(comps['velum:emitter_rate_instant']?.num_particles ?? 6, 4, 8);
                  const [lMin, lMax] = parseRange(comps['velum:particle_lifetime_expression']?.max_lifetime ?? 0.6, 0.3, 0.8);
                  const [sMin, sMax] = parseRange(comps['velum:particle_initial_speed'] ?? 2.0, 1, 2);
                  const acc = comps['velum:particle_motion_dynamic']?.linear_acceleration || [0, -7, 0];
                  const size = comps['velum:particle_appearance_billboard']?.size || [0.12, 0.12];

                  const updateComp = (fn: (c: Record<string, any>) => void) => {
                    const next = structuredClone(activeParticleDraft.data);
                    fn(next.particle_effect.components);
                    setActiveParticleDraft({ ...activeParticleDraft, data: next });
                  };

                  return (
                    <div className="space-y-3 border-t border-white/10 pt-3">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Burst Count Min</span>
                          <input
                            type="number"
                            value={cMin}
                            onChange={(e) =>
                              updateComp((c) => {
                                c['velum:emitter_rate_instant'] = { num_particles: [Number(e.target.value), Math.max(Number(e.target.value), cMax)] };
                              })
                            }
                            className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Burst Count Max</span>
                          <input
                            type="number"
                            value={cMax}
                            onChange={(e) =>
                              updateComp((c) => {
                                c['velum:emitter_rate_instant'] = { num_particles: [Math.min(cMin, Number(e.target.value)), Number(e.target.value)] };
                              })
                            }
                            className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Lifetime Min (s)</span>
                          <input
                            type="number"
                            step="0.05"
                            value={lMin}
                            onChange={(e) =>
                              updateComp((c) => {
                                c['velum:particle_lifetime_expression'] = { max_lifetime: [Number(e.target.value), Math.max(Number(e.target.value), lMax)] };
                              })
                            }
                            className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Lifetime Max (s)</span>
                          <input
                            type="number"
                            step="0.05"
                            value={lMax}
                            onChange={(e) =>
                              updateComp((c) => {
                                c['velum:particle_lifetime_expression'] = { max_lifetime: [Math.min(lMin, Number(e.target.value)), Number(e.target.value)] };
                              })
                            }
                            className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Speed Min</span>
                          <input
                            type="number"
                            step="0.2"
                            value={sMin}
                            onChange={(e) =>
                              updateComp((c) => {
                                c['velum:particle_initial_speed'] = [Number(e.target.value), Math.max(Number(e.target.value), sMax)];
                              })
                            }
                            className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Speed Max</span>
                          <input
                            type="number"
                            step="0.2"
                            value={sMax}
                            onChange={(e) =>
                              updateComp((c) => {
                                c['velum:particle_initial_speed'] = [Math.min(sMin, Number(e.target.value)), Number(e.target.value)];
                              })
                            }
                            className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Gravity Y Accel</span>
                          <input
                            type="number"
                            step="0.5"
                            value={acc[1] ?? -7}
                            onChange={(e) =>
                              updateComp((c) => {
                                c['velum:particle_motion_dynamic'] = {
                                  ...(c['velum:particle_motion_dynamic'] || {}),
                                  linear_acceleration: [acc[0] ?? 0, Number(e.target.value), acc[2] ?? 0],
                                };
                              })
                            }
                            className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Quad Size</span>
                          <input
                            type="number"
                            step="0.02"
                            value={size[0] ?? 0.12}
                            onChange={(e) =>
                              updateComp((c) => {
                                c['velum:particle_appearance_billboard'] = {
                                  ...(c['velum:particle_appearance_billboard'] || {}),
                                  size: [Number(e.target.value), Number(e.target.value)],
                                };
                              })
                            }
                            className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* RECIPE INSPECTOR */}
            {subTab === 'recipes' && activeRecipeDraft && (
              <div className="space-y-4 text-xs">
                <div className="text-[11px] font-mono uppercase tracking-wider text-amber-400">Crafting Recipe</div>
                <label className="block space-y-1">
                  <span className="text-[10px] text-slate-400">Recipe File (.json)</span>
                  <input
                    type="text"
                    value={activeRecipeDraft.file}
                    onChange={(e) => setActiveRecipeDraft({ ...activeRecipeDraft, file: e.target.value })}
                    className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[10px] text-slate-400">Recipe Type</span>
                  <select
                    value={activeRecipeDraft.data.type}
                    onChange={(e) => {
                      const t = e.target.value;
                      if (t === 'velum:crafting_shapeless') {
                        setActiveRecipeDraft({
                          ...activeRecipeDraft,
                          data: {
                            ...activeRecipeDraft.data,
                            type: t,
                            ingredients: activeRecipeDraft.data.ingredients || Object.values(activeRecipeDraft.data.key || {}),
                          },
                        });
                      } else {
                        setActiveRecipeDraft({
                          ...activeRecipeDraft,
                          data: {
                            ...activeRecipeDraft.data,
                            type: t,
                            pattern: activeRecipeDraft.data.pattern || ['AAA', '   ', '   '],
                            key: activeRecipeDraft.data.key || { A: { item: 'metal_scraps' } },
                          },
                        });
                      }
                    }}
                    className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                  >
                    <option value="velum:crafting_shaped">Shaped (3×3 Grid)</option>
                    <option value="velum:crafting_shapeless">Shapeless</option>
                  </select>
                </label>

                <div className="grid grid-cols-[1fr_70px] gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Result Item / Block</span>
                    <select
                      value={activeRecipeDraft.data.result?.item || ''}
                      onChange={(e) =>
                        setActiveRecipeDraft({
                          ...activeRecipeDraft,
                          data: {
                            ...activeRecipeDraft.data,
                            result: { ...(activeRecipeDraft.data.result || { count: 1 }), item: e.target.value },
                          },
                        })
                      }
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    >
                      {allItemAndBlockIds.map((id) => (
                        <option key={id} value={id}>{id}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Count</span>
                    <input
                      type="number"
                      min={1}
                      value={activeRecipeDraft.data.result?.count ?? 1}
                      onChange={(e) =>
                        setActiveRecipeDraft({
                          ...activeRecipeDraft,
                          data: {
                            ...activeRecipeDraft.data,
                            result: { ...(activeRecipeDraft.data.result || { item: 'flashlight' }), count: Number(e.target.value) },
                          },
                        })
                      }
                      className="w-full bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                    />
                  </label>
                </div>

                {activeRecipeDraft.data.type !== 'velum:crafting_shapeless' ? (
                  <div className="border-t border-white/10 pt-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">Pattern Keys</span>
                      <button
                        type="button"
                        onClick={() => {
                          const existing = activeRecipeDraft.data.key || {};
                          const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
                          const nextSym = alpha.split('').find((c) => !existing[c]) || 'X';
                          setActiveRecipeDraft({
                            ...activeRecipeDraft,
                            data: {
                              ...activeRecipeDraft.data,
                              key: { ...existing, [nextSym]: { item: allItemAndBlockIds[0] || 'metal_scraps' } },
                            },
                          });
                          setActiveSymbolBrush(nextSym);
                        }}
                        className="text-[10px] text-cyan-300 hover:underline flex items-center gap-0.5"
                      >
                        <Plus className="w-3 h-3" /> Add Key
                      </button>
                    </div>
                    {Object.entries(activeRecipeDraft.data.key || {}).map(([sym, spec]) => (
                      <div key={sym} className="grid grid-cols-[36px_1fr_24px] gap-1.5 items-center">
                        <button
                          type="button"
                          onClick={() => setActiveSymbolBrush(sym)}
                          title="Click to set grid paint brush"
                          className={`py-1 rounded font-mono font-bold text-center border ${
                            activeSymbolBrush === sym
                              ? 'bg-amber-500 text-slate-950 border-amber-400'
                              : 'bg-[#090b10] text-slate-300 border-white/10'
                          }`}
                        >
                          {sym}
                        </button>
                        <select
                          value={spec.item}
                          onChange={(e) => {
                            const nextKey = { ...(activeRecipeDraft.data.key || {}) };
                            nextKey[sym] = { item: e.target.value };
                            setActiveRecipeDraft({
                              ...activeRecipeDraft,
                              data: { ...activeRecipeDraft.data, key: nextKey },
                            });
                          }}
                          className="bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                        >
                          {allItemAndBlockIds.map((id) => (
                            <option key={id} value={id}>{id}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const nextKey = { ...(activeRecipeDraft.data.key || {}) };
                            delete nextKey[sym];
                            setActiveRecipeDraft({
                              ...activeRecipeDraft,
                              data: { ...activeRecipeDraft.data, key: nextKey },
                            });
                          }}
                          className="text-rose-400 hover:text-rose-300 flex justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="border-t border-white/10 pt-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">Ingredients</span>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveRecipeDraft({
                            ...activeRecipeDraft,
                            data: {
                              ...activeRecipeDraft.data,
                              ingredients: [
                                ...(activeRecipeDraft.data.ingredients || []),
                                { item: allItemAndBlockIds[0] || 'metal_scraps' },
                              ],
                            },
                          })
                        }
                        className="text-[10px] text-cyan-300 hover:underline flex items-center gap-0.5"
                      >
                        <Plus className="w-3 h-3" /> Add Ingredient
                      </button>
                    </div>
                    {(activeRecipeDraft.data.ingredients || []).map((ing, idx) => (
                      <div key={idx} className="grid grid-cols-[1fr_24px] gap-1.5 items-center">
                        <select
                          value={ing.item}
                          onChange={(e) => {
                            const next = [...(activeRecipeDraft.data.ingredients || [])];
                            next[idx] = { item: e.target.value };
                            setActiveRecipeDraft({
                              ...activeRecipeDraft,
                              data: { ...activeRecipeDraft.data, ingredients: next },
                            });
                          }}
                          className="bg-[#090b10] border border-white/10 rounded px-2 py-1 font-mono"
                        >
                          {allItemAndBlockIds.map((id) => (
                            <option key={id} value={id}>{id}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const next = (activeRecipeDraft.data.ingredients || []).filter((_, i) => i !== idx);
                            setActiveRecipeDraft({
                              ...activeRecipeDraft,
                              data: { ...activeRecipeDraft.data, ingredients: next },
                            });
                          }}
                          className="text-rose-400 hover:text-rose-300 flex justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </aside>
    </div>
  );
};
