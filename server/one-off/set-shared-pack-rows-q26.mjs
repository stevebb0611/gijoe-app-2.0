#!/usr/bin/env node
// server/one-off/set-shared-pack-rows-q26.mjs — one-off, re-runnable, owner-confirmed
// 2026-12-07 (OPEN_QUESTIONS.md Q26, FIGURE_SETS.md "Shared pack accessories").
//
// Flags the blueprint rows a multi-pack shipped ONE of for the whole pack
// (figure_accessories.is_shared). Owed once per instance pack (migration 027); an
// unpaired copy still owes its own. No copies are paired here — the owner pairs by hand.
import db from '../db.js';

const SHARED = [
  // 1985 Crimson Guard Commanders (set 5): one Sky Hook + one String for both brothers
  { figure: 92, accessory: 218, label: 'Tomax v1 · Sky Hook' },
  { figure: 92, accessory: 1796, label: 'Tomax v1 · String' },
  { figure: 95, accessory: 218, label: 'Xamot v1 · Sky Hook' },
  { figure: 95, accessory: 1796, label: 'Xamot v1 · String' },
  // 1986 Special Missions: Brazil (set 14): one cassette for the boxed five
  { figure: 99, accessory: 236, label: 'Claymore v1 · Brazil Cassette' },
  { figure: 102, accessory: 236, label: 'Dial-Tone v2 · Brazil Cassette' },
  { figure: 107, accessory: 236, label: 'Leatherneck v2 · Brazil Cassette' },
  { figure: 112, accessory: 236, label: 'Mainframe v2 · Brazil Cassette' },
  { figure: 125, accessory: 236, label: 'Wet-Suit v2 · Brazil Cassette' },
];

const run = db.transaction(() => {
  let changed = 0;
  for (const r of SHARED) {
    const row = db.prepare('SELECT is_shared FROM figure_accessories WHERE figure_id = ? AND accessory_id = ?').get(r.figure, r.accessory);
    if (!row) throw new Error(`no blueprint row: ${r.label}`);
    changed += db.prepare('UPDATE figure_accessories SET is_shared = 1 WHERE figure_id = ? AND accessory_id = ? AND is_shared = 0').run(r.figure, r.accessory).changes;
  }
  return changed;
});

console.log(`✓ shared pack rows — ${run()} newly flagged (${SHARED.length} total)`);
