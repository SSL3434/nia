import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { isNativeApp } from './engine/nativeSave';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.DEV) {
  void Promise.all([import('./store'), import('./engine/player')]).then(([s, p]) => {
    (window as unknown as Record<string, unknown>).__nia = { useStore: s.useStore, player: p.player };
  });
}

// Offline support + installability for the published site.
if (import.meta.env.PROD && 'serviceWorker' in navigator && !isNativeApp()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
