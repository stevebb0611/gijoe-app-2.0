-- ============================================================
--  Migration 026: "upgrade wanted" on a Master Collection keeper
--  Apply to: gijoe_collection.db
-- ============================================================

-- A starred keeper copy that should be replaced by a better one (worn logo, cracked
-- elbows…) — OPEN_QUESTIONS.md F14, owner-confirmed 2026-12-06. Manual flag, set only
-- on starred copies (instances.is_master = 1); unstarring clears it. The reason stays in
-- the copy's damage map + notes. Shown on the Master Collection page.
ALTER TABLE instances ADD COLUMN upgrade_wanted BOOLEAN NOT NULL DEFAULT 0;

-- Verify
-- SELECT id, figure_id, is_master, upgrade_wanted FROM instances WHERE upgrade_wanted = 1;
