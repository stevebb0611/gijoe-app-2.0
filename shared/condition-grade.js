// shared/condition-grade.js — the damage map's grade engine, shared by the browser
// (web/src/damage-map.jsx, web/src/store.js) and the server (server/export-xlsx.js).
// Pure functions only, same as shared/completeness.js. Moved out of damage-map.jsx
// 2026-12-06 so the Excel export can grade copies with the exact same rules.
//
// marks value shape: { condition:{ front:{zoneId:1|2|3}, rear:{…} }, paint:{ … }, clean }
// Severity weights 1 / 3 / 6; the score maps to a grade; a Broken (3) condition mark
// caps the Physical grade at Fair (DAMAGE_MAP.md "Grading").
export const DM_GRADES = ['Poor', 'Fair', 'Good', 'Excellent', 'Mint'];
export const DM_SEV_WEIGHT = { 1: 1, 2: 3, 3: 6 };
export const DM_SEV_LABEL = {
  condition: { 1: 'Stressed', 2: 'Cracked', 3: 'Broken' },
  paint: { 1: 'Mild', 2: 'Medium', 3: 'Heavy' },
};
const DM_VIEWS = ['front', 'rear'];

function dmWorseOf(a, b) { return DM_GRADES.indexOf(a) <= DM_GRADES.indexOf(b) ? a : b; }
function dmFromScore(s) {
  if (s <= 0) return 'Mint';
  if (s < 3) return 'Excellent';
  if (s < 8) return 'Good';
  if (s < 16) return 'Fair';
  return 'Poor';
}
// marks = { front:{zoneId:lvl}, rear:{…} }
export function dmZoneGrade(marks, useCap) {
  let score = 0, cap = 'Mint', counts = [0, 0, 0, 0], zones = 0;
  DM_VIEWS.forEach(v => {
    const mv = (marks && marks[v]) || {};
    Object.values(mv).forEach(lvl => {
      const w = DM_SEV_WEIGHT[lvl]; if (!w) return;
      score += w; counts[lvl]++; zones++;
      if (useCap && lvl === 3) cap = dmWorseOf(cap, 'Fair');
    });
  });
  const base = dmFromScore(score);
  const grade = useCap ? dmWorseOf(base, cap) : base;
  return { grade, score: Math.round(score * 10) / 10, counts, zones,
           capped: useCap && cap !== 'Mint' && DM_GRADES.indexOf(cap) < DM_GRADES.indexOf(base), cap };
}
export function physicalGrade(value) { return dmZoneGrade(value && value.condition, true); }
export function paintGrade(value) { return dmZoneGrade(value && value.paint, false); }

// A copy's displayed grades: null/null when sealed (MOC) or never mapped.
export function gradeOf(inst) {
  if (inst.moc) return { phys: null, paint: null };
  const p = physicalGrade(inst.marks);
  const t = paintGrade(inst.marks);
  const clean = !!(inst.marks && inst.marks.clean);
  const ungraded = (p.zones + t.zones) === 0 && !clean;
  return { phys: ungraded ? null : p.grade, paint: ungraded ? null : t.grade };
}

// "Cracked: Elbow (L), Elbow (R) · Paint Mild: Chest" — the marks behind a grade, for
// reports. zoneLabel(zoneId) maps an id to a readable name (falls back to the id).
export function conditionSummary(marks, zoneLabel = (z) => z) {
  if (!marks) return '';
  const parts = [];
  for (const tab of ['condition', 'paint']) {
    const byLvl = { 3: [], 2: [], 1: [] };
    DM_VIEWS.forEach(v => Object.entries((marks[tab] && marks[tab][v]) || {}).forEach(([z, lvl]) => {
      if (byLvl[lvl]) byLvl[lvl].push(zoneLabel(z) + (v === 'rear' ? ' (rear)' : ''));
    }));
    [3, 2, 1].forEach(l => { if (byLvl[l].length) parts.push((tab === 'paint' ? 'Paint ' : '') + DM_SEV_LABEL[tab][l] + ': ' + byLvl[l].join(', ')); });
  }
  return parts.join(' · ');
}
