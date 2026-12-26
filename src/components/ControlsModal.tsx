import React from 'react';
import { X } from 'lucide-react';

interface ControlsModalProps {
  open: boolean;
  onClose: () => void;
}

const KEYBOARD_BINDINGS = [
  ['Move', 'W A S D'],
  ['Sprint', 'Shift'],
  ['Crouch / Slide', 'C or Ctrl'],
  ['Jump', 'Space'],
  ['Interact / Use', 'Right-Click or E'],
  ['Attack / Break', 'Left-Click'],
  ['Inventory', 'Tab or I'],
  ['Flashlight', 'F'],
  ['Pause / Release Mouse', 'Esc'],
];

export const ControlsModal: React.FC<ControlsModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl bg-[#12161d] border border-white/10 p-6 text-slate-100 max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-white/10">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-slate-100">Controls</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Keyboard and mouse, touch controls, or gamepad
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close controls"
            className="min-h-[40px] min-w-[40px] -mr-2 -mt-2 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/5 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 space-y-5">
          <div>
            <h3 className="text-xs font-semibold text-slate-300 mb-2.5">Desktop (Keyboard & Mouse)</h3>
            <dl className="divide-y divide-white/5">
              {KEYBOARD_BINDINGS.map(([action, binding]) => (
                <div key={action} className="flex items-center justify-between gap-4 py-2 text-sm">
                  <dt className="text-slate-400">{action}</dt>
                  <dd className="font-mono text-xs text-slate-100 tabular-nums">{binding}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="pt-3 border-t border-white/10">
            <h3 className="text-xs font-semibold text-slate-300 mb-1.5">Mobile & Touch</h3>
            <p className="text-sm text-slate-400 leading-relaxed">
              Use the left thumb zone to move, swipe the right side of the screen to look around, and tap the on-screen action buttons and carousel hotbar. Rotate to landscape for the widest field of view.
            </p>
          </div>

          <div className="pt-3 border-t border-white/10">
            <h3 className="text-xs font-semibold text-slate-300 mb-1.5">Local Saves</h3>
            <p className="text-sm text-slate-400 leading-relaxed">
              World saves, settings, and achievements are stored locally in this browser and persist offline. LAN multiplayer is available in the desktop build only.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-6 w-full min-h-[44px] rounded-lg bg-[#e5a044] text-[#090b0e] text-sm font-semibold hover:bg-[#edb05d] transition-colors"
        >
          Close
        </button>
      </div>
    </div>
  );
};
