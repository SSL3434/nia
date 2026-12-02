import { useEffect, useState } from 'react';
import { isNativeApp } from '../engine/nativeSave';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own Install button instead of the browser's mini-bar
    deferred = e as InstallPromptEvent;
    listeners.forEach((l) => l());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    listeners.forEach((l) => l());
  });
}

const isStandalone = () =>
  typeof window !== 'undefined' &&
  (matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

const isIOS = () => typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

/** "Install app" button: one tap on Android/Chrome/Edge, step-by-step help on iPhone/iPad or other browsers. */
export function InstallButton({ compact = false }: { compact?: boolean }) {
  const [, force] = useState(0);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  if (isStandalone() || isNativeApp()) return null; // already running as an installed app

  const onClick = async () => {
    if (deferred) {
      await deferred.prompt();
      await deferred.userChoice;
      deferred = null;
      force((n) => n + 1);
    } else setHelp(true);
  };

  return (
    <>
      <button className="btn" onClick={onClick} title="Install Nia Studio as an app on this device">
        ⤓ {compact ? 'Install' : 'Install app'}
      </button>
      {help && <InstallHelp onClose={() => setHelp(false)} />}
    </>
  );
}

function InstallHelp({ onClose }: { onClose: () => void }) {
  const ios = isIOS();
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog">
        <h3>Install Nia Studio</h3>
        <div className="body">
          {ios ? (
            <ol className="install-steps">
              <li>
                Make sure this page is open in <b>Safari</b>.
              </li>
              <li>
                Tap the <b>Share</b> button <span className="chip">⬆</span> at the bottom (or top) of the screen.
              </li>
              <li>
                Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.
              </li>
              <li>Open Nia Studio from its icon on your home screen.</li>
            </ol>
          ) : (
            <ol className="install-steps">
              <li>
                Open this page in <b>Chrome</b> or <b>Edge</b>.
              </li>
              <li>
                Open the browser menu <span className="chip">⋮</span> and choose <b>Install app</b> (or <b>Add to Home screen → Install</b>).
              </li>
              <li>Nia Studio appears with your other apps. Open it from there.</li>
            </ol>
          )}
          <div className="hint">It's free and needs no account. Your videos and projects stay on this device.</div>
        </div>
        <div className="foot">
          <button className="btn primary" onClick={onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
