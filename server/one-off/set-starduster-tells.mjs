#!/usr/bin/env node
// server/one-off/set-starduster-tells.mjs — one-off, re-runnable, owner-confirmed
// 2026-12-04. Starduster v1 (F138) variant tells, made consistent with each other:
// B was empty (blank in the root CSV's F276 row too) — owner: "Duke torso, Recondo
// waist"; A and C dropped their trailing "pale blue uniform" so all three read as
// torso + waist only. (Was set-starduster-b-tell.mjs.) Years: set-variant-years-q27.mjs.
import db from '../db.js';

const TELLS = {
  A: 'Recondo v1 torso, Recondo v1 waist',
  B: 'Duke v1 torso, Recondo v1 waist',
  C: 'Duke v1 torso, Iceberg v1 waist',
};

const run = db.transaction(() => {
  let changed = 0;
  for (const [letter, tell] of Object.entries(TELLS)) {
    const row = db.prepare(`SELECT v.id, v.tell FROM variant_lookup v JOIN figures f ON f.id = v.figure_id
      WHERE f.figure_id = 'F138' AND v.letter = ?`).get(letter);
    if (!row) throw new Error(`Starduster v1 ${letter} not found`);
    if (row.tell === tell) continue;
    db.prepare('UPDATE variant_lookup SET tell = ? WHERE id = ?').run(tell, row.id);
    console.log(`  ${letter}: "${row.tell}" → "${tell}"`);
    changed++;
  }
  return changed;
});
console.log(`✓ Starduster v1 tells: ${run()} updated.`);
