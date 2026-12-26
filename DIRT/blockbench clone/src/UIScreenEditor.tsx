import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Copy,
  Download,
  Eye,
  KeyRound,
  Languages,
  Lock,
  Monitor,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import { BUILTIN_BIOMES, BUILTIN_DIMENSIONS, BUILTIN_EVENTS, BUILTIN_UI_SCREENS } from './builtinPresets';
import { downloadJsonFile, downloadTextFile } from './fileIO';
import type { GameCatalog, ModCatalog, SysLogsData, UIScreenDef, UIScreenElement } from './types';

interface UIScreenEditorProps {
  catalog: GameCatalog | null;
  modCatalog: ModCatalog | null;
  hasGameFolder?: boolean;
  externalSelect?: { subTab: 'screens' | 'syslogs' | 'lang'; screenId?: string } | null;
  importedLang?: { id: number; file: string; raw: string } | null;
  onShowToast: (text: string, isError?: boolean) => void;
  onRefreshModCatalog: () => Promise<void>;
  onSaveLocalUI?: (data: UIScreenDef) => void;
  onSaveLocalSysLogs?: (data: SysLogsData) => void;
}

interface LangEntry {
  key: string;
  value: string;
}

const KNOWN_WORLD_FEATURES: Array<{ id: string; label: string }> = [
  { id: 'void_chasm', label: 'Void Chasm / Pitfall (Level 0)' },
  { id: 'red_grand_hall', label: 'Crimson Grand Hall (Level !)' },
  { id: 'deep_basin', label: 'Deep Pool Basin (Sector 37)' },
  { id: 'mezzanine', label: 'Archive Mezzanine Loft (The End)' },
  { id: 'banquet_cake', label: 'Banquet Cake Table (Level Fun)' },
  { id: 'power_box', label: 'Power Box Airlock (Power Station)' },
  { id: 'outdoor_sky', label: 'Open Sky / Woodland Glade' },
  { id: 'forest_outpost', label: 'Survivor Camp Outpost (Pine Woodland)' },
  { id: 'suburb_house', label: 'Level 94 Pink House (Suburbs)' },
  { id: 'castle_citadel', label: 'Dream Citadel / Carpeted Keep' },
  { id: 'elevator', label: 'Substructure Shaft Elevator' },
  { id: 'exit_elevator', label: 'Facility Exit Elevator' },
  { id: 'arcade_cabinet', label: 'Arcade Cabinet Terminal' },
  { id: 'office_cubicle', label: 'Office Cubicle Bay' },
  { id: 'locked_vault', label: 'Locked Security Vault' },
];

const CRT = {
  bg: '#030503',
  panel: '#050d05',
  panelIn: '#030803',
  packBody: '#0d1810',
  packFlap: '#102116',
  packBrass: '#c29e3d',
  green: '#1ff24d',
  greenDim: '#0f7329',
  greenDark: '#082e0f',
  warn: '#f2523d',
};

function parseLangFile(raw: string): LangEntry[] {
  const entries: LangEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('##')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      entries.push({ key: trimmed.slice(0, eq), value: trimmed.slice(eq + 1) });
    }
  }
  return entries;
}

function rgbCss(c?: [number, number, number], fallback?: string): string | undefined {
  if (!Array.isArray(c) || c.length < 3) return fallback;
  return `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`;
}

function buildBracketHeader(title: string, widthPx: number): string {
  const clean = String(title || 'shroudOS').trim();
  const maxChars = Math.max(12, Math.floor((widthPx - 36) / 8.5));
  const barCount = Math.max(2, Math.min(10, Math.floor((maxChars - clean.length - 6) / 2)));
  const eq = '='.repeat(barCount);
  return `[${eq}[ ${clean} ]${eq}]`;
}

const BarcodeGraphic: React.FC<{ label: string; width: number; height: number; accent: string }> = ({
  label,
  width,
  height,
  accent,
}) => {
  const barH = Math.max(12, height - 16);
  const bars = useMemo(() => {
    const out: Array<{ x: number; w: number }> = [];
    let seed = 1337;
    for (let i = 0; i < label.length; i++) seed = (seed * 31 + label.charCodeAt(i)) >>> 0;
    let cx = 6;
    while (cx < width - 8) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const bw = ((seed >>> 20) % 3) + 1;
      const gap = ((seed >>> 24) % 3) + 2;
      out.push({ x: cx, w: bw });
      cx += bw + gap;
    }
    return out;
  }, [label, width]);

  return (
    <div className="w-full h-full flex flex-col items-center justify-between px-1 py-0.5 bg-[#020602] border border-[#0f7329]/70">
      <svg width={Math.max(40, width - 8)} height={barH} className="block">
        {bars.map((b, i) => (
          <rect key={i} x={b.x} y={1} width={b.w} height={Math.max(4, barH - 2)} fill={accent} fillOpacity={0.85} />
        ))}
      </svg>
      <div className="text-[9px] leading-none tracking-[0.22em] opacity-80 truncate max-w-full">
        {label}
      </div>
    </div>
  );
};

const OscilloscopeGraphic: React.FC<{ label: string; width: number; height: number; accent: string }> = ({
  label,
  width,
  height,
  accent,
}) => {
  const w = Math.max(80, width);
  const h = Math.max(48, height);
  const ptsTarget = useMemo(() => {
    const arr: string[] = [];
    for (let x = 0; x <= w - 8; x += 4) {
      const t = (x / Math.max(1, w - 8)) * Math.PI * 5;
      const y = h * 0.5 + Math.sin(t) * (h * 0.28);
      arr.push(`${x + 4},${y.toFixed(1)}`);
    }
    return arr.join(' ');
  }, [w, h]);
  const ptsPlayer = useMemo(() => {
    const arr: string[] = [];
    for (let x = 0; x <= w - 8; x += 4) {
      const t = (x / Math.max(1, w - 8)) * Math.PI * 3.7 + 0.8;
      const y = h * 0.5 + Math.sin(t) * (h * 0.22);
      arr.push(`${x + 4},${y.toFixed(1)}`);
    }
    return arr.join(' ');
  }, [w, h]);

  return (
    <div className="w-full h-full relative bg-[#020803] border border-[#1ff24d]/70 overflow-hidden">
      <svg width={w} height={h} className="block w-full h-full">
        <line x1={0} y1={h / 2} x2={w} y2={h / 2} stroke="#0f7329" strokeWidth={1} strokeDasharray="3 3" />
        <line x1={w / 2} y1={0} x2={w / 2} y2={h} stroke="#0f7329" strokeWidth={1} strokeDasharray="3 3" />
        <polyline fill="none" stroke="#0f7329" strokeWidth={2} strokeDasharray="4 4" points={ptsTarget} />
        <polyline fill="none" stroke={accent} strokeWidth={2.2} points={ptsPlayer} />
      </svg>
      {label && (
        <div className="absolute top-1 left-2 text-[9px] opacity-80 tracking-wider">{label}</div>
      )}
    </div>
  );
};

export const UIScreenEditor: React.FC<UIScreenEditorProps> = ({
  catalog,
  modCatalog,
  hasGameFolder = true,
  externalSelect,
  importedLang,
  onShowToast,
  onRefreshModCatalog,
  onSaveLocalUI,
  onSaveLocalSysLogs,
}) => {
  const [subTab, setSubTab] = useState<'screens' | 'syslogs' | 'lang'>('screens');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!externalSelect) return;
    setSubTab(externalSelect.subTab);
    if (externalSelect.screenId) setSelectedScreenId(externalSelect.screenId);
  }, [externalSelect]);

  // ---------- Screens State ----------
  const [screenSearch, setScreenSearch] = useState('');
  const [zoomMode, setZoomMode] = useState<'fit' | 'actual'>('fit');
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const [containerSize, setContainerSize] = useState({ w: 800, h: 600 });

  useEffect(() => {
    const el = previewContainerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) {
        setContainerSize({ w: r.width, h: r.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [subTab]);

  const allScreens = useMemo(() => {
    const map = new Map<string, UIScreenDef>();
    for (const s of BUILTIN_UI_SCREENS) map.set(s.id, s);
    for (const s of modCatalog?.uiScreens || []) {
      map.set(s.data.id, { ...s.data, builtin: false });
    }
    return Array.from(map.values());
  }, [modCatalog]);

  const customScreenIds = useMemo(
    () => new Set((modCatalog?.uiScreens || []).map((s) => s.data.id)),
    [modCatalog]
  );

  const filteredScreens = useMemo(() => {
    const q = screenSearch.trim().toLowerCase();
    return allScreens.filter(
      (s) =>
        !q ||
        s.id.toLowerCase().includes(q) ||
        s.title.toLowerCase().includes(q) ||
        (s.subtitle || '').toLowerCase().includes(q)
    );
  }, [allScreens, screenSearch]);

  const [selectedScreenId, setSelectedScreenId] = useState<string>('main_menu');
  const [screenDraft, setScreenDraft] = useState<UIScreenDef>(() =>
    structuredClone(BUILTIN_UI_SCREENS[0])
  );
  const [selectedElId, setSelectedElId] = useState<string | null>(
    BUILTIN_UI_SCREENS[0].elements[0]?.id || null
  );

  // Interactive Test Mode state
  const [testMode, setTestMode] = useState<boolean>(false);
  const [testScreenId, setTestScreenId] = useState<string>('main_menu');
  const [testNavStack, setTestNavStack] = useState<string[]>([]);
  const [testActiveTab, setTestActiveTab] = useState<string>('');
  const [testInputValues, setTestInputValues] = useState<Record<string, string>>({});
  const [testFocusedInputId, setTestFocusedInputId] = useState<string | null>(null);
  const [testSelectedSlotId, setTestSelectedSlotId] = useState<string | null>(null);
  const [testVars, setTestVars] = useState<Record<string, string | number>>({
    hp: 80,
    hunger: 75,
    stamina: 90,
    status: 'NOMINAL',
  });
  const [testToastBanner, setTestToastBanner] = useState<{ text: string; danger?: boolean } | null>(null);
  const [testClosed, setTestClosed] = useState<boolean>(false);
  const [testLogLine, setTestLogLine] = useState<string>('Test runtime idle.');

  const resetTestSession = (startScreenId?: string) => {
    const targetId = startScreenId || screenDraft.id;
    const targetDef =
      targetId === screenDraft.id
        ? screenDraft
        : allScreens.find((s) => s.id === targetId) || screenDraft;
    const firstTabsEl = targetDef.elements.find((e) => e.type === 'tabs');
    const firstTabList = firstTabsEl
      ? firstTabsEl.tabs && firstTabsEl.tabs.length > 0
        ? firstTabsEl.tabs
        : firstTabsEl.text.split('|').map((t) => t.trim()).filter(Boolean)
      : [];
    const firstInput = targetDef.elements.find((e) => e.type === 'input');
    const initInputs: Record<string, string> = {};
    for (const e of targetDef.elements) {
      if (e.type === 'input') initInputs[e.id] = e.text || '';
    }
    setTestScreenId(targetDef.id);
    setTestNavStack([]);
    setTestActiveTab(firstTabList[0] || '');
    setTestInputValues(initInputs);
    setTestFocusedInputId(firstInput?.id || null);
    setTestSelectedSlotId(null);
    setTestClosed(false);
    setTestToastBanner(null);
    setTestVars({ hp: 80, hunger: 75, stamina: 90, status: 'NOMINAL' });
    setTestLogLine(`Opened screen "${targetDef.id}"`);
  };

  useEffect(() => {
    const found = allScreens.find((s) => s.id === selectedScreenId) || allScreens[0];
    if (found) {
      setScreenDraft(structuredClone(found));
      setSelectedElId(found.elements[0]?.id || null);
      if (testMode) {
        resetTestSession(found.id);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedScreenId, allScreens]);

  // ---------- SYS_LOGS State ----------
  const [sysLogsDraft, setSysLogsDraft] = useState(() =>
    structuredClone(modCatalog?.sysLogs || { dimensions: [], logs: [] })
  );
  const [selectedLogIdx, setSelectedLogIdx] = useState<number>(0);
  const [logSearch, setLogSearch] = useState('');
  const [logPreviewLocked, setLogPreviewLocked] = useState(false);

  useEffect(() => {
    if (modCatalog?.sysLogs) {
      setSysLogsDraft(structuredClone(modCatalog.sysLogs));
    }
  }, [modCatalog?.sysLogs]);

  // ---------- Localization State ----------
  const langFiles = modCatalog?.langFiles || ['en_US.lang'];
  const [selectedLangFile, setSelectedLangFile] = useState<string>(langFiles[0] || 'en_US.lang');
  const [langEntries, setLangEntries] = useState<LangEntry[]>([]);
  const [langSearch, setLangSearch] = useState('');
  const [langPrefix, setLangPrefix] = useState('all');

  useEffect(() => {
    if (importedLang) {
      setSelectedLangFile(importedLang.file);
      setLangEntries(parseLangFile(importedLang.raw));
      setSubTab('lang');
    }
  }, [importedLang]);

  useEffect(() => {
    if (subTab !== 'lang' || !selectedLangFile || !hasGameFolder) return;
    fetch(`/api/lang?file=${encodeURIComponent(selectedLangFile)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => {
        const text = payload?.content ?? payload?.raw;
        if (typeof text === 'string') setLangEntries(parseLangFile(text));
      })
      .catch(() => {});
  }, [subTab, selectedLangFile, hasGameFolder]);

  const filteredLangEntries = useMemo(() => {
    const q = langSearch.trim().toLowerCase();
    return langEntries
      .map((entry, idx) => ({ ...entry, idx }))
      .filter((e) => {
        if (langPrefix !== 'all' && !e.key.startsWith(langPrefix)) return false;
        if (q && !e.key.toLowerCase().includes(q) && !e.value.toLowerCase().includes(q)) return false;
        return true;
      });
  }, [langEntries, langSearch, langPrefix]);

  // Target lists for SYS_LOGS unlock dropdowns
  const allBiomeChoices = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of BUILTIN_BIOMES) map.set(b.id, b.name);
    for (const b of modCatalog?.biomes || []) map.set(b.data.id, b.data.name || b.data.id);
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [modCatalog]);

  const allDimensionChoices = useMemo(() => {
    const map = new Map<string, string>();
    map.set('backrooms', 'Backrooms (main)');
    for (const d of BUILTIN_DIMENSIONS) {
      map.set(d.id === 'main' ? 'backrooms' : d.id, d.name);
    }
    for (const d of modCatalog?.dimensions || []) map.set(d.data.id, d.data.name || d.data.id);
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [modCatalog]);

  const allEventChoices = useMemo(() => {
    const set = new Map<string, string>();
    for (const ev of BUILTIN_EVENTS) set.set(ev.id, ev.name);
    for (const ev of modCatalog?.events || []) set.set(ev.data.id, ev.data.name || ev.data.id);
    return Array.from(set.entries()).map(([id, name]) => ({ id, name }));
  }, [modCatalog]);

  const allItemChoices = useMemo(() => {
    const map = new Map<string, string>();
    for (const it of catalog?.items || []) map.set(it.id, it.name || it.id);
    for (const blk of catalog?.blocks || []) {
      if (blk.id !== 'air' && !map.has(blk.id)) map.set(blk.id, blk.name || blk.id);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [catalog]);

  const selectedEl = screenDraft.elements.find((e) => e.id === selectedElId) || null;

  const updateElement = (id: string, patch: Partial<UIScreenElement>) => {
    setScreenDraft((prev) => ({
      ...prev,
      elements: prev.elements.map((el) => (el.id === id ? { ...el, ...patch } : el)),
    }));
  };

  const handleExportCurrent = () => {
    if (subTab === 'screens') {
      const cleanId = screenDraft.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom_ui';
      downloadJsonFile(`${cleanId}.json`, { ...screenDraft, id: cleanId, builtin: false });
      onShowToast(`Exported ${cleanId}.json`);
    } else if (subTab === 'syslogs') {
      downloadJsonFile('sys_logs.json', sysLogsDraft);
      onShowToast('Exported sys_logs.json');
    } else {
      const content = langEntries
        .filter((e) => e.key.trim())
        .map((e) => `${e.key.trim()}=${e.value}`)
        .join('\n') + '\n';
      downloadTextFile(selectedLangFile || 'en_US.lang', content, 'text/plain');
      onShowToast(`Exported ${selectedLangFile || 'en_US.lang'}`);
    }
  };

  const handleSaveScreen = async () => {
    const cleanId = screenDraft.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId) return;
    const payload = { ...screenDraft, id: cleanId, builtin: false };
    if (!hasGameFolder) {
      downloadJsonFile(`${cleanId}.json`, payload);
      onSaveLocalUI?.(payload);
      setSelectedScreenId(cleanId);
      onShowToast(`Exported ${cleanId}.json`);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/save-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'ui', file: `${cleanId}.json`, data: payload }),
      });
      if (!res.ok) throw new Error('Failed to save UI screen');
      await onRefreshModCatalog();
      setSelectedScreenId(cleanId);
      onShowToast(`Saved data/ui/${cleanId}.json (test in game with /ui ${cleanId})`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustomScreen = async () => {
    if (!customScreenIds.has(screenDraft.id)) return;
    try {
      const res = await fetch('/api/delete-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'ui', file: `${screenDraft.id}.json` }),
      });
      if (!res.ok) throw new Error('Delete failed');
      await onRefreshModCatalog();
      setSelectedScreenId('main_menu');
      onShowToast(`Deleted custom screen ${screenDraft.id}.json`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Delete failed', true);
    }
  };

  const handleSaveSysLogs = async () => {
    if (!hasGameFolder) {
      downloadJsonFile('sys_logs.json', sysLogsDraft);
      onSaveLocalSysLogs?.(sysLogsDraft);
      onShowToast('Exported sys_logs.json');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/save-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'sys_logs', file: 'sys_logs.json', data: sysLogsDraft }),
      });
      if (!res.ok) throw new Error('Failed to save sys_logs.json');
      await onRefreshModCatalog();
      onShowToast('Saved data/sys_logs.json (auto-reloads in-game)');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLang = async () => {
    if (!hasGameFolder) {
      handleExportCurrent();
      return;
    }
    setSaving(true);
    try {
      const updates: Record<string, string> = {};
      for (const e of langEntries) {
        if (e.key.trim()) updates[e.key.trim()] = e.value;
      }
      const res = await fetch('/api/save-lang', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file: selectedLangFile, updates }),
      });
      if (!res.ok) throw new Error('Failed to save .lang file');
      onShowToast(`Saved texts/${selectedLangFile}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  };

  const activePreviewScreen: UIScreenDef = useMemo(() => {
    if (!testMode || testScreenId === screenDraft.id) return screenDraft;
    return allScreens.find((s) => s.id === testScreenId) || screenDraft;
  }, [testMode, testScreenId, screenDraft, allScreens]);

  const fireTestToast = (text: string, danger = false) => {
    setTestToastBanner({ text, danger });
    window.setTimeout(() => {
      setTestToastBanner((prev) => (prev?.text === text ? null : prev));
    }, 2400);
  };

  const interpolateTestText = (raw: string): string => {
    if (!testMode || !raw) return raw;
    return raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, k) => {
      if (Object.prototype.hasOwnProperty.call(testVars, k)) return String(testVars[k]);
      return `{${k}}`;
    });
  };

  const syncTestInputsForScreen = (targetDef: UIScreenDef) => {
    const firstTabsEl = targetDef.elements.find((e) => e.type === 'tabs');
    const firstTabList = firstTabsEl
      ? firstTabsEl.tabs && firstTabsEl.tabs.length > 0
        ? firstTabsEl.tabs
        : firstTabsEl.text.split('|').map((t) => t.trim()).filter(Boolean)
      : [];
    setTestActiveTab(firstTabList[0] || '');
    const nextInputs: Record<string, string> = {};
    for (const e of targetDef.elements) {
      if (e.type === 'input') nextInputs[e.id] = e.text || '';
    }
    setTestInputValues((prev) => ({ ...nextInputs, ...prev }));
    const firstInput = targetDef.elements.find((e) => e.type === 'input');
    setTestFocusedInputId(firstInput?.id || null);
  };

  const handleTestButtonAction = (el: UIScreenElement) => {
    const act = el.action || 'none';
    const arg = (el.actionArg || '').trim();
    if (act === 'close') {
      setTestClosed(true);
      setTestLogLine('Action: close -> Terminated UI overlay');
      return;
    }
    if (act === 'back') {
      if (testNavStack.length > 0) {
        const prevId = testNavStack[testNavStack.length - 1];
        setTestNavStack((s) => s.slice(0, -1));
        const target = prevId === screenDraft.id ? screenDraft : allScreens.find((s) => s.id === prevId);
        setTestScreenId(prevId);
        if (target) syncTestInputsForScreen(target);
        setTestLogLine(`Action: back -> Returned to "${prevId}"`);
      } else {
        setTestClosed(true);
        setTestLogLine('Action: back -> Stack empty, closed overlay');
      }
      return;
    }
    if (act === 'open_screen') {
      if (!arg) {
        fireTestToast('NO TARGET SCREEN CONFIGURED', true);
        setTestLogLine('Action: open_screen failed (empty Action Argument)');
        return;
      }
      const normalized = arg.toLowerCase().replace(/\.json$/i, '');
      const target =
        normalized === screenDraft.id.toLowerCase()
          ? screenDraft
          : allScreens.find((s) => s.id.toLowerCase() === normalized);
      if (!target) {
        fireTestToast(`UNKNOWN SCREEN: ${arg}`, true);
        setTestLogLine(`Action: open_screen("${arg}") -> Not found`);
        return;
      }
      setTestNavStack((s) => [...s, activePreviewScreen.id]);
      setTestScreenId(target.id);
      syncTestInputsForScreen(target);
      setTestLogLine(`Action: open_screen -> Navigated to "${target.id}"`);
      return;
    }
    if (act === 'heal') {
      setTestVars((v) => ({
        ...v,
        hp: Math.min(100, Number(v.hp || 80) + 20),
        hunger: Math.min(100, Number(v.hunger || 75) + 20),
        status: 'RESTORED',
      }));
      fireTestToast('+20 VITALS RESTORED');
      setTestLogLine('Action: heal -> +20 HP & Hunger');
      return;
    }
    if (act === 'toast') {
      const msg = interpolateTestText(arg || el.text || 'SIGNAL CONFIRMED');
      fireTestToast(msg, Boolean(el.danger));
      setTestLogLine(`Action: toast -> "${msg}"`);
      return;
    }
    if (act === 'trigger_event') {
      fireTestToast(`EVENT TRIGGERED: ${arg || 'custom_event'}`, Boolean(el.danger));
      setTestLogLine(`Action: trigger_event -> "${arg || 'custom_event'}"`);
      return;
    }
    if (act === 'command') {
      const cmd = interpolateTestText(arg || '/help');
      fireTestToast(`CMD: ${cmd}`);
      setTestLogLine(`Action: command -> "${cmd}"`);
      return;
    }
    if (act === 'set_var') {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        const k = arg.slice(0, eq).trim();
        const rawVal = arg.slice(eq + 1).trim();
        const numVal = Number(rawVal);
        const val = Number.isFinite(numVal) && rawVal !== '' ? numVal : rawVal;
        setTestVars((v) => ({ ...v, [k]: val }));
        fireTestToast(`SET ${k} = ${val}`);
        setTestLogLine(`Action: set_var -> ${k} = ${val}`);
      } else {
        setTestLogLine('Action: set_var -> Use key=value in Action Argument');
      }
      return;
    }
    setTestLogLine(`Clicked "${el.text}" (action: none)`);
  };

  // Compute CRT scale factor to fit screen cleanly inside viewport
  const screenW = Math.max(240, activePreviewScreen.width || 640);
  const screenH = Math.max(180, activePreviewScreen.height || 440);
  const fitScale =
    zoomMode === 'actual'
      ? 1
      : Math.min(
          1,
          (containerSize.w - 48) / screenW,
          (containerSize.h - (testMode ? 112 : 76)) / screenH
        );

  const theme = activePreviewScreen.theme || 'terminal';
  const primaryAccent = theme === 'danger' ? CRT.warn : CRT.green;
  const frameBg =
    theme === 'danger'
      ? '#120505'
      : theme === 'backpack'
        ? CRT.packBody
        : theme === 'hud'
          ? 'rgba(5, 13, 5, 0.45)'
          : CRT.panel;

  const activeLog = sysLogsDraft.logs[selectedLogIdx] || null;
  const filteredLogItems = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return sysLogsDraft.logs
      .map((lg, idx) => ({ lg, idx }))
      .filter(
        ({ lg }) =>
          !q ||
          lg.id.toLowerCase().includes(q) ||
          lg.label.toLowerCase().includes(q) ||
          lg.title.toLowerCase().includes(q) ||
          (lg.biome || '').toLowerCase().includes(q)
      );
  }, [sysLogsDraft.logs, logSearch]);

  const updateActiveLog = (patch: Record<string, unknown>) => {
    setSysLogsDraft((prev) => {
      const logs = [...prev.logs];
      if (!logs[selectedLogIdx]) return prev;
      logs[selectedLogIdx] = { ...logs[selectedLogIdx], ...patch };
      return { ...prev, logs };
    });
  };

  const unlockObj = (activeLog?.unlock || {}) as {
    type?: string;
    dimension?: string;
    biome?: string;
    feature?: string;
    event?: string;
    item?: string;
  };
  const unlockType = unlockObj.type || 'biome';

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#0d0f13]">
      {/* Top Sub-Tab Bar */}
      <div className="h-10 px-4 bg-[#12151c] border-b border-white/10 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setSubTab('screens')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded transition-colors ${
              subTab === 'screens' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            UI Screens ({allScreens.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('syslogs')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded transition-colors ${
              subTab === 'syslogs' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            SYS_LOGS & Unlocks ({sysLogsDraft.logs.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('lang')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded transition-colors ${
              subTab === 'lang' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <Languages className="w-3.5 h-3.5" />
            Localization (.lang)
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {hasGameFolder && (
            <button
              type="button"
              onClick={handleExportCurrent}
              title="Download File"
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={
              subTab === 'screens'
                ? handleSaveScreen
                : subTab === 'syslogs'
                  ? handleSaveSysLogs
                  : handleSaveLang
            }
            className="flex items-center gap-1.5 px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs"
          >
            {hasGameFolder ? <Save className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
            {saving ? 'Saving...' : hasGameFolder ? 'Save Changes' : 'Export File'}
          </button>
        </div>
      </div>

      {/* ---------- Sub-view 1: shroudOS CRT UI Designer ---------- */}
      {subTab === 'screens' && (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <aside className="w-68 bg-[#14171e] border-r border-white/10 p-2.5 flex flex-col gap-2 overflow-hidden shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                All UI Screens ({allScreens.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  const id = `custom_screen_${allScreens.length + 1}`;
                  const fresh: UIScreenDef = {
                    id,
                    title: 'shroudOS // TERMINAL',
                    subtitle: 'CUSTOM INTERFACE',
                    width: 640,
                    height: 440,
                    theme: 'terminal',
                    elements: [
                      { id: 'el_lbl', type: 'label', x: 40, y: 84, w: 560, h: 24, text: 'SYSTEM ONLINE', scale: 1.4 },
                      { id: 'el_bar', type: 'bar', x: 40, y: 136, w: 560, h: 32, text: 'SIGNAL INTEGRITY 80%', value: 0.8 },
                      { id: 'el_btn', type: 'button', x: 200, y: 340, w: 240, h: 42, text: '> CLOSE', action: 'close' },
                    ],
                  };
                  setSelectedScreenId('');
                  setScreenDraft(fresh);
                  setSelectedElId('el_lbl');
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 text-[11px]"
              >
                <Plus className="w-3 h-3" />
                New
              </button>
            </div>

            <div className="relative">
              <Search className="w-3 h-3 text-slate-500 absolute left-2 top-2" />
              <input
                value={screenSearch}
                onChange={(e) => setScreenSearch(e.target.value)}
                placeholder="Filter screens..."
                className="w-full pl-7 pr-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-[11px] text-slate-200"
              />
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-0.5">
              {filteredScreens.map((s) => {
                const isCustom = customScreenIds.has(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedScreenId(s.id)}
                    className={`w-full text-left px-2.5 py-1.5 rounded border text-xs transition-colors ${
                      screenDraft.id === s.id
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                        : 'bg-[#0d0f13]/60 border-white/5 hover:border-white/15 text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[11px] truncate">{s.id}</span>
                      <span
                        className={`text-[9px] px-1 rounded ${
                          isCustom ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-500'
                        }`}
                      >
                        {isCustom ? 'CUSTOM' : 'GAME'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">{s.title}</div>
                  </button>
                );
              })}
            </div>

            <div className="border-t border-white/10 pt-2 space-y-1 max-h-48 overflow-y-auto shrink-0">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Widgets ({screenDraft.elements.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const el: UIScreenElement = {
                      id: `el_${Date.now() % 10000}`,
                      type: 'button',
                      x: Math.round(screenW / 2 - 130),
                      y: Math.round(screenH - 64),
                      w: 260,
                      h: 40,
                      text: '> ACTION',
                      action: 'toast',
                      actionArg: 'SIGNAL SENT',
                    };
                    setScreenDraft({ ...screenDraft, elements: [...screenDraft.elements, el] });
                    setSelectedElId(el.id);
                  }}
                  className="text-[11px] text-cyan-300 hover:text-cyan-200"
                >
                  + Add Widget
                </button>
              </div>
              {screenDraft.elements.map((el) => (
                <div
                  key={el.id}
                  onClick={() => setSelectedElId(el.id)}
                  className={`flex items-center justify-between px-2 py-1 rounded cursor-pointer text-[11px] ${
                    selectedElId === el.id
                      ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/40'
                      : 'text-slate-300 hover:bg-white/5 border border-transparent'
                  }`}
                >
                  <span className="truncate font-mono">
                    [{el.type}] {el.text || el.slotLabel || el.id}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setScreenDraft({
                        ...screenDraft,
                        elements: screenDraft.elements.filter((x) => x.id !== el.id),
                      });
                    }}
                    className="text-slate-500 hover:text-rose-400 ml-1"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </aside>

          {/* CRT Interactive Preview */}
          <main
            ref={previewContainerRef}
            className="flex-1 flex flex-col items-center justify-center p-4 overflow-auto bg-[#030503] relative"
          >
            <div className="mb-3 flex flex-wrap items-center justify-center gap-2.5 text-[11px] text-slate-400 shrink-0 z-10">
              {/* Edit / Interactive Test Mode Switcher */}
              <div className="flex items-center gap-0.5 bg-[#12151c] border border-white/15 rounded p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setTestMode(false);
                    setTestClosed(false);
                  }}
                  className={`flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] transition-colors ${
                    !testMode ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Pencil className="w-3 h-3" />
                  Edit Layout
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTestMode(true);
                    resetTestSession(screenDraft.id);
                  }}
                  className={`flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] transition-colors ${
                    testMode ? 'bg-emerald-500 text-slate-950 font-semibold' : 'text-emerald-300 hover:text-emerald-200'
                  }`}
                >
                  <Play className="w-3 h-3" />
                  Test Menu
                </button>
              </div>

              {testMode && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={testNavStack.length === 0}
                    onClick={() => {
                      if (testNavStack.length === 0) return;
                      const prevId = testNavStack[testNavStack.length - 1];
                      setTestNavStack((s) => s.slice(0, -1));
                      const target = prevId === screenDraft.id ? screenDraft : allScreens.find((s) => s.id === prevId);
                      setTestScreenId(prevId);
                      if (target) syncTestInputsForScreen(target);
                      setTestLogLine(`Navigated Back -> "${prevId}"`);
                    }}
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-cyan-300 text-[10px]"
                  >
                    <ArrowLeft className="w-3 h-3" />
                    Back ({testNavStack.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => resetTestSession(screenDraft.id)}
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px]"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                </div>
              )}

              <span>
                {testMode ? (
                  <>
                    Previewing <code className="text-emerald-300">/ui {activePreviewScreen.id}</code> · {screenW}×{screenH}
                  </>
                ) : (
                  <>
                    In-Game <code className="text-amber-300">/ui {screenDraft.id}</code> · {screenW}×{screenH}
                  </>
                )}
              </span>

              <div className="flex items-center gap-1 bg-[#12151c] border border-white/10 rounded p-0.5">
                <button
                  type="button"
                  onClick={() => setZoomMode('fit')}
                  className={`px-2 py-0.5 rounded text-[10px] ${
                    zoomMode === 'fit' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300'
                  }`}
                >
                  Fit ({Math.round(fitScale * 100)}%)
                </button>
                <button
                  type="button"
                  onClick={() => setZoomMode('actual')}
                  className={`px-2 py-0.5 rounded text-[10px] ${
                    zoomMode === 'actual' ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-300'
                  }`}
                >
                  1:1
                </button>
              </div>
              {!testMode && screenDraft.builtin && (
                <button
                  type="button"
                  onClick={() =>
                    setScreenDraft({
                      ...structuredClone(screenDraft),
                      id: `${screenDraft.id}_custom`,
                      builtin: false,
                    })
                  }
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300"
                >
                  <Copy className="w-3 h-3" />
                  Clone to Editable Custom UI
                </button>
              )}
              {!testMode && customScreenIds.has(screenDraft.id) && (
                <button
                  type="button"
                  onClick={handleDeleteCustomScreen}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-rose-950/70 hover:bg-rose-900 text-rose-300 border border-rose-500/30"
                >
                  <Trash2 className="w-3 h-3" />
                  Delete Custom
                </button>
              )}
            </div>

            {/* Scaled CRT Canvas Wrapper */}
            <div
              className="relative shrink-0"
              style={{
                width: Math.round(screenW * fitScale),
                height: Math.round(screenH * fitScale),
              }}
            >
              <div
                className="relative font-mono select-none overflow-hidden origin-top-left"
                style={{
                  width: screenW,
                  height: screenH,
                  transform: `scale(${fitScale})`,
                  backgroundColor: frameBg,
                  color: primaryAccent,
                  border:
                    theme === 'hud'
                      ? '1px dashed rgba(31,242,77,0.35)'
                      : theme === 'backpack'
                        ? `2px solid ${CRT.greenDim}`
                        : `2px solid ${primaryAccent}`,
                  boxShadow:
                    theme === 'danger'
                      ? '0 0 36px rgba(242,82,61,0.18), inset 0 0 40px rgba(242,82,61,0.08)'
                      : '0 0 36px rgba(31,242,77,0.14), inset 0 0 40px rgba(31,242,77,0.05)',
                }}
              >
                {/* Test Mode Closed State */}
                {testMode && testClosed ? (
                  <div className="absolute inset-0 z-50 bg-[#020502] flex flex-col items-center justify-center gap-3 p-6 text-center">
                    <div className="text-xs tracking-widest text-[#1ff24d]/80">
                      [==[ SESSION CLOSED ]==]
                    </div>
                    <div className="text-[11px] text-[#0f7329]">
                      Returned control to in-game play mode.
                    </div>
                    <button
                      type="button"
                      onClick={() => resetTestSession(screenDraft.id)}
                      className="px-4 py-2 border-2 border-[#1ff24d] bg-[#082e0f] hover:bg-[#0f4719] text-[#e6ffea] text-xs font-bold tracking-wider"
                    >
                      &gt; REBOOT INTERFACE
                    </button>
                  </div>
                ) : (
                  <>
                    {/* Simulated CRT Toast Notification */}
                    {testMode && testToastBanner && (
                      <div
                        className="absolute top-2 right-2 z-50 px-3 py-1.5 text-[11px] font-bold tracking-wider border shadow-lg pointer-events-none"
                        style={{
                          backgroundColor: testToastBanner.danger ? '#2b0907' : '#06200b',
                          borderColor: testToastBanner.danger ? CRT.warn : CRT.green,
                          color: testToastBanner.danger ? '#ffd5cf' : '#d8ffdf',
                        }}
                      >
                        [!] {testToastBanner.text}
                      </div>
                    )}

                    {/* Backpack stitched top flap */}
                    {theme === 'backpack' && (
                      <div
                        className="absolute inset-x-0 top-0 pointer-events-none"
                        style={{
                          height: 62,
                          backgroundColor: CRT.packFlap,
                          borderBottom: `2px solid ${CRT.greenDim}`,
                        }}
                      >
                        <div
                          className="absolute left-8 -bottom-1.5 w-8 h-3 rounded-sm border"
                          style={{ backgroundColor: '#2a220c', borderColor: CRT.packBrass }}
                        />
                        <div
                          className="absolute right-8 -bottom-1.5 w-8 h-3 rounded-sm border"
                          style={{ backgroundColor: '#2a220c', borderColor: CRT.packBrass }}
                        />
                      </div>
                    )}

                    {/* HUD center crosshair */}
                    {theme === 'hud' && (
                      <div className="absolute inset-0 pointer-events-none flex items-center justify-center opacity-70">
                        <div className="relative w-5 h-5">
                          <div className="absolute left-1/2 top-0 bottom-0 w-0.5 -translate-x-1/2 bg-[#1ff24d]" />
                          <div className="absolute top-1/2 left-0 right-0 h-0.5 -translate-y-1/2 bg-[#1ff24d]" />
                        </div>
                      </div>
                    )}

                    {/* Header Bracket Title (matching drawTerminalBox in scripts/ui.js) */}
                    {theme !== 'hud' && activePreviewScreen.title && (
                      <div className="relative z-10 px-4 pt-3 pb-1.5 text-center pointer-events-none">
                        <div
                          className="text-sm font-bold tracking-widest truncate"
                          style={{ color: primaryAccent, textShadow: `0 0 8px ${primaryAccent}44` }}
                        >
                          {buildBracketHeader(activePreviewScreen.title, screenW)}
                        </div>
                        {activePreviewScreen.subtitle && (
                          <div className="text-[11px] opacity-75 tracking-wider mt-0.5 truncate">
                            {activePreviewScreen.subtitle}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Elements */}
                    {activePreviewScreen.elements.map((el) => {
                      if (testMode && el.visibleTab && testActiveTab && el.visibleTab !== testActiveTab) {
                        return null;
                      }
                      const isSel = !testMode && selectedElId === el.id;
                      const ring = isSel ? 'ring-2 ring-amber-400 z-30' : '';
                      const elAccent = el.danger ? CRT.warn : primaryAccent;
                      const customColor = rgbCss(el.color);
                      const displayText = interpolateTestText(el.text);
                      const displaySub = el.subText ? interpolateTestText(el.subText) : undefined;

                      if (el.type === 'panel') {
                        return (
                          <div
                            key={el.id}
                            onClick={() => !testMode && setSelectedElId(el.id)}
                            className={`absolute overflow-hidden ${!testMode ? 'cursor-pointer' : ''} ${ring}`}
                            style={{
                              left: el.x,
                              top: el.y,
                              width: el.w,
                              height: el.h,
                              backgroundColor: el.active ? '#071a09' : CRT.panelIn,
                              border: `1.5px solid ${el.active ? elAccent : el.danger ? '#8c2d1f' : CRT.greenDim}`,
                            }}
                          >
                            {(displayText || el.badge) && (
                              <div
                                className="px-2 py-1 border-b flex items-center justify-between text-[11px] font-bold tracking-wider"
                                style={{
                                  borderColor: `${CRT.greenDim}66`,
                                  color: customColor || (el.danger ? CRT.warn : CRT.green),
                                }}
                              >
                                <span className="truncate">{displayText}</span>
                                {el.badge && (
                                  <span className="text-[9px] px-1 border border-current opacity-85 shrink-0 ml-1">
                                    {el.badge}
                                  </span>
                                )}
                              </div>
                            )}
                            {displaySub && (
                              <div className="px-2 py-1 text-[10px] opacity-70 truncate">{displaySub}</div>
                            )}
                          </div>
                        );
                      }

                      if (el.type === 'label') {
                        const fontSize = Math.max(10, Math.round((el.scale ?? 1.2) * 11));
                        return (
                          <div
                            key={el.id}
                            onClick={() => !testMode && setSelectedElId(el.id)}
                            className={`absolute px-1 flex items-center whitespace-pre-wrap leading-tight ${
                              !testMode ? 'cursor-pointer' : ''
                            } ${el.align === 'center' ? 'justify-center text-center' : 'justify-start text-left'} ${ring}`}
                            style={{
                              left: el.x,
                              top: el.y,
                              width: el.w,
                              height: el.h,
                              fontSize,
                              color: customColor || (el.danger ? CRT.warn : primaryAccent),
                            }}
                          >
                            {displayText}
                          </div>
                        );
                      }

                      if (el.type === 'bar') {
                        let rawVal = el.value ?? 0.5;
                        if (testMode && el.varKey && Object.prototype.hasOwnProperty.call(testVars, el.varKey)) {
                          const v = Number(testVars[el.varKey]);
                          if (Number.isFinite(v)) rawVal = v > 1 ? v / 100 : v;
                        }
                        const pct = Math.max(0, Math.min(100, Math.round(rawVal * 100)));
                        const barColor = customColor || (el.danger ? CRT.warn : CRT.green);
                        return (
                          <div
                            key={el.id}
                            onClick={() => !testMode && setSelectedElId(el.id)}
                            className={`absolute flex items-center justify-between px-2 overflow-hidden ${
                              !testMode ? 'cursor-pointer' : ''
                            } ${ring}`}
                            style={{
                              left: el.x,
                              top: el.y,
                              width: el.w,
                              height: el.h,
                              backgroundColor: '#030803',
                              border: `1.5px solid ${barColor}99`,
                            }}
                          >
                            <div
                              className="absolute inset-y-0 left-0 opacity-35 transition-all"
                              style={{ width: `${pct}%`, backgroundColor: barColor }}
                            />
                            <div
                              className="absolute bottom-0 left-0 h-1 transition-all"
                              style={{ width: `${pct}%`, backgroundColor: barColor }}
                            />
                            <span className="relative z-10 text-[11px] font-bold tracking-wider truncate" style={{ color: barColor }}>
                              {displayText}
                            </span>
                            {displaySub && (
                              <span className="relative z-10 text-[10px] opacity-85 ml-2 shrink-0" style={{ color: barColor }}>
                                {displaySub}
                              </span>
                            )}
                          </div>
                        );
                      }

                      if (el.type === 'slot') {
                        const slotSelected = testMode ? testSelectedSlotId === el.id : Boolean(el.active);
                        const slotBorder = slotSelected ? CRT.green : el.danger ? CRT.warn : CRT.greenDim;
                        return (
                          <div
                            key={el.id}
                            onClick={() => {
                              if (testMode) {
                                setTestSelectedSlotId(el.id);
                                setTestLogLine(`Selected slot: ${el.slotLabel || el.text || el.id}`);
                              } else {
                                setSelectedElId(el.id);
                              }
                            }}
                            className={`absolute cursor-pointer flex flex-col items-center justify-center ${ring}`}
                            style={{
                              left: el.x,
                              top: el.y,
                              width: el.w,
                              height: el.h,
                              backgroundColor: slotSelected ? '#0a2910' : '#040a05',
                              border: `${slotSelected ? 2 : 1.5}px solid ${slotBorder}`,
                              boxShadow: slotSelected ? '0 0 10px rgba(31,242,77,0.25)' : undefined,
                            }}
                          >
                            {el.badge && (
                              <span className="absolute top-0.5 left-1 text-[9px] leading-none opacity-65">
                                {el.badge}
                              </span>
                            )}
                            <span className="text-[10px] font-bold tracking-tight text-center px-0.5 truncate max-w-full">
                              {el.slotLabel || displayText}
                            </span>
                            {displaySub && (
                              <span className="absolute bottom-0.5 right-1 text-[9px] leading-none font-bold opacity-85">
                                {displaySub}
                              </span>
                            )}
                          </div>
                        );
                      }

                      if (el.type === 'input') {
                        const isFocused = testMode && testFocusedInputId === el.id;
                        const curVal = testMode ? testInputValues[el.id] ?? el.text : el.text;
                        return (
                          <div
                            key={el.id}
                            onClick={() => {
                              if (testMode) setTestFocusedInputId(el.id);
                              else setSelectedElId(el.id);
                            }}
                            className={`absolute cursor-pointer flex items-center justify-between px-2.5 ${ring}`}
                            style={{
                              left: el.x,
                              top: el.y,
                              width: el.w,
                              height: el.h,
                              backgroundColor: '#020602',
                              border: `1.5px solid ${isFocused || (!testMode && el.active) ? CRT.green : CRT.greenDim}`,
                            }}
                          >
                            {testMode ? (
                              <input
                                value={curVal}
                                onFocus={() => setTestFocusedInputId(el.id)}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  setTestInputValues((prev) => ({ ...prev, [el.id]: nextVal }));
                                  if (el.varKey) {
                                    setTestVars((v) => ({ ...v, [el.varKey!]: nextVal }));
                                  }
                                }}
                                placeholder={displaySub || 'Type here...'}
                                className="w-full bg-transparent outline-none text-xs font-mono text-[#1ff24d] placeholder:text-[#0f7329]"
                              />
                            ) : (
                              <>
                                <span className="text-xs truncate">
                                  {el.text}
                                  <span className="inline-block w-2 h-3.5 bg-[#1ff24d] ml-1 align-middle opacity-85" />
                                </span>
                                {el.subText && <span className="text-[10px] opacity-60 ml-2">{el.subText}</span>}
                              </>
                            )}
                          </div>
                        );
                      }

                      if (el.type === 'tabs') {
                        const tabList = el.tabs && el.tabs.length > 0 ? el.tabs : el.text.split('|').map((t) => t.trim());
                        return (
                          <div
                            key={el.id}
                            onClick={() => !testMode && setSelectedElId(el.id)}
                            className={`absolute grid gap-1 ${!testMode ? 'cursor-pointer' : ''} ${ring}`}
                            style={{
                              left: el.x,
                              top: el.y,
                              width: el.w,
                              height: el.h,
                              gridTemplateColumns: `repeat(${Math.max(1, tabList.length)}, minmax(0, 1fr))`,
                            }}
                          >
                            {tabList.map((tabLabel, idx) => {
                              const isTabActive = testMode ? (testActiveTab ? testActiveTab === tabLabel : idx === 0) : idx === 0;
                              return (
                                <button
                                  key={tabLabel + idx}
                                  type="button"
                                  onClick={(e) => {
                                    if (!testMode) return;
                                    e.stopPropagation();
                                    setTestActiveTab(tabLabel);
                                    setTestLogLine(`Switched tab -> "${tabLabel}"`);
                                  }}
                                  className="flex items-center justify-center text-[11px] font-bold tracking-wider border truncate px-1 cursor-pointer"
                                  style={{
                                    backgroundColor: isTabActive ? CRT.greenDark : '#030903',
                                    borderColor: isTabActive ? CRT.green : CRT.greenDim,
                                    color: isTabActive ? '#d8ffdf' : CRT.green,
                                  }}
                                >
                                  {tabLabel}
                                </button>
                              );
                            })}
                          </div>
                        );
                      }

                      if (el.type === 'barcode') {
                        return (
                          <div
                            key={el.id}
                            onClick={() => !testMode && setSelectedElId(el.id)}
                            className={`absolute ${!testMode ? 'cursor-pointer' : ''} ${ring}`}
                            style={{ left: el.x, top: el.y, width: el.w, height: el.h }}
                          >
                            <BarcodeGraphic label={displayText} width={el.w} height={el.h} accent={primaryAccent} />
                          </div>
                        );
                      }

                      if (el.type === 'oscilloscope') {
                        return (
                          <div
                            key={el.id}
                            onClick={() => !testMode && setSelectedElId(el.id)}
                            className={`absolute ${!testMode ? 'cursor-pointer' : ''} ${ring}`}
                            style={{ left: el.x, top: el.y, width: el.w, height: el.h }}
                          >
                            <OscilloscopeGraphic label={displayText} width={el.w} height={el.h} accent={primaryAccent} />
                          </div>
                        );
                      }

                      // Button (matching drawButton in scripts/ui.js)
                      const isHighlighted = Boolean(el.active);
                      return (
                        <button
                          key={el.id}
                          type="button"
                          onClick={() => {
                            if (testMode) handleTestButtonAction(el);
                            else setSelectedElId(el.id);
                          }}
                          className={`absolute cursor-pointer flex flex-col items-center justify-center px-2 font-bold tracking-wider transition-all ${
                            testMode ? 'hover:brightness-125 active:scale-[0.98]' : ''
                          } ${ring}`}
                          style={{
                            left: el.x,
                            top: el.y,
                            width: el.w,
                            height: el.h,
                            backgroundColor: el.danger
                              ? '#2b0907'
                              : isHighlighted
                                ? '#0f4719'
                                : CRT.greenDark,
                            border: `2px solid ${el.danger ? CRT.warn : isHighlighted ? '#6dff8f' : CRT.green}`,
                            color: el.danger ? '#ffd5cf' : '#e6ffea',
                          }}
                        >
                          <span className="text-[12px] truncate max-w-full">{displayText}</span>
                          {displaySub && (
                            <span className="text-[9px] font-normal opacity-75 truncate max-w-full">
                              {displaySub}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </>
                )}

                {/* Authentic CRT Scanlines Overlay matching scripts/ui.js drawScanlines() */}
                <div
                  className="absolute inset-0 pointer-events-none z-40"
                  style={{
                    backgroundImage:
                      'repeating-linear-gradient(0deg, transparent, transparent 4px, rgba(0, 0, 0, 0.28) 4px, rgba(0, 0, 0, 0.28) 6px)',
                  }}
                />
              </div>
            </div>

            {testMode && (
              <div className="mt-2.5 w-full max-w-2xl px-3 py-1.5 rounded bg-[#101319] border border-emerald-500/25 flex items-center justify-between gap-3 text-[11px] font-mono shrink-0">
                <span className="text-emerald-300 truncate">{testLogLine}</span>
                <span className="text-slate-400 shrink-0">
                  HP:{testVars.hp}% · Tab:{testActiveTab || 'ALL'}
                </span>
              </div>
            )}
          </main>

          {/* Element & Screen Inspector */}
          <aside className="w-76 bg-[#14171e] border-l border-white/10 p-3 space-y-4 overflow-y-auto shrink-0 text-xs">
            <div className="space-y-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Screen Metadata
              </span>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Screen ID</span>
                  <input
                    value={screenDraft.id}
                    onChange={(e) => setScreenDraft({ ...screenDraft, id: e.target.value })}
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">CRT Theme</span>
                  <select
                    value={screenDraft.theme || 'terminal'}
                    onChange={(e) =>
                      setScreenDraft({
                        ...screenDraft,
                        theme: e.target.value as UIScreenDef['theme'],
                      })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs"
                  >
                    <option value="terminal">terminal (Green CRT)</option>
                    <option value="danger">danger (Red Alert)</option>
                    <option value="backpack">backpack (Leather/Canvas)</option>
                    <option value="hud">hud (Overlay)</option>
                  </select>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-[10px] text-slate-400">Title</span>
                <input
                  value={screenDraft.title}
                  onChange={(e) => setScreenDraft({ ...screenDraft, title: e.target.value })}
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[10px] text-slate-400">Subtitle</span>
                <input
                  value={screenDraft.subtitle || ''}
                  onChange={(e) => setScreenDraft({ ...screenDraft, subtitle: e.target.value })}
                  className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Width</span>
                  <input
                    type="number"
                    value={screenDraft.width}
                    onChange={(e) => setScreenDraft({ ...screenDraft, width: Number(e.target.value) || 640 })}
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Height</span>
                  <input
                    type="number"
                    value={screenDraft.height}
                    onChange={(e) => setScreenDraft({ ...screenDraft, height: Number(e.target.value) || 440 })}
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
              </div>
            </div>

            {selectedEl && (
              <div className="border-t border-white/10 pt-3 space-y-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                  Selected Widget
                </span>
                <label className="block space-y-1">
                  <span className="text-[10px] text-slate-400">Widget Type</span>
                  <select
                    value={selectedEl.type}
                    onChange={(e) =>
                      updateElement(selectedEl.id, { type: e.target.value as UIScreenElement['type'] })
                    }
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs"
                  >
                    <option value="button">button</option>
                    <option value="label">label</option>
                    <option value="bar">bar</option>
                    <option value="panel">panel</option>
                    <option value="slot">slot</option>
                    <option value="input">input</option>
                    <option value="tabs">tabs</option>
                    <option value="barcode">barcode</option>
                    <option value="oscilloscope">oscilloscope</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[10px] text-slate-400">Primary Text</span>
                  <input
                    value={selectedEl.text}
                    onChange={(e) => updateElement(selectedEl.id, { text: e.target.value })}
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">SubText / Count</span>
                    <input
                      value={selectedEl.subText || ''}
                      onChange={(e) => updateElement(selectedEl.id, { subText: e.target.value })}
                      className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Badge / Hotkey</span>
                    <input
                      value={selectedEl.badge || ''}
                      onChange={(e) => updateElement(selectedEl.id, { badge: e.target.value })}
                      className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      ['X', 'x'],
                      ['Y', 'y'],
                      ['W', 'w'],
                      ['H', 'h'],
                    ] as const
                  ).map(([lbl, prop]) => (
                    <label key={prop} className="space-y-0.5">
                      <span className="text-[10px] text-slate-400">{lbl}</span>
                      <input
                        type="number"
                        value={selectedEl[prop]}
                        onChange={(e) =>
                          updateElement(selectedEl.id, { [prop]: Number(e.target.value) || 0 })
                        }
                        className="w-full px-1.5 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-[11px]"
                      />
                    </label>
                  ))}
                </div>

                {selectedEl.type === 'label' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Align</span>
                      <select
                        value={selectedEl.align || 'left'}
                        onChange={(e) =>
                          updateElement(selectedEl.id, { align: e.target.value as 'left' | 'center' })
                        }
                        className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs"
                      >
                        <option value="left">left</option>
                        <option value="center">center</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-slate-400">Font Scale</span>
                      <input
                        type="number"
                        step={0.1}
                        min={0.7}
                        max={4}
                        value={selectedEl.scale ?? 1.2}
                        onChange={(e) =>
                          updateElement(selectedEl.id, { scale: Number(e.target.value) || 1.2 })
                        }
                        className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                      />
                    </label>
                  </div>
                )}

                {selectedEl.type === 'tabs' && (
                  <label className="block space-y-1">
                    <span className="text-[10px] text-slate-400">Tabs (comma-separated)</span>
                    <input
                      value={(selectedEl.tabs || []).join(', ')}
                      onChange={(e) =>
                        updateElement(selectedEl.id, {
                          tabs: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                    />
                  </label>
                )}

                {selectedEl.type === 'bar' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[10px] text-slate-400">Fill Value (0..1)</span>
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        max={1}
                        value={selectedEl.value ?? 0.5}
                        onChange={(e) =>
                          updateElement(selectedEl.id, {
                            value: Math.max(0, Math.min(1, Number(e.target.value) || 0)),
                          })
                        }
                        className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[10px] text-slate-400">Bound Variable</span>
                      <input
                        value={selectedEl.varKey || ''}
                        onChange={(e) => updateElement(selectedEl.id, { varKey: e.target.value })}
                        placeholder="e.g. hp, hunger"
                        className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                      />
                    </label>
                  </div>
                )}

                {selectedEl.type === 'input' && (
                  <label className="block space-y-1">
                    <span className="text-[10px] text-slate-400">Bind Variable Key</span>
                    <input
                      value={selectedEl.varKey || ''}
                      onChange={(e) => updateElement(selectedEl.id, { varKey: e.target.value })}
                      placeholder="e.g. playerName, status"
                      className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                    />
                  </label>
                )}

                {selectedEl.type === 'button' && (
                  <>
                    <label className="block space-y-1">
                      <span className="text-[10px] text-slate-400">Click Action</span>
                      <select
                        value={selectedEl.action || 'none'}
                        onChange={(e) =>
                          updateElement(selectedEl.id, {
                            action: e.target.value as UIScreenElement['action'],
                          })
                        }
                        className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs"
                      >
                        <option value="close">close</option>
                        <option value="back">back (previous screen)</option>
                        <option value="open_screen">open_screen</option>
                        <option value="toast">toast (show alert)</option>
                        <option value="heal">heal (+20 HP & Hunger)</option>
                        <option value="trigger_event">trigger_event</option>
                        <option value="command">command (slash command)</option>
                        <option value="set_var">set_var (key=value)</option>
                        <option value="none">none</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[10px] text-slate-400">Action Argument</span>
                      <input
                        value={selectedEl.actionArg || ''}
                        onChange={(e) => updateElement(selectedEl.id, { actionArg: e.target.value })}
                        placeholder={
                          selectedEl.action === 'set_var'
                            ? 'hp=100 or status=ALERT'
                            : selectedEl.action === 'open_screen'
                              ? 'e.g. settings, achievements'
                              : selectedEl.action === 'command'
                                ? 'e.g. /tp 0 2 0'
                                : 'Event ID / Screen ID / Toast msg'
                        }
                        className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                      />
                    </label>
                  </>
                )}

                <label className="block space-y-1">
                  <span className="text-[10px] text-slate-400">Show Only On Tab (optional)</span>
                  <input
                    value={selectedEl.visibleTab || ''}
                    onChange={(e) => updateElement(selectedEl.id, { visibleTab: e.target.value || undefined })}
                    placeholder="Exact tab label (blank = always visible)"
                    className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs"
                  />
                </label>

                <div className="flex items-center gap-4 pt-1">
                  <label className="flex items-center gap-1.5 cursor-pointer text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedEl.active)}
                      onChange={(e) => updateElement(selectedEl.id, { active: e.target.checked })}
                      className="accent-emerald-400"
                    />
                    Active / Focused
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedEl.danger)}
                      onChange={(e) => updateElement(selectedEl.id, { danger: e.target.checked })}
                      className="accent-rose-500"
                    />
                    Danger Red
                  </label>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* ---------- Sub-view 2: SYS_LOGS Lore & Unlock Editor ---------- */}
      {subTab === 'syslogs' && (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <aside className="w-76 bg-[#14171e] border-r border-white/10 p-2.5 flex flex-col gap-2 overflow-hidden shrink-0">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Archive Entries ({sysLogsDraft.logs.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  const nextLog = {
                    id: `custom_log_${sysLogsDraft.logs.length + 1}`,
                    label: 'NEW ARCHIVE',
                    dimension: 'backrooms',
                    biome: 'default',
                    kind: 'biome',
                    alwaysUnlocked: false,
                    unlock: { type: 'biome', dimension: 'backrooms', biome: 'default' },
                    lockedTitle: 'ENCRYPTED ARCHIVE',
                    lockedHint: 'Explore this sector to decrypt telemetry.',
                    title: 'SECTOR BRIEFING',
                    lines: ['LOG ENTRY INITIALIZED...', 'OBSERVATION DATA PENDING.'],
                  };
                  const next = { ...sysLogsDraft, logs: [...sysLogsDraft.logs, nextLog] };
                  setSysLogsDraft(next);
                  setSelectedLogIdx(next.logs.length - 1);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 text-[11px]"
              >
                <Plus className="w-3 h-3" />
                Add Log
              </button>
            </div>

            <div className="relative">
              <Search className="w-3 h-3 text-slate-500 absolute left-2 top-2" />
              <input
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Filter archive entries..."
                className="w-full pl-7 pr-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-[11px] text-slate-200"
              />
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-0.5">
              {filteredLogItems.map(({ lg, idx }) => {
                const u = (lg.unlock || {}) as { type?: string };
                return (
                  <button
                    key={lg.id + idx}
                    type="button"
                    onClick={() => setSelectedLogIdx(idx)}
                    className={`w-full text-left px-2.5 py-2 rounded border text-xs ${
                      selectedLogIdx === idx
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                        : 'bg-[#0d0f13]/60 border-white/5 text-slate-300 hover:border-white/15'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[11px] truncate">{lg.label || lg.id}</span>
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded shrink-0 ${
                          lg.alwaysUnlocked
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-cyan-500/15 text-cyan-300'
                        }`}
                      >
                        {lg.alwaysUnlocked ? 'OPEN' : (u.type || 'biome').toUpperCase()}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 truncate mt-0.5">
                      {lg.dimension} · {lg.title}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          <main className="flex-1 p-5 overflow-y-auto">
            {activeLog && (
              <div className="max-w-4xl space-y-4 text-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold text-slate-100">{activeLog.title || activeLog.id}</div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      id: {activeLog.id} · tab: {activeLog.dimension}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const logs = sysLogsDraft.logs.filter((_, i) => i !== selectedLogIdx);
                      setSysLogsDraft({ ...sysLogsDraft, logs });
                      setSelectedLogIdx(Math.max(0, selectedLogIdx - 1));
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-rose-950/70 hover:bg-rose-900 border border-rose-500/30 text-rose-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Log
                  </button>
                </div>

                {/* Metadata Grid */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Entry ID</span>
                    <input
                      value={activeLog.id}
                      onChange={(e) => updateActiveLog({ id: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded bg-[#14171e] border border-white/10 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Sidebar Label</span>
                    <input
                      value={activeLog.label}
                      onChange={(e) => updateActiveLog({ label: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded bg-[#14171e] border border-white/10 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Dimension Group</span>
                    <select
                      value={activeLog.dimension}
                      onChange={(e) => updateActiveLog({ dimension: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded bg-[#14171e] border border-white/10 font-mono"
                    >
                      {allDimensionChoices.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.id} ({d.name})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] text-slate-400">Category / Kind</span>
                    <select
                      value={activeLog.kind || 'biome'}
                      onChange={(e) => updateActiveLog({ kind: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded bg-[#14171e] border border-white/10 font-mono"
                    >
                      <option value="system">system</option>
                      <option value="biome">biome</option>
                      <option value="feature">feature</option>
                      <option value="anomaly">anomaly</option>
                      <option value="event">event</option>
                      <option value="item">item</option>
                    </select>
                  </label>
                </div>

                {/* In-Game Unlock Condition Editor */}
                <div className="p-3.5 rounded bg-[#14171e] border border-cyan-500/25 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
                      <KeyRound className="w-3.5 h-3.5" />
                      In-Game Unlock Condition (shroudOS Decryption)
                    </span>
                    <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-200">
                      <input
                        type="checkbox"
                        checked={Boolean(activeLog.alwaysUnlocked)}
                        onChange={(e) => updateActiveLog({ alwaysUnlocked: e.target.checked })}
                        className="accent-emerald-400"
                      />
                      Always Unlocked from Start
                    </label>
                  </div>

                  {!activeLog.alwaysUnlocked && (
                    <>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Unlock Trigger Type</span>
                          <select
                            value={unlockType}
                            onChange={(e) => {
                              const nextType = e.target.value;
                              const nextUnlock: Record<string, string> = {
                                type: nextType,
                                dimension: unlockObj.dimension || activeLog.dimension || 'backrooms',
                              };
                              if (nextType === 'biome') {
                                nextUnlock.biome = unlockObj.biome || activeLog.biome || 'default';
                              } else if (nextType === 'feature') {
                                nextUnlock.feature = unlockObj.feature || 'void_chasm';
                              } else if (nextType === 'event') {
                                nextUnlock.event = unlockObj.event || allEventChoices[0]?.id || 'lights_out';
                              } else if (nextType === 'item') {
                                nextUnlock.item = unlockObj.item || allItemChoices[0]?.id || 'flashlight';
                              }
                              updateActiveLog({ unlock: nextUnlock });
                            }}
                            className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono text-amber-300"
                          >
                            <option value="biome">Discover Biome (enter sector)</option>
                            <option value="feature">Discover World Feature</option>
                            <option value="event">Witness World Event</option>
                            <option value="item">Acquire Item / Artifact</option>
                          </select>
                        </label>

                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Required Dimension</span>
                          <select
                            value={unlockObj.dimension || 'backrooms'}
                            onChange={(e) =>
                              updateActiveLog({
                                unlock: { ...unlockObj, type: unlockType, dimension: e.target.value },
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono"
                          >
                            {allDimensionChoices.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.id} ({d.name})
                              </option>
                            ))}
                          </select>
                        </label>

                        {unlockType === 'biome' && (
                          <label className="space-y-1">
                            <span className="text-[10px] text-slate-400">Target Biome ID</span>
                            <select
                              value={unlockObj.biome || activeLog.biome || 'default'}
                              onChange={(e) =>
                                updateActiveLog({
                                  biome: e.target.value,
                                  unlock: { ...unlockObj, type: 'biome', biome: e.target.value },
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono"
                            >
                              {allBiomeChoices.map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.id} — {b.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}

                        {unlockType === 'feature' && (
                          <label className="space-y-1">
                            <span className="text-[10px] text-slate-400">Target Feature ID</span>
                            <select
                              value={unlockObj.feature || 'void_chasm'}
                              onChange={(e) =>
                                updateActiveLog({
                                  unlock: { ...unlockObj, type: 'feature', feature: e.target.value },
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono"
                            >
                              {KNOWN_WORLD_FEATURES.map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.id} ({f.label})
                                </option>
                              ))}
                            </select>
                          </label>
                        )}

                        {unlockType === 'event' && (
                          <label className="space-y-1">
                            <span className="text-[10px] text-slate-400">Target Event ID</span>
                            <select
                              value={unlockObj.event || ''}
                              onChange={(e) =>
                                updateActiveLog({
                                  unlock: { ...unlockObj, type: 'event', event: e.target.value },
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono"
                            >
                              {allEventChoices.map((ev) => (
                                <option key={ev.id} value={ev.id}>
                                  {ev.id} ({ev.name})
                                </option>
                              ))}
                            </select>
                          </label>
                        )}

                        {unlockType === 'item' && (
                          <label className="space-y-1">
                            <span className="text-[10px] text-slate-400">Target Item / Block ID</span>
                            <select
                              value={unlockObj.item || ''}
                              onChange={(e) =>
                                updateActiveLog({
                                  unlock: { ...unlockObj, type: 'item', item: e.target.value },
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono"
                            >
                              {allItemChoices.map((it) => (
                                <option key={it.id} value={it.id}>
                                  {it.id} ({it.name})
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Encrypted Header (Locked Title)</span>
                          <input
                            value={activeLog.lockedTitle || ''}
                            onChange={(e) => updateActiveLog({ lockedTitle: e.target.value })}
                            placeholder="SECTOR // ENCRYPTED"
                            className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10 font-mono"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] text-slate-400">Decryption Hint (Locked Hint)</span>
                          <input
                            value={activeLog.lockedHint || ''}
                            onChange={(e) => updateActiveLog({ lockedHint: e.target.value })}
                            placeholder="Reach target sector to decrypt."
                            className="w-full px-2.5 py-1.5 rounded bg-[#0d0f13] border border-white/10"
                          />
                        </label>
                      </div>
                    </>
                  )}
                </div>

                {/* Title & Lines + Live CRT Terminal Preview */}
                <label className="block space-y-1">
                  <span className="text-[10px] text-slate-400">Decrypted Title</span>
                  <input
                    value={activeLog.title}
                    onChange={(e) => updateActiveLog({ title: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded bg-[#14171e] border border-white/10 font-mono"
                  />
                </label>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <label className="block space-y-1">
                    <span className="text-[10px] text-slate-400">Log Body (one line per paragraph)</span>
                    <textarea
                      rows={12}
                      value={(activeLog.lines || []).join('\n')}
                      onChange={(e) => updateActiveLog({ lines: e.target.value.split('\n') })}
                      className="w-full p-3 rounded bg-[#041407] border border-[#1ff24d]/30 text-[#1ff24d] font-mono text-xs leading-relaxed"
                    />
                  </label>

                  {/* Live shroudOS CRT Archive Preview */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-slate-400 flex items-center gap-1">
                        <Eye className="w-3 h-3" />
                        shroudOS Archive Preview
                      </span>
                      <button
                        type="button"
                        onClick={() => setLogPreviewLocked((v) => !v)}
                        className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#14171e] border border-white/10 text-[10px] text-slate-300"
                      >
                        {logPreviewLocked ? <Lock className="w-3 h-3 text-rose-400" /> : <Unlock className="w-3 h-3 text-emerald-400" />}
                        {logPreviewLocked ? 'Locked State' : 'Unlocked State'}
                      </button>
                    </div>
                    <div className="relative h-[268px] p-4 bg-[#030803] border-2 border-[#1ff24d]/70 font-mono text-[#1ff24d] overflow-y-auto">
                      {logPreviewLocked && !activeLog.alwaysUnlocked ? (
                        <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-[#f2523d]">
                          <Lock className="w-6 h-6" />
                          <div className="text-sm font-bold tracking-wider">
                            {activeLog.lockedTitle || 'ENCRYPTED TELEMETRY'}
                          </div>
                          <div className="text-xs opacity-80 max-w-xs">
                            {activeLog.lockedHint || 'Signal locked until discovery condition is met.'}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2 text-xs leading-relaxed">
                          <div className="font-bold tracking-wider border-b border-[#1ff24d]/30 pb-1">
                            {activeLog.title}
                          </div>
                          {(activeLog.lines || []).map((ln, idx) => (
                            <p key={idx} className="opacity-90">
                              {ln || '\u00A0'}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </main>
        </div>
      )}

      {/* ---------- Sub-view 3: Localization .lang Editor ---------- */}
      {subTab === 'lang' && (
        <div className="flex-1 flex flex-col p-4 gap-3 overflow-hidden">
          <div className="flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-cyan-300 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Import .lang
                <input
                  type="file"
                  accept=".lang,.txt"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setSelectedLangFile(f.name);
                    setLangEntries(parseLangFile(await f.text()));
                    onShowToast(`Loaded ${f.name}`);
                  }}
                />
              </label>
              <select
                value={selectedLangFile}
                onChange={(e) => setSelectedLangFile(e.target.value)}
                className="bg-[#14171e] border border-white/10 rounded px-2.5 py-1.5 text-xs font-mono text-amber-300"
              >
                {langFiles.map((f) => (
                  <option key={f} value={f}>
                    texts/{f}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-1 bg-[#14171e] p-0.5 rounded border border-white/10 text-[11px]">
                {(
                  [
                    ['all', 'All'],
                    ['tile.', 'Blocks'],
                    ['item.', 'Items'],
                    ['entity.', 'Entities'],
                    ['ui.', 'UI'],
                    ['toast.', 'Toasts'],
                  ] as const
                ).map(([pfx, lbl]) => (
                  <button
                    key={pfx}
                    type="button"
                    onClick={() => setLangPrefix(pfx)}
                    className={`px-2 py-1 rounded ${
                      langPrefix === pfx ? 'bg-amber-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
              <input
                value={langSearch}
                onChange={(e) => setLangSearch(e.target.value)}
                placeholder="Search keys or strings..."
                className="w-full pl-8 pr-2 py-1.5 rounded bg-[#14171e] border border-white/10 text-xs text-slate-200"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto bg-[#14171e] border border-white/10 rounded p-2 space-y-1">
            {filteredLangEntries.map((entry) => (
              <div key={entry.key + entry.idx} className="grid grid-cols-12 gap-2 items-center px-2 py-1 rounded hover:bg-white/5">
                <span className="col-span-5 font-mono text-[11px] text-cyan-300 truncate">{entry.key}</span>
                <input
                  value={entry.value}
                  onChange={(e) => {
                    const next = [...langEntries];
                    next[entry.idx] = { ...next[entry.idx], value: e.target.value };
                    setLangEntries(next);
                  }}
                  className="col-span-7 px-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs text-slate-100"
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
