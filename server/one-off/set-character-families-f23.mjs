#!/usr/bin/env node
// server/one-off/set-character-families-f23.mjs — one-off, re-runnable, owner-confirmed
// 2026-12-05 (OPEN_QUESTIONS.md F23).
//
// Some versions of a character carry extra wording in their code name ("Tan Grunt",
// "Law & Order", the hyphenated "Snake-Eyes"), so name-sorted lists split them off
// from their version-mates. figures.character_key ties each family together:
// Add Figure's FIND sorts by family, and the Parts Bin's "crosses characters" test
// (server/accessories.js) treats the family as one character. Every row in each
// family shares the same full_name. The 1994 "Action ___" figures are separate
// characters (owner) and get no key. Existing *_1/*_2 keys (Ace, Airborne,
// Mercer, Windchill — distinct people sharing a code name) are untouched.
import db from '../db.js';

const FAMILIES = {
  GRUNT: ['Grunt', 'Grunt "Tan Grunt"'],
  GRAND_SLAM: ['Grand Slam', 'Grand Slam "Silver Pads"'],
  TRIPWIRE: ['Tripwire', 'Tripwire "Listen \'n Fun"'],
  LAW: ['Law', 'Law & Order'],
  DUSTY: ['Dusty', 'Dusty & Sandstorm'],
  MUTT: ['Mutt', 'Mutt & Junkyard'],
  SNAKE_EYES: ['Snake Eyes', 'Snake-Eyes'],
};

const run = db.transaction(() => {
  const out = [];
  for (const [key, names] of Object.entries(FAMILIES)) {
    let rows = 0;
    for (const name of names) {
      const found = db.prepare('SELECT COUNT(*) n FROM figures WHERE code_name = ?').get(name).n;
      if (!found) throw new Error(`no catalog rows named ${name}`);
      rows += db.prepare('UPDATE figures SET character_key = ? WHERE code_name = ?').run(key, name).changes;
    }
    out.push(`${key}: ${rows} rows`);
  }
  return out;
});

console.log('✓ character families set —\n  ' + run().join('\n  '));
