import { useCallback, useEffect, useRef, useState } from 'react';
import { HelpCircle, Maximize2, Minimize2, Play, RotateCcw } from 'lucide-react';
import {
  setActiveCanvas,
  setPointerLockSuppressed,
  subscribeWebGLContext,
  triggerGameResize,
  unlockAudioContext,
} from './runtime/bridge';
import { detectTouchDevice } from './runtime/globals';
import { loadGamePack, type LoadGamePackProgress } from './runtime/vfs';
import { useFullscreen } from './hooks/useFullscreen';
import { usePortraitTouchWarning } from './hooks/useOrientation';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ControlsModal } from './components/ControlsModal';
import { RotatePrompt } from './components/RotatePrompt';

type BootStage = 'loading' | 'ready' | 'starting' | 'playing' | 'error';

const PHASE_LABEL: Record<LoadGamePackProgress['phase'], string> = {
  index: 'Reading asset index',
  download: 'Downloading game files',
  unpack: 'Preparing local filesystem',
  saves: 'Restoring local saves',
  ready: 'Ready for offline play',
};

function formatMB(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineStartedRef = useRef(false);

  const [stage, setStage] = useState<BootStage>('loading');
  const [progress, setProgress] = useState<LoadGamePackProgress>({
    phase: 'index',
    loadedBytes: 0,
    totalBytes: 0,
    percent: 0,
    fileCount: 0,
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [rotateDismissed, setRotateDismissed] = useState(false);

  const { isFullscreen, isSupported: fsSupported, enterFullscreen, toggleFullscreen } = useFullscreen();
  const isPortraitTouch = usePortraitTouchWarning();
  const appIconUrl = `${import.meta.env.BASE_URL}pwa-192x192.png`;

  const prepareAssets = useCallback(async () => {
    setStage('loading');
    setErrorMsg(null);
    try {
      await loadGamePack({
        baseUrl: import.meta.env.BASE_URL,
        onProgress: (p) => setProgress(p),
      });
      setStage('ready');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load game files.');
      setStage('error');
    }
  }, []);

  useEffect(() => {
    void prepareAssets();
    const unsubContext = subscribeWebGLContext(setContextLost);
    return () => {
      unsubContext();
    };
  }, [prepareAssets]);

  useEffect(() => {
    setPointerLockSuppressed(controlsOpen || stage !== 'playing');
  }, [controlsOpen, stage]);

  const handlePlay = useCallback(async () => {
    if (engineStartedRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    unlockAudioContext();
    setActiveCanvas(canvas);
    setStage('starting');
    setErrorMsg(null);

    if (detectTouchDevice() && fsSupported && !isFullscreen) {
      void enterFullscreen();
    }

    try {
      engineStartedRef.current = true;
      // Dynamically boot the uploaded engine after the virtual filesystem and AudioContext are ready
      await import('@game/index.js');
      setStage('playing');
      window.setTimeout(() => triggerGameResize(), 60);
    } catch (err) {
      engineStartedRef.current = false;
      setErrorMsg(err instanceof Error ? err.message : 'Failed to start game engine.');
      setStage('error');
    }
  }, [enterFullscreen, fsSupported, isFullscreen]);

  const openControls = useCallback(() => {
    setPointerLockSuppressed(true);
    setControlsOpen(true);
  }, []);

  const closeControls = useCallback(() => {
    setControlsOpen(false);
    setPointerLockSuppressed(stage !== 'playing');
  }, [stage]);

  const showRotatePrompt = stage === 'playing' && isPortraitTouch && !rotateDismissed;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#090b0e] text-slate-100 select-none">
      {/* Full-viewport WebGL canvas bound to the engine */}
      <canvas
        ref={canvasRef}
        tabIndex={0}
        aria-label="shroudOS game viewport"
        className="fixed inset-0 h-full w-full block touch-none outline-none"
      />

      {/* Unobtrusive in-game corner control strip */}
      {stage === 'playing' && (
        <div className="fixed top-3 right-3 z-20 flex items-center gap-2 pointer-events-auto">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={openControls}
            aria-label="Controls"
            title="Controls"
            className="min-h-[44px] min-w-[44px] px-3 flex items-center justify-center gap-1.5 rounded-lg bg-[#12161d]/85 backdrop-blur-sm border border-white/10 text-xs font-medium text-slate-100 hover:border-[#e5a044]/60 hover:text-[#e5a044] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5a044]"
          >
            <HelpCircle className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Controls</span>
          </button>
          {fsSupported && (
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              className="min-h-[44px] min-w-[44px] px-3 flex items-center justify-center gap-1.5 rounded-lg bg-[#12161d]/85 backdrop-blur-sm border border-white/10 text-xs font-medium text-slate-100 hover:border-[#e5a044]/60 hover:text-[#e5a044] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5a044]"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4 shrink-0" />
              ) : (
                <Maximize2 className="w-4 h-4 shrink-0" />
              )}
              <span className="hidden sm:inline">{isFullscreen ? 'Window' : 'Fullscreen'}</span>
            </button>
          )}
        </div>
      )}

      {/* Boot / Launcher Overlay */}
      {stage !== 'playing' && (
        <main className="relative z-10 flex h-full w-full items-center justify-center p-6 bg-[#090b0e]">
          <div className="w-full max-w-md rounded-2xl bg-[#12161d] border border-white/10 p-7 sm:p-8">
            <div className="flex items-center gap-4">
              <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#0d0f13]">
                <img
                  src={appIconUrl}
                  alt="shroudOS emblem"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="min-w-0">
                <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
                  shroudOS
                </h1>
                <p className="mt-1 text-xs text-slate-400">
                  1993 Oakridge playtest · PC &amp; mobile
                </p>
              </div>
            </div>

            {stage === 'loading' && (
              <div className="mt-7 space-y-3">
                <div className="flex items-baseline justify-between gap-4 text-xs">
                  <span className="text-slate-300">{PHASE_LABEL[progress.phase]}</span>
                  <span className="font-mono text-[#e5a044] tabular-nums">{progress.percent}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full bg-[#e5a044] transition-transform duration-150 origin-left"
                    style={{ transform: `scaleX(${Math.max(0.02, progress.percent / 100)})` }}
                  />
                </div>
                {progress.totalBytes > 0 && (
                  <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {formatMB(progress.loadedBytes)} / {formatMB(progress.totalBytes)} MB · {progress.fileCount} assets
                  </p>
                )}
              </div>
            )}

            {stage === 'ready' && (
              <div className="mt-7 space-y-4">
                <p className="text-sm text-slate-400 leading-relaxed">
                  Game files are ready and cached for offline play. Local saves stay in this browser.
                </p>
                <button
                  type="button"
                  onClick={() => void handlePlay()}
                  className="w-full min-h-[48px] px-6 py-3 flex items-center justify-center gap-2 rounded-lg bg-[#e5a044] text-[#090b0e] text-sm font-semibold hover:bg-[#edb05d] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5a044] focus-visible:ring-offset-2 focus-visible:ring-offset-[#12161d]"
                >
                  <Play className="w-4 h-4 fill-current shrink-0" />
                  <span>Play</span>
                </button>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={openControls}
                    className="flex-1 min-h-[44px] px-4 py-2 flex items-center justify-center gap-2 rounded-lg bg-[#1b2029] border border-white/10 text-sm font-medium text-slate-200 hover:border-white/25 transition-colors whitespace-nowrap"
                  >
                    <HelpCircle className="w-4 h-4 shrink-0" />
                    <span>Controls</span>
                  </button>
                  {fsSupported && (
                    <button
                      type="button"
                      onClick={() => void toggleFullscreen()}
                      className="flex-1 min-h-[44px] px-4 py-2 flex items-center justify-center gap-2 rounded-lg bg-[#1b2029] border border-white/10 text-sm font-medium text-slate-200 hover:border-white/25 transition-colors whitespace-nowrap"
                    >
                      {isFullscreen ? (
                        <Minimize2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <Maximize2 className="w-4 h-4 shrink-0" />
                      )}
                      <span>{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
                    </button>
                  )}
                  <div className="w-full flex justify-center pt-1">
                    <PWAInstallButton />
                  </div>
                </div>
              </div>
            )}

            {stage === 'starting' && (
              <div className="mt-7 space-y-2">
                <p className="text-sm text-slate-200 font-medium">Starting engine…</p>
                <p className="text-xs text-slate-400">
                  Initializing WebGL renderer and Web Audio mixer.
                </p>
              </div>
            )}

            {stage === 'error' && (
              <div className="mt-7 space-y-4">
                <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 p-3.5 text-sm text-rose-200 break-words">
                  {errorMsg || 'An unexpected error occurred while launching shroudOS.'}
                </div>
                <button
                  type="button"
                  onClick={() => void prepareAssets()}
                  className="w-full min-h-[44px] px-5 py-2.5 flex items-center justify-center gap-2 rounded-lg bg-[#e5a044] text-[#090b0e] text-sm font-semibold hover:bg-[#edb05d] transition-colors"
                >
                  <RotateCcw className="w-4 h-4 shrink-0" />
                  <span>Retry</span>
                </button>
              </div>
            )}
          </div>
        </main>
      )}

      {/* WebGL Context Lost Recovery */}
      {contextLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090b0e]/92 backdrop-blur-sm p-6">
          <div className="w-full max-w-sm rounded-xl bg-[#12161d] border border-white/10 p-6 text-center">
            <h2 className="text-base font-semibold text-slate-100">Graphics context paused</h2>
            <p className="mt-2 text-sm text-slate-400">
              The browser reclaimed the WebGL context. Reload to resume from your last local save.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 w-full min-h-[44px] rounded-lg bg-[#e5a044] text-[#090b0e] text-sm font-semibold hover:bg-[#edb05d] transition-colors"
            >
              Reload
            </button>
          </div>
        </div>
      )}

      <RotatePrompt visible={showRotatePrompt} onDismiss={() => setRotateDismissed(true)} />
      <ControlsModal open={controlsOpen} onClose={closeControls} />
      <OfflineIndicator />
    </div>
  );
}
