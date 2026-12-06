// app-add-figure.jsx — WORKING Add Figure flow (overlay). Searches the real
// catalog, and on finalize writes a real owned instance to JoeStore.
// FIND → DETAILS → CONDITION → FINALIZE. Damage map from damage-map.jsx.
import React from 'react';
import { JoeStore, JoeData } from './store.js';
import { DamageMap, GradeBadge, physicalGrade, paintGrade, dmEmpty } from './damage-map.jsx';
import { AccItem, binPullAvail } from './app-detail.jsx';
import { AccessoryList, orderedBlueprint } from './accessory-groups.jsx';
import { VersionChip, VariantBadge, VehicleTag, EditionTag, SetTag } from './fig-identity.jsx';
import { formatYear, SPECIAL_RELEASE_YEAR, CONVENTION_SECTION, sectionOf, yearSlices } from './fig-identity.js';
import { normalizeSearch } from './search-util.js';
import { FileCardRow, FileCardTell, FileCardColorInput, FileCardGrade } from './filecards.jsx';
import { LINE, facProps } from '../../shared/line-profile.js';
const AF_CATALOG = JoeData.CAT || [];
// SPECIAL_RELEASE_YEAR sorts to the end regardless of numeric value — it's not a
// real year, so it doesn't belong interleaved by magnitude, but it does need
// to be a pickable option here (unlike Inventory's min/max range facet,
// this is a single-select filter, so one extra option is cheap and it was
// previously only reachable via text search).
const AF_YEARS = [...new Set(AF_CATALOG.map(f => f.year))].filter(y => y !== SPECIAL_RELEASE_YEAR).sort((a, b) => a - b);
// Convention: series-15 convention figures + retail figures with a convention release.
if (AF_CATALOG.some(f => sectionOf(f) === CONVENTION_SECTION || f.convention)) AF_YEARS.push(CONVENTION_SECTION);
if (AF_CATALOG.some(f => sectionOf(f) === SPECIAL_RELEASE_YEAR)) AF_YEARS.push(SPECIAL_RELEASE_YEAR);
// A figure whose letters span years (yearSlices) matches each of those years.
const afYears = (f) => { const sl = yearSlices(f); return sl ? sl.map(s => s.year) : [sectionOf(f)]; };
const afInYear = (f, y) => y === CONVENTION_SECTION ? (sectionOf(f) === y || !!f.convention) : afYears(f).includes(y);
const afYearText = (f) => afYears(f).map(formatYear).join(' / ');

// Sort label per catalog row (F23): a keyed family sorts under its shortest member
// name ("GRUNT" for Grunt + Grunt "Tan Grunt"); unkeyed rows under their own name.
// Distinct-person keys (ACE_1 / ACE_2) both label "ACE", so Ace stays one
// chronological run, exactly as before.
const AF_FAMILY = (() => {
  const label = new Map();
  AF_CATALOG.forEach(f => {
    if (!f.character) return;
    const n = normalizeSearch(f.name);
    if (!label.has(f.character) || n.length < label.get(f.character).length) label.set(f.character, n);
  });
  return new Map(AF_CATALOG.map(f => [f.id, (f.character && label.get(f.character)) || normalizeSearch(f.name)]));
})();

const AF_STEPS = ["FIND", "DETAILS", "CONDITION", "FINALIZE"];

function AfStepper({ step, setStep, maxReached, lockFirst }) {
  return (
    <div className="af-steps">
      {AF_STEPS.map((s, i) => (
        <button key={s} className={"af-step" + (i === step ? " is-on" : "") + (i < step ? " is-done" : "")}
                disabled={i > maxReached || (lockFirst && i === 0)} onClick={() => i <= maxReached && !(lockFirst && i === 0) && setStep(i)}>
          <span className="af-step__n">{i < step ? "✓" : i + 1}</span>{s}
        </button>
      ))}
    </div>
  );
}

function isSingle(fig) { return fig && fig.variants.length === 1 && !fig.variants[0].letter; }

function AddFigureOverlay({ onClose, presetCatalogId = null, presetVariant = null, presetAcc = null, presetSetId = null, presetConvention = false }) {
  const preset = presetCatalogId != null;            // launched from a figure's + (add a copy) — lock to that figure, skip FIND
  const [step, setStep] = React.useState(preset ? 1 : 0);
  const [maxReached, setMax] = React.useState(preset ? 1 : 0);
  const [query, setQuery] = React.useState("");
  const [yearF, setYearF] = React.useState("");
  const [selId, setSelId] = React.useState(presetCatalogId);
  const [selVar, setSelVar] = React.useState(presetVariant); // letter | '' (single) | null
  const [loc, setLoc] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [owned, setOwnedAcc] = React.useState(() => presetAcc || {});   // accName -> units owned
  // accName -> how many of owned[accName] are Parts Bin pulls, held until
  // commit() (cancelling the wizard never touches the bin). Always <= owned.
  const [pulled, setPulled] = React.useState({});
  const [moc, setMoc] = React.useState(false);       // Mint on Card (sealed) — counts 100% complete
  const [conv, setConv] = React.useState(false);     // convention-release copy (migration 025)
  const [filecard, setFilecard] = React.useState({ onFile: false, fileCardId: null, color: '', grade: null, cut: null });
  const [coo, setCoo] = React.useState(''); // optional — country of origin, only offered when fig.coo has entries
  const [setId, setSetId] = React.useState(presetSetId); // optional — which known set (if any) this copy belongs to
  // condition — single zone-map value; dmg.clean is the explicit "no damage found"
  // confirmation (vs. not yet mapped), and travels with marks into the stored instance
  const [dmg, setDmg] = React.useState(() => dmEmpty('male'));
  const [accDamage, setAccDamage] = React.useState({}); // accName -> units damaged, a subset of owned
  const [accDamageNotes, setAccDamageNotes] = React.useState({}); // accName -> [note per damaged unit], index-aligned with accDamage
  const [done, setDone] = React.useState(false);

  const fig = AF_CATALOG.find(f => f.id === selId) || null;
  const single = isSingle(fig);
  const multi = fig && !single;
  const chosen = multi ? fig.variants.find(v => v.letter === selVar) : null;
  const variantKey = single ? '' : (selVar || '');
  const ownedHere = fig ? JoeData.ownedCount(fig.id, variantKey, conv ? 'convention' : 'retail') : 0;
  const isNew = !!fig && ownedHere === 0;
  const varTell = chosen ? chosen.tell : null;
  const convOffer = !!fig && !!fig.convention && (!fig.convention.variant || fig.convention.variant === variantKey);
  const isConv = conv && convOffer;

  // selecting a figure clears variant + parts + condition; auto-pick for single-variant.
  // Multi-variant figures default to their first (alphabetically earliest,
  // i.e. "A") variant rather than leaving the choice unmade — the DETAILS
  // step's variant picker (below) still lets you change it before Finalize.
  React.useEffect(() => {
    if (!fig) return;
    setSelVar(isSingle(fig) ? '' : (presetVariant && fig.id === presetCatalogId ? presetVariant : fig.variants[0].letter));
    setOwnedAcc(presetAcc && fig.id === presetCatalogId ? presetAcc : {}); setPulled({});
    setMoc(false); setConv(!!presetConvention && fig.id === presetCatalogId); setFilecard({ onFile: false, fileCardId: null, color: '', grade: null, cut: null }); setDmg(dmEmpty(fig.body === 'female' ? 'female' : 'male')); setCoo(''); setAccDamage({}); setAccDamageNotes({});
    setSetId(presetSetId && fig.id === presetCatalogId ? presetSetId : null);
  }, [selId]);

  const q = normalizeSearch(query);
  // A match on the figure's own name outranks a match that only hit a secondary
  // field (role/year/faction/variant tell) — e.g. searching "thunder" should surface
  // Thunder itself before Long Range (role: "Thunderclap Driver"), and "main" should
  // surface Mainframe before Dodger (role: "Armored Vehicle Maintenance"). Without
  // this, alphabetical order alone decided it, which put the non-name match first.
  const nameRank = (f) => {
    if (!q) return 0;
    const n = normalizeSearch(f.name);
    return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3;
  };
  // Alphabetical, matching Inventory's per-year-group sort (app-inventory.jsx) —
  // catalog order (AF_CATALOG/figures.id) has no relation to browsing order, and
  // that's most visible in the Special Release filter, which otherwise pools every
  // convention/mail-in figure across all real years in arbitrary id order.
  // Same-name ties (any figure with 2+ catalog rows — v1/v2/v3, convention re-runs,
  // etc.; ~120 code names have this) fall back to year (SPECIAL_RELEASE_YEAR=9999
  // already sorts convention/mail-in last) then ver, instead of arbitrary catalog id.
  //
  // Character families (F23): rows sharing a character_key ("Tan Grunt" with Grunt,
  // "Law & Order" with Law, "Snake-Eyes" with Snake Eyes) sort together as one block
  // under the family's label, ranked by the family's best name match, then
  // chronologically — so "Listen 'n Fun" v2 1985 lands between Tripwire v1 and v3.
  const matched = AF_CATALOG.filter(f => (!yearF || afInYear(f, +yearF)) && (!q || [f.name, f.role, afYearText(f), f.faction]
    .concat(f.variants.map(v => v.tell)).some(s => s && normalizeSearch(s).includes(q))));
  const famRank = new Map();
  matched.forEach(f => { const k = AF_FAMILY.get(f.id); famRank.set(k, Math.min(famRank.has(k) ? famRank.get(k) : 9, nameRank(f))); });
  const allResults = matched.sort((a, b) => {
    const ka = AF_FAMILY.get(a.id), kb = AF_FAMILY.get(b.id);
    return famRank.get(ka) - famRank.get(kb) || ka.localeCompare(kb) || a.year - b.year
      || (parseFloat(a.ver) || 0) - (parseFloat(b.ver) || 0) || a.name.localeCompare(b.name);
  });
  const hasFilter = !!q || !!yearF;
  const results = !hasFilter ? [] : yearF ? allResults : allResults.slice(0, 60);

  // Scoped to the variant picked in DETAILS (variantKey) — a variant-exclusive
  // accessory (e.g. Blocker's v1 B-only Visor) shouldn't be offered until that
  // variant is chosen. See bpForVariant + ACCESSORY_GROUPS.md "variant_id".
  const rawBlueprint = fig ? JoeData.bpForVariant(fig.blueprint, variantKey, null, isConv) : [];
  // Retailer-exclusive accessories on a set-member figure are only editable via
  // that set's Special Release card (set-card.jsx) — see app-detail.jsx's same filter.
  const blueprint = fig && fig.sets.length > 0 ? rawBlueprint.filter((row) => row[4] !== 'retailer_exclusive') : rawBlueprint;
  const ordered = orderedBlueprint(blueprint);
  const bpReq = JoeData.bpReq(blueprint);
  const fullDone = JoeData.instOwn(blueprint, owned);

  const goto = (i) => { setStep(i); setMax(m => Math.max(m, i)); };
  const next = () => goto(Math.min(step + 1, AF_STEPS.length - 1));
  const back = () => goto(Math.max(step - 1, 0));

  // boxCells (app-detail.jsx) already hands onSet the new owned COUNT, not a
  // box index — same contract as the Detail modal's setUnit. Treating it as an
  // index here stored req+1 for every checked accessory.
  const setUnit = (n, units) => {
    setOwnedAcc(o => ({ ...o, [n]: units }));
    setPulled(p => (p[n] || 0) > units ? { ...p, [n]: units } : p); // unchecking eats pulled units first
  };

  // Parts Bin pulls (PARTS_BIN.md "A") — offered per row via binPullAvail,
  // the same rule as the Detail modal, against this wizard's unsaved `owned`.
  // Bin stock already held by this wizard is subtracted so the same loose
  // unit can't be offered twice. Applied in commit() via JoeStore.addInstance.
  const binQtyById = new Map(JoeStore.binEntries().map(e => [e.id, e.qty]));
  const idOf = new Map(blueprint.map(r => [r[0], r[2]]));
  const heldById = new Map();
  Object.entries(pulled).forEach(([n, k]) => { const id = idOf.get(n); if (id != null && k > 0) heldById.set(id, (heldById.get(id) || 0) + k); });
  const binAvail = (a) => binPullAvail(a, blueprint, (n) => owned[n] || 0, (id) => (binQtyById.get(id) || 0) - (heldById.get(id) || 0));
  const pullFromBin = (n, k = 1) => {
    setOwnedAcc(o => ({ ...o, [n]: (o[n] || 0) + k }));
    setPulled(p => ({ ...p, [n]: (p[n] || 0) + k }));
  };
  const undoPull = (n) => {
    const k = pulled[n] || 0;
    setOwnedAcc(o => ({ ...o, [n]: Math.max(0, (o[n] || 0) - k) }));
    setPulled(p => ({ ...p, [n]: 0 }));
  };
  const binPullFor = (a) => ({ avail: binAvail(a), onPull: () => pullFromBin(a[0]), pulled: pulled[a[0]] || 0, onUndo: () => undoPull(a[0]) });
  // banner list — every row with something waiting in the bin right now
  const binOffers = blueprint.map(a => ({ a, avail: binAvail(a) })).filter(o => o.avail > 0);
  // a group_id pick-one slot only takes its first offered option — pulling
  // every option would fill the slot twice over
  const pullAll = () => {
    const slots = new Set();
    binOffers.forEach(({ a, avail }) => {
      if (a[3] != null) { if (slots.has(a[3])) return; slots.add(a[3]); }
      pullFromBin(a[0], avail);
    });
  };
  // Damage marking is local wizard state here (accDamage/accDamageNotes), not
  // yet persisted — the instance doesn't exist until commit() writes it.
  // accDamageNotes mirrors Parts Bin's AddPartModal (parts-bin.jsx's
  // setDamaged/setDamageNoteUnit): one string per damaged unit, index-aligned
  // with accDamage[n], grown/truncated as the damaged count changes so a note
  // never outlives the unit it was written for. No swap-for-clean extra —
  // there's nothing to swap into on a copy that doesn't exist yet.
  // Only this copy's own units are markable — units pulled from the bin keep
  // whatever damage state (and notes) the bin already has on them, which
  // pullPart carries over at commit.
  const dmgPropsFor = (n) => {
    const damaged = accDamage[n] || 0;
    const notesArr = accDamageNotes[n] || [];
    return {
      dmgChecked: Array.from({ length: Math.max(0, (owned[n] || 0) - (pulled[n] || 0)) }, (_, k) => k < damaged),
      dmgOnSet: (k) => {
        setAccDamage(d => ({ ...d, [n]: k }));
        setAccDamageNotes(dn => {
          const arr = dn[n] || [];
          const next = k > damaged ? [...arr, ...Array.from({ length: k - damaged }, () => '')] : arr.slice(0, k);
          return { ...dn, [n]: next };
        });
      },
      dmgUnitNotes: Array.from({ length: damaged }, (_, i) => ({ id: i, notes: notesArr[i] || '' })),
      dmgOnSetUnitNotes: (idx, text) => setAccDamageNotes(dn => {
        const arr = [...(dn[n] || [])]; arr[idx] = text;
        return { ...dn, [n]: arr };
      }),
    };
  };

  // condition handlers
  const phys = physicalGrade(dmg);
  const paint = paintGrade(dmg);
  const marksCount = phys.zones + paint.zones;
  const clean = !!dmg.clean;
  const ungraded = marksCount === 0 && !clean;
  const resetTab = (tabKey) => setDmg(d => ({ ...d, [tabKey]: { front: {}, rear: {} } }));
  // Variant is always picked on DETAILS (below), and always has a default
  // (the effect above never leaves selVar unset) — so the only thing left to
  // gate is FIND actually having a figure selected before advancing past it.
  const canNext = step === 0 ? !!fig : true;

  const commit = () => {
    if (!fig) return;
    const accFull = {}; blueprint.forEach(([n, qr]) => accFull[n] = qr);
    // Held bin pulls aren't written as plain owned units — the copy is created
    // without them and addInstance() runs each through pullPart, so the bin
    // actually decrements and a damaged loose unit brings its note along.
    // Damage marked here only ever covers the copy's own (non-pulled) units.
    const ownAcc = {}, ownDamage = {}, ownDamageNotes = {}, pulls = [];
    Object.entries(owned).forEach(([n, u]) => {
      const p = idOf.has(n) ? Math.min(pulled[n] || 0, u) : 0;
      ownAcc[n] = u - p;
      if (accDamage[n]) ownDamage[n] = Math.min(accDamage[n], u - p);
      if (accDamageNotes[n]) ownDamageNotes[n] = accDamageNotes[n].slice(0, ownDamage[n] || 0);
      if (p > 0) pulls.push({ accessoryId: idOf.get(n), count: p });
    });
    JoeStore.addInstance({
      catalogId: fig.id, variant: variantKey, moc, convention: isConv,
      acc: moc ? accFull : ownAcc,
      accDamage: moc ? {} : ownDamage,
      accDamageNotes: moc ? {} : ownDamageNotes,
      phys: moc ? null : (ungraded ? null : phys.grade),
      paint: moc ? null : (ungraded ? null : paint.grade),
      marks: moc ? null : dmg,
      loc: loc.trim(), notes: notes.trim(),
      filecard: filecard.onFile ? { onFile: true, fileCardId: filecard.fileCardId, color: filecard.color, grade: filecard.grade, cut: filecard.cut } : { onFile: false, fileCardId: null, color: '', grade: null, cut: null },
      coo: coo || '',
      setId,
    }, moc ? [] : pulls);
    setDone(true);
  };

  const resetAll = () => {
    setDone(false); setSelId(null); setQuery(""); setSelVar(null); setLoc(""); setNotes("");
    setOwnedAcc({}); setPulled({}); setMoc(false); setConv(false); setFilecard({ onFile: false, fileCardId: null, color: '', grade: null, cut: null }); setDmg(dmEmpty('male')); setAccDamage({}); setAccDamageNotes({}); setYearF(""); setSetId(null); goto(0);
  };

  return (
    <div className="af-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="af af--overlay">
      <div className="af-card">
        <header className="af-top">
          {/* "ADD COPY" only once a figure is actually chosen AND already owned —
              a preset entry (ghost click, Figure Sets slot) is just as often a
              first-time add as a genuine extra copy, so preset alone doesn't
              decide this; ownedHere does, same signal isNew already uses below. */}
          <div className="af-title">{fig && ownedHere > 0 ? "ADD COPY" : "ADD FIGURE"}</div>
          <button className="af-x" onClick={onClose} aria-label="Close">✕</button>
        </header>

        <AfStepper step={step} setStep={goto} maxReached={maxReached} lockFirst={preset} />

        <div className="af-body">
          {/* ===== STEP 1 — FIND ===== */}
          {step === 0 && (
            <div className="af-find">
              <div className="af-find__tools">
                <label className="af-search">
                  <span>⌕</span>
                  <input value={query} onChange={e => setQuery(e.target.value)}
                         placeholder={"search " + AF_CATALOG.length + " figures — code name · specialty…"} autoFocus />
                  {query && <button className="af-clear" onClick={() => setQuery('')}>✕</button>}
                </label>
                <span className="af-yearsel">
                  <select value={yearF} onChange={e => setYearF(e.target.value)}>
                    <option value="">All years</option>
                    {AF_YEARS.map(y => <option key={y} value={y}>{formatYear(y)}</option>)}
                  </select>
                </span>
              </div>
              {hasFilter && <div className="af-resmeta">{allResults.length} match{allResults.length !== 1 ? "es" : ""}{allResults.length > results.length ? ` · showing first ${results.length}` : ""}</div>}
              <div className="af-results">
                {results.map(f => {
                  const own = JoeData.ownedCount(f.id, null, 'all');
                  // always lead with the version — role/variant-count alone isn't enough to
                  // tell apart same-name/same-year rows like Grunt v1.5 vs v2 (both "Infantry")
                  const sub = [f.ver ? "v" + f.ver : null, isSingle(f) ? f.role : f.variants.length + " variants"].filter(Boolean).join(" · ");
                  return (
                  <React.Fragment key={f.id}>
                  <button className={"af-res" + (f.id === selId ? " is-sel" : "")} onClick={() => setSelId(f.id)}>
                    <span className="af-res__thumb"></span>
                    <span className="af-res__name"><b>{f.name}</b><i>{sub} · {afYearText(f)}</i><EditionTag context={f.releaseContext} /><SetTag sets={f.sets} />{f.vehicle && <span className="idveh" title={"Vehicle driver — packaged with the " + f.vehicle}><b>VEHICLE</b> {f.vehicle}</span>}</span>
                    <span className={facProps(f.faction, "wf-fac").className + " wf-fac--mini"} style={facProps(f.faction, "wf-fac").style}>{f.faction}</span>
                    <span className="af-res__own">{own === 0 ? "not owned" : "owned ×" + own}</span>
                    <span className="af-res__pick">{f.id === selId ? "● selected" : "select ›"}</span>
                  </button>
                  </React.Fragment>
                  );
                })}
                {hasFilter && results.length === 0 && <div className="af-nores">No catalog match{query ? ` for “${query}”` : ""}{yearF ? ` in ${formatYear(+yearF)}` : ""}.</div>}
                {!hasFilter && <div className="af-prompt">Search by code name or specialty above, or pick a year — matching figures list here.</div>}
              </div>
            </div>
          )}

          {/* ===== STEP 2 — DETAILS ===== */}
          {step === 1 && fig && (
            <div className="af-details">
              <div className="af-fig">
                <span className="af-fig__thumb"></span>
                <div>
                  <div className="af-fig__name">
                    {fig.name}<VersionChip version={fig.ver ? "v" + fig.ver : ""} /><EditionTag context={fig.releaseContext} /><SetTag sets={fig.sets} />
                    <span className={facProps(fig.faction, "wf-fac").className + " wf-fac--mini"} style={facProps(fig.faction, "wf-fac").style}>{fig.faction}</span>
                    {multi && chosen ? <VariantBadge letter={chosen.letter} /> : null}
                  </div>
                  <div className="af-fig__var">{multi ? (varTell ? varTell + " · " + formatYear(fig.year) : formatYear(fig.year)) : (fig.role ? fig.role + " · " : "") + formatYear(fig.year)}</div>
                  <VehicleTag vehicle={fig.vehicle} />
                </div>
              </div>

              {multi && (
                <div className="af-block">
                  <p className="af-seclab"><b>Figure variant</b></p>
                  <div className="af-varpick">
                    {fig.variants.map(v => (
                      <button key={v.letter} className={"af-var" + (selVar === v.letter ? " is-sel" : "")} onClick={() => setSelVar(v.letter)}>
                        <span className="af-var__radio"></span>
                        <span className="af-var__lab">v{fig.ver} · {v.letter || "—"}</span>
                        <span className="af-var__tell">{[v.year, v.tell || "no distinguishing notes"].filter(Boolean).join(" · ")}</span>
                        <span className="af-var__own">{JoeData.ownedCount(fig.id, v.letter, conv ? 'convention' : 'retail') === 0 ? "not owned" : "×" + JoeData.ownedCount(fig.id, v.letter, conv ? 'convention' : 'retail')}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="af-block af-block--last">
                <label className={"inv-moc" + (moc ? " is-on" : "")}>
                  <input type="checkbox" checked={moc} onChange={e => setMoc(e.target.checked)} />
                  <span className="inv-moc__box">{moc ? "\u2713" : ""}</span>
                  <span className="inv-moc__txt">
                    <b>Mint on Card <em>MOC</em></b>
                  </span>
                </label>
                {convOffer && (
                  <label className={"inv-moc" + (conv ? " is-on" : "")}>
                    <input type="checkbox" checked={conv} onChange={e => setConv(e.target.checked)} />
                    <span className="inv-moc__box">{conv ? "\u2713" : ""}</span>
                    <span className="inv-moc__txt">
                      <b>Convention <em>CONV.</em></b>
                    </span>
                  </label>
                )}

                {moc ? (
                  <p className="af-seclab"><b>Accessories</b> · sealed on card — all {bpReq} assumed present</p>
                ) : (
                  <React.Fragment>
                    <p className="af-seclab"><b>Accessories</b> · {blueprint.length ? `${fullDone}/${bpReq} complete` : isConv ? "none offered" : `${fullDone}/${bpReq} complete — no blueprint on file for this figure`}</p>
                    {binOffers.length > 0 && (
                      <div className="af-binhint">
                        <span className="af-binhint__lab">IN YOUR PARTS BIN</span>
                        <span className="af-binhint__list">
                          {binOffers.map(({ a, avail }) => <span key={a[0]}>{a[0]}{avail > 1 ? " ×" + avail : ""}</span>)}
                        </span>
                        <button type="button" className="af-binhint__all" onClick={pullAll}>pull {binOffers.length > 1 ? "all" : "it"} ›</button>
                      </div>
                    )}
                    {blueprint.length > 0 && (
                      <div className="af-acc">
                        <AccessoryList ordered={ordered}
                                       renderSolo={(a, key) => (
                                         <AccItem key={key} name={a[0]} req={a[1]} color={a[6]}
                                                  checked={Array.from({ length: a[1] }, (_, k) => k < (owned[a[0]] || 0))}
                                                  onSet={(n) => setUnit(a[0], n)}
                                                  {...dmgPropsFor(a[0])} binPull={binPullFor(a)} />
                                       )}
                                       renderOption={(a, o) => (
                                         <AccItem key={a[0]} name={o && o.short ? o.short : JoeData.optLabel(a[0])} req={a[1]} color={a[6]} tag={o && o.short ? null : a[5]}
                                                  checked={Array.from({ length: a[1] }, (_, k) => k < (owned[a[0]] || 0))}
                                                  onSet={(n) => setUnit(a[0], n)}
                                                  {...dmgPropsFor(a[0])} binPull={binPullFor(a)} />
                                       )} />
                      </div>
                    )}
                  </React.Fragment>
                )}

                {LINE.features.fileCards && <div className="acc-list fc-list" style={{ marginTop: 18 }}>
                  <div className="acc-list__cap"><span>FILE CARD</span><span>{filecard.onFile && <b>ON FILE</b>}</span></div>
                  <div className="acc fc-row">
                    <FileCardColorInput value={filecard.color} disabled={!filecard.onFile} onChange={color => setFilecard(s => ({ ...s, color }))} />
                    {filecard.onFile && <FileCardRow fig={fig} printing={filecard.fileCardId} onChange={fileCardId => setFilecard(s => ({ ...s, fileCardId }))} />}
                    <button type="button" className={"acc__box fc-box" + (filecard.onFile ? " is-on" : "")} onClick={() => setFilecard(s => ({ ...s, onFile: !s.onFile }))} title={filecard.onFile ? "Mark card not on file" : "Mark file card on file"}>{filecard.onFile ? "✓" : ""}</button>
                  </div>
                  {filecard.onFile && <FileCardGrade cut={filecard.cut} grade={filecard.grade} onCut={cut => setFilecard(s => ({ ...s, cut }))} onChange={grade => setFilecard(s => ({ ...s, grade }))} />}
                  {filecard.onFile && <FileCardTell fig={fig} printing={filecard.fileCardId} />}
                </div>}

                <p className="af-seclab" style={{ marginTop: 18 }}><b>Bin / box location</b> <i style={{ fontStyle: 'normal', color: 'var(--ink-soft)' }}>(optional)</i></p>
                <input className="af-in" value={loc} onChange={e => setLoc(e.target.value)} placeholder="box 1, box 2, small tote" />

                {fig.coo.length > 0 && (
                  <div className="acc-list fc-list coo-list" style={{ marginTop: 18 }}>
                    <div className="acc-list__cap"><span>COUNTRY OF ORIGIN</span><span>{coo && <b>{coo}</b>}</span></div>
                    <div className="acc fc-coorow">
                      {fig.coo.map(country => (
                        <span key={country} className="fc-coo__opt">
                          <span className="acc__name">{country}</span>
                          <button type="button" className={"acc__box fc-box" + (coo === country ? " is-on" : "")}
                                  onClick={() => setCoo(c => c === country ? '' : country)}
                                  title={coo === country ? "Clear country of origin" : "Set as country of origin"}>
                            {coo === country ? "✓" : ""}
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {fig.sets.length > 0 && (
                  <div className="acc-list fc-list coo-list" style={{ marginTop: 18 }}>
                    <div className="acc-list__cap"><span>PART OF A SET</span><span>{setId && <b>{fig.sets.find(s => s.setId === setId)?.name}</b>}</span></div>
                    <div className="acc fc-coorow">
                      {fig.sets.map(s => (
                        <span key={s.setId} className="fc-coo__opt">
                          <span className="acc__name">{s.name}</span>
                          <button type="button" className={"acc__box fc-box" + (setId === s.setId ? " is-on" : "")}
                                  onClick={() => setSetId(id => id === s.setId ? null : s.setId)}
                                  title={setId === s.setId ? "Not part of a set" : "This copy is one of this set's slots — see Special Release"}>
                            {setId === s.setId ? "✓" : ""}
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ===== STEP 3 — CONDITION ===== */}
          {step === 2 && fig && (
            <div className="af-cond">
              <div className="af-cond__map">
                {moc ? (
                  <div className="id-sealed">
                    <div className="id-sealed__card"><div className="id-sealed__tag">MINT ON CARD</div><div className="id-sealed__sub">SEALED · UNOPENED</div></div>
                  </div>
                ) : (
                  <DamageMap value={dmg} onChange={setDmg} genderLocked={true} />
                )}
              </div>
              <div className="af-cond__side">
                <section className="panel">
                  <div className="panel__hd">CONDITION <em>· {moc ? "mint on card" : (ungraded ? "ungraded" : marksCount === 0 ? "clean · confirmed" : "from " + marksCount + " mark" + (marksCount !== 1 ? "s" : ""))}</em></div>
                  {moc ? (
                    <div className="id-mocgrade">
                      <span className="id-mocgrade__badge">MOC</span>
                      <span className="id-mocgrade__txt"><b>Factory mint · sealed</b></span>
                    </div>
                  ) : ungraded ? (
                    <div className="panel__note">
                      <div>Tag the diagram to record condition, or mark it clean.</div>
                      <button className="af-markall" onClick={() => setDmg(d => ({ ...d, clean: true }))}>✓ MARK CLEAN — NO DAMAGE</button>
                    </div>
                  ) : (
                    <React.Fragment>
                      <div className="grades">
                        <GradeBadge kind="PHYSICAL" result={phys} onReset={phys.zones > 0 ? () => resetTab('condition') : (clean && marksCount === 0 ? () => setDmg(d => ({ ...d, clean: false })) : null)} />
                        <GradeBadge kind="PAINT" result={paint} onReset={paint.zones > 0 ? () => resetTab('paint') : (clean && marksCount === 0 ? () => setDmg(d => ({ ...d, clean: false })) : null)} />
                      </div>
                    </React.Fragment>
                  )}
                </section>
                <section className="panel">
                  <div className="panel__hd">NOTES <em>· this copy only</em></div>
                  <textarea className="af-notes" value={notes} onChange={e => setNotes(e.target.value)}
                            placeholder={moc ? "optional — card grade, bubble crush, AFA number, sticker condition…" : "damage notes — figure/accessory, damage…"}></textarea>
                </section>
              </div>
            </div>
          )}

          {/* ===== STEP 4 — FINALIZE ===== */}
          {step === 3 && fig && !done && (
            <div className="af-confirm">
              <div className="af-sum">
                <div className="af-sum__row"><span>Figure</span><b>
                  {fig.name}<VersionChip version={fig.ver ? "v" + fig.ver : ""} /><EditionTag context={isConv ? 'convention' : fig.releaseContext} />{multi && chosen ? <VariantBadge letter={chosen.letter} /> : null}
                  {(!multi && fig.role) ? " · " + fig.role : ""} · {formatYear(fig.year)}
                </b></div>
                {multi && <div className="af-sum__row"><span>Variant</span><b>{varTell}</b></div>}
                <div className="af-sum__row"><span>Copy</span><b>{isConv ? (isNew ? "first convention copy" : "additional convention copy") : (isNew ? "first of this variant" : "additional copy")}</b></div>
                <div className="af-sum__row"><span>Accessories</span><b>{moc ? "sealed on card · 100% (assumed present)" : (blueprint.length ? `${fullDone}/${bpReq} complete` : isConv ? "none offered" : "none on file")}</b></div>
                <div className="af-sum__row"><span>Condition</span><b>{moc ? "Mint on Card · factory mint (sealed)" : (ungraded ? "ungraded — map later" : marksCount === 0 ? `${phys.grade} physical / ${paint.grade} paint · confirmed clean` : `${phys.grade} physical / ${paint.grade} paint · ${marksCount} mark${marksCount !== 1 ? "s" : ""}`)}</b></div>
                <div className="af-sum__row"><span>Location</span><b>{loc || "—"}</b></div>
                {notes && <div className="af-sum__row"><span>Notes</span><b>{notes}</b></div>}
              </div>
            </div>
          )}

          {/* ===== SUCCESS ===== */}
          {step === 3 && done && (
            <div className="af-okwrap">
              <div className="af-ok">✓</div>
              <div className="af-ok__h">{fig.name}<VersionChip version={fig.ver ? "v" + fig.ver : ""} /><EditionTag context={isConv ? 'convention' : fig.releaseContext} /> added</div>
              <div className="af-ok__sub">
                {moc ? "Mint on Card · 100% complete (sealed) · factory mint" : (
                  <React.Fragment>
                    {blueprint.length ? (fullDone > 0 ? `${fullDone}/${bpReq} accessories complete` : "no accessories yet") : isConv ? "no accessories offered" : "no blueprint"} ·{" "}
                    {ungraded ? "condition still to map" : `${phys.grade} / ${paint.grade}`}{loc ? ` · ${loc}` : ""}
                  </React.Fragment>
                )}
              </div>
              <div className="af-ok__btns">
                <button className="af-okbtn af-okbtn--go" onClick={resetAll}>＋ ADD ANOTHER</button>
                <button className="af-okbtn" onClick={onClose}>DONE → INVENTORY</button>
              </div>
            </div>
          )}
        </div>

        {!done && (
          <div className="af-foot">
            <button className="af-nav af-nav--ghost" onClick={back} disabled={step === 0 || (preset && step === 1)}>‹ BACK</button>
            <span className="af-foot__mid">{fig ? `${fig.name} · step ${step + 1} of ${AF_STEPS.length}` : "select a figure to begin"}</span>
            {step < AF_STEPS.length - 1
              ? <button className="af-nav" onClick={next} disabled={!canNext}>NEXT ›</button>
              : <button className="af-nav" onClick={commit}>＋ ADD TO INVENTORY</button>}
          </div>
        )}
      </div>
    </div>
    </div>
  );
}

export { AddFigureOverlay };
