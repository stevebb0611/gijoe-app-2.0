#!/usr/bin/env node
// server/one-off/fix-full-name-typos-q18.mjs — one-off, re-runnable, owner-confirmed
// 2026-12-04 (OPEN_QUESTIONS.md Q18 full_name typo review).
//
// Fixed:  Gung-Ho v1 (1983) → LaFitte, Ettiene R. (matches v3–v5; 1987 v2 + convention
//           F702 keep "La Fitte, Etienne R." on purpose) · Heavy Duty v2 → Lamont ·
//         Low-Light v2 → Cooper G. · every Vincent R. row → Falcon (no e) ·
//         Ozone v1–v3 → David F. (matches v4)
// Kept as real file-card variation: General Flagg (Longstreet / L.), Lightfoot
//         (Cory / Corey), Mutt (Stanley R. / G.), Sci-Fi (Fine / Pine).
import db from '../db.js';

const FIXES = {
  F067: 'LaFitte, Ettiene R.',
  F519: 'Morris, Lamont A.',
  F309: 'MacBride, Cooper G.',
  F199: 'Falcon, Vincent R.',
  F259: 'Falcon, Vincent R.',
  F700: 'Falcon, Vincent R.',
  F402: 'Kunitz, David F.',
  F549: 'Kunitz, David F.',
  F550: 'Kunitz, David F.',
};

const run = db.transaction(() => {
  const get = db.prepare('SELECT full_name FROM figures WHERE figure_id = ?');
  const set = db.prepare("UPDATE figures SET full_name = ?, updated_at = datetime('now') WHERE figure_id = ?");
  let changed = 0;
  for (const [code, name] of Object.entries(FIXES)) {
    const row = get.get(code);
    if (!row) throw new Error(`${code} not found`);
    if (row.full_name === name) continue;
    console.log(`  ${code}: ${row.full_name} → ${name}`);
    changed += set.run(name, code).changes;
  }
  return changed;
});

console.log(`✓ ${run()} full_name rows updated.`);
