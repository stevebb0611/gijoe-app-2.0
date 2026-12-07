// server/catalog.js — builds the catalog payload in the exact shape catalog-data.js
// used to hand the app (window.JOE_CATALOG), computed live from the figures/
// accessories/variant_lookup/figure_accessories tables instead of a static file (17d).
import db from './db.js';
import { disambiguateNames } from './blueprint-names.js';
import { factionCodeForDbName } from '../shared/line-profile.js';

const figuresStmt = db.prepare(`
  SELECT f.id, f.code_name, f.character_key, f.version, f.full_name, f.specialty, f.variant_lookup AS single_tell,
         f.is_vehicle_driver, f.vehicle,
         f.is_mail_in, f.mail_in_notes, f.notes, f.release_context, f.convention_kind,
         f.has_convention, cvl.letter AS convention_variant,
         f.image_url_primary, f.master_target, f.master_notes,
         fac.name AS faction_name,
         sg.name AS sub_group_name,
         COALESCE(s.year, f.year_released) AS year
  FROM figures f
  LEFT JOIN factions fac ON fac.faction_id = f.faction_id
  LEFT JOIN sub_groups sg ON sg.sub_group_id = f.sub_group_id
  LEFT JOIN series s ON s.series_id = f.series_id
  LEFT JOIN variant_lookup cvl ON cvl.id = f.convention_variant_id
  ORDER BY f.id
`);

const variantsStmt = db.prepare(`
  SELECT id, figure_id, letter, tell, master_target, year FROM variant_lookup ORDER BY figure_id, letter
`);

const fileCardsStmt = db.prepare(`
  SELECT ffc.figure_id, ffc.is_original, fc.file_card_id, fc.file_card_code, fc.card_back, fc.card_color,
         fc.release_type, fc.logo_version, fc.text_version, fc.country, fc.notes
  FROM figure_file_cards ffc
  JOIN file_cards fc ON fc.file_card_id = ffc.file_card_id
  ORDER BY ffc.figure_id, fc.file_card_id
`);

const cooStmt = db.prepare(`
  SELECT figure_id, country FROM figure_coo ORDER BY figure_id, country
`);

const figureSetsStmt = db.prepare(`
  SELECT fsm.figure_id, fsm.quantity_required, fs.set_id, fs.name, fs.year, fs.description
  FROM figure_set_members fsm
  JOIN figure_sets fs ON fs.set_id = fsm.set_id
  ORDER BY fsm.figure_id, fs.set_id
`);

const blueprintStmt = db.prepare(`
  SELECT fa.figure_id, a.name, a.color, fa.quantity_required, a.id AS accessory_id,
         fa.group_id, fa.release_context, fa.match_key, vl.letter AS variant_letter, a.split_of, fa.retail_only, fa.is_shared
  FROM figure_accessories fa
  JOIN accessories a ON a.id = fa.accessory_id
  LEFT JOIN variant_lookup vl ON vl.id = fa.variant_id
  ORDER BY fa.figure_id, fa.rowid
`);

export function buildCatalog() {
  const variantsByFigure = new Map();
  for (const v of variantsStmt.all()) {
    if (!variantsByFigure.has(v.figure_id)) variantsByFigure.set(v.figure_id, []);
    variantsByFigure.get(v.figure_id).push({ id: v.id, letter: v.letter, tell: v.tell, masterTarget: v.master_target, year: v.year || null });
  }

  const cooByFigure = new Map();
  for (const c of cooStmt.all()) {
    if (!cooByFigure.has(c.figure_id)) cooByFigure.set(c.figure_id, []);
    cooByFigure.get(c.figure_id).push(c.country);
  }

  const setsByFigure = new Map();
  for (const s of figureSetsStmt.all()) {
    if (!setsByFigure.has(s.figure_id)) setsByFigure.set(s.figure_id, []);
    setsByFigure.get(s.figure_id).push({
      setId: s.set_id, name: s.name, year: s.year, description: s.description || null,
      quantityRequired: s.quantity_required,
    });
  }

  const fileCardsByFigure = new Map();
  for (const fc of fileCardsStmt.all()) {
    if (!fileCardsByFigure.has(fc.figure_id)) fileCardsByFigure.set(fc.figure_id, []);
    fileCardsByFigure.get(fc.figure_id).push(fc);
  }

  const blueprintRowsByFigure = new Map();
  for (const b of blueprintStmt.all()) {
    if (!blueprintRowsByFigure.has(b.figure_id)) blueprintRowsByFigure.set(b.figure_id, []);
    blueprintRowsByFigure.get(b.figure_id).push(b);
  }
  const blueprintByFigure = new Map();
  for (const [figureId, rows] of blueprintRowsByFigure) {
    // color (index 6, added 2026-07-03) was already selected by blueprintStmt
    // above but dropped here before this fix — the frontend's AccSwatch
    // (web/src/acc-colors.jsx) had nothing to render off of until now.
    blueprintByFigure.set(figureId, disambiguateNames(rows)
      .map((b) => [b.name, b.quantity_required, b.accessory_id, b.group_id, b.release_context, b.match_key, b.color, b.variant_letter, b.split_of, b.retail_only ? 1 : 0, b.is_shared ? 1 : 0]));
  }

  return figuresStmt.all().map((f) => ({
    id: f.id,
    name: (f.code_name || '').toUpperCase(),
    ver: f.version,
    fullName: f.full_name || null,
    // character family (figures.character_key) — ties differently-worded rows of one
    // character together ("Tan Grunt", "Law & Order") or separates distinct people
    // sharing a code name (ACE_1 / ACE_2). null = the code name alone identifies it.
    character: f.character_key || null,
    year: f.year,
    faction: factionCodeForDbName(f.faction_name),
    subGroup: f.sub_group_name || null,
    role: f.specialty,
    vehicle: f.is_vehicle_driver && f.vehicle ? f.vehicle : null,
    mailIn: !!f.is_mail_in,
    mailInNotes: f.mail_in_notes || null,
    notes: f.notes || null,
    image: f.image_url_primary || null,
    releaseContext: f.release_context || 'retail',
    conventionKind: f.convention_kind || null,
    // Per-copy Convention checkbox (migration 025): null, or { variant } where variant
    // is the one production variant the convention release was ('' = any).
    convention: f.has_convention ? { variant: f.convention_variant || '' } : null,
    masterTarget: f.master_target,
    masterNotes: f.master_notes || '',
    // Every figure has at least one variants[] entry — single-variant figures
    // (or the handful with no usable variant letter, see server/seed.mjs) get a
    // synthesized blank-letter entry so the frontend's isSingle() check holds.
    // Its `id: null` doubles as the Master Collection target's signal to PATCH
    // /api/figures/:id (figures.master_target) instead of /api/variants/:id.
    variants: variantsByFigure.get(f.id) || [{ id: null, letter: '', tell: f.single_tell || null, masterTarget: f.master_target }],
    coo: cooByFigure.get(f.id) || [],
    fileCards: fileCardsByFigure.get(f.id) || [],
    blueprint: blueprintByFigure.get(f.id) || [],
    sets: setsByFigure.get(f.id) || [],
  }));
}

// ---------------------------------------------------------------------------
// Master Collection target quantities. Each figure/variant defaults to 1
// (migration 009) — these let the owner raise it for troop-builders (e.g.
// 3 Vipers) or favorites (e.g. 5 Airtights). setFigureMasterTarget targets
// figures.master_target (used for single-variant figures, which have no
// variant_lookup rows); setVariantMasterTarget targets a specific
// variant_lookup row for figures with recorded production variants.
// ---------------------------------------------------------------------------
const setFigureMasterTargetStmt = db.prepare('UPDATE figures SET master_target = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
const setVariantMasterTargetStmt = db.prepare('UPDATE variant_lookup SET master_target = ? WHERE id = ?');

export const setFigureMasterTarget = db.transaction((id, target) => {
  setFigureMasterTargetStmt.run(Math.max(0, Math.trunc(target) || 0), id);
});
export const setVariantMasterTarget = db.transaction((id, target) => {
  setVariantMasterTargetStmt.run(Math.max(0, Math.trunc(target) || 0), id);
});

// ---------------------------------------------------------------------------
// Master Collection note (migration 013) — free-text, figure-level (not
// per-instance): the Master Collection card groups by figure, and the note
// is about the figure/variant slate as a whole (e.g. "yellowing, look for
// upgrade"), not a single physical copy.
// ---------------------------------------------------------------------------
const setFigureMasterNotesStmt = db.prepare('UPDATE figures SET master_notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');

export const setFigureMasterNotes = db.transaction((id, notes) => {
  setFigureMasterNotesStmt.run((notes || '').trim() || null, id);
});
