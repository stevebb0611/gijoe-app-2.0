#!/usr/bin/env node
// server/one-off/set-variant-years-q27.mjs — one-off, re-runnable data fix,
// owner-confirmed 2026-12-04 (OPEN_QUESTIONS.md Q27). Needs migration 024.
//
// 1. Per-variant release years (variant_lookup.year):
//      Duke v1 (F057)           A 1983 · B C D E 1984
//      Steel Brigade v1 (F224)  A 1987 · B C 1988 · D E 1989 (D was D.1/D.2)
//      Starduster v1 (F138)     B 1988 · C 1989 (A = figure year 1985, left NULL)
// 2. Duke v1's American Flag decal (A0044) shipped only with variant A — scope its
//    figure_accessories row to v1 A (variant_id mechanism, ACCESSORY_GROUPS.md) so
//    B-E copies stop owing it. No B-E copy had the decal recorded as owned.
import db from '../db.js';

const YEARS = {
  F057: { A: 1983, B: 1984, C: 1984, D: 1984, E: 1984 },
  F224: { A: 1987, B: 1988, C: 1988, D: 1989, E: 1989 },  // D.1+D.2 merged → D (merge-steel-brigade-v1-d.mjs)
  F138: { B: 1988, C: 1989 },  // Starduster v1 — A stays the figure's 1985 (Q18, owner-confirmed 2026-12-04)
};

const figId = (code) => {
  const f = db.prepare('SELECT id FROM figures WHERE figure_id = ?').get(code);
  if (!f) { console.error(`✕ ${code} not found.`); process.exit(1); }
  return f.id;
};

const run = db.transaction(() => {
  const setYear = db.prepare('UPDATE variant_lookup SET year = ? WHERE figure_id = ? AND letter = ?');
  let years = 0;
  for (const [code, letters] of Object.entries(YEARS)) {
    const id = figId(code);
    for (const [letter, year] of Object.entries(letters)) {
      const r = setYear.run(year, id, letter);
      if (r.changes !== 1) throw new Error(`${code} variant ${letter} not found`);
      years += r.changes;
    }
  }

  const duke = figId('F057');
  const dukeA = db.prepare("SELECT id FROM variant_lookup WHERE figure_id = ? AND letter = 'A'").get(duke);
  const decal = db.prepare("SELECT id FROM accessories WHERE accessory_code = 'A0044'").get();
  if (!dukeA || !decal) throw new Error('Duke v1 A or A0044 not found');
  const owned = db.prepare(`
    SELECT COUNT(*) n FROM instance_accessories ia JOIN instances i ON i.id = ia.instance_id
    WHERE i.figure_id = ? AND ia.accessory_id = ? AND ia.units_owned > 0
      AND (i.variant_id IS NULL OR i.variant_id <> ?)
  `).get(duke, decal.id, dukeA.id).n;
  if (owned) throw new Error(`${owned} non-A Duke v1 copies own the decal — resolve before scoping`);
  const scoped = db.prepare('UPDATE figure_accessories SET variant_id = ? WHERE figure_id = ? AND accessory_id = ?')
    .run(dukeA.id, duke, decal.id).changes;
  return { years, scoped };
});

const r = run();
console.log(`✓ ${r.years} variant years set; Duke v1 decal scoped to A (${r.scoped} row).`);
