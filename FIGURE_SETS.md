# Figure Sets — multi-pack grouping display

> Companion to `ACCESSORY_GROUPS.md`/`FIGURE_SPLITS.md`/`MAIL_RELEASES.md` — this doc is the
> per-set operational log for a fun bonus completionist display: some vintage figures were
> originally sold bundled as a 2-pack/3-pack "set" rather than individually. This is a **pure
> grouping/display layer over already-ownable catalog figures** — it never creates a new
> ownable entry, and it doesn't change how any individual figure's own completeness works.
> Every set gets one entry below, confirmed against a real reference before being added —
> same discipline as every sibling doc.

## What a "set" is here

`figure_sets` + `figure_set_members` (`migrations/015_figure_sets.sql`) link existing
`figures.id` rows together with a **required quantity per figure** — not just presence. The
one confirmed example needs this: the 1982 JC Penney Cobra 3-pack needs **2** copies of
Cobra v1, not 1, plus 1 Cobra Officer v1. A figure can belong to more than one set in
principle (many-to-many), though in practice most figures belong to none.

**v2 (migration 016): instance-level tagging, not a count.** v1's progress math counted
*any* owned copy of a member figure, capped at the required quantity — it couldn't tell
which specific physical copies actually came from a given pack if the owner owned more
copies than the pack needed. `instances.set_id` (nullable, `ON DELETE SET NULL`) now lets a
specific owned copy be explicitly tagged as one of a set's slots — matching a real MOC
2-pack/3-pack as the single physical unit it is. Tagging happens via one more field on the
*normal* Add Figure flow and the *normal* Detail-modal edit (no separate bulk "Add Set"
flow) — see `web/src/set-card.jsx`'s header comment and `app-detail.jsx`/`app-add-figure.jsx`.

Progress is computed client-side (`web/src/store.js`'s `setProgress(setId)`/
`setSlots(setId)`, reading `instances.set_id`), same "cap each member's contribution at its
own required quantity, sum" idiom `masterTotals()` already uses for Master Collection — not
stored anywhere. **Known limitation:** hiding retailer-exclusive accessories from a member
figure's own Detail modal (below) is figure-level (`fig.sets.length > 0`), not tag-level — an
untagged copy of a set-member figure has no UI surface left to record loose retailer-
exclusive accessory ownership. Not an active problem with today's data (checked at build
time), but worth knowing if it ever comes up.

## Not the same thing as `ACCESSORY_GROUPS.md`'s `retailer_exclusive` mechanism

The 1982 JC Penney Cobra 3-pack is already documented there, at the *accessory* level:
Cobra v1's swapped M-16/Bipod-or-Bazooka gear and Cobra Officer's swapped Mortar+Stand are
tagged `figure_accessories.release_context = 'retailer_exclusive'` (migration
`012_retailer_exclusive_context.sql`) — that's about which *accessories* on an otherwise-
normal figure came from the pack, and never blocks that figure's own Complete status. This
doc is the *figure-level* grouping — "these figures were sold together" — a different axis.
The two docs describe the same real-world pack from two different angles; keep them in sync
when either is touched (JC Penney's `figures.id` 3/5 match `ACCESSORY_GROUPS.md`'s
"figure catalog id" citations for the same two figures).

Also not the same thing: a figure sharing a mold/box with *unrelated* other figures (a
carded 2-pack that's really "two individually-collectible figures happened to ship in one
blister") isn't a set worth logging here unless the pack itself is the meaningful
completionist unit the owner wants to track — use judgment, and when in doubt, ask before
adding a marginal case.

## Data model

`figure_sets` (`set_id`, `name`, `year`, `description`) and `figure_set_members` (`set_id`,
`figure_id`, `quantity_required`) — a many-to-many junction, not a single `figures.set_id`
column, matching this schema's existing junction-table convention
(`figure_accessories`/`figure_coo`/`figure_file_cards`) rather than `sub_group_id`'s
single-FK convention. `figure_set_members.set_id` is `ON DELETE CASCADE` — deleting a set
definition removes its membership rows.

`instances.set_id` (migration 016, nullable, `ON DELETE SET NULL` — deliberately *not*
`CASCADE` like `figure_set_members`, since deleting a set definition should clear the tag on
a real owned copy, never delete the physical-copy row itself) marks a specific owned
instance as one of that set's slots.

**Reseed caveat:** a from-scratch `npm run seed` does **not** repopulate `figure_sets`/
`figure_set_members` — same limitation `figure_coo` already has (that one's populated by the
separate `server/one-off/import-coo.mjs`, not by `gijoe_collection.sql`'s inline seed data, for the
identical reason: the inline seed section runs before any `figures` rows exist from the
CSVs, so it can't reference a `figure_id`). Recovery after a reseed means replaying the
confirmed-set entries below, one `add-figure-set.mjs` command per entry (or pasting each
entry's logged `INSERT OR IGNORE` SQL directly) — `instances.set_id` tags themselves are
lost too in that scenario (instances aren't preserved across a from-scratch reseed at all,
same as every other per-copy field) and would need re-tagging via the Detail modal.

## UI surface

- **Special Release set card** (`web/src/set-card.jsx`, rendered only inside
  `app-inventory.jsx`'s `SPECIAL_RELEASE_YEAR` section, that section itself kept visible
  whenever any sets exist even with zero owned Special-Release-year figures) — one card per
  confirmed set, ordered by real-world release year ascending (`SPECIAL_RELEASE_SETS`,
  undated/custom groupings sort last), a black header (name + live `owned/required`) that
  expands to one row per slot (`JoeData.setSlots(setId)`): a tagged instance shows its own
  retailer-exclusive accessory
  checklist (editable inline) or a MOC badge if sealed; an empty slot is a ghost "+ Add" row
  that opens the normal Add Figure flow for that member figure with the set pre-selected.
- **Tagging a copy**: a "Part of set" field in Add Figure's DETAILS step (shown only when the
  figure has `sets.length`), and the same choice re-editable per-instance in the full Detail
  modal (`web/src/app-detail.jsx`) — both write `instances.set_id` via the normal
  `JoeStore.addInstance`/`updateInstance` API, no bespoke bulk-add flow.
- **Base figure Detail modal**: shows the `SET` badge (a static "see Special Release"
  pointer, no recomputed progress) but no retailer-exclusive accessory rows and no
  owned/required breakdown once `fig.sets.length > 0` — that detail lives only in the set
  card now, decluttering what used to be a redundant badge+text+checklist repeat.

## Tooling

`server/add-figure-set.mjs` — CLI helper, mirrors `server/add-figure.mjs`'s shape
(`--flag value` parsing, one invocation per set — sized for dozens of future additions, not
an in-file specs array to hand-edit each time):

```
node server/add-figure-set.mjs --name "..." --year YYYY --description "..." --members "figureId:qty,figureId:qty"
node server/add-figure-set.mjs --search-figures "<text>"
node server/add-figure-set.mjs --delete <setId>
```

On success it prints the created `set_id` plus the literal `INSERT OR IGNORE` SQL for that
set — log that alongside the CLI command in this doc's per-set entry, so the full list is
reconstructable from this doc alone. Restart the backend after (`npm start` — no
hot-reload); the catalog also only loads once per page load, so reload the app tab too.

## Shared pack accessories (migration 027 — `OPEN_QUESTIONS.md` Q26, built 2026-12-07)

Some packs shipped **one** accessory for the whole pack: Tomax & Xamot hang from a single
Sky Hook + String, and the Special Missions: Brazil box held one cassette for five figures.
Before this, each brother's list owed his own, so a complete pair needed 2 of each.

**Owner rules (2026-12-07):**
- A blueprint row flagged `figure_accessories.is_shared` is owed **once per pack**. A unit on
  any copy in the pack counts for every copy in it.
- A **pack** (`instance_packs`, `instances.pack_id`) is a hand-picked group of owned copies,
  one per member figure of the set. The copies are loose on the shelf, so nothing is paired
  automatically.
- An **unpaired copy owes its own** shared part, exactly as before. Nothing changes until
  copies are paired.
- Pairing **tags each copy's `set_id`** to the set, so the Special Release card fills in.
  Unpairing leaves the tag. Retagging a copy to another set takes it out of its pack.
- Convention copies can't be paired. A pack left with one copy (delete, unpair, Convention
  ticked) dissolves.

**Where it shows:**
- **Detail modal:** a **PACK** row under the set picker, only on figures with a shared row.
  It has one select per other set member ("XAMOT No. 3"). A shared part held by a pack-mate
  counts on this copy's checklist, labelled "on TOMAX No. 2", and is edited on the holder.
- **Completeness everywhere** (Figures, Master Collection, Excel export) uses the copy's own
  units plus its pack-mates' shared units: `packBorrowed()` / `withBorrowed()` in
  `shared/completeness.js`, folded in by `store.js` `figureSummary` (`effAcc`).
- **Parts Bin:** a pack missing a shared part lists it once, on the anchor copy (lowest
  figure id, so Tomax / Claymore), so Recommend pulls one hook, not two.
- **⚖ Rebalance:** a paired copy sits out, like a ★ keeper, because moving its shared part
  would break the other figure's copy.

**Flagged rows** (`server/one-off/set-shared-pack-rows-q26.mjs`):

| Set | Figures | Shared accessory |
|---|---|---|
| 5 · Crimson Guard Commanders (1985) | Tomax v1 (92), Xamot v1 (95) | Sky Hook (A218), String (A1796) |
| 14 · Special Missions: Brazil (1986) | Claymore v1 (99), Dial-Tone v2 (102), Leatherneck v2 (107), Mainframe v2 (112), Wet-Suit v2 (125) | Special Mission: Brazil Cassette Tape (A236, already `bonus`) |

A new case needs the set to exist here first, then `is_shared = 1` on each member's row for
that accessory (add it to the one-off and re-run it).

## Scope discipline

**Do not add an entry here without a real reference or the owner's own physically-owned
set.** Guessing at what was "probably" sold together bakes in bad data the same way guessing
at a release-edition split would — see `FIGURE_SPLITS.md`'s identical rule. A pack that
turns out to be two unrelated figures that just happened to ship together isn't worth
logging unless it's a genuine completionist unit (see above).

## Sets (chronological by year)

### 1982 — JC Penney Cobra 3-Pack

- **Members:** Cobra v1 (figure id 3) ×2, Cobra Officer v1 (figure id 5) ×1.
- **Cross-ref:** `ACCESSORY_GROUPS.md`'s 1982 Cobra / Cobra Officer entries — same real-world
  pack, accessory-level swap detail (M-16/Bipod vs. Bazooka on the two Cobras; Mortar +
  Bipod Stand on the Officer).
- **Source:** YoJoe.com, cited 2026-07-16/19 in `ACCESSORY_GROUPS.md`.
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "JC Penney Cobra 3-Pack" --year 1982 \
    --description "Retail-exclusive 3-pack: two Cobra v1 (one with M-16/Bipod, one with a Bazooka) + one Cobra Officer v1 (Mortar + Bipod Stand). See ACCESSORY_GROUPS.md." \
    --members "3:2,5:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (1, 'JC Penney Cobra 3-Pack', 1982, 'Retail-exclusive 3-pack: two Cobra v1 (one with M-16/Bipod, one with a Bazooka) + one Cobra Officer v1 (Mortar + Bipod Stand). See ACCESSORY_GROUPS.md.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (1, 3, 2), (1, 5, 1);
  ```
- **Status:** ✅ seeded directly via `migrations/015_figure_sets.sql` (schema + this one
  entry, applied straight to the live DB rather than via the CLI since it was the first
  entry and the tooling didn't exist yet), verified via `/api/catalog`.

### 1993 — Rapid Deployment Force

- **Members:** Fast Draw v1 (figure id 140) ×1, Repeater v2 (figure id 246) ×1, Shockwave v2
  (figure id 250) ×1 — each with their own standard (retail-context) accessory loadout, no
  swapped/exclusive gear.
- **Source:** Owner-confirmed 2026-11-12 as a real 1993 multi-pack: the three figures were first
  sold individually (Fast Draw is a 1987 Series 6 release, Repeater v2/Shockwave v2 are 1989
  Series 8), then packaged together later as the Rapid Deployment Force. None share
  `sub_group_id`. Earlier logged as an undated custom completionist grouping; corrected.
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Rapid Deployment Force" --year 1993 \
    --description "1993 multi-pack of previously individually-sold figures: Fast Draw v1, Repeater v2, Shockwave v2, each with their standard accessories." \
    --members "140:1,246:1,250:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (2, 'Rapid Deployment Force', 1993, '1993 multi-pack of previously individually-sold figures: Fast Draw v1, Repeater v2, Shockwave v2, each with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (2, 140, 1), (2, 246, 1), (2, 250, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-08-06. Appears as a Special
  Release set card once the app tab is reloaded (catalog loads once per page load).

### 1987 — Cobra-La

- **Members:** Golobulus v1 (figure id 141) ×1, Nemesis Enforcer v1 (figure id 151) ×1,
  Royal Guard v1 (figure id 157) ×1 — each with their own standard (retail-context)
  accessory loadout, no swapped/exclusive gear.
- **Source:** Owner's own physically-owned pack — retail 3-pack from the Cobra-La sub-line
  (1987 Series 6, tied to *G.I. Joe: The Movie*).
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Cobra-La" --year 1987 \
    --description "Retail 3-pack from the Cobra-La sub-line (G.I. Joe: The Movie tie-in): Golobulus v1, Nemesis Enforcer v1, Royal Guard v1, each with their standard accessories." \
    --members "141:1,151:1,157:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (3, 'Cobra-La', 1987, 'Retail 3-pack from the Cobra-La sub-line (G.I. Joe: The Movie tie-in): Golobulus v1, Nemesis Enforcer v1, Royal Guard v1, each with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (3, 141, 1), (3, 151, 1), (3, 157, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-08-06; renamed from "Cobra-La
  3-Pack" to "Cobra-La" 2026-08-06. Appears as a Special Release set card once the app tab
  is reloaded (catalog loads once per page load).

### 1987 — Sgt. Slaughter's Renegades

- **Members:** Mercer v1 (figure id 150) ×1, Red Dog v1 (figure id 156) ×1, Taurus v1
  (figure id 163) ×1 — each with their own standard (retail-context) accessory loadout, no
  swapped/exclusive gear.
- **Note:** Mercer has two catalog versions; v1 (1987 Series 6) was used since it matches
  Red Dog v1/Taurus v1's release year, unlike Mercer v2 (1991 Series 10).
- **Source:** Owner's own physically-owned pack.
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Sgt. Slaughter's Renegades" --year 1987 \
    --description "Retail 3-pack: Mercer v1, Red Dog v1, Taurus v1, each with their standard accessories." \
    --members "150:1,156:1,163:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (4, 'Sgt. Slaughter''s Renegades', 1987, 'Retail 3-pack: Mercer v1, Red Dog v1, Taurus v1, each with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (4, 150, 1), (4, 156, 1), (4, 163, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-08-06. Appears as a Special
  Release set card once the app tab is reloaded (catalog loads once per page load).

### 1985 — Crimson Guard Commanders

- **Members:** Tomax v1 (figure id 92) ×1, Xamot v1 (figure id 95) ×1 — each with their own
  standard (retail-context) accessory loadout, no swapped/exclusive gear.
- **Source:** Owner's own physically-owned pack — retail 2-pack (1985 Series 4).
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Crimson Guard Commanders" --year 1985 \
    --description "Retail 2-pack: Tomax v1, Xamot v1, each with their standard accessories." \
    --members "92:1,95:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (5, 'Crimson Guard Commanders', 1985, 'Retail 2-pack: Tomax v1, Xamot v1, each with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (5, 92, 1), (5, 95, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-08-06. Appears as a Special
  Release set card once the app tab is reloaded (catalog loads once per page load) —
  2nd in display order, since Special Release set cards are now sorted by release year
  (`SPECIAL_RELEASE_SETS` in `web/src/app-inventory.jsx`; undated sets like Rapid
  Deployment Force sort last).

### 1987 — Battle Force 2000: Avalanche & Blaster

- **Members:** Avalanche v1 (figure id 128) ×1, Blaster v1 (figure id 131) ×1 — each with
  their own standard (retail-context) accessory loadout, no swapped/exclusive gear.
- **Source:** Owner's own physically-owned pack — retail 2-pack from the Battle Force 2000
  sub-team (1987 Series 6).
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Battle Force 2000: Avalanche & Blaster" --year 1987 \
    --description "Retail 2-pack from the Battle Force 2000 sub-team: Avalanche v1, Blaster v1, each with their standard accessories." \
    --members "128:1,131:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (6, 'Battle Force 2000: Avalanche & Blaster', 1987, 'Retail 2-pack from the Battle Force 2000 sub-team: Avalanche v1, Blaster v1, each with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (6, 128, 1), (6, 131, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-08-06. Appears as a Special
  Release set card once the app tab is reloaded (catalog loads once per page load).

### 1987 — Battle Force 2000: Maverick & Blocker

- **Members:** Maverick v1 (figure id 149) ×1, Blocker v1 (figure id 132) ×1 — each with
  their own standard (retail-context) accessory loadout, no swapped/exclusive gear. Blocker's
  Visor accessory is separately variant-scoped to letter B in `figure_accessories`
  (`variant_id`, [[project_variant_scoped_accessories]]'s confirmed case) — unrelated to this
  set grouping, noted for context only.
- **Source:** Owner's own physically-owned pack — retail 2-pack from the Battle Force 2000
  sub-team (1987 Series 6).
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Battle Force 2000: Maverick & Blocker" --year 1987 \
    --description "Retail 2-pack from the Battle Force 2000 sub-team: Maverick v1, Blocker v1, each with their standard accessories." \
    --members "149:1,132:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (7, 'Battle Force 2000: Maverick & Blocker', 1987, 'Retail 2-pack from the Battle Force 2000 sub-team: Maverick v1, Blocker v1, each with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (7, 149, 1), (7, 132, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-08-06. Appears as a Special
  Release set card once the app tab is reloaded (catalog loads once per page load).

### 1987 — Battle Force 2000: Knockdown & Dodger

- **Members:** Knockdown v1 (figure id 147) ×1, Dodger v1 (figure id 138) ×1 — each with
  their own standard (retail-context) accessory loadout, no swapped/exclusive gear. Dodger
  has two catalog versions; v1 (1987 Series 6, Battle Force 2000 `sub_group_id`) was used
  since Dodger v2 is an unrelated 1990 release with no sub-team tag.
- **Source:** Owner's own physically-owned pack — retail 2-pack from the Battle Force 2000
  sub-team (1987 Series 6).
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Battle Force 2000: Knockdown & Dodger" --year 1987 \
    --description "Retail 2-pack from the Battle Force 2000 sub-team: Knockdown v1, Dodger v1, each with their standard accessories." \
    --members "147:1,138:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (8, 'Battle Force 2000: Knockdown & Dodger', 1987, 'Retail 2-pack from the Battle Force 2000 sub-team: Knockdown v1, Dodger v1, each with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (8, 147, 1), (8, 138, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-08-06. Appears as a Special
  Release set card once the app tab is reloaded (catalog loads once per page load).

### 1988 — Night Force: Outback & Crazylegs

- **Members:** Outback v2 (figure id 192) ×1, Crazylegs v2 (figure id 175) ×1 — each in the
  1988 Night Force dark-camo deco with their own standard accessory loadout, no
  swapped/exclusive gear.
- **Note:** v2 is the correct version for both — the seed CSV tags each with
  `alt_name` "Night Force Outback"/"Night Force Crazylegs", `sub_group_id` 2 (Night Force),
  `series_id` 8 (1988), `release_context` Toys R Us. v1 for both is the earlier
  standard-deco retail release, unrelated to this pack.
- **Source:** Owner-provided, 2026-09-09; cross-checked against `seed/gijoe_db_figures_2.0.csv`.
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Night Force: Outback & Crazylegs" --year 1988 \
    --description "Toys R Us exclusive 2-pack from the 1988 Night Force wave: Outback v2, Crazylegs v2, each in Night Force dark-camo deco with their standard accessories." \
    --members "192:1,175:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (10, 'Night Force: Outback & Crazylegs', 1988, 'Toys R Us exclusive 2-pack from the 1988 Night Force wave: Outback v2, Crazylegs v2, each in Night Force dark-camo deco with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (10, 192, 1), (10, 175, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-09-09. Appears as a Special
  Release set card once the app tab is reloaded (catalog loads once per page load).

### 1988 — Night Force: Sneak Peek & Lt. Falcon

- **Members:** Sneak Peek v2 (figure id 203) ×1, Lt. Falcon v2 (figure id 189) ×1 — each in
  the 1988 Night Force dark-camo deco with their own standard accessory loadout, no
  swapped/exclusive gear.
- **Note:** same v2/Night Force basis as the Outback & Crazylegs entry above.
- **Source:** Owner-provided, 2026-09-09; cross-checked against `seed/gijoe_db_figures_2.0.csv`.
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Night Force: Sneak Peek & Lt. Falcon" --year 1988 \
    --description "Toys R Us exclusive 2-pack from the 1988 Night Force wave: Sneak Peek v2, Lt. Falcon v2, each in Night Force dark-camo deco with their standard accessories." \
    --members "203:1,189:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (11, 'Night Force: Sneak Peek & Lt. Falcon', 1988, 'Toys R Us exclusive 2-pack from the 1988 Night Force wave: Sneak Peek v2, Lt. Falcon v2, each in Night Force dark-camo deco with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (11, 203, 1), (11, 189, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-09-09. Appears as a Special
  Release set card once the app tab is reloaded (catalog loads once per page load).

### 1988 — Night Force: Tunnel Rat & Psyche-Out

- **Members:** Tunnel Rat v2 (figure id 210) ×1, Psyche-Out v2 (figure id 193) ×1 — each in
  the 1988 Night Force dark-camo deco with their own standard accessory loadout, no
  swapped/exclusive gear.
- **Note:** same v2/Night Force basis as the Outback & Crazylegs entry above.
- **Source:** Owner-provided, 2026-09-09; cross-checked against `seed/gijoe_db_figures_2.0.csv`.
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Night Force: Tunnel Rat & Psyche-Out" --year 1988 \
    --description "Toys R Us exclusive 2-pack from the 1988 Night Force wave: Tunnel Rat v2, Psyche-Out v2, each in Night Force dark-camo deco with their standard accessories." \
    --members "210:1,193:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (12, 'Night Force: Tunnel Rat & Psyche-Out', 1988, 'Toys R Us exclusive 2-pack from the 1988 Night Force wave: Tunnel Rat v2, Psyche-Out v2, each in Night Force dark-camo deco with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (12, 210, 1), (12, 193, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-09-09. Appears as a Special
  Release set card once the app tab is reloaded (catalog loads once per page load).

### 1988 — Ultimate Enemies: Muskrat & Voltar

- **Members:** Muskrat v1 (figure id 190) ×1, Voltar v1 (figure id 211) ×1 — each in their
  standard 1988 retail deco (not a Night Force–style redeco) with their own standard
  accessory loadout, no swapped/exclusive gear.
- **Note:** Muskrat v1 (not v2) is correct here — v2 is the 1989 Night Force redeco
  (`series_id` 9), a different, unrelated pack. Voltar has only one catalog version.
- **Source:** Owner-provided, 2026-09-09; cross-checked against `seed/gijoe_db_figures_2.0.csv`.
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Ultimate Enemies: Muskrat & Voltar" --year 1988 \
    --description "Toys R Us exclusive 2-pack pairing a G.I. Joe and Cobra figure in their standard 1988 retail decos: Muskrat v1, Voltar v1, each with their standard accessories." \
    --members "190:1,211:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (13, 'Ultimate Enemies: Muskrat & Voltar', 1988, 'Toys R Us exclusive 2-pack pairing a G.I. Joe and Cobra figure in their standard 1988 retail decos: Muskrat v1, Voltar v1, each with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (13, 190, 1), (13, 211, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-09-09. Appears as a Special
  Release set card once the app tab is reloaded (catalog loads once per page load).

### 1993 — Arctic Commandos

- **Members:** Dee-Jay v2 (figure id 402) ×1, Snow Serpent v3 (figure id 466) ×1, Stalker v4
  (figure id 470) ×1, Sub-Zero v2 (figure id 471) ×1 — each with their own standard
  accessory loadout, no swapped/exclusive gear.
- **Source:** Owner-confirmed 2026-08-09 as a real 1993 mail-in offer, not a factory retail
  pack. Corroborated by `MAIL_RELEASES.md`, which already independently records Snow Serpent
  v3's real nickname as "Arctic Commando Snow Serpent" and lists Dee-Jay v2/Stalker v4/
  Sub-Zero v2 in its mail-in audit backlog — all four are the same real-world promotion.
- **Note:** unlike this doc's other confirmed sets, the four members don't share a
  `release_context` — Dee-Jay v2/Stalker v4/Sub-Zero v2 are `mail_in`, Snow Serpent v3 was
  previously reclassified to `mail_order` (owner's own copy, catalog purchase rather than a
  clip-and-send premium — see `MAIL_RELEASES.md`). Left as-is here; worth a follow-up with
  the owner if that mail_in/mail_order split across one confirmed set turns out to be wrong
  rather than a real quirk of how the offer was fulfilled.
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Arctic Commandos" --year 1993 \
    --description "1993 mail-in offer: Dee-Jay v2, Snow Serpent v3 (\"Arctic Commando Snow Serpent\"), Stalker v4, Sub-Zero v2, each with their standard accessories. See MAIL_RELEASES.md." \
    --members "402:1,466:1,470:1,471:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (9, 'Arctic Commandos', 1993, '1993 mail-in offer: Dee-Jay v2, Snow Serpent v3 ("Arctic Commando Snow Serpent"), Stalker v4, Sub-Zero v2, each with their standard accessories. See MAIL_RELEASES.md.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (9, 402, 1), (9, 466, 1), (9, 470, 1), (9, 471, 1);
  ```
- **Status:** ✅ added via `server/add-figure-set.mjs`, 2026-08-09. Appears as a Special
  Release set card once the app tab is reloaded and the backend restarted (catalog loads
  once per page load; `server/*.js` has no hot-reload).

### 1986 — Special Missions: Brazil

- **Members:** Claymore v1 (figure id 99) ×1, Dial-Tone v2 (figure id 102) ×1, Leatherneck v2
  (figure id 107) ×1, Mainframe v2 (figure id 112) ×1, Wet-Suit v2 (figure id 125) ×1 — each
  with their own standard accessory loadout, no swapped/exclusive gear.
- **Note:** all five are `series_id` 6 (1986), already noted "Toys R Us exclusive". Claymore
  has only one catalog version; for the other four, v2 is the Brazil-pack redeco and v1 is the
  standard 1986 retail release. Also tagged as sub-team **Special Missions: Brazil**
  (`sub_group_id` 24, G.I. Joe faction) — the first sub-group created for a boxed set rather
  than a carded sub-line, so the SubGroupTag and the Special Release set card both show it.
- **Source:** Owner-provided, 2026-10-16.
- **Reconstruction record:**
  ```
  node server/add-figure-set.mjs --name "Special Missions: Brazil" --year 1986 \
    --description "Toys R Us exclusive 5-figure boxed set: Claymore v1, Dial-Tone v2, Leatherneck v2, Mainframe v2, Wet-Suit v2, each with their standard accessories." \
    --members "99:1,102:1,107:1,112:1,125:1"
  ```
  ```sql
  INSERT OR IGNORE INTO figure_sets (set_id, name, year, description) VALUES
      (14, 'Special Missions: Brazil', 1986, 'Toys R Us exclusive 5-figure boxed set: Claymore v1, Dial-Tone v2, Leatherneck v2, Mainframe v2, Wet-Suit v2, each with their standard accessories.');
  INSERT OR IGNORE INTO figure_set_members (set_id, figure_id, quantity_required) VALUES
      (14, 99, 1), (14, 102, 1), (14, 107, 1), (14, 112, 1), (14, 125, 1);
  -- sub-team tag (no CLI for sub_groups; seed CSVs not yet resynced)
  INSERT OR IGNORE INTO sub_groups (sub_group_id, name, faction_id, description) VALUES
      (24, 'Special Missions: Brazil', 1, 'Toys R Us exclusive 5-figure boxed set — 1986');
  UPDATE figures SET sub_group_id = 24 WHERE id IN (99, 102, 107, 112, 125);
  ```
- **Status:** ✅ added 2026-10-16. Appears as a Special Release set card once the app tab is
  reloaded (catalog loads once per page load).

Future sets get appended here one at a time as the owner identifies/confirms them — this
doc is explicitly not meant to be exhaustive at launch; dozens more are expected over time.
