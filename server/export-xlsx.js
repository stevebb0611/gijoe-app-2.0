// server/export-xlsx.js — builds the full-catalog Excel export (Tweaks &
// Admin > "Export catalog (.xlsx)"). Pure server-side: reuses buildCatalog()
// and getState() (the same data /api/catalog and /api/state already expose)
// plus the shared completeness math, so there's no second implementation of
// "is this copy complete" to keep in sync with the live app.
//
// Deliberately excludes condition/paint grades and the exact damage map
// (owner-confirmed scope, 2026-07-11) — this is a completeness + notation
// roster, not a condition report. File card color/type/grade (Card Color/Card Type/Card
// Grade columns below) is a narrow, deliberate carve-out to that rule — it's
// ownership notation for the card itself, not the figure's condition.
import ExcelJS from 'exceljs';
import { LINE } from '../shared/line-profile.js';
import { buildCatalog } from './catalog.js';
import { getState } from './instances.js';
import { buildAccessoryCatalog } from './accessories.js';
import { instWhole, instPct, bpForVariant, packBorrowed, withBorrowed } from '../shared/completeness.js';
import { gradeOf, conditionSummary } from '../shared/condition-grade.js';
import { FIG_ZONES } from '../web/src/assets/figure-zones.js';

// Copy labels that match the app's "No. N" (store.js figureSummary): per edition —
// retail copies numbered 1…N, convention copies their own "Conv. 1…" list — pinned
// copies spliced in at their pinned slot, the rest most-complete first. Returns a Map
// instance id -> { label, no, edition, whole, pct } plus the copies in display order.
export function numberCopies(fig, insts) {
  const bp = fig.blueprint || [];
  const out = new Map(); const ordered = [];
  for (const edition of ['retail', 'convention']) {
    const list = insts.filter((i) => !!i.convention === (edition === 'convention')).map((i) => {
      const bpv = bpForVariant(bp, i.variant, i.splits, i.convention);
      return { i, whole: !!(i.moc || instWhole(bpv, i.effAcc || i.acc || {})), pct: i.moc ? 100 : instPct(bpv, i.effAcc || i.acc || {}) };
    });
    const seq = list.filter((c) => c.i.pinnedNo == null).sort((a, b) => (b.whole - a.whole) || (b.pct - a.pct) || (a.i.id - b.i.id));
    list.filter((c) => c.i.pinnedNo != null).sort((a, b) => (a.i.pinnedNo - b.i.pinnedNo) || (a.i.id - b.i.id))
      .forEach((c) => seq.splice(Math.min(Math.max(c.i.pinnedNo - 1, 0), seq.length), 0, c));
    seq.forEach((c, k) => {
      const v = { label: edition === 'convention' ? `Conv. ${k + 1}` : String(k + 1), no: k + 1, edition, whole: c.whole, pct: c.pct };
      out.set(c.i.id, v); ordered.push(c.i);
    });
  }
  return { byId: out, ordered };
}
// "elbowL" -> "Left elbow", per the copy's body template + view (falls back to the id).
function zoneLabeler(gender) {
  const map = new Map();
  for (const view of ['front', 'rear']) (FIG_ZONES[`${gender}-${view}`] || []).forEach((z) => { if (!map.has(z.id)) map.set(z.id, z.label); });
  return (id) => map.get(id) || id;
}

// Excel's own built-in "Good"/"Neutral"/"Bad" conditional-format colors, plus a
// neutral gray for "not owned" / non-retail bonus rows (which aren't bad, just
// not gating completion).
const STYLE = {
  good:    { fill: 'FFC6EFCE', font: 'FF006100' }, // complete
  neutral: { fill: 'FFFFEB9C', font: 'FF9C6500' }, // owned, incomplete
  bad:     { fill: 'FFFFC7CE', font: 'FF9C0006' }, // missing a required accessory
  gray:    { fill: 'FFF2F2F2', font: 'FF808080' }, // unowned / non-retail, tracked only
};

const RELEASE_CONTEXT_LABEL = {
  retail: 'Retail',
  convention: 'Convention',
  mail_in: 'Mail-in',
  mail_order: 'Mail-order',
};

function styleRow(row, key) {
  const s = STYLE[key];
  if (!s) return;
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: s.fill } };
    cell.font = { color: { argb: s.font } };
  });
}

function setupSheet(ws, columns) {
  ws.columns = columns;
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
}

function figureLabel(fig) {
  return fig.ver ? `${fig.name} v${fig.ver}` : fig.name;
}

// Visibility only — no completeness/grading logic. Production variants
// (variant_lookup letters, e.g. Firefly's A "Black eyes" / B "Brown eyes")
// are deliberately kept independent of accessory completeness (VARIANTS.md
// §7.5); this just surfaces which letters exist and which are owned.
function knownVariantLetters(fig) {
  return (fig.variants || []).map((v) => v.letter).filter(Boolean);
}
function ownedVariantSummary(insts) {
  const counts = new Map(); // letter -> count
  for (const inst of insts) {
    if (!inst.variant) continue;
    counts.set(inst.variant, (counts.get(inst.variant) || 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([letter, n]) => (n > 1 ? `${letter} ×${n}` : letter))
    .join(', ');
}

function buildFiguresSheet(wb, catalog, instancesByFigure) {
  const ws = wb.addWorksheet('Figures');
  setupSheet(ws, [
    { header: LINE.labels.codeName, key: 'name', width: 26 },
    { header: 'Version', key: 'version', width: 9 },
    { header: LINE.labels.team, key: 'faction', width: 12 },
    { header: 'Year', key: 'year', width: 8 },
    { header: 'Specialty', key: 'role', width: 22 },
    { header: 'Vehicle', key: 'vehicle', width: 16 },
    { header: 'Release Context', key: 'context', width: 26 },
    { header: 'Known Variants', key: 'knownVariants', width: 16 },
    { header: 'Owned Variants', key: 'ownedVariants', width: 16 },
    { header: 'Owned Copies', key: 'ownedCopies', width: 13 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Kept', key: 'kept', width: 8 },
    { header: 'Upgrade Wanted', key: 'upgrade', width: 18 },
    { header: 'Country of Origin', key: 'coo', width: 20 },
    { header: 'Card On File', key: 'card', width: 28 },
    { header: 'Card Color', key: 'cardColor', width: 14 },
    { header: 'Card Type', key: 'cardCut', width: 12 },
    { header: 'Card Grade', key: 'cardGrade', width: 12 },
    { header: 'Notes', key: 'notes', width: 44 },
    { header: 'Master Collection Notes', key: 'masterNotes', width: 44 },
  ]);

  for (const fig of catalog) {
    const insts = instancesByFigure.get(fig.id) || [];
    const bp = fig.blueprint || [];
    // Each copy only owes accessories scoped to its own production variant
    // (e.g. Blocker's v1 B-only Visor) — see bpForVariant + ACCESSORY_GROUPS.md
    // "variant_id".
    // Convention copies (migration 025) aren't part of the retail collection — they
    // never make the figure's status 'complete'.
    const wholeCount = insts.filter((inst) => !inst.convention && (inst.moc || instWhole(bpForVariant(bp, inst.variant, inst.splits, inst.convention), inst.effAcc || inst.acc || {}))).length;
    const status = insts.length === 0 ? 'unowned' : (wholeCount > 0 ? 'complete' : 'incomplete');

    const cooVals = [...new Set(insts.map((i) => i.coo).filter(Boolean))];
    const nums = numberCopies(fig, insts);
    const lbl = (inst) => nums.byId.get(inst.id).label;
    const convCount = insts.filter((i) => i.convention).length;
    const kept = insts.filter((i) => i.masterCollection);

    const cardVals = insts.map((inst) => {
      if (!inst.filecard || !inst.filecard.onFile) return null;
      const match = inst.filecard.fileCardId
        ? (fig.fileCards || []).find((fc) => fc.file_card_id === inst.filecard.fileCardId)
        : null;
      const label = insts.length > 1 ? `Copy ${lbl(inst)}: ` : '';
      return `${label}${match ? match.file_card_code : 'on file, unidentified'}`;
    }).filter(Boolean);

    const cardColorVals = insts.map((inst) => {
      if (!inst.filecard || !inst.filecard.onFile || !inst.filecard.color) return null;
      const label = insts.length > 1 ? `Copy ${lbl(inst)}: ` : '';
      return `${label}${inst.filecard.color}`;
    }).filter(Boolean);

    const cardCutVals = insts.map((inst) => {
      if (!inst.filecard || !inst.filecard.onFile || !inst.filecard.cut) return null;
      const label = insts.length > 1 ? `Copy ${lbl(inst)}: ` : '';
      return `${label}${inst.filecard.cut}`;
    }).filter(Boolean);

    const cardGradeVals = insts.map((inst) => {
      if (!inst.filecard || !inst.filecard.onFile || !inst.filecard.grade) return null;
      const label = insts.length > 1 ? `Copy ${lbl(inst)}: ` : '';
      return `${label}${inst.filecard.grade}`;
    }).filter(Boolean);

    const noteVals = [];
    if (fig.notes) noteVals.push(fig.notes);
    insts.forEach((inst) => {
      if (inst.notes) noteVals.push(insts.length > 1 ? `Copy ${lbl(inst)}: ${inst.notes}` : inst.notes);
    });

    let context = RELEASE_CONTEXT_LABEL[fig.releaseContext] || fig.releaseContext;
    if (fig.releaseContext === 'convention' && fig.conventionKind === 'accessories') context = 'Convention (accessories)';
    if (fig.mailIn) context += fig.mailInNotes ? ` — ${fig.mailInNotes}` : ' (mail-in)';

    const row = ws.addRow({
      name: fig.name,
      version: fig.ver,
      faction: fig.faction,
      year: fig.year,
      role: fig.role,
      vehicle: fig.vehicle,
      context,
      knownVariants: knownVariantLetters(fig).join(', '),
      ownedVariants: ownedVariantSummary(insts),
      ownedCopies: convCount ? `${insts.length - convCount} + ${convCount} conv.` : insts.length,
      status,
      kept: kept.length || '',
      upgrade: kept.filter((i) => i.upgrade).map((i) => 'No. ' + lbl(i)).join(', '),
      coo: cooVals.join('; '),
      card: cardVals.join('; '),
      cardColor: cardColorVals.join('; '),
      cardCut: cardCutVals.join('; '),
      cardGrade: cardGradeVals.join('; '),
      notes: noteVals.join('; '),
      masterNotes: fig.masterNotes || '',
    });
    styleRow(row, status === 'complete' ? 'good' : status === 'incomplete' ? 'neutral' : 'gray');
  }
}

function buildAccessoriesSheet(wb, catalog, instancesByFigure) {
  const ws = wb.addWorksheet('Accessories');
  setupSheet(ws, [
    { header: 'Figure', key: 'figure', width: 26 },
    { header: 'Copy #', key: 'copy', width: 8 },
    { header: 'Variant', key: 'variant', width: 10 },
    { header: 'Accessory', key: 'accessory', width: 34 },
    { header: 'Slot', key: 'slot', width: 22 },
    { header: 'Match Tag', key: 'matchTag', width: 11 },
    { header: 'Context', key: 'context', width: 14 },
    { header: 'Owned', key: 'owned', width: 9 },
  ]);

  // group_id -> members, per figure, so a Slot label can be derived the same
  // way groupLabel() does (text before the first "(" of the first member).
  for (const fig of catalog) {
    const insts = instancesByFigure.get(fig.id) || [];
    if (insts.length === 0) continue;
    const bp = fig.blueprint || [];
    const groupFirstMember = new Map(); // group_id -> first member name seen
    for (const [name, , , groupId] of bp) {
      if (groupId != null && !groupFirstMember.has(groupId)) groupFirstMember.set(groupId, name);
    }
    const slotLabel = (name) => { const m = name.match(/^(.*?)\s*\(/); return m ? m[1].trim() : name; };

    const nums = numberCopies(fig, insts);
    nums.ordered.forEach((inst) => {
      const acc = inst.acc || {};
      // Only list accessories this copy's own production variant actually
      // calls for — see bpForVariant + ACCESSORY_GROUPS.md "variant_id".
      for (const [name, , , groupId, releaseContext, matchKey] of bpForVariant(bp, inst.variant, inst.splits, inst.convention)) {
        const context = releaseContext || 'retail';
        const owned = inst.moc || (acc[name] || 0) > 0;
        const row = ws.addRow({
          figure: figureLabel(fig),
          copy: nums.byId.get(inst.id).label,
          variant: inst.variant || '',
          accessory: name,
          slot: groupId != null ? slotLabel(groupFirstMember.get(groupId)) : '',
          matchTag: matchKey || '',
          context,
          owned: owned ? 'Yes' : 'No',
        });
        if (context !== 'retail') styleRow(row, 'gray');
        else styleRow(row, owned ? 'good' : 'bad');
      }
    });
  }
}

function buildFileCardsSheet(wb, catalog, instancesByFigure) {
  const ws = wb.addWorksheet('File Cards');
  setupSheet(ws, [
    { header: 'Figure', key: 'figure', width: 26 },
    { header: 'File Card Code', key: 'code', width: 16 },
    { header: 'Release Type', key: 'releaseType', width: 16 },
    { header: 'Card Back', key: 'cardBack', width: 12 },
    { header: 'Card Color', key: 'cardColor', width: 12 },
    { header: 'Country', key: 'country', width: 12 },
    { header: 'Original / Reprint', key: 'original', width: 16 },
    { header: 'Notes', key: 'notes', width: 34 },
    { header: 'Confirmed Owned', key: 'confirmed', width: 15 },
  ]);

  for (const fig of catalog) {
    const cards = fig.fileCards || [];
    if (cards.length === 0) continue;
    const insts = instancesByFigure.get(fig.id) || [];
    for (const fc of cards) {
      const confirmed = insts.some((inst) => inst.filecard && inst.filecard.fileCardId === fc.file_card_id);
      const row = ws.addRow({
        figure: figureLabel(fig),
        code: fc.file_card_code,
        releaseType: fc.release_type,
        cardBack: fc.card_back,
        cardColor: fc.card_color,
        country: fc.country,
        original: fc.is_original === 0 ? 'Reprint' : 'Original',
        notes: fc.notes || '',
        confirmed: confirmed ? 'Yes' : '',
      });
      if (confirmed) styleRow(row, 'good');
    }
  }
}

// Mirrors web/src/parts-bin.jsx's fitsLabel() — name list capped so a part
// shared by dozens of figures doesn't blow out the cell.
const FITS_CAP = 8;
function fitsLabel(entry) {
  if (!entry.shared) return entry.homeFigureName || '—';
  const names = entry.homeFigureNames || [];
  if (!names.length) return `shared by ${entry.figureCount || '?'}`;
  const shown = names.slice(0, FITS_CAP).join(' / ');
  const extra = names.length - FITS_CAP;
  return `shared by ${entry.figureCount || names.length} · fits ${shown}${extra > 0 ? ` +${extra} more` : ''}`;
}

function buildPartsBinSheet(wb, bin, accById) {
  const ws = wb.addWorksheet('Parts Bin');
  setupSheet(ws, [
    { header: 'Accessory', key: 'accessory', width: 34 },
    { header: 'Category', key: 'category', width: 18 },
    { header: 'Qty', key: 'qty', width: 8 },
    { header: 'Damaged', key: 'damaged', width: 10 },
    { header: 'Damage Notes', key: 'damageNotes', width: 34 },
    { header: 'Fits', key: 'fits', width: 44 },
    { header: 'Notes', key: 'notes', width: 34 },
  ]);

  for (const entry of bin) {
    const meta = accById.get(entry.id);
    // damageUnits is one entry per damaged unit (migration 021) — flatten to
    // one cell for this report, dropping blanks so a partly-noted batch
    // doesn't read as "; cracked strap; ".
    const damageNotes = (entry.damageUnits || []).map((u) => u.notes).filter(Boolean).join('; ');
    const row = ws.addRow({
      accessory: entry.accessory,
      category: (meta && meta.categoryLabel) || '',
      qty: entry.qty,
      damaged: entry.damaged || 0,
      damageNotes,
      fits: meta ? fitsLabel(meta) : '—',
      notes: entry.notes || '',
    });
    if (entry.damaged > 0) styleRow(row, 'bad');
  }
}

// One row per Master Collection keeper (starred copy) — with grades, the marks behind
// them and the upgrade flag, so filtering Upgrade Wanted = Yes gives a shopping list.
function buildMasterCollectionSheet(wb, catalog, instancesByFigure) {
  const ws = wb.addWorksheet('Master Collection');
  setupSheet(ws, [
    { header: 'Figure', key: 'figure', width: 26 },
    { header: 'Year', key: 'year', width: 8 },
    { header: 'Variant', key: 'variant', width: 9 },
    { header: 'Copy #', key: 'copy', width: 9 },
    { header: 'Physical', key: 'phys', width: 11 },
    { header: 'Paint', key: 'paint', width: 11 },
    { header: 'Complete', key: 'complete', width: 10 },
    { header: 'Upgrade Wanted', key: 'upgrade', width: 15 },
    { header: 'Condition Marks', key: 'marks', width: 44 },
    { header: 'Copy Notes', key: 'notes', width: 34 },
    { header: 'Master Collection Notes', key: 'masterNotes', width: 34 },
  ]);
  const rows = [];
  for (const fig of catalog) {
    const insts = instancesByFigure.get(fig.id) || [];
    const kept = insts.filter((i) => i.masterCollection);
    if (!kept.length) continue;
    const nums = numberCopies(fig, insts);
    for (const inst of nums.ordered.filter((i) => i.masterCollection)) {
      const n = nums.byId.get(inst.id); const g = gradeOf(inst);
      rows.push({ fig, inst, n, g });
    }
  }
  rows.sort((a, b) => (a.fig.year - b.fig.year) || a.fig.name.localeCompare(b.fig.name) || ((a.n.edition === 'convention') - (b.n.edition === 'convention')) || (a.n.no - b.n.no));
  for (const { fig, inst, n, g } of rows) {
    const row = ws.addRow({
      figure: figureLabel(fig),
      year: fig.year === 9999 ? 'Special' : fig.year,
      variant: inst.variant || '',
      copy: n.label,
      phys: inst.moc ? 'MOC' : (g.phys || 'Ungraded'),
      paint: inst.moc ? 'MOC' : (g.paint || 'Ungraded'),
      complete: n.whole ? 'Yes' : `${n.pct}%`,
      upgrade: inst.upgrade ? 'Yes' : '',
      marks: inst.moc ? '' : conditionSummary(inst.marks, zoneLabeler((inst.marks && inst.marks.gender) || 'male')),
      notes: inst.notes || '',
      masterNotes: fig.masterNotes || '',
    });
    styleRow(row, inst.upgrade ? 'neutral' : n.whole ? 'good' : 'bad');
  }
}

export function buildWorkbook() {
  const catalog = buildCatalog();
  const { instances, bin } = getState();
  const accById = new Map(buildAccessoryCatalog().map((a) => [a.id, a]));

  // Instance packs (migration 027): a copy counts a shared part its pack-mates hold —
  // same effAcc the app's figureSummary uses (store.js), attached once per copy here.
  const catById = new Map(catalog.map((f) => [f.id, f]));
  const bpOf = (i) => bpForVariant((catById.get(i.catalogId) || {}).blueprint || [], i.variant, i.splits, i.convention);
  for (const inst of instances) {
    if (!inst.packId) continue;
    const mates = instances.filter((m) => m.packId === inst.packId && m.id !== inst.id).map((m) => ({ id: m.id, bp: bpOf(m), acc: m.acc || {} }));
    inst.effAcc = withBorrowed(inst.acc || {}, packBorrowed(bpOf(inst), mates));
  }
  const instancesByFigure = new Map();
  for (const inst of instances) {
    if (!instancesByFigure.has(inst.catalogId)) instancesByFigure.set(inst.catalogId, []);
    instancesByFigure.get(inst.catalogId).push(inst);
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = LINE.brand.tool;
  wb.created = new Date();

  buildFiguresSheet(wb, catalog, instancesByFigure);
  buildAccessoriesSheet(wb, catalog, instancesByFigure);
  buildMasterCollectionSheet(wb, catalog, instancesByFigure);
  buildFileCardsSheet(wb, catalog, instancesByFigure);
  buildPartsBinSheet(wb, bin, accById);

  return wb;
}
