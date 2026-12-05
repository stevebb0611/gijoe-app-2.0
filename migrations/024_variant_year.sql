-- ============================================================
--  Migration 024: per-variant release year
--  Apply to: gijoe_collection.db
-- ============================================================

-- Some production-variant letters shipped in a later year than their figure's
-- catalog year (Q27): Duke v1 A 1983 / B-E 1984; Steel Brigade v1 A 1987 /
-- B-C 1988 / D.1-E 1989. NULL = same year as the figure (figures.series_id),
-- which is every other variant. Data: server/one-off/set-variant-years-q27.mjs.

ALTER TABLE variant_lookup ADD COLUMN year INTEGER;

-- Verify
-- SELECT f.code_name, f.version, vl.letter, vl.year FROM variant_lookup vl
--   JOIN figures f ON f.id = vl.figure_id WHERE vl.year IS NOT NULL;
