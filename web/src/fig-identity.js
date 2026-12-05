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
