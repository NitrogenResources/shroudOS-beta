import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  Play,
  Plus,
  Save,
  Scissors,
  Search,
  Sliders,
  Square,
  Trash2,
  Upload,
  Volume2,
  Waves,
} from 'lucide-react';
import { downloadWavBase64 } from './fileIO';
import type { ModCatalog, SoundAssetInfo } from './types';

interface SoundStudioProps {
  modCatalog: ModCatalog | null;
  hasGameFolder?: boolean;
  importedAudio?: { id: number; name: string; buffer: ArrayBuffer } | null;
  onShowToast: (text: string, isError?: boolean) => void;
  onRefreshModCatalog: () => Promise<void>;
}

function encodeWav16Base64(samples: Float32Array, sampleRate: number): string {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

interface SynthParams {
  waveform: 'sine' | 'square' | 'sawtooth' | 'triangle' | 'noise';
  startFreq: number;
  endFreq: number;
  duration: number;
  attack: number;
  decay: number;
  lfoHz: number;
  lfoDepth: number;
}

const SYNTH_PRESETS: Record<string, SynthParams> = {
  'UI Chirp': { waveform: 'square', startFreq: 680, endFreq: 1120, duration: 0.14, attack: 0.005, decay: 0.12, lfoHz: 0, lfoDepth: 0 },
  'Backrooms Hum': { waveform: 'sawtooth', startFreq: 60, endFreq: 60, duration: 2.0, attack: 0.15, decay: 1.8, lfoHz: 2.2, lfoDepth: 4 },
  'Electric Zap': { waveform: 'sawtooth', startFreq: 900, endFreq: 95, duration: 0.35, attack: 0.004, decay: 0.32, lfoHz: 32, lfoDepth: 110 },
  'Heavy Thud': { waveform: 'sine', startFreq: 150, endFreq: 38, duration: 0.28, attack: 0.002, decay: 0.26, lfoHz: 0, lfoDepth: 0 },
  'Dream Drone': { waveform: 'triangle', startFreq: 220, endFreq: 214, duration: 3.0, attack: 0.4, decay: 2.5, lfoHz: 1.5, lfoDepth: 12 },
};

function synthesizeSamples(p: SynthParams, sampleRate = 44100): Float32Array {
  const len = Math.max(256, Math.round(p.duration * sampleRate));
  const out = new Float32Array(len);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const progress = i / Math.max(1, len - 1);
    const baseFreq = p.startFreq + (p.endFreq - p.startFreq) * progress;
    const lfo = p.lfoHz > 0 ? Math.sin(2 * Math.PI * p.lfoHz * t) * p.lfoDepth : 0;
    const freq = Math.max(18, baseFreq + lfo);
    phase += (2 * Math.PI * freq) / sampleRate;

    let raw = 0;
    const norm = (phase / (2 * Math.PI)) % 1;
    switch (p.waveform) {
      case 'sine':
        raw = Math.sin(phase);
        break;
      case 'square':
        raw = norm < 0.5 ? 0.75 : -0.75;
        break;
      case 'sawtooth':
        raw = 2 * norm - 1;
        break;
      case 'triangle':
        raw = 1 - 4 * Math.abs(Math.round(norm - 0.25) - (norm - 0.25));
        break;
      case 'noise':
        raw = Math.random() * 2 - 1;
        break;
    }

    const att = p.attack > 0 ? Math.min(1, t / p.attack) : 1;
    const rem = p.duration - t;
    const dec = p.decay > 0 && rem < p.decay ? Math.max(0, rem / p.decay) : 1;
    out[i] = raw * att * dec * 0.78;
  }
  return out;
}

export const SoundStudio: React.FC<SoundStudioProps> = ({
  modCatalog,
  hasGameFolder = true,
  importedAudio,
  onShowToast,
  onRefreshModCatalog,
}) => {
  const sounds = useMemo(() => modCatalog?.sounds || [], [modCatalog]);
  const [search, setSearch] = useState('');
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [saveFileName, setSaveFileName] = useState<string>('custom_sfx.wav');
  const [samples, setSamples] = useState<Float32Array>(() => synthesizeSamples(SYNTH_PRESETS['UI Chirp']));
  const [sampleRate, setSampleRate] = useState<number>(44100);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(1);
  const [pitchRate, setPitchRate] = useState(1);
  const [gainDb, setGainDb] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopPlay, setLoopPlay] = useState(false);
  const [saving, setSaving] = useState(false);

  const [synth, setSynth] = useState<SynthParams>(SYNTH_PRESETS['UI Chirp']);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);

  const filteredSounds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sounds.filter((s) => !q || s.file.toLowerCase().includes(q));
  }, [sounds, search]);

  const stopAudio = () => {
    try {
      sourceRef.current?.stop();
    } catch {
      // ignore
    }
    sourceRef.current = null;
    setIsPlaying(false);
  };

  const loadSoundFile = async (info: SoundAssetInfo) => {
    stopAudio();
    try {
      const res = await fetch(`/assets/sounds/${info.file.split('/').map(encodeURIComponent).join('/')}`);
      if (!res.ok) throw new Error('Failed to load audio');
      const arr = await res.arrayBuffer();
      const ctx = audioCtxRef.current || new AudioContext();
      audioCtxRef.current = ctx;
      const decoded = await ctx.decodeAudioData(arr);
      const ch = decoded.getChannelData(0);
      setSamples(new Float32Array(ch));
      setSampleRate(decoded.sampleRate);
      setSelectedFile(info.file);
      setSaveFileName(info.file);
      setTrimStart(0);
      setTrimEnd(1);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Could not decode audio', true);
    }
  };

  useEffect(() => {
    if (!selectedFile && sounds.length > 0 && hasGameFolder) {
      loadSoundFile(sounds[0]);
    }
    return () => stopAudio();
  }, [sounds.length, hasGameFolder]);

  useEffect(() => {
    if (!importedAudio) return;
    stopAudio();
    const ctx = audioCtxRef.current || new AudioContext();
    audioCtxRef.current = ctx;
    ctx
      .decodeAudioData(importedAudio.buffer.slice(0))
      .then((decoded) => {
        setSamples(new Float32Array(decoded.getChannelData(0)));
        setSampleRate(decoded.sampleRate);
        const stem = importedAudio.name.replace(/\.(wav|ogg|mp3)$/i, '');
        setSaveFileName(`${stem}.wav`);
        setSelectedFile('');
        setTrimStart(0);
        setTrimEnd(1);
        onShowToast(`Loaded ${importedAudio.name}`);
      })
      .catch(() => onShowToast(`Could not decode ${importedAudio.name}`, true));
  }, [importedAudio]);

  // Draw waveform canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#090b0f';
    ctx.fillRect(0, 0, w, h);

    // Center line
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    // Trim highlight region
    const sx = Math.floor(trimStart * w);
    const ex = Math.floor(trimEnd * w);
    ctx.fillStyle = 'rgba(34, 211, 238, 0.08)';
    ctx.fillRect(sx, 0, Math.max(1, ex - sx), h);

    // Waveform bars
    const step = Math.max(1, Math.floor(samples.length / w));
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const i0 = Math.floor((x / w) * samples.length);
      let min = 1;
      let max = -1;
      for (let k = 0; k < step && i0 + k < samples.length; k++) {
        const v = samples[i0 + k];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      const y1 = ((1 - max) / 2) * h;
      const y2 = ((1 - min) / 2) * h;
      ctx.moveTo(x, y1);
      ctx.lineTo(x, y2);
    }
    ctx.stroke();
  }, [samples, trimStart, trimEnd]);

  const handlePlay = () => {
    stopAudio();
    const ctx = audioCtxRef.current || new AudioContext();
    audioCtxRef.current = ctx;
    if (ctx.state === 'suspended') ctx.resume();

    const sIdx = Math.floor(trimStart * samples.length);
    const eIdx = Math.max(sIdx + 1, Math.floor(trimEnd * samples.length));
    const slice = samples.subarray(sIdx, eIdx);

    const buffer = ctx.createBuffer(1, slice.length, sampleRate);
    buffer.getChannelData(0).set(slice);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = pitchRate;
    src.loop = loopPlay;

    const gain = ctx.createGain();
    gain.gain.value = Math.pow(10, gainDb / 20);

    src.connect(gain);
    gain.connect(ctx.destination);
    src.onended = () => setIsPlaying(false);
    sourceRef.current = src;
    setIsPlaying(true);
    src.start();
  };

  const applyTrim = () => {
    const sIdx = Math.floor(trimStart * samples.length);
    const eIdx = Math.max(sIdx + 64, Math.floor(trimEnd * samples.length));
    setSamples(new Float32Array(samples.subarray(sIdx, eIdx)));
    setTrimStart(0);
    setTrimEnd(1);
    onShowToast('Trimmed waveform to selection');
  };

  const applyNormalize = () => {
    let peak = 0;
    for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    if (peak < 1e-4) return;
    const scale = 0.89 / peak;
    const next = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) next[i] = samples[i] * scale;
    setSamples(next);
    onShowToast('Normalized peak to -1dB');
  };

  const applyReverse = () => {
    const next = new Float32Array(samples);
    next.reverse();
    setSamples(next);
  };

  const applyFadeEdges = () => {
    const fadeLen = Math.min(Math.floor(samples.length * 0.15), Math.floor(sampleRate * 0.08));
    if (fadeLen < 2) return;
    const next = new Float32Array(samples);
    for (let i = 0; i < fadeLen; i++) {
      const k = i / fadeLen;
      next[i] *= k;
      next[next.length - 1 - i] *= k;
    }
    setSamples(next);
    onShowToast('Applied smooth fade in/out');
  };

  const handleUploadWav = async (files: FileList | null) => {
    if (!files?.[0]) return;
    const file = files[0];
    try {
      const arr = await file.arrayBuffer();
      const ctx = audioCtxRef.current || new AudioContext();
      audioCtxRef.current = ctx;
      const decoded = await ctx.decodeAudioData(arr);
      setSamples(new Float32Array(decoded.getChannelData(0)));
      setSampleRate(decoded.sampleRate);
      const stem = file.name.replace(/\.(wav|ogg|mp3)$/i, '');
      setSaveFileName(`${stem}.wav`);
      setSelectedFile('');
      setTrimStart(0);
      setTrimEnd(1);
      onShowToast(`Loaded ${file.name}`);
    } catch {
      onShowToast('Could not decode audio file', true);
    }
  };

  const buildExportWav = () => {
    const cleanSegments = saveFileName
      .trim()
      .replace(/\\/g, '/')
      .split('/')
      .map((seg) => seg.replace(/[^a-zA-Z0-9_.-]/g, '_'))
      .filter((seg) => seg && seg !== '.' && seg !== '..');
    const cleanName = (cleanSegments.join('/') || 'custom_sound').replace(/\.(wav|ogg)$/i, '');
    const finalName = `${cleanName}.wav`;
    const mult = Math.pow(10, gainDb / 20);
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) out[i] = Math.max(-1, Math.min(1, samples[i] * mult));
    return { finalName, base64: encodeWav16Base64(out, sampleRate) };
  };

  const handleExportWav = () => {
    const { finalName, base64 } = buildExportWav();
    downloadWavBase64(finalName, base64);
    onShowToast(`Exported ${finalName}`);
  };

  const handleSaveWav = async () => {
    const { finalName, base64 } = buildExportWav();
    if (!hasGameFolder) {
      downloadWavBase64(finalName, base64);
      setGainDb(0);
      setSaveFileName(finalName);
      onShowToast(`Exported ${finalName}`);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/save-sound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file: finalName, wavBase64: base64 }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to save WAV');
      }
      setGainDb(0);
      setSelectedFile(finalName);
      setSaveFileName(finalName);
      await onRefreshModCatalog();
      onShowToast(`Saved assets/sounds/${finalName}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Save failed', true);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteWav = async () => {
    if (!selectedFile) return;
    try {
      const res = await fetch('/api/delete-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'sound', file: selectedFile }),
      });
      if (!res.ok) throw new Error('Delete failed');
      setSelectedFile('');
      await onRefreshModCatalog();
      onShowToast(`Deleted ${selectedFile}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Delete failed', true);
    }
  };

  const durationSec = (samples.length / Math.max(1, sampleRate)).toFixed(2);

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[#0d0f13]">
      {/* Left Sound Library */}
      <aside className="w-72 bg-[#14171e] border-r border-white/10 flex flex-col shrink-0 overflow-hidden p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Sounds ({sounds.length})
          </span>
          <div className="flex items-center gap-1">
            <label
              title="Import Audio File"
              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <input
                type="file"
                accept="audio/*,.ogg,.wav"
                className="hidden"
                onChange={(e) => handleUploadWav(e.target.files)}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setSelectedFile('');
                setSaveFileName('custom_ambient_1.wav');
                setSamples(synthesizeSamples(synth));
                setSampleRate(44100);
              }}
              title="New Synth WAV"
              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            {selectedFile && (
              <button
                type="button"
                onClick={handleDeleteWav}
                title="Delete Selected Sound"
                className="p-1 rounded bg-slate-800 hover:bg-rose-900/60 text-rose-400"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter sounds..."
            className="w-full pl-8 pr-2 py-1 rounded bg-[#0d0f13] border border-white/10 text-xs"
          />
        </div>

        <div className="flex-1 overflow-y-auto space-y-0.5 pr-0.5">
          {filteredSounds.map((s) => (
            <button
              key={s.file}
              type="button"
              onClick={() => loadSoundFile(s)}
              className={`w-full text-left px-2.5 py-1.5 rounded text-xs flex items-center justify-between ${
                selectedFile === s.file
                  ? 'bg-amber-500/15 border border-amber-500/40 text-amber-200'
                  : 'text-slate-300 hover:bg-white/5 border border-transparent'
              }`}
            >
              <span className="font-mono text-[11px] truncate">{s.file}</span>
              <span className="text-[10px] text-slate-500 shrink-0 ml-2">
                {Math.round(s.size / 1024)}KB
              </span>
            </button>
          ))}
        </div>
      </aside>

      {/* Center Waveform & DSP Workstation */}
      <main className="flex-1 flex flex-col p-5 gap-4 overflow-y-auto min-w-0">
        <div className="bg-[#14171e] border border-white/10 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Waves className="w-4 h-4 text-amber-400 shrink-0" />
              <input
                value={saveFileName}
                onChange={(e) => setSaveFileName(e.target.value)}
                className="px-2.5 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono text-xs text-slate-100 w-64"
              />
              <span className="text-[11px] font-mono text-slate-400">
                {durationSec}s · {sampleRate}Hz · 16-bit PCM
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {hasGameFolder && (
                <button
                  type="button"
                  onClick={handleExportWav}
                  title="Download WAV file"
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveWav}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs shrink-0"
              >
                {hasGameFolder ? <Save className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                {saving ? 'Saving...' : hasGameFolder ? 'Save WAV' : 'Export WAV'}
              </button>
            </div>
          </div>

          <canvas
            ref={canvasRef}
            width={920}
            height={170}
            className="w-full h-40 rounded border border-white/10 bg-[#090b0f]"
          />

          <div className="grid grid-cols-2 gap-4 text-xs">
            <label className="space-y-1">
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>Selection Start</span>
                <span className="font-mono">{Math.round(trimStart * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.95}
                step={0.01}
                value={trimStart}
                onChange={(e) => setTrimStart(Math.min(Number(e.target.value), trimEnd - 0.02))}
                className="w-full accent-cyan-400"
              />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>Selection End</span>
                <span className="font-mono">{Math.round(trimEnd * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.01}
                value={trimEnd}
                onChange={(e) => setTrimEnd(Math.max(Number(e.target.value), trimStart + 0.02))}
                className="w-full accent-cyan-400"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={isPlaying ? stopAudio : handlePlay}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold ${
                  isPlaying
                    ? 'bg-rose-500 text-white'
                    : 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/30'
                }`}
              >
                {isPlaying ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {isPlaying ? 'Stop' : 'Play'}
              </button>
              <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer px-2">
                <input
                  type="checkbox"
                  checked={loopPlay}
                  onChange={(e) => setLoopPlay(e.target.checked)}
                  className="accent-amber-500"
                />
                Loop
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-400">
                <span>Pitch</span>
                <input
                  type="number"
                  step={0.05}
                  min={0.25}
                  max={3}
                  value={pitchRate}
                  onChange={(e) => setPitchRate(Math.max(0.25, Math.min(3, Number(e.target.value) || 1)))}
                  className="w-16 px-1.5 py-0.5 rounded bg-[#0d0f13] border border-white/10 font-mono text-slate-100"
                />
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-400">
                <span>Gain dB</span>
                <input
                  type="number"
                  step={1}
                  min={-24}
                  max={18}
                  value={gainDb}
                  onChange={(e) => setGainDb(Number(e.target.value) || 0)}
                  className="w-16 px-1.5 py-0.5 rounded bg-[#0d0f13] border border-white/10 font-mono text-slate-100"
                />
              </label>
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={applyTrim}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                <Scissors className="w-3.5 h-3.5 text-cyan-400" />
                Trim
              </button>
              <button
                type="button"
                onClick={applyNormalize}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                <Volume2 className="w-3.5 h-3.5 text-amber-400" />
                Normalize
              </button>
              <button
                type="button"
                onClick={applyFadeEdges}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                Fade Edges
              </button>
              <button
                type="button"
                onClick={applyReverse}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Reverse
              </button>
            </div>
          </div>
        </div>

        {/* Procedural Retro Synthesizer */}
        <div className="bg-[#14171e] border border-white/10 rounded-lg p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 font-semibold text-cyan-300">
              <Sliders className="w-4 h-4" />
              Procedural Retro & Ambient Synthesizer
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {Object.entries(SYNTH_PRESETS).map(([name, preset]) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setSynth(preset);
                    setSamples(synthesizeSamples(preset));
                    setSampleRate(44100);
                    setTrimStart(0);
                    setTrimEnd(1);
                  }}
                  className="px-2 py-1 rounded bg-[#0d0f13] hover:bg-slate-800 border border-white/10 text-[11px] text-slate-300"
                >
                  {name}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="text-[10px] text-slate-400">Waveform</span>
              <select
                value={synth.waveform}
                onChange={(e) => setSynth({ ...synth, waveform: e.target.value as SynthParams['waveform'] })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono"
              >
                <option value="sine">sine</option>
                <option value="square">square</option>
                <option value="sawtooth">sawtooth</option>
                <option value="triangle">triangle</option>
                <option value="noise">white noise</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-slate-400">Start Freq (Hz)</span>
              <input
                type="number"
                value={synth.startFreq}
                onChange={(e) => setSynth({ ...synth, startFreq: Number(e.target.value) || 60 })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-slate-400">End Freq (Hz)</span>
              <input
                type="number"
                value={synth.endFreq}
                onChange={(e) => setSynth({ ...synth, endFreq: Number(e.target.value) || 60 })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-slate-400">Duration (s)</span>
              <input
                type="number"
                step={0.05}
                min={0.05}
                max={8}
                value={synth.duration}
                onChange={(e) => setSynth({ ...synth, duration: Math.max(0.05, Math.min(8, Number(e.target.value) || 0.2)) })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-slate-400">Attack (s)</span>
              <input
                type="number"
                step={0.01}
                min={0}
                value={synth.attack}
                onChange={(e) => setSynth({ ...synth, attack: Number(e.target.value) || 0 })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-slate-400">Decay (s)</span>
              <input
                type="number"
                step={0.05}
                min={0}
                value={synth.decay}
                onChange={(e) => setSynth({ ...synth, decay: Number(e.target.value) || 0 })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-slate-400">LFO Rate (Hz)</span>
              <input
                type="number"
                step={0.5}
                min={0}
                value={synth.lfoHz}
                onChange={(e) => setSynth({ ...synth, lfoHz: Number(e.target.value) || 0 })}
                className="w-full px-2 py-1 rounded bg-[#0d0f13] border border-white/10 font-mono"
              />
            </label>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => {
                  setSamples(synthesizeSamples(synth));
                  setSampleRate(44100);
                  setTrimStart(0);
                  setTrimEnd(1);
                  onShowToast('Synthesized new waveform');
                }}
                className="w-full py-1.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-200 font-semibold"
              >
                Generate Audio
              </button>
            </div>
          </div>
          <div className="text-[11px] text-slate-500">
            Tip: Name ambient tracks <code className="text-amber-300">&lt;biome&gt;_ambient_1.wav</code> (or <code className="text-amber-300">.ogg</code>) so your custom or built-in biome automatically cycles them in-game.
          </div>
        </div>
      </main>
    </div>
  );
};
