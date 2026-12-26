import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { setPointerLockSuppressed } from '../runtime/bridge';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  const openIOS = () => {
    setPointerLockSuppressed(true);
    setShowIOSGuide(true);
  };

  const closeIOS = () => {
    setShowIOSGuide(false);
    setPointerLockSuppressed(false);
  };

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        title="Install shroudOS app"
        className={
          compact
            ? 'min-h-[44px] min-w-[44px] px-3 flex items-center justify-center gap-2 rounded-lg bg-[#12161d]/85 backdrop-blur-sm border border-white/10 text-xs font-medium text-slate-100 hover:border-[#e5a044]/60 hover:text-[#e5a044] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5a044]'
            : 'min-h-[44px] px-5 py-2.5 flex items-center justify-center gap-2 rounded-lg bg-[#1b2029] border border-white/10 text-sm font-medium text-slate-100 hover:border-[#e5a044]/60 hover:text-[#e5a044] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5a044]'
        }
      >
        <Download className="w-4 h-4 shrink-0" />
        <span className={compact ? 'hidden sm:inline' : ''}>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={openIOS}
          title="Install on iPhone or iPad"
          className={
            compact
              ? 'min-h-[44px] min-w-[44px] px-3 flex items-center justify-center gap-2 rounded-lg bg-[#12161d]/85 backdrop-blur-sm border border-white/10 text-xs font-medium text-slate-100 hover:border-[#e5a044]/60 hover:text-[#e5a044] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5a044]'
              : 'min-h-[44px] px-5 py-2.5 flex items-center justify-center gap-2 rounded-lg bg-[#1b2029] border border-white/10 text-sm font-medium text-slate-100 hover:border-[#e5a044]/60 hover:text-[#e5a044] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5a044]'
          }
        >
          <Share className="w-4 h-4 shrink-0" />
          <span className={compact ? 'hidden sm:inline' : ''}>Install</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-xl bg-[#12161d] border border-white/10 p-6 text-slate-100">
              <div className="flex items-start justify-between gap-4">
                <h2 className="text-base font-semibold tracking-tight text-slate-100">
                  Install on iPhone or iPad
                </h2>
                <button
                  type="button"
                  onClick={closeIOS}
                  aria-label="Close install instructions"
                  className="min-h-[40px] min-w-[40px] -mr-2 -mt-2 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/5 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="mt-4 space-y-2.5 text-sm text-slate-300 leading-relaxed">
                <li>1. Tap the <strong className="text-slate-100 font-semibold">Share</strong> button in Safari.</li>
                <li>2. Scroll down and select <strong className="text-slate-100 font-semibold">Add to Home Screen</strong>.</li>
                <li>3. Launch <strong className="text-[#e5a044] font-semibold">shroudOS</strong> from your home screen for fullscreen offline play.</li>
              </ol>
              <button
                type="button"
                onClick={closeIOS}
                className="mt-5 w-full min-h-[44px] rounded-lg bg-[#e5a044] text-[#090b0e] text-sm font-semibold hover:bg-[#edb05d] transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
