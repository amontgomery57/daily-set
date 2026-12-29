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

export function UsedMarkToggle() {
  const mode = useUsedMark();
  const set = (v) => {
    memory = v;
    try { localStorage.setItem(KEY, v); } catch { /* kept for this visit only */ }
    listeners.forEach((f) => f());
  };
  return (
    <div role="group" aria-label="How used cards are marked" className="flex items-center gap-2">
      <span>Mark used cards with</span>
      <span className="inline-flex border border-stone-500 rounded overflow-hidden">
        {[['outline', 'Outline'], ['dots', 'Dots']].map(([v, label]) => (
          <button key={v} type="button" aria-pressed={mode === v} onClick={() => set(v)}
            className={`px-3 py-1 font-semibold ${mode === v ? 'bg-white text-stone-900' : 'text-stone-200'}`}>
            {label}
          </button>
        ))}
      </span>
    </div>
  );
}
