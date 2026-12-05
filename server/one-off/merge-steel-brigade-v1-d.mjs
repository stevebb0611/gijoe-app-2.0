#!/usr/bin/env node
// server/one-off/merge-steel-brigade-v1-d.mjs — one-off, re-runnable, owner-confirmed
// 2026-12-04 (OPEN_QUESTIONS.md Q27).
//
// Steel Brigade v1 (F224, catalog id 162) had variants D.1 and D.2 with identical tells.
// The .1/.2 split (from an older list) was only country of origin — China vs Hong Kong —
// so they collapse into one variant D:
//   - D.1 (variant_lookup 119) renamed → D; the owner's one copy (instance 719) rides along.
//   - D.2 (variant_lookup 120) deleted (no instances, no figure_accessories refs).
//   - figure_coo gets China + Hong Kong for F224 so the copy's COO can be picked in the
//     detail modal. figure_coo is per figure, not per variant (Q30), so the picker shows
//     on every Steel Brigade v1 letter. The copy's country_of_origin is left NULL —
//     owner will check the physical figure.
import db from '../db.js';

const fig = db.prepare("SELECT id FROM figures WHERE figure_id = 'F224'").get();
if (!fig) { console.error('✕ F224 (Steel Brigade v1) not found.'); process.exit(1); }

const run = db.transaction(() => {
  const vid = (letter) => db.prepare('SELECT id FROM variant_lookup WHERE figure_id = ? AND letter = ?').get(fig.id, letter);
  const d1 = vid('D.1'), d2 = vid('D.2');
  let out = { renamed: 0, moved: 0, deleted: 0, coo: 0 };

  if (d1 || d2) {
    let keep = vid('D') || d1 || d2;
    if (keep.id !== (vid('D') || {}).id) {
      db.prepare("UPDATE variant_lookup SET letter = 'D', notes = COALESCE(notes, 'China or Hong Kong COO (was D.1 / D.2)') WHERE id = ?").run(keep.id);
      out.renamed = 1;
    }
    for (const gone of [d1, d2].filter(v => v && v.id !== keep.id)) {
      out.moved += db.prepare('UPDATE instances SET variant_id = ? WHERE variant_id = ?').run(keep.id, gone.id).changes;
      db.prepare('UPDATE figure_accessories SET variant_id = ? WHERE variant_id = ?').run(keep.id, gone.id);
      out.deleted += db.prepare('DELETE FROM variant_lookup WHERE id = ?').run(gone.id).changes;
    }
  }

  const addCoo = db.prepare('INSERT OR IGNORE INTO figure_coo (figure_id, country) VALUES (?, ?)');
  for (const c of ['China', 'Hong Kong']) out.coo += addCoo.run(fig.id, c).changes;
  return out;
});

const r = run();
console.log(`✓ Steel Brigade v1 D: renamed ${r.renamed}, copies moved ${r.moved}, variants deleted ${r.deleted}, COO rows added ${r.coo}.`);
