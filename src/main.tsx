import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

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
