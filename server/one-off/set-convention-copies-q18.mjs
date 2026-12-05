#!/usr/bin/env node
// server/one-off/set-convention-copies-q18.mjs — one-off, re-runnable, owner-confirmed
// 2026-12-04 (OPEN_QUESTIONS.md Q18 mainline/convention review). Needs migration 025.
//
// These four were sold at a G.I. Joe convention with no physical difference from
// retail — only the convention packaging identifies one — so they get the per-copy
// Convention checkbox instead of a separate Special Release row. Replaces the CSV's
// dropped 700-block rows F717 / F720 / F724 / F722.
//
//   Ice Viper v1 (F206)     3rd convention, no accessories → helmet + sai retail-only
//   Motor Viper v1 (F165)   3rd convention, variant A, no accessories (retail has none)
//   Steeler v1.5 (F078)     helmet + visor (Binocular Headset A0025) → Uzi retail-only
//   Starduster v1 (F138)    variant C; helmet, visor, grenade launcher → JUMP Jet Pack retail-only
import db from '../db.js';

const FIGS = [
  { code: 'F206', variant: null, retailOnly: ['A0332', 'A0333'] },
  { code: 'F165', variant: 'A', retailOnly: [] },
  { code: 'F078', variant: null, retailOnly: ['A0021'] },
  { code: 'F138', variant: 'C', retailOnly: ['A0045'] },
];

const run = db.transaction(() => {
  const out = [];
  for (const f of FIGS) {
    const fig = db.prepare('SELECT id, code_name FROM figures WHERE figure_id = ?').get(f.code);
    if (!fig) throw new Error(`${f.code} not found`);
    let vid = null;
    if (f.variant) {
      const v = db.prepare('SELECT id FROM variant_lookup WHERE figure_id = ? AND letter = ?').get(fig.id, f.variant);
      if (!v) throw new Error(`${f.code} variant ${f.variant} not found`);
      vid = v.id;
    }
    db.prepare('UPDATE figures SET has_convention = 1, convention_variant_id = ? WHERE id = ?').run(vid, fig.id);
    db.prepare('UPDATE figure_accessories SET retail_only = 0 WHERE figure_id = ?').run(fig.id);
    for (const code of f.retailOnly) {
      const n = db.prepare(`UPDATE figure_accessories SET retail_only = 1 WHERE figure_id = ?
        AND accessory_id = (SELECT id FROM accessories WHERE accessory_code = ?)`).run(fig.id, code).changes;
      if (n !== 1) throw new Error(`${f.code} has no blueprint row for ${code}`);
    }
    out.push(`${fig.code_name} (${f.code})${f.variant ? ' v' + f.variant : ''}: ${f.retailOnly.length} retail-only`);
  }
  return out;
});

console.log('✓ Convention checkbox enabled —\n  ' + run().join('\n  '));
