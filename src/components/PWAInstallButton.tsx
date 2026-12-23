import {Download, Share2, WifiOff, X} from 'lucide-react';
import {useState} from 'react';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWA.ts';
import {cn} from '../lib/utils.ts';

export function PWAInstallButton({variant = 'light'}: {variant?: 'light' | 'dark'}) {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (!isInstallable && !isIOS) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (isInstallable) {
            void install();
          } else {
            setShowGuide(true);
          }
        }}
        className={cn(
          'inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0',
          variant === 'dark'
            ? 'bg-slate-800 text-slate-100 hover:bg-slate-700 border border-slate-700 w-full'
            : 'bg-white text-slate-800 hover:bg-slate-100 border border-slate-200',
        )}
      >
        {isIOS ? <Share2 className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
        Install App
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <h3 className="text-base font-semibold">Install TimeMark on iPhone / iPad</h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close guide"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ol className="mt-4 space-y-2.5 text-sm text-slate-600 list-decimal list-inside">
              <li>Tap the <strong>Share</strong> button in your Safari toolbar.</li>
              <li>Scroll down and select <strong>Add to Home Screen</strong>.</li>
              <li>Tap <strong>Add</strong> to launch TimeMark as a full-screen app.</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-6 w-full rounded-lg bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition-colors"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="alert"
      className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 flex items-center gap-2.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg border border-slate-700"
    >
      <WifiOff className="h-4 w-4 text-amber-400 shrink-0" />
      <span>Offline — attendance actions require a live server connection.</span>
    </div>
  );
}
