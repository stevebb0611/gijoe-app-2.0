// app-detail.jsx — adapter (catalog ⋈ live store) + shared widgets + the
// flip-card detail modal (FIGURE front / CONDITION back), all wired to JoeStore
// so every tick, grade, MOC flag, note, file-card and rebalance PERSISTS.
import React from 'react';
import { createPortal } from 'react-dom';
import { JoeStore, JoeData } from './store.js';
import { clusterBlueprint, matchedSetSatisfied, bpReq, bpForVariant, slotQty } from '../../shared/completeness.js';
import { physicalGrade, paintGrade, dmEmpty, DamageMap, GradeBadge } from './damage-map.jsx';
import { AccessoryList, orderedBlueprint } from './accessory-groups.jsx';
import { AccSwatch } from './acc-colors.jsx';
import { VersionChip, VariantBadge, EditionTag, SetTag, SubGroupTag } from './fig-identity.jsx';
import { formatYear, sectionOf, CONVENTION_SECTION, yearSlices } from './fig-identity.js';
import { FileCardRow, FileCardTell, FileCardColorInput, FileCardGrade } from './filecards.jsx';
import { LINE, factionByKey, facProps } from '../../shared/line-profile.js';

const INV_CAT = JoeData.CAT || [];
const INV_CAT_BY_ID = new Map(INV_CAT.map(f => [f.id, f]));

// ---------------------------------------------------------------------------
// View-model: merge a catalog entry with its current ownership.
// Exposes the fields the rich row/card/modal components read.
// ---------------------------------------------------------------------------
//
// `slice` ({ year, letters } from yearSlices()) narrows the view to one release
// year's production variants — the row shows only those letters' copies, but
// each copy keeps its figure-wide No. so numbering matches the detail modal.
function fvm(cf, edition = 'retail', slice = null) {
  const full = JoeData.figureSummary(cf.id, edition);
  let sum = full;
  if (full && slice) {
    const copies = full.copies.filter(c => slice.letters.has(c.variant || ''));
    sum = { ...full, copies, owned: copies.length, whole: copies.filter(c => c.whole).length,
      bestPct: copies.length ? Math.max(...copies.map(c => c.pct)) : 0 };
  }
  // A convention row limited to one letter (cf.convention.variant) shows just that letter.
  const convLetter = edition === 'convention' && cf.convention && cf.convention.variant;
  const vars = slice ? (cf.variants || []).filter(v => slice.letters.has(v.letter))
    : convLetter ? (cf.variants || []).filter(v => v.letter === convLetter) : (cf.variants || []);
  const owned = sum ? sum.owned : 0;
  const bp = cf.blueprint || [];
  const agg = {};
  if (sum) sum.copies.forEach(c => { for (const k in c.acc) agg[k] = (agg[k] || 0) + (c.acc[k] || 0); });
  // acc = [name, required, owned-capped-at-required] (the best achievable copy)
  const acc = bp.map(([n, q]) => [n, q, Math.min(agg[n] || 0, q)]);
  return {
    id: cf.id, name: cf.name, year: slice ? slice.year : sectionOf(cf), faction: cf.faction, subGroup: cf.subGroup || null,
    version: cf.ver ? 'v' + cf.ver : '',
    fullName: cf.fullName || null,
    variants: vars.length,
    coo: cf.coo || [],
    fileCards: cf.fileCards || [],
    sets: cf.sets || [],
    specialty: cf.role || '', variant: cf.role || '', vehicle: cf.vehicle || null,
    image: cf.image || null,
    releaseContext: cf.releaseContext || 'retail',
    conventionKind: cf.conventionKind || null,
    masterNotes: cf.masterNotes || '',
    owned, acc, blueprint: bp,
    _cf: cf, _sum: sum, _edition: edition, _slice: slice, _vars: vars,
    _narrowed: !!(slice || convLetter) && (cf.variants || []).length > 1,
  };
}

// best single-copy parts (drives single-row bars + ghost need)
function figParts(fig) {
  let req = 0, own = 0;
  fig.acc.forEach(([, r, o]) => { req += r; own += Math.min(o, r); });
  return { req, own, pct: req ? Math.round(own / req * 100) : 100 };
}

// ---- rebalance engine (REAL, against live per-copy data) ----
// Built on the same clusterBlueprint() slots store.js already uses to decide
// what counts as "whole" (shared/completeness.js) — a group_id is "own any one
// member satisfies the slot" and a match_key set is ONE combined requirement
// across 2+ group_id slots. The old version pooled every raw blueprint row
// independently, so a production-variant option nobody owns (e.g. Duke's
// "Helmet (with holes)") zeroed out the whole rebalance calc for that figure —
// see the PartsBin "Rebalance" chip fix, 2026-07-12.
function buildSlots(bp) {
  const { solo, plain, matched } = clusterBlueprint(bp);
  const slots = solo.map(([n, q]) => ({ kind: 'solo', names: [n], qty: q }));
  plain.forEach((members) => slots.push({ kind: 'plain', names: [...new Set(members.map((m) => m[0]))], qty: slotQty(members) }));
  if (matched.length) slots.push({ kind: 'matched', groups: matched });
  return slots;
}
function poolOf(names, copies) {
  const pool = {}; names.forEach((n) => { pool[n] = copies.reduce((s, c) => s + (c.acc[n] || 0), 0); });
  return pool;
}
// every match_key value shared across the matched slot's groups, ranked by how
// many copies it could complete (bounded by whichever group has the least of it)
function matchedCapacities(slot, pool) {
  const keys = new Set();
  slot.groups.forEach((g) => g.forEach((m) => { if (m[5] != null) keys.add(m[5]); }));
  const caps = [];
  keys.forEach((k) => {
    let min = Infinity;
    slot.groups.forEach((g) => {
      // whole copies' worth, not raw units — 3 missiles at qty 2 only fill 1 copy
      const have = g.filter((m) => m[5] === k).reduce((s, m) => s + Math.floor((pool[m[0]] || 0) / (m[1] || 1)), 0);
      min = Math.min(min, have);
    });
    if (min !== Infinity) caps.push({ key: k, cap: min });
  });
  caps.sort((a, b) => b.cap - a.cap);
  return caps;
}
// how many additional whole copies this one slot alone could supply, capped at `cap`
function slotCapacity(slot, pool, cap) {
  if (slot.kind === 'solo') return Math.min(cap, Math.floor((pool[slot.names[0]] || 0) / slot.qty));
  if (slot.kind === 'plain') return Math.min(cap, slot.names.reduce((s, n) => s + Math.floor((pool[n] || 0) / slot.qty), 0));
  const caps = matchedCapacities(slot, pool);
  return Math.min(cap, caps.length ? caps[0].cap : 0);
}
function slotSatisfiedOnCopy(slot, acc) {
  if (slot.kind === 'solo') return (acc[slot.names[0]] || 0) >= slot.qty;
  if (slot.kind === 'plain') return slot.names.some((n) => (acc[n] || 0) >= slot.qty);
  return matchedSetSatisfied(slot.groups, acc);
}
// classic per-name redistribution for a solo slot: the first `maxWhole` copies
// get up to `qty` units each, everyone else donates surplus, any leftover
// conserves onto the last copy.
function applySoloTarget(name, qty, copies, maxWhole, pool, target) {
  let left = pool[name] || 0;
  copies.forEach((c, i) => { const give = i < maxWhole ? Math.min(qty, left) : 0; target[i][name] = give; left -= give; });
  for (let i = maxWhole; i < copies.length && left > 0; i++) { const give = Math.min(qty, left); target[i][name] = (target[i][name] || 0) + give; left -= give; }
  if (left > 0 && copies.length) target[copies.length - 1][name] = (target[copies.length - 1][name] || 0) + left;
}
// "own any one of these names" redistribution: any copy in `receivers` lacking
// a member gets `qty` units of ONE member donated from wherever there are
// spares (topping up what it already holds first). Copies in `keepSet` that
// already have a member keep exactly `qty` of it; every other copy can be
// stripped bare (it isn't being targeted to end up whole via this slot).
// qty > 1 is a pick-one slot needing a pair (Metal-Head's Missile Packs) —
// never split across members or copies; see completeness.js memberMet.
function applyPoolTarget(names, copies, keepSet, receivers, target, qty = 1) {
  copies.forEach((c, i) => names.forEach((n) => { if (target[i][n] == null) target[i][n] = c.acc[n] || 0; }));
  const has = (i) => names.some((n) => target[i][n] >= qty);
  const donors = [];
  copies.forEach((c, j) => {
    let keepName = keepSet.has(j) ? names.find((n) => target[j][n] >= qty) : null;
    names.forEach((n) => {
      for (let u = n === keepName ? qty : 0; u < target[j][n]; u++) donors.push({ j, n });
    });
  });
  receivers.forEach((i) => {
    if (has(i)) return;
    // most-held first, then earliest donor — at qty 1 that's exactly the old donors.shift() pick
    const firstDonor = (n) => { const k = donors.findIndex((d) => d.n === n && d.j !== i); return k < 0 ? Infinity : k; };
    const byHeld = [...names].sort((a, b) => ((target[i][b] || 0) - (target[i][a] || 0)) || (firstDonor(a) - firstDonor(b)));
    for (const n of byHeld) {
      const need = qty - (target[i][n] || 0);
      const avail = donors.filter((d) => d.n === n && d.j !== i);
      if (avail.length < need) continue;
      avail.slice(0, need).forEach((d) => { donors.splice(donors.indexOf(d), 1); target[d.j][n] -= 1; });
      target[i][n] = qty;
      for (let k = donors.length - 1; k >= 0; k--) if (donors[k].j === i && donors[k].n === n) donors.splice(k, 1);
      return;
    }
  });
}
function diffMoves(names, copies, target) {
  const moves = [];
  names.forEach((n) => {
    const donors = [], receivers = [];
    copies.forEach((c, i) => {
      const cur = c.acc[n] || 0, tgt = target[i][n] || 0;
      if (cur > tgt) donors.push({ i, qty: cur - tgt });
      else if (tgt > cur) receivers.push({ i, qty: tgt - cur });
    });
    let di = 0;
    receivers.forEach(r => {
      let need = r.qty;
      while (need > 0 && di < donors.length) {
        const d = donors[di]; const take = Math.min(need, d.qty);
        moves.push({ part: n, qty: take, from: copies[d.i].no, to: copies[r.i].no });
        need -= take; d.qty -= take; if (d.qty === 0) di++;
      }
    });
  });
  return moves;
}
function figState(fig) {
  const edition = fig._edition || 'retail';
  const sum = fig._sum || JoeData.figureSummary(fig.id, edition);
  const bp = fig.blueprint || (fig._cf && fig._cf.blueprint) || [];
  // The rebalance/pooling machinery below assumes every loose copy owes the
  // SAME blueprint — true for group_id/match_key/release_context, but not for
  // a variant-scoped row (ACCESSORY_GROUPS.md "variant_id"): a v1 B-only Visor
  // can't be "moved onto" a v1 A copy, and pooling it in would corrupt the
  // optimal-whole-copy math the same way a shared item across mixed variants
  // would. Simplest correct fix: variant-scoped rows sit out of rebalance
  // entirely (per-copy completeness above still requires/shows them correctly
  // via bpForVariant — this only affects the ⚖ suggestion engine).
  // Split sheets and their pieces (migration 022) sit out too — which of the
  // two a copy shows depends on that copy's own split state.
  const splitParents = new Set(bp.map((row) => row[8]).filter(Boolean));
  const copies = sum ? sum.copies : [];
  // Editions never pool together (each is its own list). Convention copies don't
  // owe retail-only rows (migration 025), so those sit out of a convention pool.
  const rebalanceBp = bp.filter((row) => !row[7] && !row[8] && !splitParents.has(row[2]) && !(edition === 'convention' && row[9]));
  const owned = copies.length;
  const reqPer = bpReq(bp);
  const instances = copies.map(c => {
    const bpv = bpForVariant(bp, c.variant, c.splits, c.convention);
    return {
      id: c.id, no: c.no, own: c.own, req: c.req, pct: c.pct, whole: c.whole, missing: c.missing, moc: !!c.moc,
      have: c.moc ? bpv.map(([, q]) => q) : bpv.map(([n, q]) => Math.min((c.effAcc || c.acc)[n] || 0, q)),
    };
  });
  const currentWhole = instances.filter(i => i.whole).length;

  // ---- rebalance runs ONLY over loose copies — sealed (MOC) parts can't move, and a
  // Master Collection keeper (★, incl. one flagged ⇡ upgrade wanted) is never raided
  // for parts or used as a dumping ground (Q25 Part A). Excluded copies still count
  // toward currentWhole above and toward optimalWhole below if they're already whole —
  // unlike MOC, a starred copy can be incomplete, so count, don't assume.
  // A copy in an instance pack (migration 027, Q26) sits out the same way: its shared
  // part covers a pack-mate, so moving it would break the other figure's copy. ----
  const sitsOut = (c) => c.moc || c.masterCollection || !!c.packId;
  const loose = copies.filter(c => !sitsOut(c));
  const excludedWhole = copies.filter(c => sitsOut(c) && c.whole).length;
  const looseWhole = loose.filter(c => c.whole).length;

  const slots = buildSlots(rebalanceBp);
  const allNames = [...new Set(rebalanceBp.map(([n]) => n))]; // every row, incl. non-retail + unused group members — for pooling + the write-back below
  const pool = poolOf(allNames, loose);
  const optimalLoose = slots.length === 0 ? loose.length
    : (loose.length ? Math.min(loose.length, ...slots.map((s) => slotCapacity(s, pool, loose.length))) : 0);
  const optimalWhole = optimalLoose + excludedWhole;

  const target = loose.map(() => ({}));
  if (loose.length) {
    const keep = new Set(); const receivers = [];
    for (let i = 0; i < optimalLoose && i < loose.length; i++) { keep.add(i); receivers.push(i); }
    slots.forEach((s) => {
      if (s.kind === 'solo') applySoloTarget(s.names[0], s.qty, loose, optimalLoose, pool, target);
      else if (s.kind === 'plain') applyPoolTarget(s.names, loose, keep, receivers, target, s.qty);
      else {
        const best = matchedCapacities(s, pool)[0];
        if (best) s.groups.forEach((g) => {
          const keyed = g.filter((m) => m[5] === best.key);
          applyPoolTarget(keyed.map((m) => m[0]), loose, keep, receivers, target, slotQty(keyed));
        });
      }
    });
    // non-retail rows and any group member that wasn't this figure's chosen
    // colorway/variant never move — carry them over untouched so applyRebalance's
    // write-back below doesn't wipe ownership it never meant to touch
    allNames.forEach((n) => loose.forEach((c, i) => { if (target[i][n] == null) target[i][n] = c.acc[n] || 0; }));
  }
  const moves = optimalLoose > looseWhole ? diffMoves(allNames, loose, target) : [];

  // ---- best-partial: when NO new whole copy is possible, consolidate scattered
  // parts onto one loose copy to make it as complete as it can be (e.g. 3/6 → 5/6).
  // Only offered when whole-copy `moves` is empty — completing a copy always wins. ----
  let partial = null;
  if (moves.length === 0 && loose.length > 1 && slots.length) {
    const includable = slots.filter((s) => slotCapacity(s, pool, 1) >= 1); // slots that fit FULLY on one copy
    const maxPartial = includable.length;
    const partsHad = (c) => includable.filter((s) => slotSatisfiedOnCopy(s, c.acc)).length;
    let targetIdx = 0, best = -1;
    loose.forEach((c, i) => { const n = partsHad(c); if (n > best) { best = n; targetIdx = i; } }); // fewest moves
    if (maxPartial > best) {
      const ptarget = loose.map(c => ({ ...c.acc }));
      const vcopies = ptarget.map((acc) => ({ acc }));
      includable.forEach((s) => {
        if (slotSatisfiedOnCopy(s, ptarget[targetIdx])) return;
        if (s.kind === 'solo') {
          const [n] = s.names, q = s.qty;
          let need = q - (ptarget[targetIdx][n] || 0);
          for (let i = 0; i < loose.length && need > 0; i++) {
            if (i === targetIdx) continue;
            const give = Math.min(need, ptarget[i][n] || 0);
            ptarget[i][n] -= give; ptarget[targetIdx][n] = (ptarget[targetIdx][n] || 0) + give; need -= give;
          }
        } else if (s.kind === 'plain') {
          applyPoolTarget(s.names, vcopies, new Set(), [targetIdx], ptarget, s.qty);
        } else {
          const bestKey = matchedCapacities(s, pool)[0];
          if (bestKey) s.groups.forEach((g) => {
            const keyed = g.filter((m) => m[5] === bestKey.key);
            applyPoolTarget(keyed.map((m) => m[0]), vcopies, new Set(), [targetIdx], ptarget, slotQty(keyed));
          });
        }
      });
      const pmoves = diffMoves(allNames, loose, ptarget);
      if (pmoves.length) partial = { moves: pmoves, target: ptarget, from: best, to: maxPartial, reqCount: slots.length, targetNo: loose[targetIdx].no };
    }
  }

  return { owned, reqPer, instances, currentWhole, optimalWhole,
    completeNow: currentWhole > 0, completable: optimalWhole > 0, moves, target, partial, _copies: loose, _bp: rebalanceBp };
}
function applyRebalance(catalogId, mode, edition = 'retail') {
  const cf = INV_CAT_BY_ID.get(catalogId); if (!cf) return;
  const st = figState({ id: catalogId, _cf: cf, _edition: edition });
  const plan = mode === 'partial' ? st.partial : { target: st.target, moves: st.moves };
  if (!plan || !plan.moves || !plan.moves.length) return;
  st._copies.forEach((c, i) => {
    const accMap = {}; st._bp.forEach(([n]) => { accMap[n] = plan.target[i][n] || 0; });
    JoeStore.updateInstance(c.id, { acc: accMap });
  });
}

// ---- swap-for-clean opportunities (⚖ Rebalance, third kind) ----
// An owned copy holding a damaged unit of an accessory the Parts Bin has a
// clean spare of. Resolved by accessory_id, scoped through this copy's own
// blueprint row (bpForVariant) — the same scoping server/instances.js
// swapAccessoryForClean enforces on the write side — so a same-named
// accessory belonging to a DIFFERENT figure (e.g. two unrelated "Backpack"
// rows, each its own accessory_id) never counts as a false match. This is
// deliberately NOT folded into figState()'s pooling math above: that engine
// only ever reasons about unit counts (c.acc[n]), never condition, and a
// swap changes condition without touching any count.
function buildSwaps() {
  const swaps = [];
  const ownedIds = [...new Set(JoeStore.get().instances.map(i => i.catalogId))];
  ownedIds.forEach(id => {
    const cf = INV_CAT_BY_ID.get(id); if (!cf) return;
    const bp = cf.blueprint || []; if (!bp.length) return;
    JoeData.editionSummaries(id).forEach(sum => sum.copies.forEach(c => {
      if (c.moc) return; // sealed — no per-unit damage tracked, nothing to swap
      const bpv = bpForVariant(bp, c.variant, c.splits, c.convention);
      bpv.forEach(([name, , accessoryId]) => {
        const damaged = (c.accDamage && c.accDamage[name]) || 0;
        if (damaged > 0) swaps.push({ instanceId: c.id, catalogId: id, edition: sum.edition, no: c.no, accessory: name, accessoryId });
      });
    }));
  });
  return swaps;
}

// Caps raw swap opportunities against actual bin stock — two damaged copies
// of the same accessory can't both claim the bin's one clean spare. Same
// "decrement as you assign" idiom buildSuggestions() (parts-bin.jsx) uses
// for pull-to-complete.
function swapSuggestions() {
  const bin = JoeStore.binEntries();
  const remaining = {};
  bin.forEach(e => { remaining[e.id] = e.qty - (e.damaged || 0); });
  const out = [];
  buildSwaps().forEach(s => {
    if ((remaining[s.accessoryId] || 0) > 0) { remaining[s.accessoryId] -= 1; out.push(s); }
  });
  return out;
}

// Applies every currently-available swap for one figure at once (the
// modal's APPLY SWAP button) — recomputes fresh from the live store rather
// than trusting the moves list the card rendered from, same as
// applyRebalance above.
function applySwaps(catalogId, edition = 'retail') {
  swapSuggestions().filter(s => s.catalogId === catalogId && s.edition === edition)
    .forEach(s => JoeStore.swapAccessoryForClean(s.instanceId, s.accessory));
}

// Roster counts by PRODUCTION VARIANT, not by catalog figure — a true complete
// year means owning every variant, not just one copy of each code name (e.g.
// 1982's 16 code names carry 43 variants between them). Every figure carries
// >=1 variants[] entry (single-variant figures get one with letter '' — see
// server/catalog.js), so this generalizes cleanly to figures with no variant
// data authored yet (they just count as a single slot, same as before).
//
// Sections (2026-12-04): a year/Special Release section is every catalog figure
// whose sectionOf() lands there, counted on its retail copies. The Convention
// section adds one slot per convention-capable retail figure (cf.convention,
// limited to its variant), counted on that figure's convention copies.
//
// A figure whose letters span years (yearSlices) contributes only the letters —
// and their copies — that belong to this year.
function yearParts(yearNum) {
  const roster = [];
  INV_CAT.forEach(cf => {
    const slices = yearSlices(cf);
    if (!slices) { if (sectionOf(cf) === yearNum) roster.push({ cf, edition: 'retail', slots: null }); return; }
    const sl = slices.find(s => s.year === yearNum);
    if (sl) roster.push({ cf, edition: 'retail', slots: (cf.variants || []).filter(v => sl.letters.has(v.letter)), letters: sl.letters });
  });
  if (yearNum === CONVENTION_SECTION) {
    INV_CAT.filter(cf => cf.convention).forEach(cf => roster.push({ cf, edition: 'convention',
      slots: cf.convention.variant ? [{ letter: cf.convention.variant }] : null }));
  }
  let figs = 0, owned = 0, completeNow = 0, ownedInstances = 0;
  roster.forEach(({ cf, edition, slots: only, letters }) => {
    const s = JoeData.figureSummary(cf.id, edition);
    const inSlice = (c) => !letters || letters.has(c.variant || '');
    ownedInstances += s ? s.copies.filter(inSlice).length : 0; // raw physical-copy count, duplicates included
    const slots = only || ((cf.variants && cf.variants.length) ? cf.variants : [{ letter: '' }]);
    figs += slots.length;
    slots.forEach(({ letter }) => {
      const copiesOfVariant = s ? s.copies.filter(c => (c.variant || '') === (letter || '')) : [];
      if (copiesOfVariant.length > 0) {
        owned++;
        if (copiesOfVariant.some(c => c.whole)) completeNow++;
      }
    });
  });
  // Both meters are anchored to the SAME denominator (the full series roster,
  // e.g. 43 for 1982) per owner request — "Figures" is how much of the whole
  // series you own, "Complete" is how much of the whole series is whole, not
  // how much of what you've collected so far is whole. ownedInstances is a
  // separate, third metric — how many physical copies you actually have from
  // this year (duplicates count), independent of roster coverage.
  return { figs, owned, completeNow, ownedInstances, coverage: figs ? Math.round(owned / figs * 100) : 0, completion: figs ? Math.round(completeNow / figs * 100) : 0 };
}
function invTotals() {
  const t = JoeData.totals();
  return { inInventory: t.unique, instances: t.instances, complete: t.complete, wholeCopies: t.wholeCopies, retailCopies: t.retailCopies };
}

// Header "Complete" tile (OPEN_QUESTIONS.md F22): flips like the figure modal
// between the lineup (figures with a whole copy) and the shelf (every whole
// copy, duplicates included). The face is a per-viewer preference.
const COMPLETE_FACE_KEY = 'gijoe.completeTileFace';
function readCompleteFace() { try { return localStorage.getItem(COMPLETE_FACE_KEY) === 'all'; } catch { return false; } }
function CompleteTile({ t }) {
  const [all, setAll] = React.useState(readCompleteFace);
  const flip = () => setAll((v) => { const n = !v; try { localStorage.setItem(COMPLETE_FACE_KEY, n ? 'all' : 'unique'); } catch { /* storage blocked */ } return n; });
  return (
    <button type="button" className={"invk invk--flip" + (all ? " is-flipped" : "")} onClick={flip}
            aria-label={all ? "All Complete: " + t.wholeCopies + " of " + t.retailCopies : "Unique Complete: " + t.complete + " of " + t.inInventory}>
      <span className="invk-flip">
        <span className="invk-face invk-face--front" aria-hidden={all}>
          <span className="invk__v">{t.complete}<small>/{t.inInventory}</small></span><span className="invk__k">Unique Complete</span>
        </span>
        <span className="invk-face invk-face--back" aria-hidden={!all}>
          <span className="invk__v">{t.wholeCopies}<small>/{t.retailCopies}</small></span><span className="invk__k">All Complete</span>
        </span>
      </span>
      <svg className="invk-flipmark" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M12.6 6A5 5 0 0 0 3.6 4.6M3.4 10a5 5 0 0 0 9 1.4" />
        <path d="M13 2.4V6H9.4M3 13.6V10h3.6" />
      </svg>
    </button>
  );
}
function invMasterTotals() {
  return JoeData.masterTotals();
}

// ---------------------------------------------------------------------------
// Shared low-fi widgets
// ---------------------------------------------------------------------------
// Team pill — text + color from the line profile (shared/lines/*.js `tag`/`color`).
function FactionTag({ faction, mini }) {
  const p = facProps(faction, "wf-fac");
  return <span className={p.className + (mini ? " wf-fac--mini" : "")} style={p.style}>{factionByKey(faction).tag}</span>;
}
// Compact military-badge motif for the Master Collection nav chip — layered
// gold/paper/ink rings + a single gold star, echoing the per-instance star
// toggle (app-detail.jsx's inv-cardhd__master) at header-KPI scale. A 32-unit
// viewBox scales crisply via width/height, unlike the original design
// reference's absolutely-positioned 150px prototype (see MASTER_COLLECTION.md).
function MasterBadge({ size = 26 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="mcbadge">
      <circle cx="16" cy="16" r="15" fill="var(--gold)" />
      <circle cx="16" cy="16" r="13" fill="var(--paper)" />
      <circle cx="16" cy="16" r="11" fill="var(--ink)" />
      <path d="M16 8.2l2.2 4.6 5 .6-3.7 3.5 1 5-4.5-2.5-4.5 2.5 1-5-3.7-3.5 5-.6z" fill="var(--gold)" />
    </svg>
  );
}
// previewPct (optional): renders a second wedge past the current pct's arc,
// in a distinct shade, showing where this copy would land if one more unit
// got added right now — e.g. Parts Bin's "move to figure" rows, so a
// scarce-part decision shows the actual before/after, not just a bare link.
// Gold for "closer but not done", green (the same --ok used for a finished
// ring) when the preview reaches 100%, so "this pull finishes it" reads at a
// glance.
function CompRing({ pct, size = 46, neutral, damagedPct = 0, previewPct = null }) {
  const done = pct === 100;
  const col = done ? "var(--ok)" : (neutral ? "var(--ink-soft)" : "var(--accent)");
  const dmgEnd = pct * 3.6 * Math.min(Math.max(damagedPct, 0), 1);
  const hasPreview = previewPct != null && previewPct > pct;
  const previewCol = previewPct === 100 ? "var(--ok)" : "var(--gold)";
  return (
    <div className="wf-ring" style={{ width: size, height: size, background: `conic-gradient(${col} ${pct * 3.6}deg, var(--ring-track) 0)` }}>
      {dmgEnd > 0 && <div className="wf-ring__dmg" style={{ "--dmg-end": dmgEnd + "deg" }} title="Some owned accessories are marked damaged"></div>}
      {hasPreview && (
        <div className="wf-ring__preview"
             style={{ "--prev-start": (pct * 3.6) + "deg", "--prev-end": (previewPct * 3.6) + "deg", "--prev-col": previewCol }}
             title={"Would move from " + pct + "% to " + previewPct + "% complete"}></div>
      )}
      <div className="wf-ring__hole"><span className="wf-ring__pct" style={{ fontSize: Math.max(9, Math.round(size * 0.32)) }}>{pct}<small>%</small></span></div>
    </div>
  );
}
function CompBar({ pct, height = 8 }) {
  const done = pct === 100;
  return <div className="wf-bar" style={{ height }}><div className={"wf-bar__fill" + (done ? " is-done" : "")} style={{ width: Math.max(pct, 2) + "%" }}></div></div>;
}
function PhotoSlot({ className, src }) {
  const [failed, setFailed] = React.useState(false);
  if (src && !failed) {
    return (
      <div className={"wf-photo " + (className || "")}>
        <img className="wf-photo__img" src={src} alt="" onError={() => setFailed(true)} />
      </div>
    );
  }
  return <div className={"wf-photo " + (className || "")}><span className="wf-photo__tag">FIG. PHOTO</span></div>;
}
function StockBar({ pct }) {
  const done = pct === 100;
  return <div className="inv-bar"><div className={"inv-bar__fill" + (done ? " is-done" : "")} style={{ width: Math.max(pct, 2) + "%" }}></div></div>;
}

// Accessory checklist — one box per required unit. 1 row for 1–3, two rows for 4+.
function boxLayout(req) {
  const rows = req <= 3 ? 1 : 2;
  const cols = rows === 1 ? req : Math.ceil(req / 2);
  return { rows, cols, empty: cols * rows - req };
}
// color (added 2026-07-03, see acc-colors.jsx) renders as an AccSwatch beside
// the name — decoration only, never gates the checkbox fill (see rule #5 in
// acc-colors.jsx's header).
// moveTargets is null when this list doesn't support moving at all (e.g. only
// one owned copy exists) — the 4th grid column is omitted entirely in that
// case. When it's an array (possibly empty, e.g. every other copy is the
// wrong production variant for this accessory) the column is reserved so
// rows in the same list stay aligned, same "reserved even when empty"
// philosophy as .acc__box.is-spacer above — but the button itself is only
// live when there's a spare unit on this copy AND an eligible destination.
// dmgChecked follows the same "presence signals the column" convention —
// pass it (even as an all-false array) to show the ⚠ column, omit it where
// damage-marking doesn't apply (e.g. set-card.jsx's retailer-exclusive rows).
function boxCells(name, req, checked, onSet, dmgTitles) {
  const { rows, cols, empty } = boxLayout(req);
  const live = typeof onSet === 'function';
  const own = checked.reduce((s, c) => s + (c ? 1 : 0), 0);
  const cells = [];
  for (let i = 0; i < empty; i++) cells.push(<span key={"sp" + i} className="acc__box is-spacer" aria-hidden="true"></span>);
  for (let i = 0; i < req; i++) {
    const on = i < own;
    cells.push(
      <button key={i} type="button" className={"acc__box" + (on ? " is-on" : "")} disabled={!live}
              title={dmgTitles ? name + " · unit " + (i + 1) + (on ? " · damaged" : " · not damaged") : (req > 1 ? name + " · unit " + (i + 1) + " of " + req : name)}
              onClick={live ? () => onSet(i + 1 === own ? i : i + 1) : undefined}>✓</button>
    );
  }
  return { cells, cols, rows, own };
}

// How many loose units of blueprint row `a` the Parts Bin could fill on this
// copy right now (PARTS_BIN.md "A. Figure → Bin draws FROM the Bin") —
// capped by both the bin's stock and the row's remaining gap. Matches by
// accessory_id (a[2]), not name, since blueprint names can be disambiguated
// per figure (blueprint-names.js). A group_id pick-one slot already filled by
// another option (full count from one option, same rule as completeness.js)
// isn't a gap, so it offers nothing. ownedOf(name) and binQty(accessoryId)
// are passed in so the modal (saved copy) and Add Figure (unsaved wizard
// state) share the same rule.
function binPullAvail(a, bp, ownedOf, binQty) {
  const own = ownedOf(a[0]);
  if (own >= a[1]) return 0;
  if (a[3] != null && bp.some((r) => r[3] === a[3] && r[0] !== a[0] && ownedOf(r[0]) >= r[1])) return 0;
  return Math.min(binQty(a[2]), a[1] - own);
}

// binPull (optional) — { avail, onPull, pulled, onUndo }: avail > 0 shows an
// inline "pull from bin (N) ›" link under the name (see binPullAvail);
// pulled/onUndo is Add Figure's held-until-Finalize state, shown as a
// "N from bin · undo" note instead (the modal pulls immediately, so never
// passes it).
// held (optional) — { units, label }: a shared part a pack-mate holds (migration 027,
// Q26). It counts toward this row; the boxes stay this copy's own units.
function AccItem({ name, req, checked, onSet, color, tag, moveTargets, onMove, onSwapToBin, binPull, split, held,
                    dmgChecked, dmgOnSet, dmgNotes, dmgOnSetNotes, dmgUnitNotes, dmgOnSetUnitNotes, dmgExtra }) {
  const { cells, cols, rows, own } = boxCells(name, req, checked, onSet, false);
  const heldUnits = held ? held.units : 0;
  const done = own + heldUnits >= req;
  const hasDmg = dmgChecked != null;
  const dmgCount = hasDmg ? dmgChecked.reduce((s, c) => s + (c ? 1 : 0), 0) : 0;
  // dmgChecked can be shorter than own — Add Figure excludes units held as
  // Parts Bin pulls (they keep the bin's own damage state) — so gate on it
  const canDmg = hasDmg && own > 0 && dmgChecked.length > 0;
  // moveTargets is the "TO No." options (needs 2+ owned copies); onSwapToBin
  // needs neither — a single-copy figure can still swap a unit to the bin —
  // so the ⇄ column shows whenever either affordance applies, and both live
  // in the same popover, swap-to-bin listed last (see acc__movepop-bin below).
  // The column keys off the list supporting swap-to-bin, not this row owning
  // a unit — an unowned row on a single-copy figure still gets a disabled ⇄
  // so every row lines up (Barbecue v2's Fire Axe, 2026-10-30).
  const canMove = moveTargets != null && moveTargets.length > 0 && own > 0;
  const canSwapBin = typeof onSwapToBin === 'function' && own > 0;
  const canMoveCol = moveTargets != null || typeof onSwapToBin === 'function';
  const moveOrSwap = canMove || canSwapBin;
  const [moveOpen, setMoveOpen] = React.useState(false);
  const [moveQty, setMoveQty] = React.useState(1);
  const [dmgOpen, setDmgOpen] = React.useState(false);
  const dmgBtnRef = React.useRef(null);
  // Close both popovers once the row runs out of owned units — covers a unit
  // being un-owned (or moved away) while its popover is still open.
  React.useEffect(() => { if (own === 0) { setMoveOpen(false); setDmgOpen(false); } }, [own]);
  const openMove = () => { setDmgOpen(false); setMoveQty(1); setMoveOpen((v) => !v); };
  const openDmg = () => { setMoveOpen(false); setDmgOpen((v) => !v); };
  return (
    <div className={"acc" + (rows === 2 ? " is-stack" : "") + (done ? " is-done" : "") + (hasDmg ? " has-dmg" : "") + (canMoveCol ? " has-move" : "")}>
      <span className="acc__namewrap">
        {tag != null && <span className="acc__tag">{tag}</span>}<AccSwatch color={color} /><span className="acc__name">{name}</span>
        {binPull && (binPull.avail > 0 || binPull.pulled > 0) && (
          <span className="acc__bin">
            {binPull.pulled > 0 && (
              <span className="acc__bin-held">{binPull.pulled} from bin · <button type="button" className="acc__bin-undo" onClick={binPull.onUndo}>undo</button></span>
            )}
            {binPull.avail > 0 && (
              <button type="button" className="acc__bin-pull" title={"Move a loose " + name + " from the Parts Bin onto this copy"}
                      onClick={binPull.onPull}>pull from bin ({binPull.avail}) ›</button>
            )}
          </span>
        )}
        {split && (
          <span className="acc__bin">
            <button type="button" className="acc__bin-pull" title={split.title} onClick={split.onClick}>{split.label}</button>
          </span>
        )}
        {heldUnits > 0 && <span className="acc__bin"><span className="acc__bin-held">on {held.label}</span></span>}
      </span>
      <div className="acc__boxes" style={{ gridTemplateColumns: "repeat(" + cols + ", 22px)" }}>{cells}</div>
      <span className="acc__count">{Math.min(own + heldUnits, Math.max(req, own))}/{req}</span>
      {hasDmg && (
        <span className="acc__dmg">
          <button ref={dmgBtnRef} type="button" className={"acc__dmgbtn" + (dmgOpen ? " is-on" : "") + (dmgCount > 0 ? " has-damage" : "")} disabled={!canDmg}
                  title={canDmg ? "Mark units of " + name + " as damaged" : "No owned units to mark damaged"}
                  onClick={openDmg}>⚠</button>
          {dmgOpen && canDmg && (
            <DmgPopover anchorRef={dmgBtnRef} onRequestClose={() => setDmgOpen(false)}
                        name={name} count={own} checked={dmgChecked} onSet={dmgOnSet}
                        notes={dmgNotes} onSetNotes={dmgOnSetNotes}
                        unitNotes={dmgUnitNotes} onSetUnitNotes={dmgOnSetUnitNotes} extra={dmgExtra} />
          )}
        </span>
      )}
      {canMoveCol && (
        <span className="acc__move">
          <button type="button" className="acc__movebtn" disabled={!moveOrSwap}
                  title={moveOrSwap ? "Move or swap a unit of " + name : "No spare unit to move or swap"}
                  onClick={openMove}>⇄</button>
          {moveOpen && moveOrSwap && (
            <div className="acc__movepop">
              {canMove && (
                <span className="acc__movepop-row">
                  <span className="acc__movepop-lab">MOVE</span>
                  {own > 1 && (
                    <span className="acc__movepop-qty">
                      <button type="button" className="acc__movepop-step" disabled={moveQty <= 1}
                              onClick={() => setMoveQty((q) => Math.max(1, q - 1))}>−</button>
                      <b>{moveQty}</b>
                      <button type="button" className="acc__movepop-step" disabled={moveQty >= own}
                              onClick={() => setMoveQty((q) => Math.min(own, q + 1))}>+</button>
                    </span>
                  )}
                  <span className="acc__movepop-lab">TO No.</span>
                  {moveTargets.map((t) => (
                    <button key={t.id} type="button" className="acc__movepop-opt"
                            onClick={() => { onMove(t.id, moveQty); setMoveOpen(false); }}>{t.no}</button>
                  ))}
                </span>
              )}
              {canSwapBin && (
                <button type="button" className="acc__movepop-bin"
                        onClick={() => { onSwapToBin(); setMoveOpen(false); }}>
                  swap to parts bin ›
                </button>
              )}
            </div>
          )}
        </span>
      )}
    </div>
  );
}

// Inline damage-marking popover, anchored to a row's ⚠ trigger — mirrors
// AccItem's own move popover (acc__movepop above) rather than a full-width
// panel, so damage marking happens next to the accessory it affects instead
// of in a separate section. Shared by every accessory row in the app (Detail
// modal, Add Figure, Parts Bin) via AccItem's dmg* props, and also mounted
// directly by Parts Bin's non-blueprint rows, which don't have a req/owned
// pair to wrap in a full AccItem. `extra` is an optional per-row render prop
// for damaged-only actions (Detail modal uses it for "swap for clean";
// nobody else passes it).
//
// Notes are per damaged UNIT (migration 021 — instance_accessory_damage /
// bin_damage), not one string shared across however many units are damaged.
// Pass `unitNotes` ([{id, notes}], one per damaged unit, from accDamageUnits
// / a bin entry's damageUnits) + `onSetUnitNotes(id, text)` for that — each
// gets its own small textarea. The two pre-creation wizards (Add Figure,
// Parts Bin's "add a loose part" step) don't have real unit ids yet since
// nothing's persisted, so they still pass the older single `notes` string +
// `onSetNotes` instead; unitNotes takes priority when both are present.
//
// Portaled to document.body and positioned from the anchor button's own
// getBoundingClientRect(), instead of the plain CSS-absolute anchoring
// .acc__movepop uses — several of this popover's homes (the Detail modal's
// card-back side panel, the Add Parts modal's accessory list) are themselves
// scrolling (overflow:auto) boxes, which would otherwise clip it whenever it
// needs more room than the little space left in that box. Closes on scroll
// or resize rather than trying to continuously re-anchor, same tradeoff
// most popovers make once they're no longer a plain in-flow child.
function DmgPopover({ anchorRef, onRequestClose, name, count, checked, onSet, notes, onSetNotes, unitNotes, onSetUnitNotes, extra }) {
  const [pos, setPos] = React.useState(null);
  const popRef = React.useRef(null);
  React.useLayoutEffect(() => {
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
  }, [anchorRef]);
  // Notes save onBlur, but closing unmounts the textarea before the browser
  // moves focus, so that blur never reaches React and the typed note was
  // silently dropped. Blur it ourselves first so onBlur commits the note.
  const commitAndClose = React.useCallback(() => {
    const a = document.activeElement;
    if (a && popRef.current && popRef.current.contains(a)) a.blur();
    onRequestClose();
  }, [onRequestClose]);
  React.useEffect(() => {
    const close = () => commitAndClose();
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [commitAndClose]);
  // Click-away closes the popover — mousedown (not click) so it fires before
  // the anchor's own onClick toggle on the same press; anchor clicks are
  // excluded here and left to that toggle so the ⚠ button still opens/closes
  // on repeated clicks rather than fighting this listener to a standstill.
  React.useEffect(() => {
    const onDown = (e) => {
      if (popRef.current && popRef.current.contains(e.target)) return;
      if (anchorRef.current && anchorRef.current.contains(e.target)) return;
      commitAndClose();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [anchorRef, commitAndClose]);
  if (!pos) return null;
  const { cells, cols } = boxCells(name, count, checked, onSet, true);
  const dmgCount = checked.reduce((s, c) => s + (c ? 1 : 0), 0);
  return createPortal(
    <div ref={popRef} className="acc__dmgpop" style={{ position: 'fixed', top: pos.top, right: pos.right }}>
      <span className="acc__dmgpop-lab">DAMAGED <b>{dmgCount}</b>/{count}</span>
      <div className="acc__dmgpop-boxes" style={{ gridTemplateColumns: "repeat(" + cols + ", 22px)" }}>{cells}</div>
      {unitNotes ? (
        unitNotes.map((u, i) => (
          <div className="acc__dmgpop-unit" key={u.id}>
            {unitNotes.length > 1 && <span className="acc__dmgpop-lab">UNIT {i + 1}</span>}
            <textarea className="pb-dmgnotes" defaultValue={u.notes || ''}
                      placeholder="what's damaged — e.g. cracked strap, faded paint…"
                      onBlur={(e) => onSetUnitNotes(u.id, e.target.value)}></textarea>
          </div>
        ))
      ) : (
        onSetNotes && dmgCount > 0 && (
          <textarea className="pb-dmgnotes" key={name} defaultValue={notes || ''}
                    placeholder="what's damaged — e.g. cracked strap, faded paint…"
                    onBlur={(e) => onSetNotes(e.target.value)}></textarea>
        )
      )}
      {extra && dmgCount > 0 && extra()}
    </div>,
    document.body
  );
}

// ---------------------------------------------------------------------------
// Flip-card detail modal — figure front + condition back, persisted to store
// ---------------------------------------------------------------------------
function InvDetailModal({ catalogId, instId, onClose, onAddInstance }) {
  const cf = INV_CAT_BY_ID.get(catalogId);
  // The modal shows one edition's copies (retail or convention), picked by the
  // copy it opened on; ticking/unticking CONV. carries the window across with it.
  const [edition, setEdition] = React.useState(() => {
    const opened = instId != null && JoeStore.get().instances.find(i => i.id === instId);
    return opened && opened.convention ? 'convention' : 'retail';
  });
  const fig = fvm(cf, edition);
  const sum = fig._sum;
  const copies = sum ? sum.copies : [];
  const st = figState(fig);

  // No. labels are completeness-derived (figureSummary in store.js) and can
  // reorder themselves the instant you act — e.g. moving an accessory off
  // "No. 4" can drop its completeness below "No. 5"'s, so the two swap ranks
  // and "No. 4" now names a different physical copy than the one you were
  // just looking at. Snapshot the No. order once when this window opens and
  // hold it for the window's whole life (unmount = close, see the `sel &&`
  // callers) — every other field (acc, req, damage, pct, missing...) still
  // reads live off `liveById`, only the number itself is frozen. A copy
  // added mid-session (the ＋ tab) has no snapshot entry and is appended
  // after the frozen ones rather than disrupting their order.
  const [noOrder] = React.useState(() => copies.map(c => c.id));
  const liveById = new Map(copies.map(c => [c.id, c]));
  const displayCopies = noOrder.filter(id => liveById.has(id)).map((id, i) => ({ ...liveById.get(id), no: i + 1 }));
  copies.filter(c => !noOrder.includes(c.id)).forEach(c => displayCopies.push({ ...c, no: displayCopies.length + 1 }));

  const [curId, setCurId] = React.useState(instId || (displayCopies[0] && displayCopies[0].id));
  const cur = displayCopies.find(c => c.id === curId) || displayCopies[0] || null;
  const [flipped, setFlipped] = React.useState(false);
  const [varEdit, setVarEdit] = React.useState(false);
  const [reorderOpen, setReorderOpen] = React.useState(false);
  React.useEffect(() => { setVarEdit(false); setReorderOpen(false); }, [curId]);
  // binder tabs retract while the card flips, then spring back once it lands
  const [tucked, setTucked] = React.useState(false);
  const tuckTimer = React.useRef(null);
  const flipTo = (v) => {
    if (v === flipped) return;
    setTucked(true);
    setFlipped(v);
    clearTimeout(tuckTimer.current);
    tuckTimer.current = setTimeout(() => setTucked(false), 590);
  };
  React.useEffect(() => () => clearTimeout(tuckTimer.current), []);

  React.useEffect(() => {
    const h = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", h); return () => document.removeEventListener("keydown", h);
  }, [onClose]);

  // ---- live per-copy reads + writes ----
  const raw = cur ? (JoeStore.get().instances.find(i => i.id === cur.id) || {}) : {};
  const moc = !!raw.moc;
  // Convention checkbox (migration 025): offered on figures with a convention
  // release, limited to its variant when set; always shown once ticked so it can be cleared.
  const conv = !!raw.convention;
  const convOffer = conv || (!!cf.convention && (!cf.convention.variant || cf.convention.variant === (cur ? cur.variant : '')));
  const filecard = raw.filecard || { onFile: false, fileCardId: null, color: '', grade: null, cut: null };
  const marks = (raw.marks && raw.marks.condition) ? raw.marks : dmEmpty(fig.body || 'male');
  // Scope the checklist to this copy's own production variant — a v1 A copy
  // shouldn't be asked (or able) to check off a v1 B-only accessory. See
  // bpForVariant (shared/completeness.js) + ACCESSORY_GROUPS.md "variant_id".
  const rawBp = bpForVariant(fig.blueprint, cur ? cur.variant : null, cur ? cur.splits : null, cur ? cur.convention : false);
  // Retailer-exclusive accessories on a figure that belongs to a known set move
  // to being editable only inside that set's Special Release card (set-card.jsx)
  // — showing them here too was the "too congested" complaint (migration 016).
  const bp = fig.sets.length > 0 ? rawBp.filter((row) => row[4] !== 'retailer_exclusive') : rawBp;
  const ordered = orderedBlueprint(bp);
  const accDamage = raw.accDamage || {};
  const accDamageUnits = raw.accDamageUnits || {};
  const ownedAcc = bp.filter(([n]) => ((raw.acc && raw.acc[n]) || 0) > 0);
  const dmgDamaged = ownedAcc.reduce((s, [n]) => s + (accDamage[n] || 0), 0);
  const dmgShare = moc ? 0 : JoeData.accDamagePct(bp, raw.acc || {}, accDamage);
  // Parts Bin lookup, by accessory name, for the swap-for-clean action below —
  // a damaged unit can only trade for a unit the bin actually has clean.
  const binByName = new Map(JoeStore.binEntries().map(e => [e.accessory, e]));
  const cleanInBin = (name) => { const e = binByName.get(name); return e ? e.qty - (e.damaged || 0) : 0; };

  const setUnit = (name, n) => JoeStore.setAcc(cur.id, name, n);
  const setDamage = (name, n) => JoeStore.setAccDamage(cur.id, name, n);
  const swapForClean = (name) => JoeStore.swapAccessoryForClean(cur.id, name);
  // "swap for clean" only exists here — no other surface has other saved
  // copies (or a Parts Bin) to trade a damaged unit against.
  const dmgExtraFor = (name) => {
    const canSwap = cleanInBin(name) > 0;
    return (
      <button type="button" className="acc-swap" disabled={!canSwap}
              title={canSwap ? "Trade this damaged unit for a clean one from the Parts Bin" : "No clean units of this accessory in the Parts Bin"}
              onClick={() => swapForClean(name)}>
        {canSwap ? "swap for clean ›" : "no clean stock in bin"}
      </button>
    );
  };
  const dmgPropsFor = (name) => ({
    dmgChecked: Array.from({ length: (raw.acc && raw.acc[name]) || 0 }, (_, k) => k < (accDamage[name] || 0)),
    dmgOnSet: (n) => setDamage(name, n),
    dmgUnitNotes: accDamageUnits[name],
    dmgOnSetUnitNotes: (unitId, v) => JoeStore.setAccDamageUnitNotes(cur.id, unitId, v),
    dmgExtra: () => dmgExtraFor(name),
  });
  // Other copies this row's accessory could move to — null when there's only
  // one owned copy (feature not applicable), else filtered to same-variant
  // copies for variant-scoped rows (see ACCESSORY_GROUPS.md "variant_id") AND
  // to copies that don't already hold their full blueprint quantity of this
  // accessory — a copy already at req (e.g. 1/1) isn't a legal destination,
  // or moving a unit onto it would silently over-fill it (2/1) while the
  // source goes short. Mirrored server-side in moveInstanceAccessory.
  // A piece can only move to a copy that has split that sheet; a sheet only to one that hasn't.
  const splitMatches = (a, c) => a[8] ? (c.splits || []).includes(a[8]) : !(c.splits || []).includes(a[2]);
  const moveTargetsFor = (a) => displayCopies.length > 1
    ? displayCopies.filter((c) => c.id !== cur.id && (!a[7] || a[7] === c.variant) && !(a[9] && c.convention) && splitMatches(a, c) && ((c.acc && c.acc[a[0]]) || 0) < a[1]).map((c) => ({ id: c.id, no: c.no }))
    : null;
  const moveUnit = (name, destId, qty) => JoeStore.moveAcc(cur.id, destId, name, qty);
  const swapUnitToBin = (name) => JoeStore.swapAccessoryToBin(cur.id, name);
  // Bin → this copy (pullPart: clean stock first, a damaged unit's note
  // travels with it only if that's all the bin has). Keyed by accessory_id.
  const binQtyById = new Map(JoeStore.binEntries().map(e => [e.id, e.qty]));
  const binPullFor = (a) => ({
    avail: binPullAvail(a, bp, (n) => ((cur && cur.effAcc) || raw.acc || {})[n] || 0, (id) => binQtyById.get(id) || 0), // a pack-mate's shared unit counts (migration 027)
    onPull: () => JoeStore.pullPart(a[2], cur.id, a[0]),
  });
  // Splittable sheets (migration 022): "split ›" on the sheet row cuts it into
  // its pieces; "unsplit" sits on the first piece row and is offered only while
  // every piece is held in the same count (a lone piece can't rebuild a sheet).
  const piecesOf = (pid) => fig.blueprint.filter((r) => r[8] === pid);
  const splitFor = (a) => {
    if (!cur || moc) return null;
    if (piecesOf(a[2]).length) {
      return { label: 'split ›', title: 'Cut ' + a[0] + ' into ' + piecesOf(a[2]).map((r) => r[0]).join(' + '), onClick: () => JoeStore.splitAcc(cur.id, a[2]) };
    }
    if (!a[8]) return null;
    const pieces = piecesOf(a[8]);
    if (pieces[0][2] !== a[2]) return null;
    const counts = pieces.map((r) => (raw.acc && raw.acc[r[0]]) || 0);
    if (counts.some((n) => n !== counts[0])) return null;
    return { label: 'unsplit', title: 'Put these pieces back as one sheet', onClick: () => JoeStore.unsplitAcc(cur.id, a[8]) };
  };
  const setMoc = (v) => JoeStore.updateInstance(cur.id, { moc: v });
  const setConv = (v) => { JoeStore.updateInstance(cur.id, { convention: v }); setEdition(v ? 'convention' : 'retail'); };
  const setMaster = (v) => JoeStore.updateInstance(cur.id, { masterCollection: v });
  const setUpgrade = (v) => JoeStore.updateInstance(cur.id, { upgrade: v });
  const setCard = (patch) => JoeStore.updateInstance(cur.id, { filecard: { ...filecard, ...patch } });
  const setNotes = (v) => JoeStore.updateInstance(cur.id, { notes: v });
  const setLoc = (v) => JoeStore.updateInstance(cur.id, { loc: v });
  const setVariant = (letter) => { JoeStore.updateInstance(cur.id, { variant: letter }); setVarEdit(false); };
  // Pins this copy to a display slot — see the merge algorithm in
  // store.js figureSummary() for how it composes with completeness sort.
  const moveTo = (no) => { JoeStore.updateInstance(cur.id, { pinnedNo: no }); setReorderOpen(false); };
  const setCoo = (country) => JoeStore.updateInstance(cur.id, { coo: country });
  const setSetId = (setId) => JoeStore.updateInstance(cur.id, { setId });
  // Instance packs (migration 027, Q26): offered when this figure has a shared row
  // (one Sky Hook for a Tomax/Xamot pair). One picker per other member of the set;
  // picking a copy pairs the two and tags both to the set.
  const copyLabel = (catalogId, id) => {
    const mf = JoeData.CAT_BY_ID.get(catalogId);
    const c = (JoeData.figureSummary(catalogId, 'retail') || { copies: [] }).copies.find((x) => x.id === id);
    return (mf ? mf.name : '?') + (c ? ' No. ' + c.no : '');
  };
  const packSet = !conv && fig.blueprint.some((r) => r[10]) ? (fig.sets.find((s) => s.setId === raw.setId) || fig.sets[0]) : null;
  const packMembers = packSet ? JoeData.setSlots(packSet.setId).filter((m) => m.figureId !== catalogId) : [];
  const mateOf = (figureId) => ((cur && cur.packMates) || []).find((m) => m.catalogId === figureId);
  const heldFor = (a) => {
    const b = cur && cur.borrowed && cur.borrowed[a[0]];
    return b ? { units: b.units, label: b.from.map((id) => { const m = (cur.packMates || []).find((x) => x.id === id); return m ? copyLabel(m.catalogId, id) : ''; }).join(', ') } : null;
  };
  const setMarks = (val) => {
    const pg = physicalGrade(val), pt = paintGrade(val);
    JoeStore.updateInstance(cur.id, { marks: val, phys: pg.zones ? pg.grade : null, paint: pt.zones ? pt.grade : null });
  };
  // ---- delete sequence ----
  // [Remove Figure Only] [Remove Figure and Selected Accessories] [Remove Figure
  // and All Accessories] [Cancel]. "Remove Figure Only" is a one-click
  // keep-everything action; "...Selected Accessories" opens a checklist
  // (only when the copy has accessories on file) framed as picking which
  // pieces to *discard* — unchecked pieces move to the Parts Bin.
  const [delStep, setDelStep] = React.useState(null); // null | 'confirm' | 'pick'
  const [keepSel, setKeepSel] = React.useState({}); // name -> keep-in-Parts-Bin (true)
  const keepable = bp.map(([n, q]) => [n, Math.min((raw.acc && raw.acc[n]) || 0, q)]).filter(([, o]) => o > 0);

  const finishRemove = (deposit) => {
    if (deposit.length) JoeStore.depositParts(catalogId, deposit.map(([accessory, qty]) => ({ accessory, qty })));
    JoeStore.removeInstance(cur.id);
    setDelStep(null);
    const rest = copies.filter(c => c.id !== cur.id);
    if (rest.length) setCurId(rest[0].id); else onClose();
  };
  const removeAll = () => finishRemove([]);
  const removeKeepAll = () => finishRemove(keepable); // "Remove Figure Only" — no picker, keeps every piece
  const removeSelected = () => { // "Remove Figure and Selected Accessories"
    if (!keepable.length) { finishRemove([]); return; }
    setKeepSel(Object.fromEntries(keepable.map(([n]) => [n, true]))); // default: keep everything
    setDelStep('pick');
  };
  const confirmPick = () => finishRemove(keepable.filter(([n]) => keepSel[n]));
  const toggleKeep = (n) => setKeepSel(s => ({ ...s, [n]: !s[n] }));

  const DMap = DamageMap, DGrade = GradeBadge;
  const dmgPhys = !moc ? physicalGrade(marks) : null;
  const dmgPaint = !moc ? paintGrade(marks) : null;
  // Zero zones marked reads as "ungraded" (not yet mapped) on the dashboard
  // (see gradeOf, store.js) unless this copy carries an explicit marks.clean
  // confirmation — mirrors the Add Figure CONDITION step's "mark clean" flow.
  const marksCount = (dmgPhys ? dmgPhys.zones : 0) + (dmgPaint ? dmgPaint.zones : 0);
  const clean = !!marks.clean;
  const ungraded = marksCount === 0 && !clean;
  const setClean = (v) => setMarks({ ...marks, clean: v });
  // per-tab reset — wipes only that tab's zone marks (front + rear), leaving
  // the other tab untouched; mirrors the map's own bulk-clear semantics.
  const resetTab = (tabKey) => setMarks({ ...marks, [tabKey]: { front: {}, rear: {} } });
  const ringPct = moc ? 100 : cur.pct;


  const liveOwn = cur.own;
  const liveWhole = cur.whole;

  // Master Collection target/progress for the CURRENTLY SELECTED copy's
  // production variant — each variant gets its own independent target
  // (see MASTER_COLLECTION.md). mcSlot.id is a variant_lookup id for a real
  // variant, or null for the synthesized single-variant placeholder, which
  // routes the write to figures.master_target instead.
  const mcSlot = cf.variants.find(v => (v.letter || '') === (cur.variant || '')) || cf.variants[0];
  const mcCount = copies.filter(c => (c.variant || '') === (cur.variant || '') && c.masterCollection).length;
  const mcTarget = mcSlot ? mcSlot.masterTarget : 1;
  const setMcTarget = (n) => {
    const next = Math.max(0, n);
    if (mcSlot && mcSlot.id != null) JoeStore.setVariantMasterTarget(mcSlot.id, next);
    else JoeStore.setFigureMasterTarget(fig.id, next);
  };

  const cardHeader = (
    <React.Fragment>
      <div className="inv-cardhd">
        <div className="inv-cardhd__id">
          <b>{fig.name}</b>
          {displayCopies.length > 1 ? (
            <button type="button" className="inv-cardhd__no is-pickable" title="Move this copy to a different No."
                    onClick={() => setReorderOpen(v => !v)}>No. {cur.no}</button>
          ) : (
            <span className="inv-cardhd__no">No. {cur.no}</span>
          )}
        </div>
        <div className="inv-cardhd__ctrls">
        <button type="button" className={"inv-cardhd__master" + (raw.masterCollection ? " is-on" : "")}
                title={raw.masterCollection ? "In the Master Collection — click to remove" : "Add to Master Collection"}
                onClick={() => setMaster(!raw.masterCollection)}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 1.4l1.9 4.2 4.6.5-3.5 3.1 1 4.5L8 11.4l-4 2.3 1-4.5-3.5-3.1 4.6-.5z" strokeLinejoin="round" />
          </svg>
        </button>
        {raw.masterCollection && (
          <button type="button" className={"inv-cardhd__upgrade" + (raw.upgrade ? " is-on" : "")}
                  title="Upgrade wanted" aria-pressed={!!raw.upgrade} onClick={() => setUpgrade(!raw.upgrade)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3.5M4 7.2 8 3.2l4 4" /></svg>
          </button>
        )}
        <label className={"inv-cardhd__moc" + (moc ? " is-on" : "")} title="Mint on Card — sealed & unopened; locks this copy 100% complete">
          <input type="checkbox" checked={moc} onChange={e => setMoc(e.target.checked)} />
          <span className="inv-cardhd__mocbox">{moc ? "\u2713" : ""}</span>
          <span className="inv-cardhd__moclab">MOC</span>
        </label>
        {convOffer && (
          <label className={"inv-cardhd__moc" + (conv ? " is-on" : "")} title="Convention release copy">
            <input type="checkbox" checked={conv} onChange={e => setConv(e.target.checked)} />
            <span className="inv-cardhd__mocbox">{conv ? "\u2713" : ""}</span>
            <span className="inv-cardhd__moclab">CONV.</span>
          </label>
        )}
        <div className="inv-cardhd__seg">
          <button className={!flipped ? "is-on" : ""} onClick={() => flipTo(false)}>FIGURE</button>
          <button className={flipped ? "is-on" : ""} onClick={() => flipTo(true)}>CONDITION</button>
        </div>
        </div>
      </div>
      {reorderOpen && (
        <div className="inv-reorder">
          <span className="inv-reorder__lab">MOVE TO No.</span>
          {displayCopies.map((c, i) => (
            <button key={c.id} type="button" className={"inv-reorder__opt" + (i + 1 === cur.no ? " is-current" : "")}
                    disabled={i + 1 === cur.no} onClick={() => moveTo(i + 1)}>{i + 1}</button>
          ))}
        </div>
      )}
    </React.Fragment>
  );

  return (
    <React.Fragment>
      <div className="inv-scrim" onClick={onClose}></div>
      <div className={"inv-cardwrap" + (flipped ? " is-flipped" : "")}>
        <button className="inv-modal__x" title="Save & close" aria-label="Save & close" onClick={onClose}>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M2 2h9l3 3v9H2z" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"></path>
            <path d="M4.6 2v4.4h5.2V2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"></path>
            <path d="M4.6 14v-5h6.8v5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"></path>
          </svg>
        </button>
        <div className={"inv-tabs-rail" + (tucked ? " is-tucked" : "")}>
          {displayCopies.map((c) => (
            <button key={c.id} className={"inv-tab" + (cur.id === c.id ? " is-active" : "") + (c.masterCollection ? " is-master" : "")} onClick={() => setCurId(c.id)}>No. {c.no}{c.whole ? " ✓" : ""}</button>
          ))}
          {/* Defaults to the LAST copy's variant (displayCopies is already
              ordered by .no, frozen for this window — see the noOrder
              snapshot above), not whichever tab happens to be open right
              now — e.g. No.1=A, No.2=A, No.3=C means + starts at C,
              regardless of which tab you were viewing when you clicked it. */}
          <button className="inv-tab inv-tab--add" title="Add a copy" onClick={() => { onAddInstance(fig.id, displayCopies[displayCopies.length - 1].variant, null, null, edition === 'convention'); onClose(); }}>＋</button>
        </div>

        <div className="inv-flip">
          <div className="inv-face inv-face--front">
            {cardHeader}
            <div className="inv-front-body">
              <div className="inv-modal__l">
                <PhotoSlot className="inv-modal__photo" src={fig.image} />
                <FactionTag faction={fig.faction} />
                <div className="inv-modal__id">
                  <div className="inv-modal__name">
                    {fig.name}<VersionChip version={fig.version} lg /><EditionTag context={fig.releaseContext} conventionKind={fig.conventionKind} lg /><SetTag sets={fig.sets} lg /><SubGroupTag subGroup={fig.subGroup} lg />
                    {(cur.variant || fig.variants > 1) ? (
                      <VariantBadge letter={cur.variant} count={fig.variants} lg
                                    onClick={fig.variants > 1 ? () => setVarEdit(v => !v) : undefined}
                                    title={fig.variants > 1 ? "Change production variant" : undefined} />
                    ) : null}
                  </div>
                  {fig.fullName && <div className="inv-modal__full">{fig.fullName}</div>}
                  <div className="inv-modal__var">{[fig.specialty, formatYear((mcSlot && mcSlot.year) || fig.year)].filter(Boolean).join(" · ")}</div>
                  {varEdit && (
                    <div className="inv-varpick">
                      {cf.variants.map(v => (
                        <button key={v.letter} type="button" className={"inv-var" + (cur.variant === v.letter ? " is-sel" : "")} onClick={() => setVariant(v.letter)}>
                          <span className="inv-var__radio"></span>
                          <span className="inv-var__lab">{v.letter || "—"}</span>
                          <span className="inv-var__tell">{[v.year, v.tell || "no distinguishing notes"].filter(Boolean).join(" · ")}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {fig.vehicle && <span className="idveh idveh--modal" title={"Vehicle driver — packaged with the " + fig.vehicle}><b>VEHICLE</b> {fig.vehicle}</span>}
                  {fig.sets.length > 0 && (
                    <select className="inv-modal__setpick" value={raw.setId || ''} onChange={(e) => setSetId(e.target.value ? +e.target.value : null)}
                            title="Is this specific copy one of a known set's slots? See Special Release.">
                      <option value="">Not part of a set</option>
                      {fig.sets.map((s) => <option key={s.setId} value={s.setId}>{s.name}</option>)}
                    </select>
                  )}
                  {packMembers.length > 0 && (
                    <div className="inv-modal__pack">
                      <span className="inv-modal__packlab">PACK</span>
                      {packMembers.map((m) => {
                        const mate = mateOf(m.figureId);
                        const opts = (JoeData.figureSummary(m.figureId, 'retail') || { copies: [] }).copies;
                        return (
                          <select key={m.figureId} className="inv-modal__setpick" value={mate ? mate.id : ''}
                                  onChange={(e) => JoeStore.setPackPartner(cur.id, m.figureId, e.target.value ? +e.target.value : null)}>
                            <option value="">{m.name} —</option>
                            {opts.map((c) => {
                              const other = c.packId && c.packId !== cur.packId;
                              return <option key={c.id} value={c.id}>{m.name} No. {c.no}{other ? ' · paired' : ''}</option>;
                            })}
                          </select>
                        );
                      })}
                    </div>
                  )}
                </div>
                <CompRing pct={ringPct} size={84} neutral damagedPct={dmgShare} />
                {!moc && !liveWhole && <div className="inv-modal__ringlab">COMPLETENESS</div>}
                {moc && <div className="inv-modal__ringlab">MINT ON CARD</div>}
                <div className="inv-mc" title="Master Collection — how many keeper copies of this production variant you want">
                  <span className="inv-mc__label">
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.4l1.9 4.2 4.6.5-3.5 3.1 1 4.5L8 11.4l-4 2.3 1-4.5-3.5-3.1 4.6-.5z" /></svg>
                    <span className={"inv-mc__count" + (mcCount >= mcTarget && mcTarget > 0 ? " is-met" : "")}>{mcCount}/{mcTarget}</span>
                  </span>
                  <button type="button" className="inv-mc__btn" title="Lower target" disabled={mcTarget <= 0} onClick={() => setMcTarget(mcTarget - 1)}>−</button>
                  <button type="button" className="inv-mc__btn" title="Raise target" onClick={() => setMcTarget(mcTarget + 1)}>+</button>
                </div>
              </div>

              <div className="inv-modal__r">
                {st.moves.length > 0 && (
                  <div className="inv-rebalbox inv-rebalbox--modal">
                    <span className="inv-rebalbox__hd">Rebalance — your loose parts can complete {st.optimalWhole} cop{st.optimalWhole > 1 ? "ies" : "y"}:</span>
                    {st.moves.slice(0, 5).map((m, i) => (
                      <span key={i} className="inv-move">Move <b>{m.qty > 1 ? m.qty + "× " : ""}{m.part}</b> from <b>No. {m.from}</b> → <b>No. {m.to}</b></span>
                    ))}
                    <button className="invbtn invbtn--rebal" onClick={() => applyRebalance(fig.id)}>APPLY MOVES</button>
                  </div>
                )}

                {moc ? (
                  <div className="acc-list">
                    <div className="acc-list__cap"><span>ACCESSORY · SEALED ON CARD</span><span><b>MOC</b></span></div>
                  </div>
                ) : bp.length === 0 ? (
                  <div className="acc-list">
                    <div className="acc-list__cap"><span>ACCESSORIES</span></div>
                    <div className="acc acc--note">No accessories on file for this figure.</div>
                  </div>
                ) : (
                  <div className="acc-list">
                    <div className="acc-list__cap">
                      <span>ACCESSORIES{dmgDamaged > 0 && <span className="acc-list__dmgflag">⚠ {dmgDamaged} damaged</span>}</span>
                      <span><b>{liveOwn}</b>/{cur.req}</span>
                    </div>
                    <AccessoryList ordered={ordered}
                                   renderSolo={(a, key) => (
                                     <AccItem key={key} name={a[0]} req={a[1]} color={a[6]}
                                              checked={Array.from({ length: a[1] }, (_, k) => k < (raw.acc && raw.acc[a[0]] || 0))}
                                              onSet={(n) => setUnit(a[0], n)}
                                              {...dmgPropsFor(a[0])}
                                              moveTargets={moveTargetsFor(a)} onMove={(destId, qty) => moveUnit(a[0], destId, qty)}
                                              onSwapToBin={() => swapUnitToBin(a[0])} binPull={binPullFor(a)} split={splitFor(a)} held={heldFor(a)} />
                                   )}
                                   renderOption={(a, o) => (
                                     <AccItem key={a[0]} name={o && o.short ? o.short : JoeData.optLabel(a[0])} req={a[1]} color={a[6]} tag={o && o.short ? null : a[5]}
                                              checked={Array.from({ length: a[1] }, (_, k) => k < (raw.acc && raw.acc[a[0]] || 0))}
                                              onSet={(n) => setUnit(a[0], n)}
                                              {...dmgPropsFor(a[0])}
                                              moveTargets={moveTargetsFor(a)} onMove={(destId, qty) => moveUnit(a[0], destId, qty)}
                                              onSwapToBin={() => swapUnitToBin(a[0])} binPull={binPullFor(a)} split={splitFor(a)} held={heldFor(a)} />
                                   )} />
                  </div>
                )}

                {LINE.features.fileCards && <div className="acc-list fc-list">
                  <div className="acc-list__cap"><span>FILE CARD</span><span>{filecard.onFile && <b>ON FILE</b>}</span></div>
                  <div className="acc fc-row">
                    <FileCardColorInput value={filecard.color} disabled={!filecard.onFile} onChange={color => setCard({ color })} />
                    {filecard.onFile && <FileCardRow fig={fig} printing={filecard.fileCardId} onChange={fileCardId => setCard({ fileCardId })} />}
                    <button className={"acc__box fc-box" + (filecard.onFile ? " is-on" : "")} onClick={() => setCard({ onFile: !filecard.onFile })} title={filecard.onFile ? "Mark card not on file" : "Mark file card on file"}>{filecard.onFile ? "✓" : ""}</button>
                  </div>
                  {filecard.onFile && <FileCardGrade cut={filecard.cut} grade={filecard.grade} onCut={cut => setCard({ cut })} onChange={grade => setCard({ grade })} />}
                  {filecard.onFile && <FileCardTell fig={fig} printing={filecard.fileCardId} />}
                </div>}

                <div className="inv-copymeta">
                  <div className="inv-notes">
                    <div className="inv-notes__cap">NOTES</div>
                    <textarea className="inv-notes__in" rows={2} defaultValue={raw.notes || ""} placeholder="damage notes — figure/accessory, damage…"
                              onBlur={e => setNotes(e.target.value)} key={cur.id}></textarea>
                  </div>
                  <div className="inv-notes inv-loc">
                    <div className="inv-notes__cap">BIN / BOX LOCATION</div>
                    <input className="inv-notes__in inv-loc__in" defaultValue={raw.loc || ""} placeholder="box 1, box 2, small tote"
                           onBlur={e => setLoc(e.target.value)} key={cur.id} />
                  </div>
                </div>

                {fig.coo.length > 0 && (
                  <div className="acc-list fc-list coo-list">
                    <div className="acc-list__cap"><span>COUNTRY OF ORIGIN</span><span>{cur.coo && <b>{cur.coo}</b>}</span></div>
                    <div className="acc fc-coorow">
                      {fig.coo.map(country => (
                        <span key={country} className="fc-coo__opt">
                          <span className="acc__name">{country}</span>
                          <button type="button" className={"acc__box fc-box" + (cur.coo === country ? " is-on" : "")}
                                  onClick={() => setCoo(cur.coo === country ? '' : country)}
                                  title={cur.coo === country ? "Clear country of origin" : "Set as country of origin"}>
                            {cur.coo === country ? "✓" : ""}
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="inv-modal__btns inv-modal__btns--foot">
                  <button className="invbtn-trash" title="Remove this copy" aria-label="Remove this copy" onClick={() => setDelStep('confirm')}>
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M2.5 4h11M6 4V2.6h4V4M3.9 4l.7 9.4h6.8l.7-9.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"></path>
                      <path d="M6.6 6.4v5M9.4 6.4v5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"></path>
                    </svg>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="inv-face inv-face--back inv-cardback">
            {cardHeader}
            <div className="inv-cardback__body">
              <div className="inv-cardback__map">
                {moc ? (
                  <div className="id-sealed">
                    <div className="id-sealed__card"><div className="id-sealed__tag">MINT ON CARD</div><div className="id-sealed__sub">SEALED · UNOPENED</div></div>
                  </div>
                ) : (
                  <DMap value={marks} onChange={setMarks} genderLocked={true} />
                )}
              </div>
              <div className="inv-cardback__side">
                <section className="panel">
                  <div className="panel__hd">CONDITION <em>· {moc ? "mint on card" : ungraded ? "ungraded" : marksCount === 0 ? "clean · confirmed" : "derived from damage"}</em></div>
                  {moc ? (
                    <div className="id-mocgrade"><span className="id-mocgrade__badge">MOC</span><div className="id-mocgrade__txt"><b>Factory mint · sealed</b></div></div>
                  ) : ungraded ? (
                    <div className="panel__note">
                      <div>Tag the diagram to record condition, or mark it clean.</div>
                      <button className="af-markall" onClick={() => setClean(true)}>✓ MARK CLEAN — NO DAMAGE</button>
                    </div>
                  ) : (
                    <React.Fragment>
                      <div className="grades">
                        <DGrade kind="PHYSICAL" result={dmgPhys} onReset={dmgPhys.zones > 0 ? () => resetTab('condition') : (clean && marksCount === 0 ? () => setClean(false) : null)} />
                        <DGrade kind="PAINT" result={dmgPaint} onReset={dmgPaint.zones > 0 ? () => resetTab('paint') : (clean && marksCount === 0 ? () => setClean(false) : null)} />
                      </div>
                      {!(clean && marksCount === 0) && (
                        <div className="panel__note">Grades update live from the map. Click a zone to cycle its severity; use the Condition / Paint tabs to grade each.</div>
                      )}
                    </React.Fragment>
                  )}
                </section>
              </div>
            </div>
          </div>
        </div>
      </div>

      {delStep && (
        <React.Fragment>
          <div className="inv-scrim inv-scrim--top" onClick={() => setDelStep(null)}></div>
          {delStep === 'confirm' ? (
            <div className="inv-confirm">
              <div className="inv-confirm__hd">Remove {fig.name} · No. {cur.no}?</div>
              <div className="inv-confirm__sub">
                {keepable.length
                  ? `This copy has ${keepable.reduce((s, [, o]) => s + o, 0)} accessor${keepable.reduce((s, [, o]) => s + o, 0) !== 1 ? 'ies' : 'y'} on file.`
                  : 'This copy has no accessories on file.'}
              </div>
              <div className="inv-confirm__btns">
                <button className="inv-confirm__btn" onClick={removeKeepAll}>
                  REMOVE FIGURE ONLY
                  {keepable.length ? <i>all accessories move to the Parts Bin</i> : null}
                </button>
                <button className="inv-confirm__btn inv-confirm__btn--warn" onClick={removeSelected}>
                  REMOVE FIGURE AND SELECTED ACCESSORIES
                  {keepable.length ? <i>choose which accessories to discard</i> : null}
                </button>
                <button className="inv-confirm__btn inv-confirm__btn--danger" onClick={removeAll}>
                  REMOVE FIGURE AND ALL ACCESSORIES
                  {keepable.length ? <i>everything is discarded</i> : null}
                </button>
                <button className="inv-confirm__btn inv-confirm__btn--cancel" onClick={() => setDelStep(null)}>CANCEL</button>
              </div>
            </div>
          ) : (
            <div className="inv-confirm">
              <div className="inv-confirm__hd">Discard which accessories?</div>
              <div className="inv-confirm__sub">
                Checked pieces are discarded with the figure; unchecked pieces move to the Parts Bin as loose parts.
              </div>
              <div className="inv-confirm__list">
                {keepable.map(([name, qty]) => {
                  const on = !keepSel[name];
                  return (
                    <div key={name} className="inv-confirm__row">
                      <span className="acc__name">{name}{qty > 1 ? <i> ×{qty}</i> : null}</span>
                      <button type="button" className={"acc__box" + (on ? " is-on" : "")}
                              onClick={() => toggleKeep(name)}
                              title={on ? "Discard with figure" : "Keep in Parts Bin"}>
                        {on ? "✓" : ""}
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="inv-confirm__foot">
                <button className="inv-confirm__btn inv-confirm__btn--cancel" onClick={() => setDelStep('confirm')}>‹ BACK</button>
                <button className="inv-confirm__btn inv-confirm__btn--danger" onClick={confirmPick}>REMOVE FIGURE</button>
              </div>
            </div>
          )}
        </React.Fragment>
      )}
    </React.Fragment>
  );
}

export {
  INV_CAT, INV_CAT_BY_ID,
  fvm, figParts, figState, applyRebalance, swapSuggestions, applySwaps, yearParts, invTotals, invMasterTotals, CompleteTile,
  FactionTag, CompRing, CompBar, PhotoSlot, StockBar, AccItem, DmgPopover, boxLayout, binPullAvail, MasterBadge,
  InvDetailModal,
};
