// prefs.js — per-browser view preferences (OPEN_QUESTIONS.md Q12, 2026-12-06).
// Remembered across reloads: the Tweaks theme, view modes / sort directions, and each
// page's search + filters. Not remembered (by design): open year sections, accordions
// and modals. The current page lives in the URL hash instead (main.jsx).
//
// localStorage only — every read/write is wrapped so a blocked or private-mode store
// just falls back to defaults. Keys are namespaced by the line profile key
// ("gijoe.figures.view"), ready for one-DB-per-line (LINE_PROFILES.md).
import React from 'react';
import { LINE } from '../../shared/line-profile.js';

const NS = LINE.key + '.';

export function readPref(key, fallback) {
  try { const raw = localStorage.getItem(NS + key); return raw == null ? fallback : JSON.parse(raw); } catch { return fallback; }
}
export function writePref(key, value) {
  try { localStorage.setItem(NS + key, JSON.stringify(value)); } catch { /* storage blocked */ }
}

// useState that survives reloads. `valid(v)` rejects a stale stored value (an option
// that no longer exists, a year now out of range) so it can't wedge a page.
export function usePref(key, fallback, valid) {
  const [v, setV] = React.useState(() => {
    const stored = readPref(key, fallback);
    return valid && !valid(stored) ? fallback : stored;
  });
  React.useEffect(() => { writePref(key, v); }, [key, v]);
  return [v, setV];
}

// Same for a Set (filter facets) — stored as an array, unknown members dropped.
export function usePrefSet(key, allowed) {
  const ok = allowed ? new Set(allowed) : null;
  const [v, setV] = React.useState(() => {
    const arr = readPref(key, []);
    return new Set(Array.isArray(arr) ? arr.filter((x) => !ok || ok.has(x)) : []);
  });
  React.useEffect(() => { writePref(key, [...v]); }, [key, v]);
  return [v, setV];
}

export const oneOf = (list) => (v) => list.includes(v);
