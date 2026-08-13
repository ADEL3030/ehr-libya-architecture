// Tests for the MIS v2 entry forms: that every workbook column reaches a
// screen, that validation enforces the dictionary's own ranges, and that a
// verified record cannot be edited except through an audited correction.
//
// This file reads the COMPILED schema that ships in src/, not the source
// workbook, so it runs on a fresh clone without the gitignored source data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  V2_SHEET, buildV2FormSpec, validateV2Values, v2Completeness, allFields,
  recentQuarters, recentYears, PDSA_DECISIONS,
} from '../src/monitoring/mis-v2-forms.js';
import {
  RECORD_STATUS, canTransition, requiresCorrection, diffValues,
} from '../src/monitoring/mis-v2-rules.js';

const schema = JSON.parse(readFileSync(new URL('../src/monitoring/data/mis-v2-schema.json', import.meta.url), 'utf8'));

test('the data dictionary supplies each column its type, range and required flag', () => {
  const q = schema.tables[V2_SHEET.QUARTERLY].columns;
  const pct = q.find(c => c.name === 'Pct_Complete_Documentation');
  assert.equal(pct.constraint.integerNonNegative, true);
  assert.equal(pct.constraint.min, 0);
  assert.equal(pct.constraint.max, 100);

  // A count has no upper bound — it must not inherit the percentage ceiling.
  const count = q.find(c => c.name === 'Records_Reviewed_N');
  assert.equal(count.constraint.integerNonNegative, true);
  assert.equal(count.constraint.max, null);

  assert.equal(q.find(c => c.name === 'Facility_ID').constraint.required, true);

  // The three entry sheets must be fully documented — an entry field with no
  // declared type would silently fall back to free text and skip validation.
  for (const sheet of Object.values(V2_SHEET)) {
    for (const c of schema.tables[sheet].columns) {
      assert.ok(c.constraint, `${sheet}.${c.name} has no data-dictionary row`);
    }
  }
  // Everything the dictionary omits elsewhere is a score or flag the workbook
  // computes. If a plain entry column ever lands here, it needs a dictionary
  // row before it can be validated, so fail loudly rather than default it.
  const derived = /(_Score|_Pct|_Flag|Days_Overdue)$|\.Flag_/;
  const unexpected = (schema.undocumented || []).filter(n => !derived.test(n));
  assert.deepEqual(unexpected, [], 'an entry column has no data-dictionary row');
  // No entry column in these three sheets may be flagged as personal data.
  for (const sheet of Object.values(V2_SHEET)) {
    for (const c of schema.tables[sheet].columns) assert.notEqual(c.constraint?.pii, true, `${sheet}.${c.name}`);
  }
});

test('every workbook column reaches the form — none is silently dropped', () => {
  for (const sheet of Object.values(V2_SHEET)) {
    const spec = buildV2FormSpec(schema, sheet);
    assert.ok(spec, sheet);
    const shown = new Set(allFields(spec).map(f => f.column));
    const system = new Set(spec.systemColumns);
    for (const col of schema.tables[sheet].columns) {
      assert.ok(shown.has(col.name) || system.has(col.name),
        `${sheet}.${col.name} appears on no screen and is not app-managed`);
    }
    assert.ok(spec.sections.length >= 3, `${sheet} should be grouped, not one flat list`);
    // Grouping must not duplicate a field across sections.
    const all = allFields(spec).map(f => f.column);
    assert.equal(all.length, new Set(all).size, `${sheet} repeats a field`);
  }
  assert.equal(buildV2FormSpec(schema, 'no_such_sheet'), null);
});

test('field kinds follow the declared type, not the column name', () => {
  const q = buildV2FormSpec(schema, V2_SHEET.QUARTERLY);
  const kind = c => allFields(q).find(f => f.column === c).kind;
  assert.equal(kind('Pct_Complete_Documentation'), 'percent');
  assert.equal(kind('Records_Reviewed_N'), 'integer');
  assert.equal(kind('Data_Collector'), 'text');
  assert.equal(kind('Notes'), 'textarea');

  const p = buildV2FormSpec(schema, V2_SHEET.PDSA);
  const pk = c => allFields(p).find(f => f.column === c).kind;
  assert.equal(pk('Test_Start'), 'date');
  assert.equal(pk('Decision'), 'select_decision');
  assert.equal(pk('Problem_Statement'), 'textarea');
  assert.deepEqual(p.sections.map(s => s.id), ['plan', 'do', 'study', 'act']);
});

test('validation enforces the dictionary range and rejects nonsense', () => {
  const spec = buildV2FormSpec(schema, V2_SHEET.QUARTERLY);
  const errs = v => validateV2Values(spec, v).errors.map(e => e.field);

  assert.deepEqual(errs({ Pct_Complete_Documentation: 88 }), []);
  assert.ok(errs({ Pct_Complete_Documentation: 101 }).includes('Pct_Complete_Documentation'));
  assert.ok(errs({ Pct_Complete_Documentation: -1 }).includes('Pct_Complete_Documentation'));
  assert.ok(errs({ Records_Reviewed_N: 12.5 }).includes('Records_Reviewed_N'));
  assert.ok(errs({ Records_Reviewed_N: 'many' }).includes('Records_Reviewed_N'));
  // A count above 100 is fine: only percentages carry that ceiling.
  assert.deepEqual(errs({ Records_Reviewed_N: 4000 }), []);
  // Blank is not an error for an optional field.
  assert.deepEqual(errs({ Pct_Complete_Documentation: '' }), []);
});

test('cross-field checks catch subsets larger than their parent', () => {
  const spec = buildV2FormSpec(schema, V2_SHEET.QUARTERLY);
  const bad = validateV2Values(spec, { Complaints_Received: 3, Complaints_Resolved: 9 });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.some(e => e.field === 'Complaints_Resolved'));

  const ok = validateV2Values(spec, { Complaints_Received: 9, Complaints_Resolved: 3 });
  assert.equal(ok.valid, true);

  assert.ok(validateV2Values(spec, { Adverse_Events_Reported: 1, Adverse_Events_Reviewed: 5 })
    .errors.some(e => e.field === 'Adverse_Events_Reviewed'));

  // A tiny audit sample is a warning, not a block — the data is still real.
  const small = validateV2Values(spec, { Records_Reviewed_N: 4 });
  assert.equal(small.valid, true);
  assert.ok(small.warnings.some(w => w.field === 'Records_Reviewed_N'));
});

test('a reporting period is required, and PDSA dates must run forwards', () => {
  const spec = buildV2FormSpec(schema, V2_SHEET.QUARTERLY);
  const missing = validateV2Values(spec, {}, { periodRequired: true, period: '', periodField: 'reportingQuarter' });
  assert.equal(missing.valid, false);
  assert.ok(missing.errors.some(e => e.field === 'reportingQuarter'));
  assert.equal(validateV2Values(spec, {}, { periodRequired: true, period: '2026-Q2' }).valid, true);

  const pdsa = buildV2FormSpec(schema, V2_SHEET.PDSA);
  // The workbook makes Linked_Indicator_ID required: a cycle with no measure
  // cannot be studied, so an unlinked cycle must not validate.
  assert.ok(validateV2Values(pdsa, {}).errors.some(e => e.field === 'Linked_Indicator_ID'));
  const linked = { Linked_Indicator_ID: 'RPT-01' };

  const backwards = validateV2Values(pdsa, { ...linked, Test_Start: '2026-05-01', Test_End: '2026-04-01' });
  assert.ok(backwards.errors.some(e => e.field === 'Test_End'));
  assert.equal(validateV2Values(pdsa, { ...linked, Test_Start: '2026-04-01', Test_End: '2026-05-01' }).valid, true);

  // Deciding without recording a result is unjustifiable, but not blocked.
  const undecided = validateV2Values(pdsa, { ...linked, Decision: 'Adopt' });
  assert.equal(undecided.valid, true);
  assert.ok(undecided.warnings.some(w => w.field === 'Result'));
  assert.deepEqual(PDSA_DECISIONS.map(d => d.value), ['Adopt', 'Adapt', 'Abandon']);
});

test('completeness counts answered fields, treating blanks as unanswered', () => {
  const spec = buildV2FormSpec(schema, V2_SHEET.ANNUAL);
  const empty = v2Completeness(spec, {});
  assert.equal(empty.answered, 0);
  assert.ok(empty.total >= 12);
  assert.equal(empty.percent, 0);

  const some = v2Completeness(spec, { ANC4_Coverage_Pct: 71, FIC_Coverage_Pct: 0, Notes: '' });
  assert.equal(some.answered, 2, 'zero is an answer; an empty string is not');
});

test('a verified record is frozen and can only be superseded', () => {
  assert.equal(canTransition(RECORD_STATUS.DRAFT, RECORD_STATUS.SUBMITTED), true);
  assert.equal(canTransition(RECORD_STATUS.SUBMITTED, RECORD_STATUS.VERIFIED), true);
  assert.equal(canTransition(RECORD_STATUS.SUBMITTED, RECORD_STATUS.RETURNED), true);
  assert.equal(canTransition(RECORD_STATUS.RETURNED, RECORD_STATUS.SUBMITTED), true);
  assert.equal(canTransition(RECORD_STATUS.DRAFT, RECORD_STATUS.VERIFIED), false,
    'a draft must not skip review');
  assert.equal(canTransition(RECORD_STATUS.VERIFIED, RECORD_STATUS.DRAFT), false);
  assert.equal(canTransition(RECORD_STATUS.VERIFIED, RECORD_STATUS.SUPERSEDED), true);
  assert.equal(canTransition(RECORD_STATUS.SUPERSEDED, RECORD_STATUS.DRAFT), false);
  assert.equal(canTransition(null, RECORD_STATUS.DRAFT), true);

  assert.equal(requiresCorrection({ status: RECORD_STATUS.VERIFIED }), true);
  assert.equal(requiresCorrection({ status: RECORD_STATUS.SUBMITTED }), false);
  assert.equal(requiresCorrection(null), false);
});

test('the correction diff reports exactly what changed', () => {
  const before = { Pct_Rational_Prescribing: 60, Notes: 'ok', Complaints_Received: 2 };
  const after = { Pct_Rational_Prescribing: 65, Notes: 'ok', Complaints_Received: 2 };
  assert.deepEqual(diffValues(before, after), [{ field: 'Pct_Rational_Prescribing', previousValue: 60, nextValue: 65 }]);

  assert.deepEqual(diffValues(before, before), [], 'no change means no correction');
  // A value typed back as a string is the same value, not a correction.
  assert.deepEqual(diffValues({ a: 5 }, { a: '5' }), []);
  // Blank-to-blank is not a change; blank-to-value is.
  assert.deepEqual(diffValues({ a: '' }, { a: null }), []);
  assert.deepEqual(diffValues({}, { a: 3 }), [{ field: 'a', previousValue: null, nextValue: 3 }]);
});

test('period options are generated backwards from the current period', () => {
  const q = recentQuarters(6, new Date('2026-08-12T00:00:00Z'));
  assert.equal(q[0], '2026-Q3');
  assert.deepEqual(q, ['2026-Q3', '2026-Q2', '2026-Q1', '2025-Q4', '2025-Q3', '2025-Q2']);
  assert.ok(q.every(v => /^\d{4}-Q[1-4]$/.test(v)));

  const y = recentYears(3, new Date('2026-08-12T00:00:00Z'));
  assert.deepEqual(y, ['2026', '2025', '2024']);
});
