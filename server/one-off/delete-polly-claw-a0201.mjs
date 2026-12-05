#!/usr/bin/env node
// server/one-off/delete-polly-claw-a0201.mjs — one-off, re-runnable, owner-confirmed
// 2026-12-04 (closes OPEN_QUESTIONS.md Q28).
//
// Polly Claw (A0201) is molded onto Polly (A0200); a missing claw means a broken Polly,
// recorded as damage on the Polly unit, never as a missing accessory. It was unlinked
// from Shipwreck v1 by fix-shipwreck-v1-polly-claw.mjs (2026-08-09) and left orphaned;
// this deletes the orphaned accessories row. Refuses if anything still references it.
// The matching lines were also removed from the root seed CSVs so a reseed won't
// recreate it (seed/ handoff copy and frozen prototype data left untouched).
import db from '../db.js';

const claw = db.prepare("SELECT id FROM accessories WHERE accessory_code = 'A0201'").get();
if (!claw) { console.log('✓ A0201 (Polly Claw) already gone — nothing to do.'); process.exit(0); }

const refs = [
  'figure_accessories', 'instance_accessories', 'instance_accessory_damage',
  'instance_accessory_splits', 'accessory_inventory', 'bin_damage',
].map(t => [t, db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE accessory_id = ?`).get(claw.id).n])
 .concat([['accessories.split_of', db.prepare('SELECT COUNT(*) n FROM accessories WHERE split_of = ?').get(claw.id).n]])
 .filter(([, n]) => n > 0);
if (refs.length) {
  console.error('✕ A0201 still referenced: ' + refs.map(([t, n]) => `${t} (${n})`).join(', '));
  process.exit(1);
}

db.prepare('DELETE FROM accessories WHERE id = ?').run(claw.id);
console.log('✓ Deleted A0201 (Polly Claw).');
