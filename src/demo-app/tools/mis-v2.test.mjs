import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileMisV2 } from './import-mis-v2.mjs';
import { isCleanMonthlyReport, isVerifiedValue, partitionByCleanliness } from '../src/monitoring/mis-v2-rules.js';
import {
  VERIFICATION, VERIFICATION_STATES, toCanonicalVerification, toWorkbookVerification,
  makeVerification, readVerification, verificationLabel, verificationMirror,
} from '../src/monitoring/verification.js';

const source = new URL('../../../source-data/mis-v2/PHC_MIS_Workbook_v2.0_DEMO.xlsx', import.meta.url);

test('MIS v2 compiler extracts the 48-sheet table contract without importing observations', () => {
  const compiled = compileMisV2(readFileSync(source));
  assert.equal(compiled.counts.sheets, 48);
  assert.ok(compiled.tables['25_Monthly_Service_Data']);
  assert.equal(compiled.tables['25_Monthly_Service_Data'].grain, 'facility × month');
  assert.ok(compiled.tables['28_Quality_Improvement']);
  assert.ok(compiled.dictionary.length >= 30);
  assert.ok(compiled.pii.every(x => x.pii === 'No'));
});

test('MIS v2 monthly contract preserves verified-data gate', () => {
  const compiled = compileMisV2(readFileSync(source));
  const cols = compiled.tables['25_Monthly_Service_Data'].columns.map(x => x.name);
  assert.ok(cols.includes('Data_Verified'));
  assert.ok(cols.includes('Reporting_Month'));
  assert.ok(cols.includes('Facility_ID'));
});

test('ONE canonical verification state, with the workbook vocabulary only at the boundary', () => {
  // Every spelling either workbook edition or the UI can produce folds to the
  // same canonical state, so two vocabularies can never drift apart again.
  for (const v of ['Verified', 'verified', ' VERIFIED ', 'Yes', 'yes', true, 'مُتحقَّق منه'])
    assert.equal(toCanonicalVerification(v), VERIFICATION.VERIFIED, `${v} should be verified`);
  for (const v of ['Reported only', 'No', false, 'مُبلَّغ فقط'])
    assert.equal(toCanonicalVerification(v), VERIFICATION.REPORTED_ONLY, `${v} should be reported_only`);
  for (const v of ['Not assessed', 'Unknown', 'لم يُقيَّم'])
    assert.equal(toCanonicalVerification(v), VERIFICATION.NOT_ASSESSED);
  for (const v of [null, undefined, '', '   ', 'nonsense'])
    assert.equal(toCanonicalVerification(v), null);

  // Storage is canonical; the workbook string is produced only for export.
  assert.equal(toWorkbookVerification(VERIFICATION.VERIFIED), 'Verified');
  assert.equal(toWorkbookVerification(VERIFICATION.REPORTED_ONLY), 'Reported only');
  assert.equal(toWorkbookVerification(null), '');

  // Labels are bilingual and derived from the state, never stored.
  assert.equal(verificationLabel(VERIFICATION.VERIFIED, (ar, en) => en), 'Verified');
  assert.equal(verificationLabel(VERIFICATION.VERIFIED, ar => ar), 'مُتحقَّق منه');
  assert.equal(VERIFICATION_STATES.length, 3);
});

test('a verification is not a verification without a named reviewer', () => {
  assert.throws(() => makeVerification({ state: VERIFICATION.VERIFIED }), /named reviewer/);
  assert.throws(() => makeVerification({ state: 'Yes', by: '   ' }), /named reviewer/);

  const v = makeVerification({ state: 'Verified', by: '  District M&E officer  ', method: 'district_review' });
  assert.equal(v.state, VERIFICATION.VERIFIED);
  assert.equal(v.isVerified, true);
  assert.equal(v.by, 'District M&E officer');
  assert.equal(v.method, 'district_review');
  assert.ok(v.at, 'the moment of verification is recorded');

  // Non-verified states need no reviewer.
  assert.equal(makeVerification({ state: 'Reported only' }).isVerified, false);
  assert.equal(makeVerification({ state: null }), null);
});

test('REGRESSION: a report verified through the UI reaches the clean layer', () => {
  // The reported defect: the form saved "Verified" while the clean layer
  // tested for "Yes", so a UI-verified report never became clean.
  const verification = makeVerification({ state: VERIFICATION.VERIFIED, by: 'District reviewer' });
  const uiVerified = {
    status: 'verified', verification,
    values: { Total_Outpatient_Visits: 120, Data_Verified: verificationMirror(verification) },
  };
  assert.equal(uiVerified.values.Data_Verified, 'Verified', 'the form writes the L_Verify wording');
  assert.equal(isCleanMonthlyReport(uiVerified), true, 'and it MUST reach the clean layer');

  // A workbook-imported row saying "Yes" is judged identically.
  assert.equal(isCleanMonthlyReport({
    status: 'verified', verifiedBy: 'District reviewer', values: { Data_Verified: 'Yes' },
  }), true);

  // Legacy rows written before the canonical block still resolve.
  const legacy = { status: 'verified', verifiedBy: 'Old reviewer', values: { Data_Verified: 'Verified' } };
  assert.equal(readVerification(legacy).source, 'legacy');
  assert.equal(isCleanMonthlyReport(legacy), true);
});

test('the clean layer requires both gates and an auditable reviewer', () => {
  const withReviewer = by => ({
    status: 'verified',
    verification: by ? makeVerification({ state: VERIFICATION.VERIFIED, by }) : null,
    values: {},
  });
  assert.equal(isCleanMonthlyReport(withReviewer('Reviewer')), true);
  // Verified state but no reviewer recorded — not auditable, so not clean.
  assert.equal(isCleanMonthlyReport({
    status: 'verified', verification: { state: 'verified', isVerified: true, by: null }, values: {},
  }), false);

  const rep = (status, state, by) => ({
    status, values: {},
    verification: state ? { state, isVerified: state === 'verified', by } : null,
  });
  assert.equal(isCleanMonthlyReport(rep('verified', 'reported_only', 'R')), false);
  assert.equal(isCleanMonthlyReport(rep('submitted', 'verified', 'R')), false, 'district review still required');
  assert.equal(isCleanMonthlyReport(rep('draft', 'verified', 'R')), false);
  assert.equal(isCleanMonthlyReport(rep('superseded', 'verified', 'R')), false);
  assert.equal(isCleanMonthlyReport(null), false);
  assert.equal(isVerifiedValue('Verified'), true);
  assert.equal(isVerifiedValue('Reported only'), false);

  const part = partitionByCleanliness([
    rep('verified', 'verified', 'R'), rep('verified', 'reported_only', 'R'),
    rep('submitted', 'verified', 'R'), rep('verified', null, null),
    { status: 'verified', verification: { state: 'verified', isVerified: true, by: '' }, values: {} },
  ]);
  assert.equal(part.cleanCount, 1);
  assert.equal(part.excludedCount, 4);
  assert.ok(part.excluded.some(e => /not verified/.test(e.reason)));
  assert.ok(part.excluded.some(e => /reported_only/.test(e.reason)));
  assert.ok(part.excluded.some(e => /no verification state/.test(e.reason)));
  assert.ok(part.excluded.some(e => /no reviewer/.test(e.reason)));
});
