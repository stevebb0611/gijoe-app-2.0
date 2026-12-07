// store.js — REAL data layer for the working app.
// Backed by the local Express/SQLite API (server/) instead of localStorage or the
// static catalog-data.js (17a). Deliberately uses SYNCHRONOUS XHR: this is a
// personal, single-user, localhost-only tool, so a same-machine round trip is
// effectively instant, and keeping every JoeStore call synchronous means
// app-inventory.jsx / app-add-figure.jsx / app-detail.jsx need zero changes —
// they still just call JoeStore.* and read the result immediately.
//
// Instance shape (one owned physical copy) — unchanged from before:
//   { id, catalogId, variant, coo, moc, acc:{[name]:units}, accDamage:{[name]:units},
//     phys, paint, marks:{gender,condition,paint}, filecard:{onFile,printing},
//     loc, notes, masterCollection, addedAt }
//   masterCollection: true = this copy is starred as a Master Collection keeper
//   (migration 009) — counts toward its figure/variant's target quantity. Free
//   to set regardless of completeness/file-card status, not a gate.
//   accDamage: how many of acc[name]'s owned units are damaged (<= acc[name]).
//   A condition notation, not a completeness input — see accDamagePct().
//   accDamageUnits: {[name]: [{id, notes}, ...]} — one entry per damaged
//   unit (migration 021), each with its own distinct note. length always
//   equals accDamage[name]; id is the instance_accessory_damage row id, used
//   by setAccDamageUnitNotes to edit that one unit's note.
//   variant: '' (single-variant figure) | 'A'|'B'… (a production variant)
//   coo: '' (unset) | 'China'|'Hong Kong'|'Indonesia' — country of origin, a
//   notation like filecard, not a completeness input (see catalog `coo[]`).
//   moc: true = Mint-on-Card (sealed) — counts 100% complete regardless of acc
//   convention: true = convention-release copy (migration 025) — owes no retailOnly rows
//   phys/paint: grade string ('Mint'…'Poor') or null when ungraded — derived live
//   from `marks` (not stored), same as the DB's own damage JSON design.
import { gradeOf as sharedGradeOf } from '../../shared/condition-grade.js';
import {
  clusterBlueprint, bpReq, instOwn, instPct, instWhole,
  groupLabel, optLabel, accDamagePct, missingList, bpForVariant, packBorrowed, withBorrowed,
} from '../../shared/completeness.js';

function api(method, url, body) {
  const xhr = new XMLHttpRequest();
  xhr.open(method, url, false); // synchronous — see file header
  if (body !== undefined) xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.send(body !== undefined ? JSON.stringify(body) : null);
  if (xhr.status >= 200 && xhr.status < 300) {
    return xhr.responseText ? JSON.parse(xhr.responseText) : null;
  }
  console.error('API error', method, url, xhr.status, xhr.responseText);
  return null;
}

// ---- catalog (was catalog-data.js) ----
const CAT = api('GET', '/api/catalog') || [];
const CAT_BY_ID = new Map(CAT.map(f => [f.id, f]));

// Figure sets (migration 015) — a set's other members aren't on the current
// figure's own catalog row, so this is a reverse index (setId -> members),
// built once from every figure's own sets[] array, not a per-figure lookup
// like variants/coo/fileCards.
const SET_MEMBERS = new Map(); // setId -> [{figureId, quantityRequired}]
// Global set metadata (name/year/description), deduped across every figure's own
// sets[] entries — no separate API endpoint needed, every set has at least one
// member figure carrying its own metadata already.
const ALL_SETS = new Map(); // setId -> {setId, name, year, description}
CAT.forEach(fig => (fig.sets || []).forEach(s => {
  if (!SET_MEMBERS.has(s.setId)) SET_MEMBERS.set(s.setId, []);
  SET_MEMBERS.get(s.setId).push({ figureId: fig.id, quantityRequired: s.quantityRequired });
  if (!ALL_SETS.has(s.setId)) ALL_SETS.set(s.setId, { setId: s.setId, name: s.name, year: s.year, description: s.description });
}));

// ---- accessory catalog (Parts Bin: category + shared-vs-single-use + home figure) ----
const ACC = api('GET', '/api/accessories') || [];
const ACC_BY_ID = new Map(ACC.map(a => [a.id, a]));

// ---- completeness math ----
// Moved to shared/completeness.js (2026-07-11) so the server-side Excel export
// can reuse the exact same logic instead of reimplementing it — see that file
// for the group_id/match_key/release_context rules.

// ---- live state, loaded from the db ----
let state = api('GET', '/api/state') || { instances: [], bin: [] };
const subs = new Set();
function refresh() { state = api('GET', '/api/state') || state; }
function emit() { subs.forEach(fn => { try { fn(state); } catch (e) { console.error(e); } }); }

// Grades are derived from `marks` at read time. Zero zones reads as "ungraded"
// (not yet mapped) unless the copy carries an explicit marks.clean confirmation.
const gradeOf = sharedGradeOf; // shared/condition-grade.js — same engine the Excel export uses

// ---- derived views ----
function instancesOf(catalogId) { return state.instances.filter(i => i.catalogId === catalogId); }
// Edition (migration 025): a copy with the Convention box ticked sits outside the
// 1982-1994 retail collection — its own Convention section, own No. numbering,
// own completeness. 'retail' (default) | 'convention' | 'all'.
const EDITIONS = ['retail', 'convention'];
const inEdition = (i, edition) => edition === 'all' || !!i.convention === (edition === 'convention');
function ownedCount(catalogId, variant, edition = 'retail') {
  return state.instances.filter(i => i.catalogId === catalogId && (variant == null || i.variant === variant) && inEdition(i, edition)).length;
}
// Instance packs (migration 027, Q26): the copy's pack-mates, each with its own
// variant-scoped blueprint + units, for packBorrowed() (shared/completeness.js).
function packMatesOf(i) {
  if (!i.packId) return [];
  return state.instances.filter(m => m.packId === i.packId && m.id !== i.id).map(m => {
    const mf = CAT_BY_ID.get(m.catalogId);
    return { id: m.id, catalogId: m.catalogId, bp: bpForVariant(mf ? mf.blueprint : [], m.variant, m.splits, m.convention), acc: m.acc || {} };
  });
}
// A copy's units plus whatever its pack-mates hold of a shared part — the `acc` every
// completeness call should see. `own` stays the copy's own, editable units.
function effectiveAcc(i, bpv) {
  const mates = packMatesOf(i);
  const borrowed = packBorrowed(bpv, mates);
  return { mates, borrowed, acc: withBorrowed(i.acc || {}, borrowed) };
}
// per-figure summary used by the inventory rows — one edition's copies only
function figureSummary(catalogId, edition = 'retail') {
  const fig = CAT_BY_ID.get(catalogId); if (!fig) return null;
  const insts = instancesOf(catalogId).filter(i => inEdition(i, edition));
  const bp = fig.blueprint || [];
  const copies = insts.map(i => {
    const acc = i.acc || {}, moc = !!i.moc;
    // A copy's own production variant only owes the accessories scoped to it
    // (e.g. Blocker v1 B's Visor doesn't apply to a v1 A copy) — see
    // bpForVariant (shared/completeness.js) and ACCESSORY_GROUPS.md "variant_id".
    const bpv = bpForVariant(bp, i.variant, i.splits, i.convention);
    const eff = effectiveAcc(i, bpv);
    const req = bpReq(bpv);
    // The file card does NOT gate completeness — it's a separate notation.
    // (A sealed/MOC copy carries its card on the backer, so it reads as on file.)
    const card = moc || !!(i.filecard && i.filecard.onFile);
    const { phys, paint } = gradeOf(i);
    return {
      id: i.id, variant: i.variant, coo: i.coo, loc: i.loc, notes: i.notes, moc, convention: !!i.convention,
      phys, paint, acc, accDamage: i.accDamage || {}, cardOnFile: card, masterCollection: !!i.masterCollection, upgrade: !!i.upgrade,
      own: moc ? req : instOwn(bpv, eff.acc), req,
      pct: moc ? 100 : instPct(bpv, eff.acc), whole: moc ? true : instWhole(bpv, eff.acc),
      missing: moc ? [] : missingList(bpv, eff.acc),
      // pack (migration 027): borrowed = { name: {units, from: [mate ids]} } for shared
      // rows covered by a pack-mate; effAcc = acc + borrowed
      packId: i.packId || null, setId: i.setId || null, packMates: eff.mates.map(m => ({ id: m.id, catalogId: m.catalogId })),
      borrowed: eff.borrowed, effAcc: eff.acc,
      pinnedNo: i.pinnedNo ?? null,
      splits: i.splits || [],
    };
  });
  // Best copy first, EXCEPT a copy the owner has manually pinned (the "Move to
  // No. ___" control in app-detail.jsx — e.g. lining copy numbers up with
  // production-variant letters instead of leaving them to completeness). A
  // pin is an insertion point, not a hard slot: unpinned copies keep sorting
  // most-complete-first among themselves, then each pinned copy is spliced
  // into that list at its pinned position (processed lowest pin first, so
  // multiple pins compose left-to-right instead of colliding). This tolerates
  // stale/duplicate/out-of-range pinnedNo values (e.g. after a copy is
  // removed) by just clamping the insertion index — no renumbering needed
  // elsewhere when a pin goes stale.
  const pinned = copies.filter(c => c.pinnedNo != null).sort((a, b) => (a.pinnedNo - b.pinnedNo) || (a.id - b.id));
  const ordered = copies.filter(c => c.pinnedNo == null).sort((a, b) => (b.whole - a.whole) || (b.pct - a.pct) || (a.id - b.id));
  pinned.forEach(c => ordered.splice(Math.min(Math.max(c.pinnedNo - 1, 0), ordered.length), 0, c));
  ordered.forEach((c, idx) => { c.no = idx + 1; });
  const whole = ordered.filter(c => c.whole).length;
  const bestPct = copies.length ? Math.max(...copies.map(c => c.pct)) : 0;
  return { fig, edition, owned: ordered.length, whole, copies: ordered, bestPct, req: bpReq(bp) };
}
// Summaries for each edition that has copies — for whole-collection walks (Parts
// Bin needs, Hose Balance, swaps) that print "No. N", so numbering matches the
// Figures page's per-edition lists.
function editionSummaries(catalogId) {
  return EDITIONS.map(ed => figureSummary(catalogId, ed)).filter(s => s && s.copies.length);
}
// Unique/Complete are retail-only (convention copies aren't part of the 1982-1994
// collection); instances stays the physical count of every copy on the shelf.
// complete = figures with >=1 whole copy (the lineup); wholeCopies / retailCopies =
// every whole copy, duplicates included (the shelf) — the Complete tile flips
// between the two (OPEN_QUESTIONS.md F22).
function totals() {
  const owned = new Set(state.instances.filter(i => !i.convention).map(i => i.catalogId));
  let complete = 0, wholeCopies = 0, retailCopies = 0;
  owned.forEach(id => {
    const s = figureSummary(id); if (!s) return;
    if (s.whole > 0) complete++;
    wholeCopies += s.whole; retailCopies += s.owned;
  });
  return { unique: owned.size, instances: state.instances.length, complete, wholeCopies, retailCopies };
}
// Master Collection aggregate (migration 009) — walks every figure/variant
// slot in the catalog (not just owned ones, since target defaults to 1
// everywhere) tallying starred copies against target. metSum/targetSum caps
// each slot's contribution at its target, so over-starring past a troop-
// builder's target doesn't inflate the overall completion fraction.
function masterTotals() {
  let figuresIn = 0, starredCopies = 0, targetSum = 0, metSum = 0;
  CAT.forEach((fig) => {
    const copies = instancesOf(fig.id);
    if (copies.some((c) => c.masterCollection)) figuresIn++;
    (fig.variants || []).forEach((v) => {
      const letter = v.letter || '';
      const count = copies.filter((c) => (c.variant || '') === letter && c.masterCollection).length;
      const target = v.masterTarget || 0;
      targetSum += target;
      metSum += Math.min(count, target);
      starredCopies += count;
    });
  });
  return { figuresIn, starredCopies, targetSum, metSum };
}
// Per-set progress (migration 016) — same "cap each member's contribution at
// its own required quantity" idiom as masterTotals(), but counts only
// instances explicitly tagged to this set (instances.set_id), not just any
// owned copy of the member figure — v1 used a blanket ownedCount() here,
// which couldn't tell which specific copies actually came from the pack.
function ownedCountInSet(figureId, setId) {
  return state.instances.filter(i => i.catalogId === figureId && i.setId === setId).length;
}
function setProgress(setId) {
  const members = SET_MEMBERS.get(setId) || [];
  let required = 0, owned = 0;
  members.forEach(m => { required += m.quantityRequired; owned += Math.min(ownedCountInSet(m.figureId, setId), m.quantityRequired); });
  return { owned, required, complete: required > 0 && owned >= required };
}
// Per-member slot list for the Set Card — each member figure's slots array is
// length quantityRequired, each entry either a real tagged instance or null
// (empty slot, not yet owned/tagged). Sorted by instance id so over-tagging
// (more instances tagged than required) is a deterministic "first-tagged
// wins the slot" instead of reordering on every render.
function setSlots(setId) {
  const members = SET_MEMBERS.get(setId) || [];
  return members.map(m => {
    const fig = CAT_BY_ID.get(m.figureId);
    const tagged = state.instances.filter(i => i.catalogId === m.figureId && i.setId === setId)
      .sort((a, b) => a.id - b.id);
    const slots = Array.from({ length: m.quantityRequired }, (_, i) => tagged[i] || null);
    return { figureId: m.figureId, name: fig ? fig.name : '?', version: fig ? fig.ver : null, slots };
  });
}

export const JoeStore = {
    get: () => state,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    // pulls: [{ accessoryId, count }] — Add Figure's held Parts Bin pulls,
    // applied onto the new copy one unit at a time through the same pullPart
    // route the modal uses, so a damaged bin unit's note travels with it.
    // inst.acc must NOT already count these units (pullPart adds them).
    addInstance(inst, pulls = []) {
      const res = api('POST', '/api/instances', inst);
      if (res && res.id != null) {
        pulls.forEach(({ accessoryId, count }) => {
          for (let k = 0; k < count; k++) api('POST', '/api/parts-bin/' + accessoryId + '/pull', { instanceId: res.id });
        });
      }
      refresh(); emit();
    },
    updateInstance(id, patch) {
      api('PATCH', '/api/instances/' + id, patch);
      refresh(); emit();
    },
    setAcc(id, name, units) {
      api('PATCH', '/api/instances/' + id + '/accessory', { name, units });
      refresh(); emit();
    },
    setAccDamage(id, name, units) {
      api('PATCH', '/api/instances/' + id + '/accessory-damage', { name, units });
      refresh(); emit();
    },
    // sets the note on ONE specific damaged unit (unitId from accDamageUnits
    // [name][i].id) — each damaged unit is its own row (migration 021), not
    // a single string shared across however many happen to be damaged.
    setAccDamageUnitNotes(id, unitId, notes) {
      api('PATCH', '/api/instances/' + id + '/accessory-damage-unit/' + unitId, { notes });
      refresh(); emit();
    },
    // trades a damaged unit on this instance for a clean one from the Parts Bin
    swapAccessoryForClean(id, name) {
      api('POST', '/api/instances/' + id + '/accessory/swap-clean', { name });
      refresh(); emit();
    },
    // moves `count` units of an accessory from this instance to another owned
    // copy of the same figure — manual counterpart to the ⚖ rebalance engine
    // pairs this copy with one copy of another set member (partnerId), or clears
    // that member's slot (null) — instance packs, migration 027 / Q26
    setPackPartner(id, partnerFigureId, partnerId) {
      api('POST', '/api/instances/' + id + '/pack', { partnerFigureId, partnerId });
      refresh(); emit();
    },
    // this copy leaves its pack (the checklist's "unlink"); set tag kept
    leavePack(id) {
      api('POST', '/api/instances/' + id + '/pack/leave');
      refresh(); emit();
    },
    moveAcc(fromId, toId, name, count = 1) {
      api('POST', '/api/instances/' + fromId + '/accessory/move', { toInstanceId: toId, name, count });
      refresh(); emit();
    },
    // moves 1 unit of an accessory off this instance and into the Parts Bin —
    // prefers a damaged unit when one exists (see server/instances.js)
    swapAccessoryToBin(id, name) {
      api('POST', '/api/instances/' + id + '/accessory/swap-to-bin', { name });
      refresh(); emit();
    },
    removeInstance(id) {
      api('DELETE', '/api/instances/' + id);
      refresh(); emit();
    },
    // Master Collection target quantities (migration 009) — id is either a
    // figures.id (single-variant figure) or a variant_lookup.id (a specific
    // production variant); see catalog `variants[].id` (null = figure-level).
    // The catalog (CAT/CAT_BY_ID) is otherwise pure read-only reference data
    // fetched once at load, so unlike updateInstance there's no /api/catalog
    // refetch to reflect this write — instead patch the cached figure object
    // in place (same references app-detail.jsx's INV_CAT_BY_ID holds) so the
    // change shows up on the next render without a full page reload.
    setFigureMasterTarget(id, target) {
      api('PATCH', '/api/figures/' + id, { masterTarget: target });
      const fig = CAT_BY_ID.get(id);
      if (fig) {
        fig.masterTarget = target;
        const placeholder = (fig.variants || []).find(v => v.id == null);
        if (placeholder) placeholder.masterTarget = target;
      }
      emit();
    },
    setVariantMasterTarget(id, target) {
      api('PATCH', '/api/variants/' + id, { masterTarget: target });
      for (const fig of CAT) {
        const v = (fig.variants || []).find(v => v.id === id);
        if (v) { v.masterTarget = target; break; }
      }
      emit();
    },
    // Master Collection note (migration 013) — figure-level free text (e.g.
    // "yellowing, look for upgrade"), shown in the Master Collection card
    // header. Same fetch-once-catalog-cache patch as setFigureMasterTarget.
    setFigureMasterNotes(id, notes) {
      api('PATCH', '/api/figures/' + id, { masterNotes: notes });
      const fig = CAT_BY_ID.get(id);
      if (fig) fig.masterNotes = notes;
      emit();
    },

    // ---- Parts Bin: loose accessories (global stock — see server/instances.js) ----
    // entry: { id, catalogId, accessory, qty, damaged, damageUnits, notes, addedAt }
    // damageUnits: [{id, notes}, ...], one per damaged loose unit (migration
    // 021), length always equals `damaged`; id feeds setPartDamageUnitNotes.
    binEntries() { return state.bin; },
    // damageNotes: one string per damaged unit (array, length up to `damaged`
    // — missing/blank entries are fine) so a batch of N damaged units can
    // each get their own distinct note right at intake. A bare string is
    // also accepted and applies to every damaged unit in the batch alike.
    addPart({ catalogId, accessory, qty = 1, notes = '', damaged = 0, damageNotes = [] }) {
      api('POST', '/api/parts-bin', { catalogId, accessory, qty, notes, damaged, damageNotes });
      refresh(); emit();
    },
    adjustPart(id, delta) {
      api('PATCH', '/api/parts-bin/' + id, { delta });
      refresh(); emit();
    },
    setPartDamage(id, units) {
      api('PATCH', '/api/parts-bin/' + id + '/damage', { units });
      refresh(); emit();
    },
    // sets the note on ONE specific damaged loose unit (unitId from a bin
    // entry's damageUnits[i].id) — see setAccDamageUnitNotes above, same idea.
    setPartDamageUnitNotes(unitId, notes) {
      api('PATCH', '/api/parts-bin/damage-unit/' + unitId, { notes });
      refresh(); emit();
    },
    removePart(id) {
      api('DELETE', '/api/parts-bin/' + id);
      refresh(); emit();
    },
    // splittable accessories (migration 022): cut a copy's sheet into its
    // pieces, undo that, or cut one loose sheet in the bin
    splitAcc(id, accessoryId) {
      api('POST', '/api/instances/' + id + '/accessory/split', { accessoryId });
      refresh(); emit();
    },
    unsplitAcc(id, accessoryId) {
      api('POST', '/api/instances/' + id + '/accessory/unsplit', { accessoryId });
      refresh(); emit();
    },
    splitPart(accessoryId) {
      api('POST', '/api/parts-bin/' + accessoryId + '/split');
      refresh(); emit();
    },
    // pull one loose unit onto an owned instance's accessory checklist (two-way A)
    pullPart(partId, instanceId, accessory) {
      api('POST', '/api/parts-bin/' + partId + '/pull', { instanceId, accessory });
      refresh(); emit();
    },
    // deposit accessories into the bin (two-way B — kept parts from a removed copy)
    depositParts(catalogId, parts) { // parts: [{accessory, qty}]
      api('POST', '/api/parts-bin/deposit', { catalogId, parts });
      refresh(); emit();
    },
    clearAll() {
      api('POST', '/api/clear');
      refresh(); emit();
    },
    exportJSON() { return JSON.stringify(state, null, 2); },
    importJSON(text) {
      try {
        const o = JSON.parse(text);
        if (o && Array.isArray(o.instances)) {
          if (!Array.isArray(o.bin)) o.bin = [];
          api('POST', '/api/import', o);
          refresh(); emit();
          return true;
        }
      } catch {}
      return false;
    },
  };
export const JoeData = { CAT, CAT_BY_ID, ACC, ACC_BY_ID, bpReq, instOwn, instPct, instWhole, accDamagePct, clusterBlueprint, bpForVariant, packBorrowed, withBorrowed, effectiveAcc, groupLabel, optLabel, instancesOf, ownedCount, figureSummary, editionSummaries, totals, masterTotals, setProgress, setSlots, ALL_SETS };
