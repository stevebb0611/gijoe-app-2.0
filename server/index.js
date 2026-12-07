// server/index.js — local Express server: serves the real built app (web/dist,
// from the 17b Vite port) when present, falling back to the raw repo root (the
// other reference mockups + index.html landing page, still Babel-in-browser) —
// plus the /api/* routes backed by gijoe_collection.db, unchanged since 17a.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { buildCatalog, setFigureMasterTarget, setVariantMasterTarget, setFigureMasterNotes } from './catalog.js';
import { buildAccessoryCatalog } from './accessories.js';
import { buildWorkbook } from './export-xlsx.js';
import * as store from './instances.js';
import { LINE } from '../shared/line-profile.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = process.env.PORT || 3000;

const app = express();
// A JSON import carries the whole collection (~540 KB at ~940 copies) — far over
// express.json()'s 100 KB default, which rejected Tweaks → Import outright.
app.use(express.json({ limit: '20mb' }));

// Don't serve the raw database/schema/CSV/backup files over HTTP.
const BLOCKED_EXT = /\.(db|sql|csv|bak)$/i;
app.use((req, res, next) => (BLOCKED_EXT.test(req.path) ? res.status(404).end() : next()));

app.get('/api/catalog', (req, res) => {
  res.json(buildCatalog());
});

app.get('/api/accessories', (req, res) => {
  res.json(buildAccessoryCatalog());
});

app.get('/api/state', (req, res) => {
  res.json(store.getState());
});

// Master Collection target quantities (migration 009). setFigureMasterTarget
// targets figures.master_target (single-variant figures); setVariantMasterTarget
// targets a specific variant_lookup row for figures with recorded variants —
// the frontend picks between the two based on whether the catalog's variants[]
// entry has a real `id` or the synthesized single-variant placeholder's `null`.
// masterNotes (migration 013) is figure-level only — no variant equivalent.
app.patch('/api/figures/:id', (req, res) => {
  if ('masterTarget' in req.body) setFigureMasterTarget(+req.params.id, req.body.masterTarget);
  if ('masterNotes' in req.body) setFigureMasterNotes(+req.params.id, req.body.masterNotes);
  res.json({ ok: true });
});

app.patch('/api/variants/:id', (req, res) => {
  setVariantMasterTarget(+req.params.id, req.body.masterTarget);
  res.json({ ok: true });
});

// Full-catalog Excel export for the Tweaks & Admin panel's "Export catalog"
// button — figures, per-copy accessory checklist, and file cards. See
// server/export-xlsx.js for scope (no condition/paint grades, by design).
app.get('/api/export/xlsx', async (req, res) => {
  const wb = buildWorkbook();
  const date = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="gi-joe-catalog-${date}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

app.post('/api/instances', (req, res) => {
  const id = store.createInstance(req.body);
  res.status(201).json({ id });
});

app.patch('/api/instances/:id', (req, res) => {
  store.updateInstance(+req.params.id, req.body);
  res.json({ ok: true });
});

app.patch('/api/instances/:id/accessory', (req, res) => {
  const ok = store.setInstanceAccessory(+req.params.id, req.body.name, req.body.units);
  if (!ok) return res.status(400).json({ error: 'accessory not resolvable for this figure' });
  res.json({ ok: true });
});

app.patch('/api/instances/:id/accessory-damage', (req, res) => {
  const ok = store.setInstanceAccessoryDamage(+req.params.id, req.body.name, req.body.units);
  if (!ok) return res.status(400).json({ error: 'accessory not owned on this copy' });
  res.json({ ok: true });
});

// Sets the note on ONE specific damaged unit — each damaged unit is its own
// row now (migration 021), not a single string shared across however many
// happen to be damaged.
app.patch('/api/instances/:id/accessory-damage-unit/:unitId', (req, res) => {
  const ok = store.setInstanceAccessoryDamageUnitNotes(+req.params.id, +req.params.unitId, req.body.notes);
  if (!ok) return res.status(400).json({ error: 'no such damaged unit on this copy' });
  res.json({ ok: true });
});

app.post('/api/instances/:id/accessory/swap-clean', (req, res) => {
  const ok = store.swapAccessoryForClean(+req.params.id, req.body.name);
  if (!ok) return res.status(400).json({ error: 'no damaged unit to swap, or no clean stock in the Parts Bin' });
  res.json({ ok: true });
});

app.post('/api/instances/:id/accessory/move', (req, res) => {
  const count = req.body.count == null ? 1 : +req.body.count;
  const ok = store.moveInstanceAccessory(+req.params.id, +req.body.toInstanceId, req.body.name, count);
  if (!ok) return res.status(400).json({ error: 'not enough units to move, different figure, or wrong variant for this accessory' });
  res.json({ ok: true });
});

app.post('/api/instances/:id/accessory/swap-to-bin', (req, res) => {
  const ok = store.swapAccessoryToBin(+req.params.id, req.body.name);
  if (!ok) return res.status(400).json({ error: 'no unit of this accessory owned on this copy' });
  res.json({ ok: true });
});

// Splittable accessories (migration 022) — body { accessoryId } is the parent sheet.
app.post('/api/instances/:id/accessory/split', (req, res) => {
  const ok = store.splitInstanceAccessory(+req.params.id, +req.body.accessoryId);
  if (!ok) return res.status(400).json({ error: 'not a splittable accessory on this copy, or already split' });
  res.json({ ok: true });
});

app.post('/api/instances/:id/accessory/unsplit', (req, res) => {
  const ok = store.unsplitInstanceAccessory(+req.params.id, +req.body.accessoryId);
  if (!ok) return res.status(400).json({ error: 'not split, or pieces held in uneven counts' });
  res.json({ ok: true });
});

// Instance packs (migration 027, Q26) — body { partnerFigureId, partnerId | null }.
app.post('/api/instances/:id/pack', (req, res) => {
  const partnerId = req.body.partnerId == null ? null : +req.body.partnerId;
  const ok = store.setPackPartner(+req.params.id, +req.body.partnerFigureId, partnerId);
  if (!ok) return res.status(400).json({ error: 'figures share no set, wrong copy, or a convention copy' });
  res.json({ ok: true });
});

app.post('/api/instances/:id/pack/leave', (req, res) => {
  store.leaveInstancePack(+req.params.id);
  res.json({ ok: true });
});

app.delete('/api/instances/:id', (req, res) => {
  store.removeInstance(+req.params.id);
  res.status(204).end();
});

app.post('/api/parts-bin', (req, res) => {
  const ok = store.addPart(req.body);
  if (!ok) return res.status(400).json({ error: 'accessory not resolvable' });
  res.status(201).json({ ok: true });
});

app.post('/api/parts-bin/deposit', (req, res) => {
  store.depositParts(req.body.catalogId, req.body.parts || []);
  res.json({ ok: true });
});

app.patch('/api/parts-bin/:accessoryId', (req, res) => {
  store.adjustPart(+req.params.accessoryId, req.body.delta);
  res.json({ ok: true });
});

app.patch('/api/parts-bin/:accessoryId/damage', (req, res) => {
  const ok = store.setPartDamage(+req.params.accessoryId, req.body.units);
  if (!ok) return res.status(400).json({ error: 'no such bin entry' });
  res.json({ ok: true });
});

// Sets the note on ONE specific damaged loose unit — each damaged unit is
// its own row now (migration 021), not a single string shared across
// however many loose units of that accessory happen to be damaged. Keyed by
// the unit's own id, not the accessoryId (a bin entry can hold several).
app.patch('/api/parts-bin/damage-unit/:unitId', (req, res) => {
  const ok = store.setPartDamageUnitNotes(+req.params.unitId, req.body.notes);
  if (!ok) return res.status(400).json({ error: 'no such damaged unit' });
  res.json({ ok: true });
});

app.delete('/api/parts-bin/:accessoryId', (req, res) => {
  store.removePart(+req.params.accessoryId);
  res.status(204).end();
});

app.post('/api/parts-bin/:accessoryId/pull', (req, res) => {
  const ok = store.pullPart(+req.params.accessoryId, req.body.instanceId);
  if (!ok) return res.status(400).json({ error: 'nothing to pull' });
  res.json({ ok: true });
});

app.post('/api/parts-bin/:accessoryId/split', (req, res) => {
  const ok = store.splitBinPart(+req.params.accessoryId);
  if (!ok) return res.status(400).json({ error: 'nothing to split' });
  res.json({ ok: true });
});

app.post('/api/clear', (req, res) => {
  store.clearAll();
  res.json({ ok: true });
});

// Bulk restore for the Export/Import backup buttons.
app.post('/api/import', (req, res) => {
  const { instances = [], bin = [] } = req.body || {};
  store.importState({ instances, bin }); // one transaction: a bad file can't leave a half-wiped collection
  res.json({ ok: true });
});

// The repo root's index.html (the reference-mockup landing page) has the same
// filename as the Vite build's own index.html — serve the landing page for that
// exact path explicitly so it isn't shadowed by the built app's copy.
app.get('/index.html', (req, res) => res.sendFile(path.join(ROOT, 'index.html')));
app.use(express.static(path.join(ROOT, 'web', 'dist')));
app.use(express.static(ROOT, { dotfiles: 'ignore' }));

app.listen(PORT, () => {
  console.log(`${LINE.brand.tool} running at http://localhost:${PORT}`);
});
