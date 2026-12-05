// fig-identity.js — plain-string form of the name+version identity order
// used everywhere else via <VersionChip> (fig-identity.jsx), for the one
// place that needs inline sentence text rather than JSX (Parts Bin).
export function figIdentityText({ name, version } = {}) {
  return [name, version].filter(Boolean).join(' ');
}

// series_id 15's sentinel "year" (gijoe_collection.sql) — the Special
// Release bucket (convention exclusives, mail-in premiums, mail-order
// releases), not a real chronological year. Every screen that prints a
// catalog figure's year must go through this instead of interpolating the
// raw number, or a sentinel-block figure shows a literal "9999". The
// heading is deliberately generic — the per-figure EditionTag badge
// (CONVENTION / MAIL-IN / MAIL-ORDER) is what disambiguates within it.
export const SPECIAL_RELEASE_YEAR = 9999;
// Display-only section (2026-12-04): convention releases get their own heading,
// leaving Special Release for multi-pack sets (+ the odd mail-order set member).
// Holds series-15 figures tagged release_context 'convention' and convention
// copies of retail figures (instances.is_convention, migration 025). Never a
// stored year — sectionOf() maps catalog figures into it.
export const CONVENTION_SECTION = 9998;
export function formatYear(year) {
  return year === SPECIAL_RELEASE_YEAR ? 'Special Release' : year === CONVENTION_SECTION ? 'Convention' : String(year);
}
export function isSentinelYear(year) { return year === SPECIAL_RELEASE_YEAR || year === CONVENTION_SECTION; }
// Which section a catalog figure's retail copies belong under.
export function sectionOf(cf) {
  return cf.year === SPECIAL_RELEASE_YEAR && (cf.releaseContext || 'retail') === 'convention' ? CONVENTION_SECTION : cf.year;
}
// Per-letter release years (variant_lookup.year, migration 024): when a figure's
// letters shipped in different years (Duke v1, Steel Brigade v1, Starduster v1),
// it shows as one row per year, each holding only that year's letters. Returns
// null when every letter shares the figure's year (the normal case) or the figure
// lives in a sentinel section. Each slice: { year, letters: Set } — the slice for
// the figure's own catalog year (else the earliest) also takes '' so copies with
// no letter set still land somewhere.
export function yearSlices(cf) {
  if (sectionOf(cf) !== cf.year) return null;
  const vs = (cf.variants || []).filter(v => v.letter);
  const byYear = new Map();
  vs.forEach(v => { const y = v.year || cf.year; if (!byYear.has(y)) byYear.set(y, new Set()); byYear.get(y).add(v.letter); });
  if (byYear.size < 2 && (byYear.size === 0 || byYear.has(cf.year))) return null;
  const slices = [...byYear.entries()].sort((a, b) => a[0] - b[0]).map(([year, letters]) => ({ year, letters }));
  (slices.find(s => s.year === cf.year) || slices[0]).letters.add('');
  return slices;
}
// The year a production variant letter counts under.
export function letterYear(cf, letter) {
  const v = (cf.variants || []).find(x => x.letter === letter);
  return (v && v.year) || cf.year;
}
