#!/usr/bin/env node
// server/one-off/set-starduster-b-tell.mjs — one-off, re-runnable, owner-confirmed
// 2026-12-04. Starduster v1 (F138) variant B had an empty tell (blank in the root
// CSV's F276 row too). Owner: "Version B Defining Characteristics: Duke torso,
// Recondo waist." Worded to match A/C ("Recondo v1 torso…", "Duke v1 torso…").
import db from '../db.js';

const TELL = 'Duke v1 torso, Recondo v1 waist';
const row = db.prepare(`SELECT v.id, v.tell FROM variant_lookup v JOIN figures f ON f.id = v.figure_id
  WHERE f.figure_id = 'F138' AND v.letter = 'B'`).get();
if (!row) { console.error('✕ Starduster v1 B not found.'); process.exit(1); }
if (row.tell === TELL) { console.log('✓ Starduster v1 B tell already set — nothing to do.'); process.exit(0); }
db.prepare('UPDATE variant_lookup SET tell = ? WHERE id = ?').run(TELL, row.id);
console.log(`✓ Starduster v1 B tell: "${row.tell}" → "${TELL}"`);
