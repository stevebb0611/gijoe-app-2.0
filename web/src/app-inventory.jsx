// app-inventory.jsx — WORKING inventory view. All owned copies come from
// JoeStore; catalog roster + completeness math from app-detail.jsx.
// Starts EMPTY, persists across reloads. Rolls in the full design-of-record UI:
// bracketed filter groups + faceted "More Filters", active-filter summary line,
// rich rows (version chip · variant pill · ghost catalog-gaps · rebalance),
// two-meter year headers, list + gallery, and the flip-card detail modal.
import React from 'react';
import { JoeStore, JoeData } from './store.js';
import { SetCard } from './set-card.jsx';
import {
  INV_CAT,
  fvm, figParts, figState, yearParts, invTotals, invMasterTotals, CompleteTile,
  FactionTag, CompRing, CompBar, PhotoSlot, StockBar, MasterBadge,
  InvDetailModal,
} from './app-detail.jsx';
import { VersionChip, VariantBadge, VariantBracket, VehicleTag, EditionTag, SetTag, SubGroupTag } from './fig-identity.jsx';
import { formatYear, SPECIAL_RELEASE_YEAR, CONVENTION_SECTION, sectionOf, isSentinelYear, yearSlices } from './fig-identity.js';
import { normalizeSearch } from './search-util.js';
import { usePref, usePrefSet, oneOf } from './prefs.js';
import { BrandHome, VehiclesNavLink } from './line-ui.jsx';
import { LINE, factionByKey, facProps } from '../../shared/line-profile.js';

function useStore() {
  const [, force] = React.useReducer(x => x + 1, 0);
  React.useEffect(() => JoeStore.subscribe(force), []);
  return JoeStore.get();
}

// Catalog code names are stored ALL CAPS (vintage file-card style, kept as the
// design-of-record look elsewhere in the app); this is for spots that need
// sentence/Title case per FRONTEND_STANDARDS.md's "no ALL CAPS" rule.
function titleCase(s) { return (s || '').toLowerCase().replace(/(^|[\s\-'.])\S/g, (c) => c.toUpperCase()); }

// A figure can appear twice — its retail row under its year and, if it had a
// convention release (migration 025), a convention-copies row under Convention.
// A figure whose letters span years also appears once per year (fvm slice).
const rowKey = (fig) => fig.id + ':' + (fig._edition || 'retail') + (fig._slice ? ':' + fig._slice.year : '');
const isConvRow = (fig) => fig._edition === 'convention';
// ＋ Add from a ghost row: a convention row presets CONV. (and its variant, if limited).
const addFromRow = (fig, onAddInstance) => isConvRow(fig)
  ? onAddInstance(fig.id, fig._cf.convention.variant || null, null, null, true)
  : onAddInstance(fig.id, fig._slice && fig._vars.length ? fig._vars[0].letter : null);

// ---------------------------------------------------------------------------
// Roster row (list) + its inline instance accordion
// ---------------------------------------------------------------------------
function Row({ fig, selId, openIds, onToggle, onOpen, onAddInstance }) {
  const p = figParts(fig);
  const ghost = fig.owned === 0;
  const multi = fig.owned > 1;       // aggregate vs per-copy stock-summary rendering
  const expandable = fig.owned > 0;  // any owned figure (single or multi) gets the accordion
  const isOpen = openIds.has(rowKey(fig));
  const st = ghost ? null : figState(fig);
  const whole = st ? st.currentWhole : 0;
  const canRebalance = st && st.moves.length > 0;
  const active = fig.id === selId;
  const copies = fig._sum ? fig._sum.copies : [];
  const single = copies[0];
  const cardCount = copies.filter(c => c.cardOnFile).length;
  const need = single ? single.req - single.own : (p.req - p.own);
  // production variants this figure has that no owned copy carries — the gap
  // the "Show Collection Gaps" filter (isGap()) is actually flagging
  const ownedLetters = new Set(copies.map(c => c.variant).filter(Boolean));
  const missingVariants = (fig._vars || []).filter(v => v.letter && !ownedLetters.has(v.letter));

  return (
    <React.Fragment>
      <button className={"inv-row" + (ghost ? " is-ghost" : "") + (active && !expandable ? " is-active" : "") + (expandable && isOpen ? " is-open" : "")}
              onClick={() => ghost ? addFromRow(fig, onAddInstance) : onToggle(rowKey(fig))}>
        <span className="inv-thumb" data-tag={ghost ? "—" : ""}></span>
        <span className="inv-name">
          <b>{fig.name}<VersionChip version={fig.version} /><EditionTag context={isConvRow(fig) ? 'convention' : fig.releaseContext} conventionKind={isConvRow(fig) ? null : fig.conventionKind} /><SetTag sets={fig.sets} /><SubGroupTag subGroup={fig.subGroup} /><VariantBracket variants={fig._vars} owned={ownedLetters} force={fig._narrowed} /><VehicleTag vehicle={fig.vehicle} inline /></b>
          <i>{fig.specialty}</i>
        </span>
        <FactionTag faction={fig.faction} mini />
        <span className="inv-owned">{ghost ? "—" : "×" + fig.owned}</span>
        <span className="inv-stock">
          {ghost
            ? <span className="inv-ghosttag">not yet owned</span>
            : multi
              ? <span className="inv-stock__multi">
                  {fig.owned} Figures · {whole} Complete
                  {LINE.features.fileCards && cardCount > 0 && <span className="inv-fc" title={cardCount + " cop" + (cardCount > 1 ? "ies" : "y") + " with file card on file"}>+ {cardCount} &nbsp;File Card{cardCount > 1 ? "s" : ""}</span>}
                  {canRebalance && <span className="inv-rebal" title={"Parts owned could complete a copy — " + st.moves.length + " move" + (st.moves.length > 1 ? "s" : "")}>Rebalance</span>}
                </span>
              : <React.Fragment>
                  <StockBar pct={single.pct} />
                  {single.req > 0 && <span className="inv-stock__n">{single.own}/{single.req}</span>}
                  {single.pct !== 100 && <span className="inv-stock__miss" title={single.missing.join(', ')}>{single.missing.join(', ') || "—"}</span>}
                  {LINE.features.fileCards && single.cardOnFile && <span className="inv-fc" title="File card on file">+ File Card</span>}
                </React.Fragment>}
        </span>
        <span className={"inv-need" + ((multi ? whole > 0 : need === 0) ? " is-zero" : "") + (ghost ? " is-ghost" : "") + (!ghost && !multi && canRebalance ? " is-rebal" : "")}>
          {ghost ? "＋ Add" : multi ? (whole === fig.owned ? "✓ Complete" : whole + "/" + fig.owned) : need === 0 ? "✓ Complete" : "Missing " + need}
        </span>
        <span className="inv-go">{expandable ? (isOpen ? "▾" : "▸") : "▸"}</span>
      </button>

      {expandable && isOpen && (
        <div className="inv-insts">
          {canRebalance && (
            <div className="inv-rebalbox">
              <span className="inv-rebalbox__hd">Rebalance — you own enough parts to complete {st.optimalWhole} cop{st.optimalWhole > 1 ? "ies" : "y"}:</span>
              {st.moves.slice(0, 4).map((m, i) => (
                <span key={i} className="inv-move">Move <b>{m.qty > 1 ? m.qty + "× " : ""}{m.part}</b> from <b>No. {m.from}</b> → <b>No. {m.to}</b></span>
              ))}
            </div>
          )}
          {copies.map((c) => (
            <button key={c.id} className={"inv-inst" + (active && selId === fig.id ? "" : "")} onClick={() => onOpen(fig.id, c.id)}>
              <span className="inv-inst__tab">↳</span>
              <span className="inv-inst__id"><span>{titleCase(fig.name)}<VariantBadge letter={c.variant} /> No. {c.no}</span><i>{c.loc || (c.phys ? c.phys + " / " + c.paint : "ungraded")}</i></span>
              <span className="inv-stock"><StockBar pct={c.pct} />{LINE.features.fileCards && c.cardOnFile && <span className="inv-fc" title="File card on file">+ File Card</span>}</span>
              <span className={"inv-need" + (c.pct === 100 ? " is-zero" : "")}>{c.pct === 100 ? "✓ Complete" : "Missing " + (c.req - c.own)}</span>
              <span className="inv-go">▸</span>
            </button>
          ))}
          {missingVariants.length > 0 && (
            <div className="inv-gapbox">
              <span className="inv-gapbox__hd">⚠ Missing variant{missingVariants.length > 1 ? "s" : ""}: {missingVariants.map(v => v.letter).join(", ")} — not yet in your collection</span>
            </div>
          )}
        </div>
      )}
    </React.Fragment>
  );
}

function GalleryCard({ fig, onOpen, onAddInstance }) {
  const p = figParts(fig);
  const ghost = fig.owned === 0;
  const multi = fig.owned > 1;
  const st = ghost ? null : figState(fig);
  const copies = fig._sum ? fig._sum.copies : [];
  const ownedLetters = new Set(copies.map(c => c.variant).filter(Boolean));
  return (
    <button className={"card inv-card" + (ghost ? " is-ghostcard" : "")} onClick={() => ghost ? addFromRow(fig, onAddInstance) : onOpen(fig.id, copies[0].id)}>
      <div className="card__corner"><FactionTag faction={fig.faction} mini /></div>
      <PhotoSlot className="card__photo" src={fig.image} />
      <div className="card__name">{fig.name}<VersionChip version={fig.version} /><EditionTag context={isConvRow(fig) ? 'convention' : fig.releaseContext} conventionKind={isConvRow(fig) ? null : fig.conventionKind} /><SetTag sets={fig.sets} /><SubGroupTag subGroup={fig.subGroup} /><VariantBracket variants={fig._vars} owned={ownedLetters} force={fig._narrowed} /></div>
      <div className="card__var">{fig.specialty}</div>
      {!ghost && multi && st.moves.length > 0 && <div className="card__rebal">Rebalance</div>}
      <div className="card__foot">
        <span className="card__own">{ghost ? "Not owned" : "Owned ×" + fig.owned}</span>
        {ghost
          ? <span className="card__add">＋ Add</span>
          : multi
            ? <span className={"card__multi" + (st.currentWhole > 0 ? " is-whole" : "")}>{st.currentWhole}/{fig.owned} ✓</span>
            : <CompRing pct={p.pct} size={46} neutral />}
      </div>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Collapsible year section (two meters: Figures + Complete, both denominated
// against the full series roster — see yearParts() in app-detail.jsx)
// ---------------------------------------------------------------------------
function YearSection({ year, figs, view, open, onToggleYear, rowProps, sets = [], onOpen, onAddInstance }) {
  const yp = yearParts(year);
  return (
    <section className={"ysec" + (open ? " is-open" : "")}>
      <button className="ysec__hd" onClick={() => onToggleYear(year)}>
        <span className="ysec__yr">{formatYear(year)}</span>
        <span className="ysec__title">
          <span className="ysec__meta">{yp.ownedInstances} owned</span>
        </span>
        <span className="ysec__meters">
          <span className="ysec__meter">
            <span className="ysec__meterlab">Figures</span>
            <span className="ysec__bar"><CompBar pct={yp.coverage} height={8} /></span>
            <span className="ysec__metern">{yp.owned}/{yp.figs}</span>
          </span>
          <span className="ysec__meter">
            <span className="ysec__meterlab">Complete</span>
            <span className="ysec__bar"><CompBar pct={yp.completion} height={8} /></span>
            <span className="ysec__metern">{yp.completeNow}/{yp.figs}</span>
          </span>
        </span>
        <span className="ysec__pct">{yp.completion}%</span>
        <span className="ysec__chev">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        view === 'list' ? (
          <div className="ysec__body">
            {sets.map(s => <SetCard key={'set-' + s.setId} set={s} onOpen={onOpen} onAddInstance={onAddInstance} />)}
            {figs.length > 0 && <div className="inv-cols"><span></span><span>{LINE.labels.codeName}</span><span>{LINE.labels.team}</span><span>Owned</span><span>Stock</span><span>Missing</span><span></span></div>}
            {figs.map(f => <Row key={rowKey(f)} fig={f} {...rowProps} />)}
          </div>
        ) : (
          <div className="ysec__body">
            {sets.map(s => <SetCard key={'set-' + s.setId} set={s} onOpen={onOpen} onAddInstance={onAddInstance} />)}
            <div className="inv-galgrid">{figs.map(f => <GalleryCard key={rowKey(f)} fig={f} onOpen={rowProps.onOpen} onAddInstance={onAddInstance} />)}</div>
          </div>
        )
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------
const FILTER_GROUPS = [
  [{ key: 'all', label: 'All' }, { key: 'complete', label: 'Complete' }, { key: 'incomplete', label: 'Incomplete' }],
  [{ key: 'dupes', label: 'Show Duplicates' }, { key: 'gaps', label: 'Show Collection Gaps' }],
];
const FACTION_OPTS = [...new Set(INV_CAT.map(f => f.faction))].map(k => ({ key: k, label: factionByKey(k).label }));
// Derived from the data (TAXONOMY.md's "Sub-team" — sub_group_id, ~31% of
// figures) so it only ever offers sub-teams that actually have a tagged
// figure — several lookup rows (Crimson Guard, Iron Grenadiers, …) aren't
// assigned to any figure yet and correctly never appear here.
const SUBGROUP_OPTS = [...new Set(INV_CAT.map(f => f.subGroup).filter(Boolean))].sort();
const STATUS_LABEL = { complete: 'Complete', incomplete: 'Incomplete', dupes: 'Duplicates', gaps: 'Collection gaps' };
const COMPLETE_OPTS = [
  { key: 'complete', label: 'Complete' }, { key: 'oneaway', label: '1 part away' },
  { key: 'few', label: 'A few parts' }, { key: 'bare', label: 'Figure only' },
];
const COMPLETE_LABEL = Object.fromEntries(COMPLETE_OPTS.map(o => [o.key, o.label]));
const DUPE_OPTS = [{ key: 'single', label: 'Single' }, { key: 'pair', label: '2 owned' }, { key: 'trio', label: '3+ owned' }];
const DUPE_LABEL = Object.fromEntries(DUPE_OPTS.map(o => [o.key, o.label]));
const CONDITION_OPTS = ['Loose', 'MOC', 'MISB', 'AFA Graded'];
const RELEASE_OPTS = ['Retail', 'Mail-in', 'Mail-order', 'Convention', 'Store exclusive'];
// SPECIAL_RELEASE_YEAR (series_id 15's sentinel) is excluded from the year-range
// facet (its two <select> dropdowns) so that control stays a real 1982–1994
// range; the block still renders as its own YearSection below since that
// grouping reads straight off INV_CAT, independent of ALL_YEARS.
const ALL_YEARS = [...new Set(INV_CAT.map(y => y.year))].filter(y => !isSentinelYear(y)).sort((a, b) => a - b);
const YR_MIN = ALL_YEARS[0], YR_MAX = ALL_YEARS[ALL_YEARS.length - 1];

// Special Release set cards, ordered by real-world release year (undated/custom
// groupings — e.g. Rapid Deployment Force — sort last since they have no release
// order to place them by). Same-year ties break on setId (creation order) — ALL_SETS'
// insertion order isn't a reliable tiebreak on its own: it's first-encounter order
// while walking CAT (figures.id ascending), so a set's position can shift depending
// on which member figure happens to have the lowest catalog id, unrelated to when
// the set was actually added (see FIGURE_SETS.md's 1988 Night Force/Ultimate Enemies
// entries for a case where this mattered).
const SPECIAL_RELEASE_SETS = [...JoeData.ALL_SETS.values()].sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity) || a.setId - b.setId);

// distinct production variants actually owned (>=1 copy of that letter)
function ownedVariantCount(fig) {
  return fig._sum ? new Set(fig._sum.copies.map(c => c.variant || '')).size : 0;
}
// a "gap" is now variant-aware: never owned at all, OR owned but missing one
// or more of its production variants — a true complete collection needs every
// variant, not just one copy of the code name (see #9's yearParts()).
function isGap(fig) { return fig.owned === 0 || ownedVariantCount(fig) < fig.variants; }

// completeness band for one figure (only meaningful when owned > 0)
function compBand(fig) {
  if (fig.owned === 0) return null;
  const st = figState(fig);
  if (st.completeNow) return 'complete';
  const miss = st.instances.length ? st.instances[0].missing.length : st.reqPer;
  if (miss <= 1) return 'oneaway';
  if (miss <= 3) return 'few';
  return 'bare';
}

function FacetRow({ label, sub, options, selected, onToggle, facColors, off, note }) {
  return (
    <div className={"facet" + (off ? " is-off" : "")}>
      <span className="facet__lab"><b>{label}</b>{sub ? <small>{sub}</small> : null}</span>
      <div className="facet__chips">
        {options.map(o => {
          const key = typeof o === 'string' ? o : o.key;
          const lab = typeof o === 'string' ? o : o.label;
          const on = !off && selected.has(key);
          const fp = facColors ? facProps(key, "chip") : null;
          const cls = (fp ? fp.className + " chip--fac" : "chip") + (on ? " is-on" : "");
          return (
            <button key={key} className={cls} style={fp?.style} disabled={off} onClick={off ? undefined : () => onToggle(key)}>
              {lab}{on ? <span className="chip__x">✕</span> : null}
            </button>
          );
        })}
        {note ? <span className="facet__note">{note}</span> : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------
function InventoryView({ onAddFigure, onAddInstance, onNavigate }) {
  useStore();
  const t = invTotals();
  const mt = invMasterTotals(); // for the header's Master Collection nav chip only
  // remembered per browser (prefs.js, Q12); open sections/accordions/modals are not
  const [view, setView] = usePref('figures.view', 'list', oneOf(['list', 'gallery']));
  const [query, setQuery] = usePref('figures.query', '', (v) => typeof v === 'string');
  const [status, setStatus] = usePref('figures.status', 'all', oneOf(FILTER_GROUPS.flat().map((f) => f.key)));
  const [open, setOpen] = React.useState(() => new Set());
  const [openIds, setOpenIds] = React.useState(() => new Set());
  const [sel, setSel] = React.useState(null); // {catalogId, instId}
  const [yrAsc, setYrAsc] = usePref('figures.yrAsc', true, (v) => typeof v === 'boolean');
  const [showMore, setShowMore] = React.useState(false);
  const [facFactions, setFacFactions] = usePrefSet('figures.factions', FACTION_OPTS.map((o) => o.key));
  const [facSubGroups, setFacSubGroups] = usePrefSet('figures.subGroups', SUBGROUP_OPTS.map((o) => o.key || o));
  const [facComplete, setFacComplete] = usePrefSet('figures.complete', COMPLETE_OPTS.map((o) => o.key));
  const [facDupes, setFacDupes] = usePrefSet('figures.dupes', DUPE_OPTS.map((o) => o.key));
  const inYears = (v) => Number.isInteger(v) && v >= YR_MIN && v <= YR_MAX;
  const [facYrMin, setFacYrMin] = usePref('figures.yrMin', YR_MIN, inYears);
  const [facYrMax, setFacYrMax] = usePref('figures.yrMax', YR_MAX, inYears);

  const chromeRef = React.useRef(null);
  React.useLayoutEffect(() => {
    const el = chromeRef.current; if (!el) return;
    const setH = () => document.documentElement.style.setProperty('--chrome-h', el.offsetHeight + 'px');
    setH();
    const ro = new ResizeObserver(setH); ro.observe(el);
    window.addEventListener('resize', setH);
    return () => { ro.disconnect(); window.removeEventListener('resize', setH); };
  }, []);

  const empty = t.instances === 0;
  const q = normalizeSearch(query);
  const yrNarrowed = facYrMin > YR_MIN || facYrMax < YR_MAX;
  const facetCount = facFactions.size + facSubGroups.size + facComplete.size + facDupes.size + (yrNarrowed ? 1 : 0);
  const filtering = !!q || status !== 'all' || facetCount > 0;

  const toggleYear = (y) => setOpen(s => { const n = new Set(s); n.has(y) ? n.delete(y) : n.add(y); return n; });
  const toggleFig = (id) => setOpenIds(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const openFig = (catalogId, instId) => setSel({ catalogId, instId });
  const setChip = (k) => setStatus(cur => cur === k ? 'all' : k);
  const toggleSet = (setter) => (key) => setter(s => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n; });
  const clearFacets = () => { setStatus('all'); setFacFactions(new Set()); setFacSubGroups(new Set()); setFacComplete(new Set()); setFacDupes(new Set()); setFacYrMin(YR_MIN); setFacYrMax(YR_MAX); };

  const matchQ = (fig) => !q || [fig.name, fig.variant, fig.specialty, fig.version, fig.faction, fig.subGroup, formatYear(fig.year), isConvRow(fig) ? 'Convention' : null].some(s => s && normalizeSearch(s).includes(q)) || fig.acc.some(a => normalizeSearch(a[0]).includes(q))
    || (fig._sum ? fig._sum.copies : []).some(c => c.loc && normalizeSearch(c.loc).includes(q)); // per-copy BIN / BOX LOCATION
  const passStatus = (fig) => {
    if (status === 'gaps') return isGap(fig);
    if (status === 'dupes') return fig.owned > 1;
    if (fig.owned === 0) return status === 'all' && !!q; // gaps surface via search only
    const st = figState(fig);
    if (status === 'complete') return st.completeNow;
    if (status === 'incomplete') return !st.completeNow;
    return true;
  };
  const passFacets = (fig) => {
    if (facFactions.size && !facFactions.has(fig.faction)) return false;
    if (facSubGroups.size && !facSubGroups.has(fig.subGroup)) return false;
    if (yrNarrowed && (fig.year < facYrMin || fig.year > facYrMax)) return false;
    if (facComplete.size) { const b = compBand(fig); if (!b || !facComplete.has(b)) return false; }
    if (facDupes.size) {
      const d = fig.owned >= 3 ? 'trio' : fig.owned === 2 ? 'pair' : fig.owned === 1 ? 'single' : null;
      if (!d || !facDupes.has(d)) return false;
    }
    return true;
  };

  // Build view-models grouped by year (catalog roster; filtered to what shows)
  // Sections: sectionOf() places each figure's retail row (series-15 convention
  // figures → Convention, the rest of series 15 → Special Release); a figure with
  // a convention release also gets a convention-copies row under Convention.
  const byYear = {};
  const place = (y, vm) => { (byYear[y] = byYear[y] || []).push(vm); };
  INV_CAT.forEach(cf => {
    const slices = yearSlices(cf);
    if (slices) slices.forEach(sl => place(sl.year, fvm(cf, 'retail', sl)));
    else place(sectionOf(cf), fvm(cf));
    if (cf.convention) place(CONVENTION_SECTION, fvm(cf, 'convention'));
  });
  const years = Object.keys(byYear).map(Number).sort((a, b) => yrAsc ? a - b : b - a);
  const sections = years.map(y => {
    const figs = byYear[y].filter(f => matchQ(f) && passStatus(f) && passFacets(f)).sort((a, b) => a.name.localeCompare(b.name));
    return { year: y, figs };
  }).filter(s => s.figs.length > 0 || (s.year === SPECIAL_RELEASE_YEAR && !filtering && JoeData.ALL_SETS.size > 0));

  const shownCount = sections.reduce((n, s) => n + s.figs.length, 0);
  const expandAll = () => setOpen(new Set(years));
  const collapseAll = () => setOpen(new Set());
  const rowProps = { selId: sel ? sel.catalogId : null, openIds, onToggle: toggleFig, onOpen: openFig, onAddInstance };

  // active-filter tokens
  const tokens = [];
  if (status !== 'all') tokens.push({ cat: 'Status', label: STATUS_LABEL[status], onClear: () => setStatus('all') });
  facFactions.forEach(k => tokens.push({ cat: LINE.labels.team, label: factionByKey(k).label, onClear: () => toggleSet(setFacFactions)(k) }));
  facSubGroups.forEach(k => tokens.push({ cat: LINE.labels.subTeam, label: k, onClear: () => toggleSet(setFacSubGroups)(k) }));
  facComplete.forEach(k => tokens.push({ cat: 'Completeness', label: COMPLETE_LABEL[k], onClear: () => toggleSet(setFacComplete)(k) }));
  facDupes.forEach(k => tokens.push({ cat: 'Copies', label: DUPE_LABEL[k], onClear: () => toggleSet(setFacDupes)(k) }));
  if (yrNarrowed) tokens.push({ cat: 'Years', label: facYrMin + '–' + facYrMax, onClear: () => { setFacYrMin(YR_MIN); setFacYrMax(YR_MAX); } });

  return (
    <div className="invp">
      <div className="invp-chrome" ref={chromeRef}>
        <header className="invp-top">
          <div className="inv-brand">
            <BrandHome onNavigate={onNavigate} />
            <nav className="inv-nav">
              <button type="button" className="is-active">Figures</button>
              <VehiclesNavLink />
              <button type="button" onClick={() => onNavigate('parts-bin')}>Parts Bin</button>
            </nav>
          </div>
          <div className="invp-mid">
            <label className="inv-search invp-search">
              <span>⌕</span>
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="search code name · accessory · year · bin/box…" />
              {query && <button className="invp-search__x" onClick={() => setQuery('')}>✕</button>}
            </label>
            <button className="inv-addfig" onClick={onAddFigure}><span className="inv-addfig__mk">＋</span>Add Figure</button>
          </div>
          <div className="inv-kpis">
            <div className="invk"><span className="invk__v">{t.inInventory}</span><span className="invk__k">Unique Figures</span></div>
            <div className="invk"><span className="invk__v">{t.instances}</span><span className="invk__k">Total Figures</span></div>
            <CompleteTile t={t} />
            <button type="button" className="invk invk--master" title="Open the Master Collection" onClick={() => onNavigate('master-collection')}>
              <MasterBadge size={20} />
              <span className="invk__v">{mt.metSum}<small>/{mt.targetSum}</small></span>
              <span className="invk__k">Master Collection</span>
            </button>
          </div>
        </header>

        {!empty && (
          <React.Fragment>
            <div className="invp-bar">
              <div className="chipgroup">
                {FILTER_GROUPS[0].map(f => (
                  <button key={f.key} className={"chip" + (status === f.key ? " is-on" : "")} onClick={() => f.key === 'all' ? setStatus('all') : setChip(f.key)}>
                    {f.label}{status === f.key && f.key !== 'all' ? <span className="chip__x">✕</span> : null}
                  </button>
                ))}
              </div>
              <span className="invp-bar__spacer"></span>
              <div className="chipgroup">
                {FILTER_GROUPS[1].map(f => (
                  <button key={f.key} className={"chip" + (status === f.key ? " is-on" : "")} onClick={() => setChip(f.key)}>
                    {f.label}{status === f.key ? <span className="chip__x">✕</span> : null}
                  </button>
                ))}
              </div>
              <button className={"txtbtn txtbtn--more" + (showMore ? " is-on" : "")} onClick={() => setShowMore(v => !v)} aria-expanded={showMore}>
                More Filters{facetCount ? <span className="txtbtn__n">{facetCount}</span> : null}<span className="txtbtn__caret">{showMore ? "▴" : "▾"}</span>
              </button>
              <span className="invp-bar__spacer"></span>
              {filtering && <span className="invp-bar__count">{`${shownCount} of ${t.inInventory}`}</span>}
              <button className="txtbtn" onClick={() => setYrAsc(v => !v)}>YEAR {yrAsc ? "↑" : "↓"}</button>
              {!q && <button className="txtbtn" onClick={open.size ? collapseAll : expandAll}>{open.size ? "Collapse All" : "Expand All"}</button>}
              <div className="inv-seg">
                <button className={view === 'list' ? "is-on" : ""} onClick={() => setView('list')}>
                  <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true"><rect x="1" y="2" width="12" height="2" fill="currentColor" /><rect x="1" y="6" width="12" height="2" fill="currentColor" /><rect x="1" y="10" width="12" height="2" fill="currentColor" /></svg>
                  List
                </button>
                <button className={view === 'gallery' ? "is-on" : ""} onClick={() => setView('gallery')}>
                  <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true"><rect x="1" y="1" width="5" height="5" fill="currentColor" /><rect x="8" y="1" width="5" height="5" fill="currentColor" /><rect x="1" y="8" width="5" height="5" fill="currentColor" /><rect x="8" y="8" width="5" height="5" fill="currentColor" /></svg>
                  Gallery
                </button>
              </div>
            </div>

            {showMore && (
              <div className="invp-facets">
                <FacetRow label={LINE.labels.team.toUpperCase()} options={FACTION_OPTS} selected={facFactions} onToggle={toggleSet(setFacFactions)} facColors />
                <FacetRow label={LINE.labels.subTeam.toUpperCase()} sub="optional" options={SUBGROUP_OPTS} selected={facSubGroups} onToggle={toggleSet(setFacSubGroups)} />
                <FacetRow label="COMPLETENESS" options={COMPLETE_OPTS} selected={facComplete} onToggle={toggleSet(setFacComplete)} />
                <FacetRow label="COPIES OWNED" options={DUPE_OPTS} selected={facDupes} onToggle={toggleSet(setFacDupes)} />
                <div className="facet">
                  <span className="facet__lab"><b>YEAR RANGE</b></span>
                  <div className="facet__range">
                    <select value={facYrMin} onChange={e => { const v = +e.target.value; setFacYrMin(Math.min(v, facYrMax)); }}>{ALL_YEARS.map(y => <option key={y} value={y}>{y}</option>)}</select>
                    <span>to</span>
                    <select value={facYrMax} onChange={e => { const v = +e.target.value; setFacYrMax(Math.max(v, facYrMin)); }}>{ALL_YEARS.map(y => <option key={y} value={y}>{y}</option>)}</select>
                  </div>
                </div>
                <div className="facet facet--span is-off">
                  <span className="facet__lab"><b>NOT TRACKED YET</b><small>shown for sign-off — needs new fields</small></span>
                  <div className="facet__mock">
                    <span className="facet__mocklab">Condition</span>
                    {CONDITION_OPTS.map(o => <button key={o} className="chip" disabled>{o}</button>)}
                    <span className="facet__mockdiv"></span>
                    <span className="facet__mocklab">Release</span>
                    {RELEASE_OPTS.map(o => <button key={o} className="chip" disabled>{o}</button>)}
                  </div>
                </div>
              </div>
            )}

            {tokens.length > 0 && (
              <div className="invp-active">
                <span className="invp-active__lab">FILTERING</span>
                {tokens.map((tk, i) => (
                  <button key={i} className="invtok" onClick={tk.onClear} title={"Remove " + tk.cat + " filter"}>
                    <b>{tk.cat}</b>{tk.label}<span className="invtok__x">✕</span>
                  </button>
                ))}
                <button className="invp-active__clear" onClick={clearFacets}>Clear all</button>
              </div>
            )}
          </React.Fragment>
        )}
      </div>

      <main className="invp-body">
        {empty ? (
          <div className="inv-zero">
            <div className="inv-zero__mk" aria-hidden="true">
              <svg width="60" height="60" viewBox="0 0 34 34" fill="none">
                <rect x="3.5" y="8" width="27" height="18" rx="2" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                <line x1="3.5" y1="12.5" x2="30.5" y2="12.5" stroke="currentColor" strokeWidth="2" />
                <rect x="6.5" y="14.5" width="7.5" height="8.5" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                <line x1="17.5" y1="16" x2="27.5" y2="16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                <line x1="17.5" y1="19" x2="27.5" y2="19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                <path d="M29 21.5 H21 L22.7 24.5 H29 Z" fill="currentColor" />
              </svg>
            </div>
            <div className="inv-zero__h">Your collection is empty</div>
            <div className="inv-zero__sub">Search {INV_CAT.length} catalogued figures, pick the production variant, log condition &amp; accessories — and build your collection from the ground up. Everything you add is saved on this machine.</div>
            <button className="inv-zero__btn" onClick={onAddFigure}><span>＋</span> ADD YOUR FIRST FIGURE</button>
          </div>
        ) : sections.length === 0 ? (
          <div className="invp-empty">No figures match.</div>
        ) : sections.map(s => (
          <YearSection key={s.year} year={s.year} figs={s.figs} view={view}
                       open={filtering ? true : open.has(s.year)} onToggleYear={toggleYear} rowProps={rowProps}
                       sets={s.year === SPECIAL_RELEASE_YEAR ? SPECIAL_RELEASE_SETS : []}
                       onOpen={openFig} onAddInstance={onAddInstance} />
        ))}
      </main>

      {sel && <InvDetailModal key={sel.catalogId + ':' + sel.instId} catalogId={sel.catalogId} instId={sel.instId} onClose={() => setSel(null)} onAddInstance={onAddInstance} />}
    </div>
  );
}

export { InventoryView };
