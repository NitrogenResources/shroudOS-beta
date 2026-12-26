import React, { useEffect, useMemo, useState } from 'react';
import { Award, Bell, Download, Play, Plus, Save, Sparkles, Trash2, Volume2, Zap } from 'lucide-react';
import { BUILTIN_BIOMES, BUILTIN_DIMENSIONS, BUILTIN_EVENTS } from './builtinPresets';
import { downloadJsonFile } from './fileIO';
import type {
  AchievementDef,
  AchievementTrigger,
  AchievementTriggerType,
  GameCatalog,
  GameEventDef,
  ModCatalog,
} from './types';

interface EventsEditorProps {
  catalog: GameCatalog | null;
  modCatalog: ModCatalog | null;
  hasGameFolder?: boolean;
  externalSelect?: { subTab: 'events' | 'achievements'; eventId?: string } | null;
  onShowToast: (text: string, isError?: boolean) => void;
  onRefreshModCatalog: () => Promise<void>;
  onSaveLocalEvent?: (data: GameEventDef) => void;
  onSaveLocalAchievements?: (data: AchievementDef[]) => void;
}

const KNOWN_WORLD_FEATURES = [
  'void_chasm',
  'red_grand_hall',
  'deep_basin',
  'mezzanine',
  'banquet_cake',
  'outdoor_sky',
  'forest_outpost',
  'suburb_house',
  'elevator',
  'exit_elevator',
  'arcade_cabinet',
  'office_cubicle',
];

const BUILTIN_TRIGGER_HINTS: Record<string, string> = {
  admin_mods_master: 'Built-in: Install all 6 Admin Mods in ADMIN_PANEL.EXE (progressKey: adminPerks / 6)',
  controller_unlocked: 'Built-in: Insert all 4 Floppy Disks in Control Panel (progressKey: floppyDisks / 4)',
  first_journal: 'Built-in: Read any Liminal Field Journal',
  first_admin_mod: 'Built-in: Unlock first Admin Mod',
  wire_technician: 'Built-in: Solve a Power Box wire bypass puzzle',
  safe_cracker: 'Built-in: Pick open a locked Suburb Safe',
  vending_customer: 'Built-in: Purchase any item from a Vending Machine',
  courier_delivery: 'Built-in: Receive a Supply Shop delivery from the Mailman',
  mob_slayer: 'Built-in: Defeat any hostile entity in combat',
  party_disguise: 'Built-in: Enter Level Fun wearing a Party Hat',
  camp_guest: 'Built-in: Discover a Forest Outpost campfire',
  world_explorer: 'Built-in: Visit all 8 main sector biomes (progressKey: biomesVisited / 8)',
  sys_logs_master: 'Built-in: Decrypt every unlockable SYS_LOGS entry',
  bed_respawn: 'Built-in: Sleep in a Bed to bind spawn point',
  dream_entered: 'Built-in: Drift into the Corrupted Dream dimension',
  dream_awakened: 'Built-in: Wake up from the Dream via Castle Bed',
  power_restored: 'Built-in: Calibrate a Power Room terminal during Lights Out',
  arcade_champion: 'Built-in: Set #1 high score on any Arcade Cabinet game',
};

const TRIGGER_LABELS: Array<{ id: AchievementTriggerType; label: string; targetLabel: string }> = [
  { id: 'builtin', label: 'Built-In Engine Hook', targetLabel: 'Hardcoded Engine Event' },
  { id: 'biome', label: 'Enter Biome', targetLabel: 'Target Biome ID (blank = any)' },
  { id: 'dimension', label: 'Enter Dimension', targetLabel: 'Target Dimension ID (blank = any)' },
  { id: 'feature', label: 'Discover World Feature', targetLabel: 'Target Feature ID (blank = any)' },
  { id: 'item', label: 'Acquire Item / Block', targetLabel: 'Target Item/Block ID (blank = any)' },
  { id: 'craft', label: 'Craft Item', targetLabel: 'Target Output Item ID (blank = any)' },
  { id: 'break_block', label: 'Break Block', targetLabel: 'Target Block ID (blank = any)' },
  { id: 'place_block', label: 'Place Block', targetLabel: 'Target Block ID (blank = any)' },
  { id: 'kill_mob', label: 'Defeat Entity', targetLabel: 'Target Entity ID (blank = any)' },
  { id: 'event', label: 'World Event Triggered', targetLabel: 'Target Event ID (blank = any)' },
  { id: 'sys_log', label: 'Decrypt SYS_LOG File', targetLabel: 'Total Logs Unlocked Count' },
  { id: 'manual', label: 'Manual / Script Only', targetLabel: 'Command / Script Only' },
];

export const EventsEditor: React.FC<EventsEditorProps> = ({
  catalog,
  modCatalog,
  hasGameFolder = true,
  externalSelect,
  onShowToast,
  onRefreshModCatalog,
  onSaveLocalEvent,
  onSaveLocalAchievements,
}) => {
  const [subTab, setSubTab] = useState<'events' | 'achievements'>('events');
  const [saving, setSaving] = useState(false);

  const mergedEvents = useMemo(() => {
    const map = new Map<string, GameEventDef>();
    for (const ev of BUILTIN_EVENTS) map.set(ev.id, ev);
    for (const item of modCatalog?.events || []) {
      map.set(item.data.id, { ...map.get(item.data.id), ...item.data });
    }
    return Array.from(map.values());
  }, [modCatalog]);

  const customEventIds = useMemo(
    () => new Set((modCatalog?.events || []).map((e) => e.data.id)),
    [modCatalog]
  );

  const [selectedEventId, setSelectedEventId] = useState<string>('lights_out');
  const [eventDraft, setEventDraft] = useState<GameEventDef>(() => structuredClone(BUILTIN_EVENTS[0]));
  const [simulatedToast, setSimulatedToast] = useState<string | null>(null);

  const [achievementsDraft, setAchievementsDraft] = useState<AchievementDef[]>(
    () => structuredClone(modCatalog?.achievements || [])
  );
  const [selectedAchIdx, setSelectedAchIdx] = useState<number>(0);

  useEffect(() => {
    if (!externalSelect) return;
    setSubTab(externalSelect.subTab);
    if (externalSelect.eventId) setSelectedEventId(externalSelect.eventId);
  }, [externalSelect]);

  useEffect(() => {
    const found = mergedEvents.find((e) => e.id === selectedEventId) || mergedEvents[0];
    if (found) setEventDraft(structuredClone(found));
  }, [selectedEventId, mergedEvents]);

  useEffect(() => {
    if (modCatalog?.achievements) {
      setAchievementsDraft(structuredClone(modCatalog.achievements));
    }
  }, [modCatalog?.achievements]);

  const particleNames = useMemo(
    () => (modCatalog?.particles || []).map((p) => p.file.replace('.json', '')),
    [modCatalog]
  );
  const soundKeys = useMemo(
    () => Array.from(new Set((modCatalog?.sounds || []).map((s) => s.key))).sort(),
    [modCatalog]
  );

  const allBiomeIds = useMemo(() => {
    const ids = new Set<string>(BUILTIN_BIOMES.map((b) => b.id));
    for (const b of modCatalog?.biomes || []) ids.add(b.data.id);
    return Array.from(ids);
  }, [modCatalog]);

  const allDimensionIds = useMemo(() => {
    const ids = new Set<string>(['backrooms', 'dream', 'substructure']);
    for (const d of BUILTIN_DIMENSIONS) {
      if (d.id !== 'main') ids.add(d.id);
    }
    for (const d of modCatalog?.dimensions || []) ids.add(d.data.id);
    return Array.from(ids);
  }, [modCatalog]);

  const blockIds = useMemo(
    () => (catalog?.blocks || []).filter((b) => b.id !== 'air').map((b) => b.id),
    [catalog]
  );
  const itemIds = useMemo(() => {
    const s = new Set<string>();
    for (const it of catalog?.items || []) s.add(it.id);
    for (const b of catalog?.blocks || []) if (b.id !== 'air') s.add(b.id);
    return Array.from(s).sort();
  }, [catalog]);
  const entityIds = useMemo(
    () => (catalog?.entities || []).map((e) => e.id),
    [catalog]
  );

  const getSuggestedTargets = (tType: AchievementTriggerType): string[] => {
    switch (tType) {
      case 'biome':
        return allBiomeIds;
      case 'dimension':
        return allDimensionIds;
      case 'feature':
        return KNOWN_WORLD_FEATURES;
      case 'item':
      case 'craft':
        return itemIds;
      case 'break_block':
      case 'place_block':
        return blockIds;
      case 'kill_mob':
        return entityIds;
      case 'event':
        return mergedEvents.map((e) => e.id);
      default:
        return [];
    }
  };

  const buildCleanedAchievements = (): AchievementDef[] =>
    achievementsDraft.map((a) => {
      const copy: AchievementDef = {
        id: a.id.trim() || `ach_${Date.now() % 1000}`,
        title: a.title,
        desc: a.desc,
        category: a.category || 'GENERAL',
      };
      if (a.progressKey) copy.progressKey = a.progressKey;
      if (typeof a.target === 'number' && a.target > 0) copy.target = a.target;
      if (a.targetKey) copy.targetKey = a.targetKey;
      if (a.trigger && a.trigger.type !== 'builtin') {
        const trig: AchievementTrigger = { type: a.trigger.type };
        if (a.trigger.target?.trim()) trig.target = a.trigger.target.trim();
        if (typeof a.trigger.count === 'number' && a.trigger.count > 1) {
          trig.count = Math.floor(a.trigger.count);
          copy.target = trig.count;
        }
        if (a.trigger.dimension?.trim()) trig.dimension = a.trigger.dimension.trim();
        if (a.trigger.biome?.trim()) trig.biome = a.trigger.biome.trim();
        copy.trigger = trig;
      }
      return copy;
    });

  const handleExportCurrent = () => {
    if (subTab === 'events') {
      const cleanId = eventDraft.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom_event';
      downloadJsonFile(`${cleanId}.json`, { ...eventDraft, id: cleanId });
      onShowToast(`Exported ${cleanId}.json`);
    } else {
      downloadJsonFile('achievements.json', buildCleanedAchievements());
      onShowToast('Exported achievements.json');
    }
  };

  const handleSaveEvent = async () => {
    const cleanId = eventDraft.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return;
    const payload = { ...eventDraft, id: cleanId };
    if (!hasGameFolder) {
      downloadJsonFile(`${cleanId}.json`, payload);
      onSaveLocalEvent?.(payload);
      setSelectedEventId(cleanId);
      onShowToast(`Exported ${cleanId}.json`);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/save-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'event',
          file: `${cleanId}.json`,
          data: payload,
        }),
      });
      if (!res.ok) throw new Error('Failed to save event');
      await onRefreshModCatalog();
      setSelectedEventId(cleanId);
      onShowToast(`Saved data/events/${cleanId}.json (test in game via /event ${cleanId})`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEvent = async () => {
    try {
      const res = await fetch('/api/delete-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'event', file: `${eventDraft.id}.json` }),
      });
      if (!res.ok) throw new Error('Delete failed');
      await onRefreshModCatalog();
      onShowToast(`Deleted custom event ${eventDraft.id}.json`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Delete failed', true);
    }
  };

  const handleSaveAchievements = async () => {
    const cleaned = buildCleanedAchievements();
    if (!hasGameFolder) {
      downloadJsonFile('achievements.json', cleaned);
      onSaveLocalAchievements?.(cleaned);
      onShowToast('Exported achievements.json');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/save-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'achievements',
          file: 'achievements.json',
          data: cleaned,
        }),
      });
      if (!res.ok) throw new Error('Failed to save achievements.json');
      await onRefreshModCatalog();
      onShowToast('Saved data/achievements.json (live in-game auto-reloads!)');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  };

  const handleTestEvent = () => {
    if (eventDraft.toastText) {
      setSimulatedToast(eventDraft.toastText);
      window.setTimeout(() => setSimulatedToast(null), 3200);
    }
    if (eventDraft.soundKey) {
      const match = (modCatalog?.sounds || []).find(
        (s) => s.key === eventDraft.soundKey || s.file.replace(/\.(wav|ogg)$/i, '') === eventDraft.soundKey
      );
      if (match) {
        const audio = new Audio(`/assets/sounds/${match.file.split('/').map(encodeURIComponent).join('/')}`);
        audio.volume = 0.7;
        audio.play().catch(() => {});
      }
    }
  };

  const selectedAch = achievementsDraft[selectedAchIdx] || null;
  const updateSelectedAch = (patch: Partial<AchievementDef>) => {
    if (!selectedAch) return;
    setAchievementsDraft((prev) =>
      prev.map((a, idx) => (idx === selectedAchIdx ? { ...a, ...patch } : a))
    );
  };
  const selectedTrigType: AchievementTriggerType =
    selectedAch?.trigger?.type || (selectedAch && BUILTIN_TRIGGER_HINTS[selectedAch.id] ? 'builtin' : 'manual');
  const suggestedTargets = getSuggestedTargets(selectedTrigType);

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#0d0f13]">
      <div className="h-10 px-4 bg-[#12151c] border-b border-white/10 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setSubTab('events')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded ${
              subTab === 'events' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            World Events ({mergedEvents.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('achievements')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded ${
              subTab === 'achievements' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            Achievements & Triggers ({achievementsDraft.length})
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {hasGameFolder && (
            <button
              type="button"
              onClick={handleExportCurrent}
              title="Download JSON"
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={subTab === 'events' ? handleSaveEvent : handleSaveAchievements}
            className="flex items-center gap-1.5 px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs"
          >
            {hasGameFolder ? <Save className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
            {saving ? 'Saving...' : hasGameFolder ? 'Save JSON' : 'Export JSON'}
          </button>
        </div>
      </div>

      {subTab === 'events' ? (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <aside className="w-72 bg-[#14171e] border-r border-white/10 p-2.5 flex flex-col gap-2 overflow-y-auto shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Event Registry
              </span>
              <button
                type="button"
                onClick={() => {
                  const fresh: GameEventDef = {
                    id: `custom_event_${mergedEvents.length + 1}`,
                    name: 'Custom Anomaly Event',
                    enabled: true,
                    triggerType: 'interval',
                    dimensions: ['main'],
                    biomes: [],
                    intervalMinSec: 90,
                    intervalMaxSec: 180,
                    durationSec: 12,
                    soundKey: soundKeys[0] || '',
                    toastText: 'ANOMALY SIGNATURE DETECTED',
                    particleEffect: particleNames[0] || '',
                    screenEffect: 'none',
                    healPerSec: 0,
                    damagePerSec: 0,
                    rewardItem: '',
                    rewardCount: 1,
                    openScreen: '',
                  };
                  setSelectedEventId('');
                  setEventDraft(fresh);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 text-[11px]"
              >
                <Plus className="w-3 h-3" />
                New Event
              </button>
            </div>
            {mergedEvents.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => setSelectedEventId(ev.id)}
                className={`text-left px-2.5 py-2 rounded border text-xs ${
                  eventDraft.id === ev.id
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                    : 'bg-[#0d0f13]/60 border-white/5 text-slate-300 hover:border-white/15'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium truncate">{ev.name}</span>
                  {customEventIds.has(ev.id) && (
                    <span className="text-[10px] font-mono text-cyan-300">MOD</span>
                  )}
                </div>
                <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                  {ev.id} · {ev.triggerType}
                </div>
              </button>
            ))}
          </aside>

          <main className="flex-1 p-6 overflow-y-auto flex flex-col items-center justify-center relative">
            {simulatedToast && (
              <div className="absolute top-5 px-4 py-2 bg-[#041407] border border-[#1ff24d] text-[#1ff24d] font-mono text-xs shadow-lg">
                <Bell className="w-3.5 h-3.5 inline mr-2" />
                {simulatedToast}
              </div>
            )}

            <div className="w-full max-w-xl bg-[#14171e] border border-white/10 rounded-lg p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">{eventDraft.name}</h2>
                  <p className="text-[11px] font-mono text-slate-400">
                    Trigger in Creative Mode: <span className="text-amber-300">/event {eventDraft.id}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleTestEvent}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-xs font-medium"
                >
                  <Play className="w-3.5 h-3.5" />
                  Audition Audio & Toast
                </button>
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded bg-[#0d0f13] border border-white/5 space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">1. Condition</div>
                  <div className="font-mono text-amber-300">{eventDraft.triggerType}</div>
                  <div className="text-[11px] text-slate-400">
                    {eventDraft.triggerType === 'interval'
                      ? `${eventDraft.intervalMinSec}s – ${eventDraft.intervalMaxSec}s`
                      : eventDraft.triggerType === 'biome_enter'
                        ? `Biomes: ${eventDraft.biomes.join(', ') || 'Any'}`
                        : 'Manual / UI Button'}
                  </div>
                </div>
                <div className="p-3 rounded bg-[#0d0f13] border border-white/5 space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">2. AV Feedback</div>
                  <div className="font-mono text-cyan-300 truncate">{eventDraft.soundKey || 'No sound'}</div>
                  <div className="text-[11px] text-slate-400 truncate">
                    FX: {eventDraft.particleEffect || 'None'} · {eventDraft.screenEffect}
                  </div>
                </div>
                <div className="p-3 rounded bg-[#0d0f13] border border-white/5 space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">3. Gameplay</div>
                  <div className="font-mono text-emerald-300">
                    {eventDraft.healPerSec > 0
                      ? `+${eventDraft.healPerSec} HP/s`
                      : eventDraft.damagePerSec > 0
                        ? `-${eventDraft.damagePerSec} HP/s`
                        : 'No DOT'}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {eventDraft.rewardItem
                      ? `Give ${eventDraft.rewardCount}x ${eventDraft.rewardItem}`
                      : eventDraft.openScreen
                        ? `UI: ${eventDraft.openScreen}`
                        : 'World state'}
                  </div>
                </div>
              </div>
              {eventDraft.notes && (
                <p className="text-xs text-slate-400 bg-[#0d0f13] rounded p-3 border border-white/5">
                  {eventDraft.notes}
                </p>
              )}
            </div>
          </main>

          <aside className="w-80 bg-[#14171e] border-l border-white/10 p-3 space-y-3 overflow-y-auto shrink-0 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Event Rules
              </span>
              {customEventIds.has(eventDraft.id) && (
                <button
                  type="button"
                  onClick={handleDeleteEvent}
                  className="p-1 rounded bg-slate-800 hover:bg-rose-900/60 text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Event ID</span>
                <input
                  value={eventDraft.id}
                  onChange={(e) => setEventDraft({ ...eventDraft, id: e.target.value })}
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Trigger Type</span>
                <select
                  value={eventDraft.triggerType}
                  onChange={(e) =>
                    setEventDraft({
                      ...eventDraft,
                      triggerType: e.target.value as GameEventDef['triggerType'],
                    })
                  }
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs"
                >
                  <option value="interval">interval</option>
                  <option value="biome_enter">biome_enter</option>
                  <option value="manual">manual</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">Event Name</span>
              <input
                value={eventDraft.name}
                onChange={(e) => setEventDraft({ ...eventDraft, name: e.target.value })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs"
              />
            </label>

            <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300">
              <input
                type="checkbox"
                checked={eventDraft.enabled}
                onChange={(e) => setEventDraft({ ...eventDraft, enabled: e.target.checked })}
                className="accent-amber-500"
              />
              Event Enabled in Game Loop
            </label>

            <div className="grid grid-cols-3 gap-1.5">
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Min (s)</span>
                <input
                  type="number"
                  value={eventDraft.intervalMinSec}
                  onChange={(e) =>
                    setEventDraft({ ...eventDraft, intervalMinSec: Number(e.target.value) || 0 })
                  }
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Max (s)</span>
                <input
                  type="number"
                  value={eventDraft.intervalMaxSec}
                  onChange={(e) =>
                    setEventDraft({ ...eventDraft, intervalMaxSec: Number(e.target.value) || 0 })
                  }
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Duration</span>
                <input
                  type="number"
                  value={eventDraft.durationSec}
                  onChange={(e) =>
                    setEventDraft({ ...eventDraft, durationSec: Number(e.target.value) || 0 })
                  }
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">Dimensions (comma-separated)</span>
              <input
                value={eventDraft.dimensions.join(', ')}
                onChange={(e) =>
                  setEventDraft({
                    ...eventDraft,
                    dimensions: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                  })
                }
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">Biomes Filter (blank = all)</span>
              <input
                value={eventDraft.biomes.join(', ')}
                onChange={(e) =>
                  setEventDraft({
                    ...eventDraft,
                    biomes: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                  })
                }
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[10px] text-slate-400">Toast Banner Text</span>
              <input
                value={eventDraft.toastText}
                onChange={(e) => setEventDraft({ ...eventDraft, toastText: e.target.value })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Sound Effect</span>
                <div className="flex gap-1">
                  <select
                    value={eventDraft.soundKey}
                    onChange={(e) => setEventDraft({ ...eventDraft, soundKey: e.target.value })}
                    className="w-full px-1.5 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-[11px]"
                  >
                    <option value="">None</option>
                    {soundKeys.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleTestEvent}
                    className="px-1.5 rounded bg-slate-800 text-amber-400"
                    title="Play Sound"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </label>

              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Particle FX</span>
                <select
                  value={eventDraft.particleEffect}
                  onChange={(e) => setEventDraft({ ...eventDraft, particleEffect: e.target.value })}
                  className="w-full px-1.5 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-[11px]"
                >
                  <option value="">None</option>
                  {particleNames.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Screen Effect</span>
                <select
                  value={eventDraft.screenEffect}
                  onChange={(e) =>
                    setEventDraft({
                      ...eventDraft,
                      screenEffect: e.target.value as GameEventDef['screenEffect'],
                    })
                  }
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                >
                  <option value="none">none</option>
                  <option value="lights_out">lights_out</option>
                  <option value="rain">rain</option>
                  <option value="glitch">glitch</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Open UI Screen</span>
                <input
                  value={eventDraft.openScreen}
                  onChange={(e) => setEventDraft({ ...eventDraft, openScreen: e.target.value })}
                  placeholder="Optional UI ID"
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Heal / Sec</span>
                <input
                  type="number"
                  step={0.5}
                  value={eventDraft.healPerSec}
                  onChange={(e) =>
                    setEventDraft({ ...eventDraft, healPerSec: Number(e.target.value) || 0 })
                  }
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Damage / Sec</span>
                <input
                  type="number"
                  step={0.5}
                  value={eventDraft.damagePerSec}
                  onChange={(e) =>
                    setEventDraft({ ...eventDraft, damagePerSec: Number(e.target.value) || 0 })
                  }
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                />
              </label>
            </div>
          </aside>
        </div>
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Achievement List */}
          <aside className="w-80 bg-[#14171e] border-r border-white/10 p-2.5 flex flex-col gap-2 overflow-y-auto shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                data/achievements.json
              </span>
              <button
                type="button"
                onClick={() => {
                  const next = [
                    ...achievementsDraft,
                    {
                      id: `custom_ach_${achievementsDraft.length + 1}`,
                      title: 'NEW ACHIEVEMENT',
                      desc: 'Complete objective in sector.',
                      category: 'EXPLORATION',
                      trigger: {
                        type: 'biome' as const,
                        target: allBiomeIds[0] || 'default',
                        count: 1,
                      },
                    },
                  ];
                  setAchievementsDraft(next);
                  setSelectedAchIdx(next.length - 1);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 text-[11px]"
              >
                <Plus className="w-3 h-3" />
                Add Achievement
              </button>
            </div>

            {achievementsDraft.map((ach, idx) => {
              const tType =
                ach.trigger?.type || (BUILTIN_TRIGGER_HINTS[ach.id] ? 'builtin' : 'manual');
              const isSel = selectedAchIdx === idx;
              return (
                <button
                  key={`${ach.id}_${idx}`}
                  type="button"
                  onClick={() => setSelectedAchIdx(idx)}
                  className={`text-left px-2.5 py-2 rounded border text-xs transition-colors ${
                    isSel
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                      : 'bg-[#0d0f13]/60 border-white/5 text-slate-300 hover:border-white/15'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold truncate">{ach.title || ach.id}</span>
                    <span className="text-[10px] font-mono text-cyan-300 shrink-0">
                      {tType}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 mt-0.5 truncate">
                    {ach.id} · {ach.category}
                    {ach.trigger?.target ? ` · ${ach.trigger.target}` : ''}
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Center & Right Achievement + Unlock Trigger Editor */}
          <main className="flex-1 p-6 overflow-y-auto">
            {selectedAch ? (
              <div className="max-w-2xl mx-auto space-y-5 text-xs">
                <div className="bg-[#14171e] border border-white/10 rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Achievement Details
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const filtered = achievementsDraft.filter((_, i) => i !== selectedAchIdx);
                        setAchievementsDraft(filtered);
                        setSelectedAchIdx(Math.max(0, selectedAchIdx - 1));
                      }}
                      className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-rose-900/60 text-rose-400 text-[11px]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Achievement ID</span>
                      <input
                        value={selectedAch.id}
                        onChange={(e) => updateSelectedAch({ id: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Category Badge</span>
                      <input
                        value={selectedAch.category}
                        onChange={(e) => updateSelectedAch({ category: e.target.value })}
                        placeholder="EXPLORATION / SURVIVAL / SYSTEM"
                        className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-[10px] text-slate-400">Display Title</span>
                    <input
                      value={selectedAch.title}
                      onChange={(e) => updateSelectedAch({ title: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-semibold"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[10px] text-slate-400">Description</span>
                    <textarea
                      rows={2}
                      value={selectedAch.desc}
                      onChange={(e) => updateSelectedAch({ desc: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10"
                    />
                  </label>
                </div>

                {/* Live Unlock Trigger Config */}
                <div className="bg-[#14171e] border border-cyan-500/25 rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                      <Sparkles className="w-3.5 h-3.5" />
                      In-Game Unlock Trigger
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      Evaluated automatically in scripts/achievements.js
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Trigger Event Type</span>
                      <select
                        value={selectedTrigType}
                        onChange={(e) => {
                          const nextType = e.target.value as AchievementTriggerType;
                          if (nextType === 'builtin') {
                            updateSelectedAch({ trigger: undefined });
                          } else {
                            const nextSuggested = getSuggestedTargets(nextType);
                            updateSelectedAch({
                              trigger: {
                                type: nextType,
                                target: nextSuggested[0] || '',
                                count: selectedAch.trigger?.count || selectedAch.target || 1,
                                dimension: selectedAch.trigger?.dimension || '',
                                biome: selectedAch.trigger?.biome || '',
                              },
                            });
                          }
                        }}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 text-xs text-slate-100"
                      >
                        {TRIGGER_LABELS.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label} ({t.id})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Required Count (1 = instant)</span>
                      <input
                        type="number"
                        min={1}
                        value={selectedAch.trigger?.count ?? selectedAch.target ?? 1}
                        onChange={(e) => {
                          const count = Math.max(1, Number(e.target.value) || 1);
                          if (selectedTrigType === 'builtin') {
                            updateSelectedAch({ target: count });
                          } else {
                            updateSelectedAch({
                              target: count,
                              trigger: {
                                ...(selectedAch.trigger || { type: selectedTrigType }),
                                count,
                              },
                            });
                          }
                        }}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono"
                      />
                    </label>
                  </div>

                  {selectedTrigType === 'builtin' ? (
                    <div className="p-3 rounded bg-[#0d0f13] border border-white/5 text-[11px] text-slate-300 space-y-1">
                      <div className="text-amber-300 font-medium">
                        {BUILTIN_TRIGGER_HINTS[selectedAch.id] ||
                          'Uses built-in engine hook (change Trigger Event Type above to rebind or customize).'}
                      </div>
                      <div className="text-slate-500 font-mono">
                        progressKey: {selectedAch.progressKey || 'none'} · target: {selectedAch.target ?? 'n/a'}
                      </div>
                    </div>
                  ) : selectedTrigType === 'manual' ? (
                    <div className="p-3 rounded bg-[#0d0f13] border border-white/5 text-[11px] text-slate-400">
                      Unlocked only via custom scripts or commands calling{' '}
                      <code className="text-cyan-300">Achievements.unlock('{selectedAch.id}')</code>.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">
                            {TRIGGER_LABELS.find((x) => x.id === selectedTrigType)?.targetLabel || 'Target ID'}
                          </span>
                          {suggestedTargets.length > 0 ? (
                            <div className="flex gap-1.5">
                              <select
                                value={selectedAch.trigger?.target || ''}
                                onChange={(e) =>
                                  updateSelectedAch({
                                    trigger: {
                                      ...(selectedAch.trigger || { type: selectedTrigType }),
                                      target: e.target.value,
                                    },
                                  })
                                }
                                className="flex-1 px-2 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono text-[11px]"
                              >
                                <option value="">(Any Target)</option>
                                {suggestedTargets.map((id) => (
                                  <option key={id} value={id}>
                                    {id}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ) : (
                            <input
                              value={selectedAch.trigger?.target || ''}
                              onChange={(e) =>
                                updateSelectedAch({
                                  trigger: {
                                    ...(selectedAch.trigger || { type: selectedTrigType }),
                                    target: e.target.value,
                                  },
                                })
                              }
                              placeholder="Optional target ID (comma list ok)"
                              className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono"
                            />
                          )}
                        </label>

                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">
                            Custom Target Override (comma IDs supported)
                          </span>
                          <input
                            value={selectedAch.trigger?.target || ''}
                            onChange={(e) =>
                              updateSelectedAch({
                                trigger: {
                                  ...(selectedAch.trigger || { type: selectedTrigType }),
                                  target: e.target.value,
                                },
                              })
                            }
                            placeholder="blank = any matching action"
                            className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Required Dimension Filter (optional)</span>
                          <select
                            value={selectedAch.trigger?.dimension || ''}
                            onChange={(e) =>
                              updateSelectedAch({
                                trigger: {
                                  ...(selectedAch.trigger || { type: selectedTrigType }),
                                  dimension: e.target.value,
                                },
                              })
                            }
                            className="w-full px-2 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono text-[11px]"
                          >
                            <option value="">Any Dimension</option>
                            {allDimensionIds.map((d) => (
                              <option key={d} value={d}>
                                {d}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Required Biome Filter (optional)</span>
                          <select
                            value={selectedAch.trigger?.biome || ''}
                            onChange={(e) =>
                              updateSelectedAch({
                                trigger: {
                                  ...(selectedAch.trigger || { type: selectedTrigType }),
                                  biome: e.target.value,
                                },
                              })
                            }
                            className="w-full px-2 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono text-[11px]"
                          >
                            <option value="">Any Biome</option>
                            {allBiomeIds.map((b) => (
                              <option key={b} value={b}>
                                {b}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                {/* Live CRT Banner Preview */}
                <div className="bg-[#050d05] border-2 border-[#1ff24d] p-3 font-mono text-[#1ff24d] space-y-1">
                  <div className="text-[10px] text-[#0f7329]">
                    ACHIEVEMENT UNLOCKED // [{selectedAch.category || 'GENERAL'}]
                  </div>
                  <div className="text-sm font-bold">{selectedAch.title}</div>
                  <div className="text-[11px] text-[#1ff24d]/80">{selectedAch.desc}</div>
                </div>
              </div>
            ) : (
              <div className="text-center text-slate-500 text-xs mt-12">
                Select or add an achievement on the left.
              </div>
            )}
          </main>
        </div>
      )}
    </div>
  );
};
