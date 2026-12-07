// shared/completeness.js — accessory completeness math, shared by the browser
// client (web/src/store.js) and the server (server/export-xlsx.mjs). Pure
// functions over plain arrays/objects only — no DOM/XHR/Node dependencies — so
// the same file imports cleanly from both a Vite bundle and a Node ESM module.
//
// Blueprint items are [name, quantity_required, accessory_id, group_id, release_context, match_key, color, variantLetter, splitOf, retailOnly, shared].
// Three axes restructure the flat list (see PARTS_BIN.md "Accessory completeness model" + ACCESSORY_GROUPS.md):
//   group_id    — interchangeable variants ("own any one" satisfies the slot)
//   match_key   — when 2+ group_id slots have members sharing a match_key, those
//                 slots must resolve to the SAME key together (e.g. Firefly's
//                 light-green gun only counts alongside the light-green radio)
//   release_context — only 'retail' counts toward completion; convention/mail_in/
//                      bonus items are tracked but never block Complete
// variantLetter (index 7) is a fourth, orthogonal axis: when set, the row only
// applies to instances pinned to that production variant (e.g. Blocker's Visor
// is 'B'-only — see ACCESSORY_GROUPS.md "variant_id"). Unlike the three axes
// above, this isn't handled inside clusterBlueprint() — it's instance-specific,
// so callers filter with bpForVariant() BEFORE handing bp to any function below.
// Scope a figure's full blueprint down to the rows that apply to one instance's
// production variant — rows with no variantLetter apply everywhere. Call this
// before bpReq/instOwn/instPct/instWhole/missingList/clusterBlueprint/orderedBlueprint
// whenever bp is being used for a specific owned (or about-to-be-added) copy.
//
// splitOf (index 8, migration 022) marks a piece of a splittable parent (e.g.
// Gung-Ho v2's Rank and Stripes decal sheet). Splitting is per copy, so it is
// handled here too. Pass the copy's `splits` (parent accessory ids). Pieces
// show only on copies that split their parent; the parent shows only on copies
// that didn't. Without a copy (catalog views, a new copy in Add Figure) nothing
// is split.
//
// retailOnly (index 9, migration 025) marks gear that wasn't offered with a
// figure's convention release. Pass `convention` = the copy's Convention checkbox
// (instances.is_convention): a convention copy doesn't owe those rows.
export function bpForVariant(bp, variantLetter, splits, convention) {
  const split = new Set(splits || []);
  return (bp || []).filter((a) => (!a[7] || a[7] === variantLetter)
    && (a[8] ? split.has(a[8]) : !split.has(a[2]))
    && !(convention && a[9]));
}
// shared (index 10, migration 027) marks a part a multi-pack shipped ONE of for the
// whole pack (Tomax & Xamot's Sky Hook + String). A copy paired into an instance pack
// (instances.pack_id) is credited with its pack-mates' units of that accessory; an
// unpaired copy owes its own. Like bpForVariant this is per copy, so callers fold it in
// first: pass withBorrowed(acc, packBorrowed(bp, mates)) as `acc` to the functions below.
// `mates` = [{ id, bp, acc }] — each pack-mate's id, own (variant-scoped) blueprint and
// own units. Names can differ between figures, so rows are matched by accessory_id.
// Returns { name: { units, from: [mate ids holding it] } } for this copy's shared rows.
export function packBorrowed(bp, mates) {
  const out = {};
  if (!mates || !mates.length) return out;
  for (const a of bp || []) {
    if (!a[10]) continue;
    let units = 0; const from = [];
    for (const m of mates) {
      const row = (m.bp || []).find((r) => r[2] === a[2] && r[10]);
      const n = row ? (m.acc && m.acc[row[0]]) || 0 : 0;
      if (n > 0) { units += n; from.push(m.id); }
    }
    if (units > 0) out[a[0]] = { units, from };
  }
  return out;
}
export function withBorrowed(acc, borrowed) {
  const keys = Object.keys(borrowed || {});
  if (!keys.length) return acc || {};
  const out = { ...(acc || {}) };
  keys.forEach((n) => { out[n] = (out[n] || 0) + borrowed[n].units; });
  return out;
}
export function clusterBlueprint(bp) {
  const retail = (bp || []).filter((a) => !a[4] || a[4] === 'retail');
  const groupMap = new Map(); // group_id -> items[]
  const solo = [];
  for (const a of retail) {
    if (a[3] != null) {
      if (!groupMap.has(a[3])) groupMap.set(a[3], []);
      groupMap.get(a[3]).push(a);
    } else solo.push(a);
  }
  const groups = [...groupMap.values()];
  const matched = groups.filter((members) => members.some((m) => m[5] != null));
  const plain = groups.filter((members) => !members.some((m) => m[5] != null));
  return { solo, groups, matched, plain };
}
// Group members honor quantity_required: a member only satisfies its slot once
// you own its full count, and the count must come from ONE member — 2 of the
// same pick-one option, not 1 of each (Metal-Head's 2 Missile Packs are both
// small-hole or both large-hole; Rock 'N Roll v4's 2 Missiles are both yellow
// or both purple). Was a bare "owned > 0" check until 2026-10-26, which let a
// single missile pass for a pair. Every q=1 group behaves exactly as before.
const memberQty = (m) => m[1] || 1;
const memberMet = (m, acc) => (acc[m[0]] || 0) >= memberQty(m);
export function slotQty(members) { return Math.max(...members.map(memberQty)); }
// Is there one match_key value K such that every matched slot's K-tagged member is owned (in full)?
export function matchedSetSatisfied(matched, acc) {
  if (matched.length === 0) return true;
  const keys = new Set();
  matched.forEach((members) => members.forEach((m) => { if (m[5] != null) keys.add(m[5]); }));
  for (const k of keys) {
    if (matched.every((members) => members.some((m) => m[5] === k && memberMet(m, acc)))) return true;
  }
  return false;
}
// A plain slot counts like a solo row of slotQty units, credited from whichever
// single member you hold the most of.
function plainUnits(members, acc) { return Math.max(...members.map((m) => Math.min(acc[m[0]] || 0, memberQty(m)))); }
export function bpReq(bp) {
  const { solo, plain, matched } = clusterBlueprint(bp);
  return solo.reduce((s, a) => s + a[1], 0) + plain.reduce((s, members) => s + slotQty(members), 0) + (matched.length > 0 ? 1 : 0);
}
export function instOwn(bp, acc) {
  const { solo, plain, matched } = clusterBlueprint(bp);
  const soloOwn = solo.reduce((s, [n, q]) => s + Math.min(acc[n] || 0, q), 0);
  const plainOwn = plain.reduce((s, members) => s + plainUnits(members, acc), 0);
  return soloOwn + plainOwn + (matched.length > 0 && matchedSetSatisfied(matched, acc) ? 1 : 0);
}
export function instPct(bp, acc) { const r = bpReq(bp); return r ? Math.round(instOwn(bp, acc) / r * 100) : 100; }
export function instWhole(bp, acc) {
  const { solo, plain, matched } = clusterBlueprint(bp);
  return solo.every(([n, q]) => (acc[n] || 0) >= q)
    && plain.every((members) => members.some((m) => memberMet(m, acc)))
    && matchedSetSatisfied(matched, acc);
}
// Shared label rule (matches the locked reference _archive/subgroup-wire-v2.jsx):
// text before the first "(" is the slot label; the option label is the FULL
// name, comma-joined with whatever's inside "(...)" — e.g. "Submachine Gun
// (light green)" -> "Submachine Gun, light green" — so an option always reads
// the same as the original CSV/DB text instead of collapsing to just the
// qualifier (2026-07-21: was dropping the base name entirely, so a group of
// otherwise-identical options — Firefly's two "Submachine Gun"s — showed only
// "light green"/"dull green" with no indication of what the item even was).
// disambiguateNames (blueprint-names.js) can append a second "(color)" paren
// on top of an existing one (e.g. "Helmet (with holes)" -> "Helmet (with
// holes) (bright green)") — join every paren so two options never collapse
// onto the same displayed label.
export function groupLabel(items) { const m = items[0][0].match(/^(.*?)\s*\(/); return m ? m[1].trim() : items[0][0]; }
export function optLabel(name) {
  const parts = [...name.matchAll(/\(([^)]+)\)/g)].map((m) => m[1]);
  if (!parts.length) return name;
  const base = name.slice(0, name.indexOf('(')).trim();
  return [base, ...parts].join(', ');
}
// Damaged share across the FULL blueprint (retail + group + non-retail alike) —
// condition is orthogonal to what counts toward Complete, so it isn't run
// through clusterBlueprint. 0 when nothing's owned yet.
export function accDamagePct(bp, acc, accDamage) {
  let owned = 0, damaged = 0;
  (bp || []).forEach(([n]) => { owned += acc[n] || 0; damaged += (accDamage && accDamage[n]) || 0; });
  return owned ? damaged / owned : 0;
}
export function missingList(bp, acc) {
  const { solo, plain, matched } = clusterBlueprint(bp);
  const soloMissing = solo.filter(([n, q]) => (acc[n] || 0) < q).map(([n, q]) => q > 1 ? `${n} ${acc[n] || 0}/${q}` : n);
  const plainMissing = plain.filter((members) => !members.some((m) => memberMet(m, acc)))
    .map((members) => {
      const opts = members.map((m) => optLabel(m[0])).join(' or ');
      const q = slotQty(members);
      return q > 1 ? `${opts} ${plainUnits(members, acc)}/${q}` : opts;
    });
  const matchedMissing = (matched.length > 0 && !matchedSetSatisfied(matched, acc))
    ? [matched.map((members) => groupLabel(members)).join(' & ') + ' (matching color)']
    : [];
  return [...soloMissing, ...plainMissing, ...matchedMissing];
}
