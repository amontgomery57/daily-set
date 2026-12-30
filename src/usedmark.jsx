import { useSyncExternalStore } from 'react'

// How cards already used in a found SET are marked: 'outline' or 'dots' (one
// dot per found SET the card is in). Both are being tested; keep the winner and
// delete this file.
const KEY = 'daily-set:used-mark';
const read = () => { try { return localStorage.getItem(KEY) === 'dots' ? 'dots' : 'outline'; } catch { return memory; } };
let memory = 'outline';
const listeners = new Set();
const subscribe = (f) => { listeners.add(f); return () => listeners.delete(f); };

export const useUsedMark = () => useSyncExternalStore(subscribe, read);
export function setUsedMark(v) {
  memory = v;
  try { localStorage.setItem(KEY, v); } catch { /* kept for this visit only */ }
  listeners.forEach((f) => f());
}
