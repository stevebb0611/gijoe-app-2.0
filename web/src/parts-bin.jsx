// parts-bin.jsx — WORKING loose-accessory inventory, wired to JoeStore.
// Ported from the parts-bin.jsx prototype, adapted to the real schema: parts
// are identified by a global accessory_id (not figure-scoped) — see
// PARTS_BIN.md "DATA MODEL". Shared-vs-single-use and the home figure are
// derived from figure_accessories (server/accessories.js), not hand-authored
// sample data. Reverse-lookup, fills-a-gap and pull-to-complete all run
// against the real collection in the store.
import React from 'react';
import { JoeStore, JoeData } from './store.js';
import { figState, applyRebalance, swapSuggestions, applySwaps, DmgPopover, CompRing, InvDetailModal } from './app-detail.jsx';
import { AccSwatch } from './acc-colors.jsx';
import { VersionChip } from './fig-identity.jsx';
import { figIdentityText, formatYear, sectionOf, CONVENTION_SECTION } from './fig-identity.js';
import { usePref, oneOf } from './prefs.js';
import { normalizeSearch } from './search-util.js';
import { BrandHome, VehiclesNavLink } from './line-ui.jsx';
import { LINE } from '../../shared/line-profile.js';

// Splittable sheets (migration 022): parent accessory_id -> its piece names,
// read off the catalog blueprints (tuple index 8 = splitOf).
const SPLIT_PIECES = new Map();
JoeData.CAT.forEach(cf => (cf.blueprint || []).forEach(r => {
  if (!r[8]) return;
  if (!SPLIT_PIECES.has(r[8])) SPLIT_PIECES.set(r[8], new Set());
  SPLIT_PIECES.get(r[8]).add(r[0]);
}));

const figLabel = (cf) => cf ? figIdentityText({ name: cf.name, version: cf.ver ? 'v' + cf.ver : '' }) : "—";

// "Shared by N · fits X / Y / Z / ..." — name list capped so hyper-common
// parts (e.g. a battle stand shared by 90+ figures) don't blow out the row.
// `count` (distinct figure_id rows from the server) is passed separately from
// `names` because names are deduped by code_name — two versions of the same
// figure (e.g. Budo v1/v2) collapse to one name but still count as 2 shares.
const FITS_CAP = 5;
function fitsLabel(names, count) {
  if (!names || !names.length) return "shared by multiple figures";
  const shown = names.slice(0, FITS_CAP).join(" / ");
  const extra = names.length - FITS_CAP;
  return "shared by " + (count || names.length) + " · fits " + shown + (extra > 0 ? " +" + extra + " more" : "");
}

function useStore() {
  const [, force] = React.useReducer(x => x + 1, 0);
  React.useEffect(() => JoeStore.subscribe(force), []);
  return JoeStore.get();
}

// Instance packs (migration 027, Q26): a shared part a pack is missing is owed once —
// by its anchor copy (lowest catalog id, then lowest copy id) — so the bin is asked
// for one Sky Hook per Tomax/Xamot pair, not two. A pulled unit then covers every mate.
const packAnchor = (c, catalogId) => !c.packMates.some(m => m.catalogId < catalogId || (m.catalogId === catalogId && m.id < c.id));
const owesRow = (c, catalogId, row) => !(row[10] && c.packId && !packAnchor(c, catalogId));

// ---- reverse-lookup: which owned copies are missing which parts ----
function buildNeeds() {
  const needs = [];
  const ownedIds = [...new Set(JoeStore.get().instances.map(i => i.catalogId))];
  ownedIds.forEach(id => {
    const cf = JoeData.CAT_BY_ID.get(id); if (!cf) return;
    const bp = cf.blueprint || []; if (!bp.length) return;
    // Per edition, so "No. N" matches the Figures page (convention copies are
    // numbered in their own list, migration 025).
    JoeData.editionSummaries(id).forEach(sum => {
    const fig = figLabel(cf) + (sum.edition === 'convention' ? ' · Conv.' : '');
    sum.copies.forEach(c => {
      if (c.moc) return; // sealed — accessories aren't tracked individually, never a pull target
      // A copy only "needs" what its own production variant actually calls
      // for — see bpForVariant + ACCESSORY_GROUPS.md "variant_id".
      const bpv = JoeData.bpForVariant(bp, c.variant, c.splits, c.convention);
      bpv.forEach((row) => {
        const [name, q, accessoryId] = row;
        // effAcc counts a shared part a pack-mate holds (migration 027)
        const have = (c.effAcc && c.effAcc[name]) || 0;
        if (have < q && owesRow(c, id, row)) {
          // One pull only ever advances units_owned by 1 (server/instances.js
          // pullPart) — pctAfter reflects that single unit, not the full
          // remaining deficit, so it matches what clicking the row actually does.
          const accAfter = { ...c.effAcc, [name]: have + 1 };
          needs.push({
            instanceId: c.id, catalogId: id, no: c.no, fig, accessory: name, accessoryId, missing: q - have,
            pctBefore: c.pct, pctAfter: JoeData.instPct(bpv, accAfter),
            // Q25 ranking inputs: this copy's total remaining gaps (slot-level, so a
            // pick-one group counts once) and whether it's a Master Collection keeper.
            remainingGapCount: c.missing.length, masterCollection: !!c.masterCollection,
          });
        }
      });
    });
    });
  });
  return needs;
}

// match a bin entry (global accessory_id) to the gaps it can fill — any figure
// using the same accessory_id is compatible, so this is plain id equality.
// Q25 Part B — who gets a scarce bin part first: the copy closest to done (fewest
// remaining gaps), then a Master Collection keeper (★, upgrade-wanted ones included),
// then stable figure/copy order. Was first-found order, i.e. effectively random.
function needPriority(a, b) {
  return (a.remainingGapCount - b.remainingGapCount)
      || (Number(b.masterCollection) - Number(a.masterCollection))
      || a.fig.localeCompare(b.fig)
      || (a.catalogId - b.catalogId)
      || (a.no - b.no)
      || (a.instanceId - b.instanceId);
}

function evaluate(entry, NEEDS) {
  const matched = NEEDS.filter(n => n.accessoryId === entry.id).sort(needPriority); // "needed by" lists in pull order
  const missingUnits = matched.reduce((s, n) => s + n.missing, 0);
  return { matched, needed: matched.length, fillable: Math.min(entry.qty, missingUnits) };
}

// concrete one-tap pulls available right now (one per fillable gap, capped by qty)
function buildSuggestions(bin, NEEDS) {
  const remaining = {}; bin.forEach(e => { remaining[e.id] = e.qty; });
  const out = [];
  [...NEEDS].sort(needPriority).forEach(n => {
    const part = bin.find(e => e.id === n.accessoryId && remaining[e.id] > 0);
    if (part) { remaining[part.id] -= 1; out.push({ need: n, partId: part.id, accessory: n.accessory }); }
  });
  return out;
}

// Q25 B5 — Recommend: owned copies the bin can finish ENTIRELY, each with the pulls
// that do it. Slot-aware (improves on PLANNING.md's raw-row version): walking copies
// closest-to-done first, a part is reserved for a copy only if it raises that copy's
// completeness (JoeData.instOwn) — so a pick-one slot takes ONE option, not all three
// — and the copy is recommended only if it ends up whole (JoeData.instWhole).
// Reservations are released when a copy can't be finished, so stock goes to copies
// that will actually complete. Full deficits are reserved (a qty-2 slot takes 2).
function buildRecommendations(bin, NEEDS) {
  const remaining = {}; bin.forEach(e => { remaining[e.id] = e.qty; });
  const cands = [];
  for (const id of [...new Set(JoeStore.get().instances.map(i => i.catalogId))]) {
    const cf = JoeData.CAT_BY_ID.get(id); if (!cf || !(cf.blueprint || []).length) continue;
    for (const sum of JoeData.editionSummaries(id)) for (const c of sum.copies) {
      if (c.moc || c.whole) continue;
      cands.push({ cf, c, edition: sum.edition, owned: sum.owned,
        bpv: JoeData.bpForVariant(cf.blueprint, c.variant, c.splits, c.convention),
        key: { remainingGapCount: c.missing.length, masterCollection: !!c.masterCollection, fig: figLabel(cf), catalogId: id, no: c.no, instanceId: c.id } });
    }
  }
  cands.sort((a, b) => needPriority(a.key, b.key));
  const out = [];
  for (const k of cands) {
    let acc = { ...(k.c.effAcc || k.c.acc || {}) };
    const take = {}; const pulls = [];
    for (const row of k.bpv) {
      const [name, q, accessoryId] = row;
      const have = acc[name] || 0; if (have >= q || !owesRow(k.c, k.cf.id, row)) continue;
      const units = q - have;
      if ((remaining[accessoryId] || 0) - (take[accessoryId] || 0) < units) continue;
      const next = { ...acc, [name]: q };
      if (JoeData.instOwn(k.bpv, next) <= JoeData.instOwn(k.bpv, acc)) continue; // doesn't advance this copy
      acc = next; take[accessoryId] = (take[accessoryId] || 0) + units; pulls.push({ name, accessoryId, units });
      if (JoeData.instWhole(k.bpv, acc)) break;
    }
    if (!pulls.length || !JoeData.instWhole(k.bpv, acc)) continue;
    for (const a in take) remaining[a] -= take[a];
    const ids = new Set(pulls.map(p => p.accessoryId));
    const alsoNeeded = [...new Set(NEEDS.filter(n => ids.has(n.accessoryId) && n.instanceId !== k.c.id)
      .sort(needPriority).map(n => n.fig + ' No. ' + n.no))];
    out.push({ key: k.c.id, instanceId: k.c.id, catalogId: k.cf.id, no: k.c.no, edition: k.edition, owned: k.owned,
      name: k.cf.name, version: 'v' + k.cf.ver, specialty: k.cf.role || null,
      year: k.edition === 'convention' ? CONVENTION_SECTION : sectionOf(k.cf),
      keeper: !!k.c.masterCollection, pulls, alsoNeeded });
  }
  return out;
}
// Applies one recommendation — one pullPart per unit (each atomic + server-checked).
function applyRecommendation(r) {
  r.pulls.forEach(p => { for (let u = 0; u < p.units; u++) JoeStore.pullPart(p.accessoryId, r.instanceId, p.name); });
}

const FILTERS = [
  { key: 'shared', label: 'Shared' },
  { key: 'single', label: 'Single-use' },
];
const GROUPBYS = [
  { key: 'home',   label: 'FIGURE' },
  { key: 'group',  label: 'CATEGORY' },
  { key: 'status', label: 'STATUS' },
];

// ============================================================ part row
function PartRow({ entry, NEEDS, openId, setOpenId }) {
  const ev = evaluate(entry, NEEDS);
  const open = openId === entry.id;
  const [dmgOpen, setDmgOpen] = React.useState(false);
  const dmgBtnRef = React.useRef(null);
  const home = entry.shared ? fitsLabel(entry.homeFigureNames, entry.figureCount) : (entry.homeFigureName || "—");
  return (
    <div className={"pb-row" + (ev.needed ? " is-needed" : "")}>
      <div className="pb-qty">
        <span className="pb-qty__n">×{entry.qty}</span>
        {entry.damaged > 0 && <span className="pb-qty__dmg" title={entry.damaged + " of these units are damaged"}>{entry.damaged} damaged</span>}
      </div>
      <div className="pb-main">
        <div className="pb-name">
          <AccSwatch color={entry.color} />{entry.accessory}
          {SPLIT_PIECES.has(entry.id) && (
            <button type="button" className="acc__bin-pull pb-split" title={"Cut one " + entry.accessory + " into " + [...SPLIT_PIECES.get(entry.id)].join(" + ")}
                    onClick={() => JoeStore.splitPart(entry.id)}>split ›</button>
          )}
        </div>
        <div className="pb-fits">figure: <b>{home}</b></div>
        <div className="pb-status">
          {ev.needed > 0 ? (
            <button className="pb-need" onClick={() => setOpenId(open ? null : entry.id)}>
              ▸ fills {ev.fillable} gap{ev.fillable !== 1 ? "s" : ""} · needed by {ev.needed} figure{ev.needed !== 1 ? "s" : ""}
            </button>
          ) : <span className="pb-none">no current need</span>}
        </div>
        {open && ev.matched.length > 0 && (
          <div className="pb-needs">
            {ev.matched.map((n, i) => (
              <button key={i} className="pb-needs__row" disabled={entry.qty === 0}
                      onClick={() => JoeStore.pullPart(entry.id, n.instanceId, entry.accessory)}>
                <CompRing pct={n.pctBefore} previewPct={n.pctAfter} size={34} neutral />
                <span className="pb-needs__label">
                  <span className="pb-needs__inst">{n.fig} · No. {n.no}</span>
                  <span className="pb-needs__pct">{n.pctBefore}% <b>&rarr; {n.pctAfter}%</b></span>
                </span>
                <span className="pb-needs__act">move to figure ›</span>
              </button>
            ))}
          </div>
        )}
        {entry.notes && <div className="pb-noteline">✎ <span>{entry.notes}</span></div>}
      </div>
      <div className="pb-actions">
        <button className="pb-btn pb-btn--ghost" onClick={() => JoeStore.adjustPart(entry.id, +1)}>＋</button>
        <button className="pb-btn pb-btn--ghost" onClick={() => JoeStore.adjustPart(entry.id, -1)}>－</button>
        <span className="pb-dmg">
          <button ref={dmgBtnRef} className={"pb-btn pb-btn--ghost pb-btn--dmg" + (dmgOpen ? " is-on" : "") + (entry.damaged > 0 ? " has-damage" : "")}
                  title="Mark units of this loose part as damaged" onClick={() => setDmgOpen(v => !v)}>⚠</button>
          {dmgOpen && (
            <DmgPopover anchorRef={dmgBtnRef} onRequestClose={() => setDmgOpen(false)}
                        name={entry.accessory} count={entry.qty}
                        checked={Array.from({ length: entry.qty }, (_, k) => k < entry.damaged)}
                        onSet={(k) => JoeStore.setPartDamage(entry.id, k)}
                        unitNotes={entry.damageUnits} onSetUnitNotes={(unitId, v) => JoeStore.setPartDamageUnitNotes(unitId, v)} />
          )}
        </span>
      </div>
    </div>
  );
}

// One accessory option row inside AddPartModal's list — its own component
// (rather than inline in the .map() below) so it can hold its own ⚠ trigger
// ref for DmgPopover's portal to anchor against.
function PbAccOpt({ name, qreq, color, meta, item, dOpen, onToggleAcc, onBump, onToggleDmg, onSetDamaged, onSetDamageNoteUnit }) {
  const dmgBtnRef = React.useRef(null);
  const on = !!item;
  // One independently-editable note per damaged unit, same as a persisted bin
  // entry's damageUnits — id is just the array index since nothing's saved
  // yet (see setDamageNoteUnit in AddPartModal).
  const unitNotes = on ? Array.from({ length: item.damaged }, (_, i) => ({ id: i, notes: item.damageNotes[i] || '' })) : null;
  return (
    <div className={"pb-accopt" + (on ? " is-sel" : "")}>
      <button type="button" className="pb-accopt__hit" onClick={onToggleAcc}>
        <span className="pb-accopt__radio"></span>
        <span className="pb-accopt__namewrap">
          <AccSwatch color={color} />
          <span className="pb-accopt__n">{name}{qreq > 1 ? " ×" + qreq : ""}</span>
        </span>
        <span className="pb-accopt__cat">{(meta && meta.categoryLabel) || "—"}</span>
      </button>
      {on && (
        <div className="qstep qstep--sm">
          <button type="button" onClick={() => onBump(-1)}>－</button>
          <span className="qstep__n">{item.qty}</span>
          <button type="button" onClick={() => onBump(+1)}>＋</button>
        </div>
      )}
      {on && (
        <span className="pb-dmg">
          <button ref={dmgBtnRef} type="button"
                  className={"pb-btn pb-btn--ghost pb-btn--dmg" + (dOpen ? " is-on" : "") + (item.damaged > 0 ? " has-damage" : "")}
                  title="Mark units of this part as damaged" onClick={onToggleDmg}>⚠</button>
          {dOpen && (
            <DmgPopover anchorRef={dmgBtnRef} onRequestClose={onToggleDmg}
                        name={name} count={item.qty}
                        checked={Array.from({ length: item.qty }, (_, k) => k < item.damaged)}
                        onSet={onSetDamaged}
                        unitNotes={unitNotes} onSetUnitNotes={onSetDamageNoteUnit} />
          )}
        </span>
      )}
    </div>
  );
}

// ============================================================ add-a-loose-part (figure-first, whole catalog)
function AddPartModal({ onClose }) {
  const [q, setQ] = React.useState('');
  const [figId, setFigId] = React.useState(null);
  const [sel, setSel] = React.useState({}); // { accessoryName: { qty, damaged, damageNotes: [one string per damaged unit] } }
  const [dmgOpen, setDmgOpen] = React.useState(() => new Set()); // accessory names with their damage panel open
  const [notes, setNotes] = React.useState('');

  const query = normalizeSearch(q);
  const results = query
    ? JoeData.CAT.filter(f => normalizeSearch(f.name).includes(query) || normalizeSearch(f.role || '').includes(query)).slice(0, 40)
    : [];
  const fig = figId != null ? JoeData.CAT_BY_ID.get(figId) : null;
  const bp = fig ? (fig.blueprint || []) : [];
  const selNames = Object.keys(sel);
  const totalPieces = selNames.reduce((s, n) => s + sel[n].qty, 0);
  const canAdd = fig && selNames.length > 0;

  const choose = (f) => { setFigId(f.id); setSel({}); setDmgOpen(new Set()); };
  const toggleAcc = (name) => setSel(s => { const n = { ...s }; if (n[name]) delete n[name]; else n[name] = { qty: 1, damaged: 0, damageNotes: [] }; return n; });
  const bumpAcc = (name, d) => setSel(s => {
    const cur = s[name]; if (!cur) return s;
    const qty = Math.max(1, cur.qty + d);
    const damaged = Math.min(cur.damaged, qty);
    return { ...s, [name]: { ...cur, qty, damaged, damageNotes: cur.damageNotes.slice(0, damaged) } };
  });
  const toggleDmg = (name) => setDmgOpen(s => { const n = new Set(s); n.has(name) ? n.delete(name) : n.add(name); return n; });
  // Growing the damaged count pads damageNotes with blank slots (one
  // independently-editable note each — see PbAccOpt's unitNotes); shrinking
  // it truncates from the end, same "drop the newest" trim every other
  // damage-count setter in the app uses (see trimInstanceDamage/trimBinDamage
  // server-side, though those prefer blank rows first since real rows exist
  // by then — here nothing's persisted yet, so a plain truncate is enough).
  const setDamaged = (name, units) => setSel(s => {
    const cur = s[name]; if (!cur) return s;
    const damaged = Math.max(0, Math.min(units, cur.qty));
    const damageNotes = damaged > cur.damaged
      ? [...cur.damageNotes, ...Array.from({ length: damaged - cur.damaged }, () => '')]
      : cur.damageNotes.slice(0, damaged);
    return { ...s, [name]: { ...cur, damaged, damageNotes } };
  });
  const setDamageNoteUnit = (name, idx, text) => setSel(s => {
    const cur = s[name]; if (!cur) return s;
    const damageNotes = [...cur.damageNotes]; damageNotes[idx] = text;
    return { ...s, [name]: { ...cur, damageNotes } };
  });
  const submit = () => {
    const notesV = notes.trim();
    selNames.forEach(name => {
      const it = sel[name];
      JoeStore.addPart({ catalogId: figId, accessory: name, qty: it.qty, notes: notesV, damaged: it.damaged, damageNotes: it.damageNotes.map(t => t.trim()) });
    });
    onClose();
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal__top">
          <span className="mk mk--add">＋</span>
          <div className="modal__title">ADD LOOSE PARTS</div>
          <button className="modal__x" onClick={onClose}>✕</button>
        </div>

        <div className="modal__list">
          {!fig ? (
            <div className="fld">
              <label className="fld__lab">FIND THE FIGURE</label>
              <div className="afield">
                <input className="inp" value={q} autoFocus onChange={e => setQ(e.target.value)} placeholder="search code name · specialty…" />
              </div>
              {query && (
                <div className="sugg">
                  {results.length === 0 ? <div className="sugg__none">No figures match.</div>
                    : results.map(f => (
                      <button key={f.id} className="sugg__item" onClick={() => choose(f)}>
                        <span>{f.name}<VersionChip version={f.ver ? "v" + f.ver : ""} /></span><em>{formatYear(f.year)} · {f.role || f.faction}</em>
                      </button>
                    ))}
                </div>
              )}
            </div>
          ) : (
            <React.Fragment>
              <div className="fld">
                <label className="fld__lab">FIGURE</label>
                <div className="pb-pickfig">
                  <span><b>{fig.name}</b><VersionChip version={fig.ver ? "v" + fig.ver : ""} /> <em>{formatYear(fig.year)} · {fig.role || fig.faction}</em></span>
                  <button className="pb-pickfig__x" onClick={() => { setFigId(null); setSel({}); setDmgOpen(new Set()); }}>change</button>
                </div>
              </div>
              <div className="fld">
                <label className="fld__lab">ACCESSORIES</label>
                {bp.length === 0
                  ? <div className="fld__note">No accessories on file for this figure.</div>
                  : <div className="pb-acclist">
                      {bp.map(([name, qreq, accessoryId, , , , color]) => (
                        <PbAccOpt key={name} name={name} qreq={qreq} color={color}
                                  meta={JoeData.ACC_BY_ID.get(accessoryId)} item={sel[name]}
                                  dOpen={!!sel[name] && dmgOpen.has(name)}
                                  onToggleAcc={() => toggleAcc(name)}
                                  onBump={(d) => bumpAcc(name, d)}
                                  onToggleDmg={() => toggleDmg(name)}
                                  onSetDamaged={(k) => setDamaged(name, k)}
                                  onSetDamageNoteUnit={(idx, v) => setDamageNoteUnit(name, idx, v)} />
                      ))}
                    </div>}
              </div>
              <div className="fld">
                <label className="fld__lab">NOTES <span className="fld__opt">optional</span></label>
                <input className="inp" value={notes} maxLength={80} onChange={e => setNotes(e.target.value)} placeholder="e.g. repro · yellowed · 5/24 show…" />
              </div>
            </React.Fragment>
          )}
        </div>

        <div className="modal__foot">
          <div className="modal__sum">
            {fig && selNames.length > 0 && (
              <span><b>{selNames.length}</b> part{selNames.length !== 1 ? "s" : ""} · {totalPieces} piece{totalPieces !== 1 ? "s" : ""} → {fig.name}</span>
            )}
          </div>
          <button className="modal__confirm" disabled={!canAdd} onClick={submit}>ADD TO BIN</button>
        </div>
      </div>
    </div>
  );
}

// ============================================================ rebalance panel (live)
function RebalanceModal({ figs, onClose }) {
  React.useEffect(() => {
    const h = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", h); return () => document.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal__top">
          <span className="mk" style={{ color: 'var(--accent)' }}>⚖</span>
          <div className="modal__title">REBALANCE ACCESSORIES</div>
          <button className="modal__x" onClick={onClose}>✕</button>
        </div>
        <div className="rebal-intro">
          <div className="rebal-intro__hd">ACCESSORY MOVEMENT TYPES</div>
          <div className="rebal-intro__row"><i className="rebal-key rebal-key--whole" /><span><b>Completes a Copy</b>, move accessories to complete a whole figure</span></div>
          <div className="rebal-intro__row"><i className="rebal-key rebal-key--partial" /><span><b>Best Partial</b>, move accessories to close completion gaps</span></div>
          <div className="rebal-intro__row"><i className="rebal-key rebal-key--swap" /><span><b>Swap for Clean</b>, swap damaged for clean accessories within the Parts Bin</span></div>
        </div>
        {figs.length === 0
          ? <div className="rebal-empty">Nothing to rebalance.</div>
          : <div className="rebal-list">
              {figs.map(r => {
                const partial = r.mode === 'partial';
                const isSwap = r.mode === 'swap';
                const mvs = isSwap ? r.swapMoves : (partial ? r.st.partial.moves : r.st.moves);
                return (
                <div key={r.key} className={"rebal-fig" + (partial ? " rebal-fig--partial" : "") + (isSwap ? " rebal-fig--swap" : "")}>
                  <div className="rebal-fig__hd">
                    <span className="rebal-fig__name">{r.name}<VersionChip version={r.version} /></span>
                    <span className="rebal-fig__meta">{r.specialty ? r.specialty + " · " : ""}{formatYear(r.year)} · ×{isSwap ? r.owned : r.st.owned}</span>
                    {isSwap
                      ? <span className="rebal-fig__goal is-swap">{mvs.length} unit{mvs.length !== 1 ? "s" : ""}</span>
                      : <span className={"rebal-fig__goal" + (partial ? " is-partial" : "")}>
                          {partial
                            ? "No. " + r.st.partial.targetNo + ": " + r.st.partial.from + "→" + r.st.partial.to + "/" + r.st.partial.reqCount
                            : "+" + (r.st.optimalWhole - r.st.currentWhole) + " whole"}
                        </span>}
                  </div>
                  <div className="rebal-fig__kind">{isSwap ? "SWAP FOR CLEAN" : partial ? "BEST PARTIAL" : "COMPLETES A COPY"}</div>
                  <div className="rebal-moves">
                    {isSwap
                      ? mvs.slice(0, 6).map((m, i) => (
                          <span key={i} className="rebal-move">Swap damaged <b>{m.accessory}</b> on <b>No. {m.no}</b> for a clean unit — <b>Parts Bin</b></span>
                        ))
                      : mvs.slice(0, 6).map((m, i) => (
                          <span key={i} className="rebal-move">Move <b>{m.qty > 1 ? m.qty + "× " : ""}{m.part}</b> from <b>No. {m.from}</b> → <b>No. {m.to}</b></span>
                        ))}
                  </div>
                  <button className="rebal-fig__act" onClick={() => isSwap ? applySwaps(r.id, r.edition) : applyRebalance(r.id, r.mode, r.edition)}>{isSwap ? "APPLY SWAP" : "APPLY MOVES"}</button>
                </div>
                );
              })}
            </div>}
      </div>
    </div>
  );
}

// ============================================================ recommend panel (Q25 B7)
function RecommendModal({ recs, onClose }) {
  React.useEffect(() => {
    const h = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", h); return () => document.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal__top">
          <span className="mk mk--recommend">✓</span>
          <div className="modal__title">RECOMMENDED PULLS</div>
          <button className="modal__x" onClick={onClose}>✕</button>
        </div>
        {recs.length === 0
          ? <div className="rebal-empty">Nothing the bin can finish.</div>
          : <div className="rebal-list">
              {recs.map(r => (
                <div key={r.key} className="rebal-fig rebal-fig--recommend">
                  <div className="rebal-fig__hd">
                    <span className="rebal-fig__name">{r.name}<VersionChip version={r.version} /> No. {r.no}{r.keeper && <span className="recommend-star" title="Master Collection">★</span>}</span>
                    <span className="rebal-fig__meta">{r.specialty ? r.specialty + " · " : ""}{formatYear(r.year)} · ×{r.owned}</span>
                    <span className="rebal-fig__goal is-recommend">→ whole</span>
                  </div>
                  <div className="rebal-fig__kind">FINISHES A COPY</div>
                  <div className="rebal-moves">
                    {r.pulls.map((p, i) => (
                      <span key={i} className="rebal-move">Pull <b>{p.units > 1 ? p.units + "× " : ""}{p.name}</b> from <b>Parts Bin</b> → <b>No. {r.no}</b></span>
                    ))}
                  </div>
                  {r.alsoNeeded.length > 0 && (
                    <div className="recommend-why">Also needed by: {r.alsoNeeded.slice(0, 3).join(", ")}{r.alsoNeeded.length > 3 ? " +" + (r.alsoNeeded.length - 3) : ""}</div>
                  )}
                  <button className="rebal-fig__act" onClick={() => applyRecommendation(r)}>APPLY PULLS</button>
                </div>
              ))}
            </div>}
      </div>
    </div>
  );
}

// ============================================================ group section
function GroupSection({ sec, sep, collapsed, toggle, NEEDS, openId, setOpenId, openFigure }) {
  const t = sec.rows.reduce((o, { e, ev }) => { o.pieces += e.qty; o.fills += ev.fillable; return o; }, { pieces: 0, fills: 0 });
  // The head is a div (not a button) so the year links inside it can be real buttons.
  return (
    <section className={"grp" + (sep ? " grp--sep" : "")}>
      <div className="grp__head" role="button" tabIndex={0} onClick={() => toggle(sec.key)}
           onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(sec.key); } }}>
        <span className={"grp__chev" + (collapsed ? " is-closed" : "")}>▾</span>
        <span className="grp__title">{sec.label}
          {sec.figs && sec.figs.length > 0 && (
            <span className="grp__years"> (
              {sec.figs.map((f, i) => (
                <React.Fragment key={f.id}>
                  {i > 0 && " / "}
                  <button type="button" className="grp__year" title={f.owned ? "Open figure" : "Add figure"}
                          onClick={(e) => { e.stopPropagation(); openFigure(f.id, f.owned); }}>{f.label}</button>
                </React.Fragment>
              ))}
            )</span>
          )}
        </span>
        <span className="grp__meta">
          {sec.rows.length} part{sec.rows.length !== 1 ? "s" : ""} · {t.pieces} pc
          {t.fills > 0 ? <em className="is-fill"> · {t.fills} fill gaps</em> : null}
        </span>
      </div>
      {!collapsed && (
        <div className="grp__body">
          {sec.rows.map(({ e }) => <PartRow key={e.id} entry={e} NEEDS={NEEDS} openId={openId} setOpenId={setOpenId} />)}
        </div>
      )}
    </section>
  );
}

// Within a "GROUP BY FIGURE" header, several release years can share one
// bare-name heading (e.g. Bazooka '85 + '88) — sort by the year-qualified
// label first so same-year accessories cluster instead of interleaving by
// accessory name alone. Within a given year, order by category_id (CSV
// order — helmet before backpack, etc.) so each year-cluster reads like the
// figure's own blueprint instead of alphabetically by accessory name.
const byFigureThenNeed = (a, b) => (a.e.homeFigureName || '').localeCompare(b.e.homeFigureName || '') || ((a.e.categoryId ?? Infinity) - (b.e.categoryId ?? Infinity)) || (b.ev.needed - a.ev.needed) || a.e.accessory.localeCompare(b.e.accessory);

function buildSections(items, mode) {
  const byNeed = (a, b) => (b.ev.needed - a.ev.needed) || a.e.accessory.localeCompare(b.e.accessory);
  let keyOf, labelOf, order = null, sortByCatId = false;
  if (mode === 'group') {
    keyOf = ({ e }) => e.categoryLabel || '—';
    labelOf = (k) => k.toUpperCase();
    sortByCatId = true;
  } else if (mode === 'home') {
    keyOf = ({ e }) => e.shared ? 'Shared' : (e.homeFigureGroup || '—');
    labelOf = (k) => k === 'Shared' ? 'SHARED · FITS MULTIPLE CHARACTERS' : k;
  } else {
    keyOf = ({ ev }) => ev.needed ? 'gap' : 'none'; order = ['gap', 'none'];
    labelOf = (k) => ({ gap: 'FILLS GAPS', none: 'NO CURRENT NEED' }[k]);
  }
  const map = new Map();
  const catIdOf = new Map(); // category label -> its numeric category_id (CSV order)
  items.forEach(it => {
    const k = keyOf(it);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(it);
    if (sortByCatId && !catIdOf.has(k)) catIdOf.set(k, it.e.categoryId != null ? it.e.categoryId : Infinity);
  });
  let keys = [...map.keys()];
  if (sortByCatId) {
    keys.sort((a, b) => catIdOf.get(a) - catIdOf.get(b));
  } else if (mode === 'home') {
    // "Shared" isn't a figure — keep it out of the alphabetical run and
    // always trailing, set off by a divider (see .grp--sep).
    keys.sort((a, b) => (a === 'Shared') - (b === 'Shared') || String(a).localeCompare(String(b)));
  } else {
    keys.sort((a, b) => order ? order.indexOf(a) - order.indexOf(b) : String(a).localeCompare(String(b)));
  }
  const rowSort = mode === 'home' ? byFigureThenNeed : byNeed;
  // Figure-group header years — one per distinct figure the group's
  // rows fit, e.g. SPIRIT (1984 / 1989). Each opens that
  // figure's detail modal, or Add Figure if it isn't owned yet.
  const figsOf = (k) => {
    if (mode !== 'home' || k === 'Shared') return null;
    const ids = [...new Set(map.get(k).flatMap(({ e }) => e.homeFigureIds || []))];
    const figs = ids.map(id => {
      const cf = JoeData.CAT_BY_ID.get(id);
      return { id, year: cf ? cf.year : null, ver: cf ? cf.ver : null, owned: JoeData.ownedCount(id, null, 'all') > 0 };
    }).sort((a, b) => (a.year || 0) - (b.year || 0) || (a.ver || 0) - (b.ver || 0));
    // Two versions released the same year would read "1985 / 1985" — add the version to tell them apart.
    const dupYear = (f) => figs.filter(g => g.year === f.year).length > 1;
    return figs.map(f => ({ ...f, label: (f.year ? formatYear(f.year) : '?') + (dupYear(f) && f.ver ? ' v' + f.ver : '') }));
  };
  return keys.map(k => ({ key: k, label: labelOf(k), rows: map.get(k).sort(rowSort), sep: mode === 'home' && k === 'Shared', figs: figsOf(k) }));
}

// ============================================================ app
// ---- hose balance: generic shared parts (G.I. Joe: the three black hose lengths) ----
// One physical part per length, shared across ~30 figures, so the useful view
// is per-figure tallies (copies with / without) rather than per-copy needs —
// tells the owner where a hose can come from and where it would finish a copy.
// Read-only; sealed (MOC) copies are skipped, same as buildNeeds().
// The codes come from the line profile (features.hoseBalance); absent = no chip.
const HOSE_LENGTHS = LINE.features.hoseBalance?.codes || [];

function buildHoseBalance() {
  const byCode = new Map(HOSE_LENGTHS.map(h => [h.code, { ...h, rows: [], have: 0, need: 0, without: 0 }]));
  const ownedIds = [...new Set(JoeStore.get().instances.map(i => i.catalogId))];
  ownedIds.forEach(id => {
    const cf = JoeData.CAT_BY_ID.get(id); if (!cf) return;
    const bp = cf.blueprint || []; if (!bp.length) return;
    const sum = JoeData.figureSummary(id, 'all'); if (!sum) return; // tallies only, every copy
    const rows = new Map(); // hose code -> row for this figure
    sum.copies.forEach(c => {
      if (c.moc) return;
      JoeData.bpForVariant(bp, c.variant, c.splits, c.convention).forEach(([name, q, accessoryId]) => {
        const meta = JoeData.ACC_BY_ID.get(accessoryId);
        const len = meta && byCode.get(meta.code); if (!len) return;
        if (!rows.has(len.code)) rows.set(len.code, { id, year: cf.year, fig: figLabel(cf), req: q, copies: 0, withN: 0, withoutN: 0, have: 0, need: 0 });
        const r = rows.get(len.code);
        const have = Math.min((c.acc && c.acc[name]) || 0, q);
        r.copies++; r.have += have; r.need += q;
        if (have >= q) r.withN++; else r.withoutN++;
      });
    });
    rows.forEach((r, code) => {
      const len = byCode.get(code);
      len.rows.push(r); len.have += r.have; len.need += r.need; len.without += r.withoutN;
    });
  });
  const out = [...byCode.values()].filter(l => l.rows.length);
  out.forEach(l => l.rows.sort((a, b) => (a.year || 0) - (b.year || 0) || a.fig.localeCompare(b.fig)));
  return out;
}

// Shown in place of the parts list when the [Hose Balance] chip is on.
function HoseBalance({ store }) {
  const lengths = React.useMemo(buildHoseBalance, [store]);
  if (!lengths.length) return <div className="pbp-empty">No hose-carrying figures in the collection.</div>;
  return (
    <section className="pbp-stack">
      <div className="pbp-secthead">
        <span className="pbp-secthead__t">HOSE BALANCE</span>
        <span className="pbp-secthead__c">{lengths.map(l => `${l.short} ${l.have}/${l.need}`).join(" · ")}</span>
      </div>
      {(
        <div className="hose">
          {lengths.map(l => (
            <div key={l.code} className="hose__len">
              <div className="hose__lenhead">
                <span className="hose__lentitle">{l.label}</span>
                <span className="hose__lencount">{l.have} on figures · {l.need - l.have} short · {l.without} cop{l.without === 1 ? "y" : "ies"} incomplete</span>
              </div>
              {l.rows.map(r => (
                <div key={r.id} className={"hose__row" + (r.withoutN === 0 ? " is-full" : "")}>
                  <span className="hose__yr">{formatYear(r.year)}</span>
                  <span className="hose__fig">{r.fig}{r.req > 1 ? <em className="hose__req">needs {r.req}</em> : null}</span>
                  <span className="hose__n">
                    {r.copies} figure{r.copies === 1 ? "" : "s"} · <b>{r.withN}</b> with hoses · <b>{r.withoutN}</b> without
                    {r.req > 1 ? <span className="hose__units"> · {r.have}/{r.need} hoses</span> : null}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function PartsBin({ onNavigate, onAddInstance }) {
  const store = useStore();
  // remembered per browser (prefs.js, Q12)
  const [query, setQuery] = usePref('bin.query', '', (v) => typeof v === 'string');
  const [filter, setFilter] = usePref('bin.filter', 'all', oneOf(['all', 'hose', ...FILTERS.map((f) => f.key)]));
  const [groupBy, setGroupBy] = usePref('bin.groupBy', 'home', oneOf(GROUPBYS.map((g) => g.key)));
  const [openId, setOpenId] = React.useState(null);
  const [collapsed, setCollapsed] = React.useState(() => new Set());
  const [addOpen, setAddOpen] = React.useState(false);
  const [rebalOpen, setRebalOpen] = React.useState(false);
  const [recommendOpen, setRecommendOpen] = React.useState(false);
  const [figSel, setFigSel] = React.useState(null); // catalogId whose detail modal is open over the bin
  const openFigure = (id, owned) => owned ? setFigSel(id) : onAddInstance(id, null);
  const [intakeOpen, setIntakeOpen] = React.useState(false); // Ready to Complete starts collapsed every visit
  const [intakeShowAll, setIntakeShowAll] = React.useState(false); // 8-line cap until "show all"

  // bin entries decorated with real accessory metadata
  const bin = store.bin.map(e => {
    const meta = JoeData.ACC_BY_ID.get(e.id) || {};
    return { ...e, categoryId: meta.categoryId != null ? meta.categoryId : null, categoryLabel: meta.categoryLabel || null, color: meta.color || null, shared: !!meta.shared, figureCount: meta.figureCount || null, homeFigureIds: meta.homeFigureIds || null, homeFigureGroup: meta.homeFigureGroup || null, homeFigureName: meta.homeFigureName || null, homeFigureNames: meta.homeFigureNames || null };
  });
  const NEEDS = React.useMemo(buildNeeds, [store]);
  const suggestions = buildSuggestions(bin, NEEDS);
  const recommendations = React.useMemo(() => buildRecommendations(bin, NEEDS), [store]); // eslint-disable-line react-hooks/exhaustive-deps

  // figures completable by moving parts between copies, PLUS figures with a
  // damaged unit that a clean bin spare could swap in for — a distinct kind
  // (condition, not count) bundled under the same ⚖ Rebalance KPI/modal
  // since both are "tidy what you already own" actions. A figure can carry
  // a move-card and a swap-card at once (unlike whole/partial, which are
  // mutually exclusive) — see swapSuggestions() (app-detail.jsx) for why
  // this can't just be folded into figState()'s priority order.
  const rebalFigs = React.useMemo(() => {
    const ownedIds = [...new Set(store.instances.map(i => i.catalogId))];
    // Retail and convention copies are separate lists (migration 025) — each
    // edition rebalances on its own, labelled with its own section.
    const yearOf = (cf, edition) => edition === 'convention' ? CONVENTION_SECTION : sectionOf(cf);
    const moveFigs = ownedIds.flatMap(id => {
      const cf = JoeData.CAT_BY_ID.get(id); if (!cf) return [];
      return JoeData.editionSummaries(id).map(sum => {
        const st = figState({ id, _cf: cf, _edition: sum.edition, _sum: sum });
        const whole = !!(st.moves && st.moves.length);
        const partial = !whole && !!(st.partial && st.partial.moves.length);
        if (!whole && !partial) return null;
        return { key: id + ':' + sum.edition, id, edition: sum.edition, name: cf.name, specialty: cf.role || null, version: 'v' + cf.ver, year: yearOf(cf, sum.edition), st, mode: whole ? 'whole' : 'partial' };
      });
    }).filter(Boolean);

    const swapsByFig = new Map();
    swapSuggestions().forEach(s => {
      const k = s.catalogId + ':' + s.edition;
      if (!swapsByFig.has(k)) swapsByFig.set(k, []);
      swapsByFig.get(k).push(s);
    });
    const swapFigs = [...swapsByFig.values()].map((moves) => {
      const { catalogId: id, edition } = moves[0];
      const cf = JoeData.CAT_BY_ID.get(id); if (!cf) return null;
      const sum = JoeData.figureSummary(id, edition);
      return { key: id + ':' + edition + '-swap', id, edition, name: cf.name, specialty: cf.role || null, version: 'v' + cf.ver, year: yearOf(cf, edition), mode: 'swap', swapMoves: moves, owned: sum ? sum.owned : 0 };
    }).filter(Boolean);

    return [...moveFigs, ...swapFigs];
  }, [store]);

  const setChip = (k) => setFilter(cur => cur === k ? 'all' : k);
  const toggle = (k) => setCollapsed(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const q = normalizeSearch(query);
  const items = bin
    .map(e => ({ e, ev: evaluate(e, NEEDS) }))
    .filter(({ e }) => !q || normalizeSearch(e.accessory).includes(q) || normalizeSearch(e.homeFigureName || "").includes(q) || (e.homeFigureNames || []).some(n => normalizeSearch(n).includes(q)) || normalizeSearch(e.categoryLabel || "").includes(q))
    .filter(({ e }) => {
      if (filter === 'shared') return e.shared;
      if (filter === 'single') return !e.shared;
      return true;
    });

  const sections = buildSections(items, groupBy);
  const totals = bin.reduce((t, e) => { t.qty += e.qty; return t; }, { qty: 0 });
  const fillsTotal = suggestions.length;
  const allCollapsed = sections.length > 0 && sections.every(s => collapsed.has(s.key));
  const toggleAll = () => setCollapsed(allCollapsed ? new Set() : new Set(sections.map(s => s.key)));
  const shownCount = items.length;
  const empty = bin.length === 0;

  return (
    <div className="pbp">
      <div className="invp-chrome">
        <header className="invp-top">
          <div className="inv-brand">
            <BrandHome onNavigate={onNavigate} />
            <nav className="inv-nav">
              <button type="button" onClick={() => onNavigate('figures')}>Figures</button>
              <VehiclesNavLink />
              <button type="button" className="is-active">Parts Bin</button>
            </nav>
          </div>
          <div className="invp-mid">
            <label className="inv-search invp-search">
              <span>⌕</span>
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="search part · category · figure…" />
              {query && <button className="invp-search__x" onClick={() => setQuery('')}>✕</button>}
            </label>
            <button className="inv-addfig" onClick={() => setAddOpen(true)}><span className="inv-addfig__mk">＋</span>Add Part</button>
          </div>
          <div className="inv-kpis">
            <div className="invk"><span className="invk__v">{fillsTotal}</span><span className="invk__k">Fills Gaps</span></div>
            <button className="invk invk--rebal" onClick={() => setRebalOpen(true)} title="Figures you can improve — move parts between copies, or swap a damaged unit for a clean bin spare">
              <span className="invk__v">{rebalFigs.length}</span><span className="invk__k">Rebalance</span>
            </button>
            <button className="invk invk--rebal invk--recommend" onClick={() => setRecommendOpen(true)} title="Recommended pulls">
              <span className="invk__v">{recommendations.length}</span><span className="invk__k">Recommend</span>
            </button>
            <div className="invk"><span className="invk__v">{totals.qty}</span><span className="invk__k">Loose Parts</span></div>
          </div>
        </header>

        {!empty && (
          <div className="pbp-bar">
            <div className="pbp-bar__inner">
              <div className="pbp-bar__chips">
                <button className={"chip" + (filter === 'all' ? " is-on" : "")} onClick={() => setFilter('all')}>All</button>
                <span className="pbp-bar__chipgap"></span>
                <div className="chipgroup">
                  {FILTERS.map(f => (
                    <button key={f.key} className={"chip" + (filter === f.key ? " is-on" : "")} onClick={() => setChip(f.key)}>
                      {f.label}{filter === f.key ? <span className="chip__x">✕</span> : null}
                    </button>
                  ))}
                </div>
                {HOSE_LENGTHS.length > 0 && <>
                  <span className="pbp-bar__chipgap"></span>
                  <button className={"chip" + (filter === 'hose' ? " is-on" : "")} onClick={() => setChip('hose')}>
                    Hose Balance{filter === 'hose' ? <span className="chip__x">✕</span> : null}
                  </button>
                </>}
              </div>
              <span className="pbp-bar__spacer"></span>
              <span className="pbp-bar__lab">GROUP BY</span>
              <div className="seg seg--sm">
                {GROUPBYS.map(g => (
                  <button key={g.key} className={groupBy === g.key ? "is-on" : ""} disabled={filter === 'hose'} onClick={() => setGroupBy(g.key)}>{g.label}</button>
                ))}
              </div>
              <button className="rbtn rbtn--all" disabled={filter === 'hose'} onClick={toggleAll}>{allCollapsed ? "▸ expand all" : "▾ collapse all"}</button>
            </div>
          </div>
        )}
      </div>

      <main className="pbp-body">
        {empty ? (
          <div className="pbp-empty pbp-empty--zero">
            <div className="pbp-empty__h">Your Parts Bin is empty</div>
            <button className="inv-zero__btn pbp-empty__btn" onClick={() => setAddOpen(true)}><span>＋</span> ADD A LOOSE PART</button>
          </div>
        ) : (
          <React.Fragment>
            {/* ===== READY TO PULL (live two-way A) ===== */}
            <section className="intake">
              <button type="button" className="intake__head" onClick={() => setIntakeOpen(v => { if (v) setIntakeShowAll(false); return !v; })}>
                <span className="intake__head__main">
                  <span className={"grp__chev" + (intakeOpen ? "" : " is-closed")}>▾</span>
                  <span className="intake__title">READY TO COMPLETE</span>
                </span>
                <span className="intake__count">{suggestions.length ? suggestions.length + " ready to pull" : "nothing to pull"}</span>
              </button>
              {intakeOpen && (suggestions.length === 0 ? null : (
                <div className="intake__group">
                  {(intakeShowAll ? suggestions : suggestions.slice(0, 8)).map((s, i) => (
                    <div key={i} className="ev ev--in">
                      <div className="ev__dir">⇣</div>
                      <div className="ev__main">
                        <div className="ev__line">{s.accessory} → {s.need.fig} · No. {s.need.no}</div>
                      </div>
                      <div className="ev__act">
                        <button className="ev__btn ev__btn--go" onClick={() => JoeStore.pullPart(s.partId, s.need.instanceId, s.accessory)}>⇣ MOVE TO FIGURE</button>
                      </div>
                    </div>
                  ))}
                  {suggestions.length > 8 && (
                    <button type="button" className="intake__more intake__more--btn" onClick={() => setIntakeShowAll(v => !v)}>
                      {intakeShowAll ? "show fewer" : `+${suggestions.length - 8} more — show all`}
                    </button>
                  )}
                </div>
              ))}
            </section>

            {filter === 'hose' ? <HoseBalance store={store} /> : (
            /* ===== PARTS LIST ===== */
            <section className="pbp-stack">
              <div className="pbp-secthead">
                <span className="pbp-secthead__t">LOOSE PARTS</span>
                <span className="pbp-secthead__c">{shownCount} shown · {sections.length} group{sections.length !== 1 ? "s" : ""}</span>
              </div>
              {shownCount === 0
                ? <div className="pbp-empty">No parts match.</div>
                : sections.map((sec, i) => (
                    <GroupSection key={sec.key} sec={sec} sep={i > 0 && sec.sep} collapsed={collapsed.has(sec.key)} toggle={toggle}
                      NEEDS={NEEDS} openId={openId} setOpenId={setOpenId} openFigure={openFigure} />
                  ))}
            </section>
            )}
          </React.Fragment>
        )}
      </main>

      {addOpen && <AddPartModal onClose={() => setAddOpen(false)} />}
      {rebalOpen && <RebalanceModal figs={rebalFigs} onClose={() => setRebalOpen(false)} />}
      {recommendOpen && <RecommendModal recs={recommendations} onClose={() => setRecommendOpen(false)} />}
      {figSel != null && <InvDetailModal key={figSel} catalogId={figSel} onClose={() => setFigSel(null)} onAddInstance={onAddInstance} />}
    </div>
  );
}

export { PartsBin, buildNeeds, buildRecommendations };
