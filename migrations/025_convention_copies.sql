-- ============================================================
--  Migration 025: per-copy Convention checkbox
--  Apply to: gijoe_collection.db
-- ============================================================

-- Some retail figures were also sold at a G.I. Joe convention with no physical
-- difference; only the original convention packaging identifies one. Instead of a
-- separate Special Release catalog row (FIGURE_SPLITS.md, for editions with
-- genuinely different gear/paint), these get a per-copy Convention checkbox,
-- styled like MOC (OPEN_QUESTIONS.md Q18, owner-confirmed 2026-12-04).

-- 1. Which figures offer the checkbox. convention_variant_id narrows it to one
--    production variant (Motor Viper v1 A, Starduster v1 C); NULL = any variant.
ALTER TABLE figures ADD COLUMN has_convention BOOLEAN NOT NULL DEFAULT 0;
ALTER TABLE figures ADD COLUMN convention_variant_id INTEGER REFERENCES variant_lookup(id) ON DELETE SET NULL;

-- 2. The copy-level flag.
ALTER TABLE instances ADD COLUMN is_convention BOOLEAN NOT NULL DEFAULT 0;

-- 3. Blueprint rows a convention copy doesn't owe (gear not offered at the
--    convention). Dropped from that copy's checklist by bpForVariant()
--    (shared/completeness.js); retail copies are unaffected.
ALTER TABLE figure_accessories ADD COLUMN retail_only BOOLEAN NOT NULL DEFAULT 0;

-- Data: server/one-off/set-convention-copies-q18.mjs
-- Verify
-- SELECT figure_id, code_name, has_convention, convention_variant_id FROM figures WHERE has_convention = 1;
