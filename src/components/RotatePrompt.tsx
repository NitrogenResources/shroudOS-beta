import React from 'react';
import { RotateCw } from 'lucide-react';

interface RotatePromptProps {
  visible: boolean;
  onDismiss: () => void;
}

export const RotatePrompt: React.FC<RotatePromptProps> = ({ visible, onDismiss }) => {
  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#090b0e]/92 backdrop-blur-sm p-6">
      <div className="w-full max-w-xs rounded-xl bg-[#12161d] border border-white/10 p-6 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[#e5a044]/10 text-[#e5a044]">
          <RotateCw className="w-6 h-6" />
        </div>
        <h2 className="text-base font-semibold tracking-tight text-slate-100">
          Rotate to landscape
        </h2>
        <p className="mt-2 text-sm text-slate-400 leading-relaxed">
          shroudOS plays best sideways on mobile so the touch controls and 3D view have room to breathe.
        </p>
        <button
          type="button"
          onClick={onDismiss}
          className="mt-5 w-full min-h-[44px] rounded-lg bg-[#1b2029] border border-white/10 text-sm font-medium text-slate-100 hover:border-[#e5a044]/50 transition-colors"
        >
          Continue anyway
        </button>
      </div>
    </div>
  );
};
