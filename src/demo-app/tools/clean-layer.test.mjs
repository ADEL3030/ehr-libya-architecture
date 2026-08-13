// Tests for the rule that a published score may only be built from
// district-verified data — and that what was excluded stays visible.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isCleanRound, partitionRounds, selectCleanRound, cleanFacilityData,
  cleanCoverage, summariseExclusions, EXCLUSION,
} from '../src/monitoring/clean-layer.js';

const report = (status, state, by, month = '2026-01') => ({
  id: `r-${status}-${state}-${month}`, reportingMonth: month, status,
  verification: state ? { state, isVerified: state === 'verified', by } : null,
});
const round = (status, by, date = '2026-03-01') => ({ id: `rd-${date}`, status, verifiedBy: by, assessmentDate: date });

test('a round is clean only when verified by somebody named', () => {
  assert.equal(isCleanRound(round('verified', 'District M&E')), true);
  assert.equal(isCleanRound(round('verified', '   ')), false, 'a blank reviewer is not a reviewer');
  assert.equal(isCleanRound(round('verified', null)), false);
  assert.equal(isCleanRound(round('submitted', 'District M&E')), false);
  assert.equal(isCleanRound(round('draft', null)), false);
  assert.equal(isCleanRound(null), false);
});

test('round selection never falls back to an unverified round', () => {
  // The old behaviour was verified → submitted → any. A submitted round must
  // no longer be able to carry a published domain score.
  assert.equal(selectCleanRound([round('submitted', 'X'), round('draft', null)]), null);

  const older = round('verified', 'A', '2026-01-01');
  const newer = round('verified', 'B', '2026-06-01');
  assert.equal(selectCleanRound([older, newer]).id, newer.id, 'newest verified wins');
  assert.equal(selectCleanRound([newer, round('submitted', 'C', '2026-09-01')]).id, newer.id,
    'a newer submitted round does not displace an older verified one');
  assert.equal(selectCleanRound([]), null);
});

test('rounds partition with a reason for every exclusion', () => {
  const p = partitionRounds([round('verified', 'A'), round('verified', null), round('draft', null)]);
  assert.equal(p.cleanCount, 1);
  assert.equal(p.excludedCount, 2);
  assert.ok(p.excluded.some(e => e.code === EXCLUSION.NO_REVIEWER));
  assert.ok(p.excluded.some(e => e.code === EXCLUSION.NOT_VERIFIED));
});

test('a facility dataset keeps only verified records and says what it dropped', () => {
  const c = cleanFacilityData({
    reports: [
      report('verified', 'verified', 'Reviewer', '2026-01'),
      report('verified', 'verified', 'Reviewer', '2026-02'),
      report('submitted', 'verified', 'Reviewer', '2026-03'),
      report('draft', null, null, '2026-04'),
      report('verified', 'reported_only', 'Reviewer', '2026-05'),
      report('verified', 'verified', '', '2026-06'),
    ],
    rounds: [round('verified', 'GIS officer'), round('draft', null, '2026-07-01')],
  });

  assert.equal(c.reports.length, 2, 'only the two fully verified reports survive');
  assert.ok(c.reports.every(r => r.status === 'verified'));
  assert.equal(c.round.verifiedBy, 'GIS officer');

  const m = c.provenance.monthly;
  assert.equal(m.total, 6);
  assert.equal(m.clean, 2);
  assert.equal(m.excluded, 4);
  assert.equal(m.clean + m.excluded, m.total, 'every record is accounted for');

  const codes = Object.fromEntries(m.byReason.map(r => [r.code, r.count]));
  assert.equal(codes[EXCLUSION.NOT_VERIFIED], 2, 'the submitted and draft reports');
  assert.equal(codes[EXCLUSION.NOT_AFFIRMATIVE], 1, 'the reported-only report');
  assert.equal(codes[EXCLUSION.NO_REVIEWER], 1, 'verified by nobody');
  assert.ok(m.byReason.every(r => r.labels.ar && r.labels.en), 'every reason is bilingual');

  assert.equal(c.provenance.scorable, true);
});

test('a facility whose data is entirely unverified is not scorable', () => {
  const c = cleanFacilityData({
    reports: [report('draft', null, null), report('submitted', 'verified', 'R')],
    rounds: [round('submitted', 'R')],
  });
  assert.equal(c.reports.length, 0);
  assert.equal(c.round, null);
  assert.equal(c.provenance.scorable, false,
    'no verified record means no score at all — not a zero, not an average of nothing');

  // A facility with nothing entered is likewise not scorable, but is distinct.
  const empty = cleanFacilityData({});
  assert.equal(empty.provenance.scorable, false);
  assert.equal(empty.provenance.monthly.total, 0);
});

test('exclusions group by code, largest first', () => {
  const s = summariseExclusions([
    { code: EXCLUSION.NOT_VERIFIED }, { code: EXCLUSION.NO_REVIEWER },
    { code: EXCLUSION.NOT_VERIFIED }, { code: EXCLUSION.NOT_VERIFIED },
  ]);
  assert.deepEqual(s.map(r => [r.code, r.count]), [[EXCLUSION.NOT_VERIFIED, 3], [EXCLUSION.NO_REVIEWER, 1]]);
  assert.deepEqual(summariseExclusions([]), []);
});

test('coverage counts withheld facilities in the denominator, never in the score', () => {
  const prov = args => cleanFacilityData(args).provenance;
  const cov = cleanCoverage([
    { facility: { id: 'a' }, provenance: prov({ reports: [report('verified', 'verified', 'R', '2026-01')] }) },
    { facility: { id: 'b' }, provenance: prov({ reports: [report('draft', null, null, '2026-01'), report('draft', null, null, '2026-02')] }) },
    { facility: { id: 'c' }, provenance: prov({}) },  // nothing entered at all
  ]);

  assert.equal(cov.facilitiesWithData, 2, 'the facility with no data at all is not counted');
  assert.equal(cov.facilitiesScored, 1);
  assert.equal(cov.facilitiesWithheld, 1);
  assert.equal(cov.facilitiesScored + cov.facilitiesWithheld, cov.facilitiesWithData);
  assert.deepEqual(cov.withheldFacilities.map(w => w.facility.id), ['b']);
  assert.equal(cov.withheldFacilities[0].pending, 2, 'the withheld volume is stated, not hidden');

  assert.equal(cov.reportsTotal, 3);
  assert.equal(cov.reportsClean, 1);
  assert.equal(cov.percentClean, 33);
  assert.equal(cov.byReason.find(r => r.code === EXCLUSION.NOT_VERIFIED).count, 2);

  // With nothing entered anywhere, there is no misleading 0% to report.
  const none = cleanCoverage([{ facility: { id: 'z' }, provenance: prov({}) }]);
  assert.equal(none.facilitiesWithData, 0);
  assert.equal(none.percentClean, null);
});

test('generated training data survives the clean layer it is meant to demonstrate', async () => {
  const { buildTrainingRecords, TRAINING_REVIEWER } = await import('../src/monitoring/monitoring-training-builder.js');
  const facilities = Array.from({ length: 5 }, (_, i) => ({
    id: `f${i}`, sourceFacilityCode: `C${i}`, nameAr: `م${i}`, dataQuality: { status: 'verified' },
  }));
  const built = buildTrainingRecords(facilities, {
    endMonth: '2026-06',
    vocabularies: {
      cadres: ['Physician', 'Nurse'],
      tracerItems: [{ item: 'Insulin', group: 'NCD' }, { item: 'Oxytocin', group: 'Maternal' }],
      equipmentItems: ['Thermometer'], services: ['Outpatient care'],
    },
    domainQuestions: {
      Infrastructure_Utilities: ['Improved_Water_On_Premises'],
      Referral_Continuity: ['Transport_Arrangement_24h'],
    },
    domainSheets: ['Infrastructure_Utilities', 'Referral_Continuity'],
    provenanceInfo: { workbookVersion: 'v1.1', importerVersion: '1.0.0' },
  });
  const { reports, rounds } = built.records;

  // Training data is the only data most demo users will ever see. If it
  // carried a status word with no reviewer, every dashboard would be blank.
  const c = cleanFacilityData({
    reports: reports.filter(r => r.facilityId === 'f0'),
    rounds: rounds.filter(r => r.facilityId === 'f0'),
  });
  assert.ok(c.provenance.scorable, 'training data must produce a scoreable facility');
  assert.ok(c.reports.length > 0);
  assert.equal(c.round.verifiedBy, TRAINING_REVIEWER);

  // …but it must not be uniformly clean, or it would teach the wrong lesson:
  // the reported-only and still-submitted records are meant to be excluded.
  const all = cleanFacilityData({ reports, rounds });
  assert.ok(all.provenance.monthly.excluded > 0,
    'training data should exercise the exclusion path, not sail through it');
  assert.ok(all.provenance.monthly.clean > all.provenance.monthly.excluded,
    'but most of it should still be usable');
});
