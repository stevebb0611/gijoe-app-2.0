-- ============================================================
--  Migration 027: instance packs — one accessory shared by a pack of copies
--  Apply to: gijoe_collection.db
-- ============================================================

-- OPEN_QUESTIONS.md Q26, owner-confirmed 2026-12-07. Some multi-packs shipped one
-- accessory for the whole pack (Tomax & Xamot's Sky Hook + String; Special Missions:
-- Brazil's cassette). A pack is a hand-picked group of owned copies — one per member
-- figure of a figure_sets row. Blueprint rows flagged figure_accessories.is_shared
-- (an existing, previously unused column) are owed once per pack: a unit on any
-- pack-mate counts for every copy in the pack. An unpaired copy owes its own unit.
-- Pairing also tags each copy's instances.set_id (FIGURE_SETS.md).
CREATE TABLE instance_packs (
    pack_id INTEGER PRIMARY KEY AUTOINCREMENT,
    set_id  INTEGER NOT NULL REFERENCES figure_sets(set_id) ON DELETE CASCADE
);
ALTER TABLE instances ADD COLUMN pack_id INTEGER REFERENCES instance_packs(pack_id) ON DELETE SET NULL;
CREATE INDEX idx_instances_pack ON instances(pack_id);

-- Verify
-- SELECT p.pack_id, p.set_id, group_concat(i.id) FROM instance_packs p JOIN instances i USING(pack_id) GROUP BY 1;
