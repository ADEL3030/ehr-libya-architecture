import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileMisV2 } from './import-mis-v2.mjs';
import {
  isCleanMonthlyReport, isVerifiedValue, partitionByCleanliness, VERIFIED_VALUES,
} from '../src/monitoring/mis-v2-rules.js';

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

test('the clean-data boundary matches the vocabulary the app actually stores', () => {
  // Regression: the boundary originally tested Data_Verified === 'Yes', but the
  // app writes the L_Verify vocabulary ("Verified" / "Reported only" /
  // "Not assessed"), so every report was silently excluded.
  assert.ok(VERIFIED_VALUES.includes('Verified'), 'the app vocabulary must be accepted');
  assert.ok(VERIFIED_VALUES.includes('Yes'), 'a workbook-imported Yes must also be accepted');

  assert.equal(isVerifiedValue('Verified'), true);
  assert.equal(isVerifiedValue('Yes'), true);
  assert.equal(isVerifiedValue(' Verified '), true);
  assert.equal(isVerifiedValue('Reported only'), false);
  assert.equal(isVerifiedValue('Not assessed'), false);
  assert.equal(isVerifiedValue('No'), false);
  assert.equal(isVerifiedValue(''), false);
  assert.equal(isVerifiedValue(undefined), false);

  const rep = (status, dv) => ({ status, values: dv === undefined ? {} : { Data_Verified: dv } });
  // Both gates must pass.
  assert.equal(isCleanMonthlyReport(rep('verified', 'Verified')), true);
  assert.equal(isCleanMonthlyReport(rep('verified', 'Reported only')), false, 'row-level flag must also be affirmative');
  assert.equal(isCleanMonthlyReport(rep('verified', undefined)), false, 'a blank flag is not clean');
  assert.equal(isCleanMonthlyReport(rep('submitted', 'Verified')), false, 'district review is required');
  assert.equal(isCleanMonthlyReport(rep('draft', 'Verified')), false);
  assert.equal(isCleanMonthlyReport(rep('rejected', 'Verified')), false);
  assert.equal(isCleanMonthlyReport(rep('superseded', 'Verified')), false);
  assert.equal(isCleanMonthlyReport(null), false);

  // A realistic mixed set: exactly one row qualifies, and every exclusion is explained.
  const set = [
    rep('verified', 'Verified'), rep('verified', 'Reported only'),
    rep('submitted', 'Verified'), rep('draft', undefined), rep('superseded', 'Verified'),
  ];
  const part = partitionByCleanliness(set);
  assert.equal(part.cleanCount, 1);
  assert.equal(part.excludedCount, 4);
  assert.ok(part.excluded.every(e => typeof e.reason === 'string' && e.reason.length > 0));
  assert.ok(part.excluded.some(e => /Reported only/.test(e.reason)));
  assert.ok(part.excluded.some(e => /not verified/.test(e.reason)));
});
