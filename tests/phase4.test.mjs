// Phase 4 unit tests: input sanitizers (no tag stripping) and academic config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sanitizeTitle, sanitizeMultiline, sanitizeRoomOrCode } from '../src/utils/security.js';
import { BATCHES, DEFAULT_BATCH, describeBatches } from '../src/config/academic.js';
import { publicCategoryLabel } from '../src/config/categories.js';
import { LAB_FACILITIES } from '../src/data/mockData.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

test('titles keep text that looks like markup or comparisons', () => {
  assert.equal(sanitizeTitle('Vcontrol=5V'), 'Vcontrol=5V');
  assert.equal(sanitizeTitle('  Probe <reads> wrong  '), 'Probe <reads> wrong');
});

test('multiline text keeps comparison operators intact', () => {
  const input = 'gain < 1 and Vout > 5V; loose connection=intermittent output';
  assert.equal(sanitizeMultiline(input), input);
});

test('control characters are removed and whitespace trimmed', () => {
  assert.equal(sanitizeTitle('\u0000Lab\u0007 fee\n\tissue  '), 'Lab fee issue');
  assert.equal(sanitizeMultiline('  line one\u0000\r\nline two  '), 'line one\nline two');
});

test('length limits are enforced', () => {
  assert.equal(sanitizeTitle('x'.repeat(500)).length, 120);
  assert.equal(sanitizeMultiline('y'.repeat(5000)).length, 3000);
  assert.equal(sanitizeRoomOrCode('z'.repeat(200)).length, 60);
});

test('room/code input is restricted to a safe character set', () => {
  const out = sanitizeRoomOrCode('Lab 2/B (rack #3)');
  assert.match(out, /^[a-zA-Z0-9\s\-().,/]*$/);
  assert.ok(out.includes('Lab 2/B'));
});

test('public Other categories display the submitted category note', () => {
  assert.equal(publicCategoryLabel({ category: 'other', categoryNote: 'Campus network' }), 'Other: Campus network');
  assert.equal(publicCategoryLabel({ category: 'other' }), 'Other');
});

test('facility choices include the requested classrooms and department spaces', () => {
  const names = LAB_FACILITIES.map(({ name }) => name);
  assert.deepEqual(names, [
    '1st Year EC Classroom',
    '2nd Year EC Classroom',
    '3rd Year EC Classroom',
    '4th Year EC Classroom',
    'Basic Electronics Lab',
    'Digital System Lab',
    'Analog System Lab',
    'Advanced Communication Lab',
    'Software Lab',
    'Project Lab',
    'Seminar Lab',
    'Department Library'
  ]);
});

test('tag-stripping helpers are gone from the security module', () => {
  const src = read('src/utils/security.js');
  assert.ok(!/stripDangerousTags/.test(src.replace(/\/\/.*$/gm, '')), 'stripDangerousTags must be removed');
  assert.ok(!/replace\(\s*\/<[^/]*\//.test(src), 'no regex that strips angle-bracket tags');
});

test('academic config describes the batches with no hardcoded labels in auth code', () => {
  assert.ok(Object.keys(BATCHES).length >= 4);
  const text = describeBatches();
  for (const code of Object.keys(BATCHES)) assert.ok(text.includes(`pkd${code}`), `missing batch ${code}`);
  assert.equal(DEFAULT_BATCH.semester, 'UG');
  for (const f of ['src/services/auth.js', 'src/components/AuthModal.jsx']) {
    assert.ok(!/['"]S[1-8]\s*\/?\s*(\(|semester)/i.test(read(f)), `${f} should not hardcode semester labels`);
  }
});

test('the fake Indent feature and "encrypted" claims are gone from user-facing code', () => {
  const rep = read('src/components/RepOperationsDesk.jsx');
  assert.ok(!/handleGenerateIndent|Generate Indent/.test(rep));
  const modal = read('src/components/NewIssueModal.jsx');
  assert.ok(!/encrypted/i.test(modal), 'NewIssueModal must not claim encryption');
});

test('no Rules-of-Hooks violation: no hook call after the representative early return in RepOperationsDesk', () => {
  const src = read('src/components/RepOperationsDesk.jsx');
  const early = src.search(/if \(!isRep\)/);
  assert.ok(early > 0, 'early return expected');
  const after = src.slice(early);
  assert.ok(!/\buse(State|Effect|Memo|Callback|Ref|Context|Reducer)\(/.test(after), 'hook found after early return');
});
