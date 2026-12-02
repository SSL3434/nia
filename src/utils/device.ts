import { useSyncExternalStore } from 'react';

/** Phone-sized screen (or a small touch screen held either way). `?phone=1` / `?desktop=1` force a layout. */
const QUERY = '(max-width: 820px), (pointer: coarse) and (max-height: 520px)';

function forced(): boolean | null {
  if (typeof location === 'undefined') return null;
  const p = new URLSearchParams(location.search);
  if (p.has('phone')) return true;
  if (p.has('desktop')) return false;
  return null;
}

export function isPhoneNow(): boolean {
  const f = forced();
  if (f !== null) return f;
  return typeof matchMedia !== 'undefined' && matchMedia(QUERY).matches;
}

export const isTouchDevice = () => typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;

function subscribe(cb: () => void) {
  if (typeof matchMedia === 'undefined') return () => {};
  const mq = matchMedia(QUERY);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribe, isPhoneNow, () => false);
}
