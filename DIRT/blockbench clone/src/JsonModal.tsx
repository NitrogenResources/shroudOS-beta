import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import { stripEditorUidsGeo } from './gameEngine';
import type { AnimationFile, BedrockGeometryFile } from './types';

interface JsonModalProps {
  open: boolean;
  geo: BedrockGeometryFile;
  animFile: AnimationFile;
  modelFileName: string;
  animFileName: string;
  onClose: () => void;
  onApplyGeoJson: (next: BedrockGeometryFile) => void;
  onApplyAnimJson: (next: AnimationFile) => void;
}

export const JsonModal: React.FC<JsonModalProps> = ({
  open,
  geo,
  animFile,
  modelFileName,
  animFileName,
  onClose,
  onApplyGeoJson,
  onApplyAnimJson,
}) => {
  const [tab, setTab] = useState<'geo' | 'anim'>('geo');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (tab === 'geo') {
      setText(JSON.stringify(stripEditorUidsGeo(geo), null, 2));
    } else {
      setText(JSON.stringify(animFile, null, 2));
    }
  }, [open, tab, geo, animFile]);

  if (!open) return null;

  const activeFilename = tab === 'geo' ? modelFileName : animFileName;

  const handleApply = () => {
    try {
      const parsed = JSON.parse(text);
      if (tab === 'geo') {
        onApplyGeoJson(parsed as BedrockGeometryFile);
      } else {
        onApplyAnimJson(parsed as AnimationFile);
      }
      setError(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON');
    }
  };

  const handleDownload = () => {
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFilename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl bg-[#161922] border border-white/12 rounded-xl shadow-2xl flex flex-col h-[82vh]">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 p-1 bg-slate-900 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('geo')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                tab === 'geo' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              Geometry ({modelFileName})
            </button>
            <button
              type="button"
              onClick={() => setTab('anim')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                tab === 'anim' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              Animation ({animFileName})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 p-3 overflow-hidden flex flex-col gap-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
            className="flex-1 w-full p-3 rounded-lg bg-[#0c0e12] border border-white/10 font-mono text-xs text-slate-200 leading-relaxed resize-none focus:outline-none focus:border-amber-500"
          />
          {error && (
            <div className="px-3 py-1.5 rounded bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300 font-mono">
              {error}
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-white/10 bg-[#111319] rounded-b-xl flex items-center justify-between">
          <span className="text-xs text-slate-400">
            Preserves all custom fields: emissive, face, state, useOnTexture, and Molang expressions.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              className="px-4 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950"
            >
              Apply JSON Changes
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
