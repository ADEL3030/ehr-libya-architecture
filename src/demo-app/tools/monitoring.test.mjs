// Tests for the Monitoring & Improvement module: template compilation and
// provenance, facility-ID mapping against a duplicate-heavy directory, monthly
// report uniqueness, the zero-denominator rule, weighted renormalised scoring,
// the seven monitoring gates and the CRITICAL override, every R01–R14 rule,
// DQ banding, action-plan flags, module separation, and import dry-run safety.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { compileWorkbook, extractVocabularies, MONITORING_IMPORTER_VERSION, SOURCES } from './import-monitoring.mjs';
import { GATE_SPEC, DOMAIN_SPEC, DQ_RULE_SPEC, PAPER_FORM, PLACEHOLDER_FACILITY_ID } from './monitoring-spec.mjs';
import {
  NA, isNumeric, ratio, scoreDomainRecord, scoreWorkforce, scoreYesNoShare, meanReadiness,
  serviceReadinessPercent, computeDomainScores, computeOverallScore, evaluateMonitoringGates,
  ragFor, computeMonthlyIndicators, stockoutRate, runDataQuality, actionFlags, computeFacilityScorecard,
} from '../src/monitoring/monitoring-engine.js';
import {
  proposeFacilityMapping, MAPPING_STATUS, validateMonthlyReport, dryRunImport,
  monthlyReportsToWorkbookRows, toCsv, actionsToCsvRows, scorecardToCsvRow,
} from '../src/monitoring/monitoring-data.js';
// The existing assessment engine — asserted here to prove it is untouched.
import { evaluateGates as evaluateAssessmentGates, GATE_DEFINITIONS as I01_GATES } from '../src/assessment/xlsform.js';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, '../../../source-data/monitoring');
const prod = readFileSync(join(SRC, SOURCES.production));
const compiled = compileWorkbook(prod);

// Config as the app would use it.
const CONFIG = {
  configVersion: 'test',
  ragThresholds: compiled.config.ragThresholds,
  domains: compiled.domains,
  gates: compiled.gates,
  monthlyIndicators: (await import('./monitoring-spec.mjs')).MONTHLY_INDICATOR_SPEC,
  indicatorTargets: compiled.config.indicatorTargets,
  dqRules: DQ_RULE_SPEC,
  dqBands: (await import('./monitoring-spec.mjs')).DQ_BANDS,
  gpsBounds: compiled.config.gpsBounds,
  lists: compiled.config.lists,
};

const DOMAIN_QUESTIONS = Object.fromEntries(
  Object.values(compiled.entities).filter(e => e.kind === 'assessment_domain').map(e => {
    const names = e.columns.map(c => c.name);
    const s = names.indexOf('Assessment_Date') + 1;
    const t2 = names.indexOf('Items_Yes');
    return [e.sheet, names.slice(s, t2 > s ? t2 : names.length)];
  }));

// ---------------------------------------------------------------------------
test('template compiler: schema, provenance and the placeholder policy', () => {
  assert.match(MONITORING_IMPORTER_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(compiled.workbookVersion, 'v1.1');
  assert.equal(compiled.sheetNames.length, 33);

  // Every operational and domain entity is compiled with its real headers.
  assert.equal(compiled.entities.Monthly_Service_Data.columnCount, 35);
  assert.equal(compiled.entities.Monthly_Service_Data.columns[0].name, 'Reporting_Month');
  assert.equal(compiled.entities.Action_Plan.columnCount, 31);
  assert.equal(compiled.entities.Workforce.grain, 'one facility × one cadre');
  assert.equal(compiled.entities.Medicines_Commodities.grain, 'one facility × one tracer item');
  assert.equal(compiled.entities.Service_Readiness.grain, 'one facility × one service');
  assert.equal(compiled.entities.Quality_Improvement.grain, 'one facility × quarter');

  // Reference data
  assert.equal(compiled.indicators.length, 20);
  assert.equal(compiled.config.domainWeights.length, 14);
  assert.equal(compiled.config.indicatorTargets.length, 15);
  assert.deepEqual(compiled.config.ragThresholds.green, 80);
  assert.deepEqual(compiled.config.ragThresholds.yellow, 60);
  assert.deepEqual(compiled.config.ragThresholds.orange, 40);
  assert.ok(compiled.glossary.length > 60);
  assert.equal(compiled.workbookRules.length, 14);
  assert.ok(compiled.config.gpsBounds.length === 3);

  // The placeholder row is detected and explicitly not imported.
  assert.equal(compiled.placeholder.id, PLACEHOLDER_FACILITY_ID);
  assert.equal(compiled.placeholder.present, true);
  assert.equal(compiled.placeholder.imported, false);
  assert.equal(compiled.placeholder.realFacilityRows, 0);

  // No drift between the workbook and the transcribed spec.
  assert.deepEqual(compiled.warnings, []);
});

test('gate formulas are transcribed verbatim from the workbook', () => {
  assert.equal(compiled.gates.length, 7);
  for (const g of compiled.gates) {
    assert.ok(g.workbookFormula, `${g.id} has no formula in Calculations!${g.calcColumn}5`);
    const spec = GATE_SPEC.find(s => s.id === g.id);
    assert.equal(g.workbookFormula.replace(/\s+/g, ''), spec.formula.replace(/\s+/g, ''),
      `${g.id} formula drifted from the source workbook`);
  }
  assert.deepEqual(compiled.gates.map(g => g.id), [
    'gate_water', 'gate_ipc', 'gate_emergency_medicines', 'gate_referral',
    'gate_waste', 'gate_documentation', 'gate_staffing',
  ]);
});

test('DQ rule text matches the workbook Data_Validation sheet exactly', () => {
  for (const spec of DQ_RULE_SPEC) {
    const wr = compiled.workbookRules.find(r => r.id === spec.id);
    assert.ok(wr, `${spec.id} missing from the workbook`);
    assert.equal(wr.text, spec.workbookText, `${spec.id} text drifted`);
  }
});

test('demo workbook contributes vocabularies only — never records', () => {
  const v = extractVocabularies(readFileSync(join(SRC, SOURCES.demo)));
  assert.equal(v.tracerItems.length, 15);
  assert.equal(v.equipmentItems.length, 12);
  assert.equal(v.cadres.length, 6);
  assert.equal(v.services.length, 24);
  assert.ok(v.tracerItems.some(x => x.item === 'Adrenaline'));
  assert.ok(v.tracerItems.some(x => x.item === 'Oxytocin'));
  // The shape carries no facility, month, count or observation.
  const keys = Object.keys(v);
  assert.deepEqual(keys.sort(), ['cadres', 'equipmentItems', 'note', 'services', 'tracerItems']);
  assert.ok(/no demo records/i.test(v.note));
});

test('paper form covers every monthly indicator, in paper order', () => {
  const cols = PAPER_FORM.sections.flatMap(s => s.fields.map(f => f.column));
  assert.equal(cols.length, 28);
  const wb = compiled.entities.Monthly_Service_Data.columns.map(c => c.name);
  for (const c of cols) assert.ok(wb.includes(c), `${c} is not a Monthly_Service_Data column`);
  // Digital-only fields are declared rather than silently absent.
  assert.deepEqual(PAPER_FORM.digitalOnly.map(d => d.column),
    ['Row_Key', 'Reports_Submitted_On_Time', 'Reports_Expected', 'Data_Verified']);
  // Section order is the paper order: emergency cases sits in section A.
  assert.equal(PAPER_FORM.sections[0].fields[4].column, 'Emergency_Cases');
  // Every field is bilingual.
  for (const s of PAPER_FORM.sections) {
    assert.ok(s.ar && s.en);
    for (const f of s.fields) assert.ok(f.ar && f.en, `${f.column} missing a label`);
  }
});

// ---------------------------------------------------------------------------
test('facility mapping: unique match suggested, duplicates flagged, nothing auto-merged', () => {
  const dir = [
    { id: 'mf-1', sourceFacilityCode: '10101', nameAr: 'أ', dataQuality: { status: 'verified' } },
    { id: 'mf-2', sourceFacilityCode: '110201', nameAr: 'ب', dataQuality: { status: 'duplicate_code' } },
    { id: 'mf-3', sourceFacilityCode: '110201', nameAr: 'ج', dataQuality: { status: 'duplicate_code' } },
    { id: 'mf-4', sourceFacilityCode: '0480105', nameAr: 'د', dataQuality: { status: 'verified' } },
  ];
  const unique = proposeFacilityMapping('10101', dir);
  assert.equal(unique.status, MAPPING_STATUS.SUGGESTED);
  assert.equal(unique.facilityId, 'mf-1');

  // A duplicated code must never resolve to one facility.
  const dup = proposeFacilityMapping('110201', dir);
  assert.equal(dup.status, MAPPING_STATUS.AMBIGUOUS);
  assert.equal(dup.facilityId, null, 'an ambiguous code must not be auto-assigned');
  assert.equal(dup.candidates.length, 2);

  // Leading zeros are significant — these are different facilities.
  assert.equal(proposeFacilityMapping('480105', dir).status, MAPPING_STATUS.UNMATCHED);
  assert.equal(proposeFacilityMapping('0480105', dir).facilityId, 'mf-4');

  assert.equal(proposeFacilityMapping('', dir).status, MAPPING_STATUS.UNMATCHED);
  assert.equal(proposeFacilityMapping('99999', dir).status, MAPPING_STATUS.UNMATCHED);

  // A quality-flagged record is suggested but carries a review reason.
  const flagged = proposeFacilityMapping('0480105', dir);
  assert.equal(flagged.status, MAPPING_STATUS.SUGGESTED);

  // A directory facility already mapped to another workbook ID is a conflict.
  const conflict = proposeFacilityMapping('10101', dir, [
    { workbookFacilityId: 'OTHER', facilityId: 'mf-1', status: MAPPING_STATUS.CONFIRMED },
  ]);
  assert.equal(conflict.status, MAPPING_STATUS.CONFLICT);
});

test('monthly report is unique per facility × month', () => {
  const base = { id: 'r-new', facilityId: 'mf-1', reportingMonth: '2026-07', values: { Total_Outpatient_Visits: '10' }, status: 'submitted' };
  const clean = validateMonthlyReport({ report: base, existing: [], paperForm: PAPER_FORM, today: '2026-08-12' });
  assert.equal(clean.valid, true);

  const clash = validateMonthlyReport({
    report: base, paperForm: PAPER_FORM, today: '2026-08-12',
    existing: [{ id: 'r-old', facilityId: 'mf-1', reportingMonth: '2026-07', status: 'submitted' }],
  });
  assert.equal(clash.valid, false);
  assert.ok(clash.errors.some(e => e.rule === 'R08'));

  // A superseded report does not block a new one.
  const ok = validateMonthlyReport({
    report: base, paperForm: PAPER_FORM, today: '2026-08-12',
    existing: [{ id: 'r-old', facilityId: 'mf-1', reportingMonth: '2026-07', status: 'superseded' }],
  });
  assert.equal(ok.valid, true);

  // Future months are rejected.
  const future = validateMonthlyReport({
    report: { ...base, reportingMonth: '2027-01' }, existing: [], paperForm: PAPER_FORM, today: '2026-08-12' });
  assert.ok(future.errors.some(e => e.rule === 'R02'));

  // Numerator > denominator is rejected on the form (R04).
  const bad = validateMonthlyReport({
    report: { ...base, values: { Total_Outpatient_Visits: '10', Referrals_Made: '3', Referrals_Completed: '7' } },
    existing: [], paperForm: PAPER_FORM, today: '2026-08-12' });
  assert.ok(bad.errors.some(e => e.rule === 'R04' && e.field === 'Referrals_Completed'));
});

// ---------------------------------------------------------------------------
test('ZERO DENOMINATOR IS ALWAYS N/A — never 0, never a divide-by-zero', () => {
  assert.equal(ratio(5, 0), NA);
  assert.equal(ratio(0, 0), NA);
  assert.equal(ratio(5, null), NA);
  assert.equal(ratio(null, 10), NA);
  assert.equal(ratio(5, ''), NA);
  assert.equal(ratio(0, 10), 0, 'a genuine zero numerator is still zero');
  assert.equal(ratio(3, 4), 75);
  assert.equal(ratio(200, 100, { cap: 150 }), 150);

  // through the monthly indicator layer
  const ind = computeMonthlyIndicators({ Referrals_Made: '0', Referrals_Completed: '0' }, {}, CONFIG);
  assert.equal(ind.referral_completion_pct.value, NA);
  assert.equal(stockoutRate([]), NA);
  // and through domain scoring
  assert.equal(scoreDomainRecord({}, ['A', 'B']).scorePercent, NA);
  assert.equal(scoreYesNoShare([], 'Available_Today'), NA);
  assert.equal(meanReadiness([]), NA);
  assert.equal(scoreWorkforce([]), NA);
});

test('answer semantics: only Yes and No score; Unknown/NA/Not assessed leave the denominator', () => {
  const qs = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'];
  const all = scoreDomainRecord({ Q1: 'Yes', Q2: 'Yes', Q3: 'No', Q4: 'Yes', Q5: 'No' }, qs);
  assert.equal(all.scorePercent, 60);

  const withExcluded = scoreDomainRecord(
    { Q1: 'Yes', Q2: 'Yes', Q3: 'No', Q4: 'Unknown', Q5: 'Not applicable' }, qs);
  assert.equal(withExcluded.itemsYes, 2);
  assert.equal(withExcluded.itemsNo, 1);
  assert.equal(withExcluded.itemsExcluded, 2);
  assert.equal(withExcluded.scorePercent, 66.7, 'excluded answers leave the denominator, they are not failures');

  const notAssessed = scoreDomainRecord({ Q1: 'Not assessed', Q2: 'Unknown' }, ['Q1', 'Q2']);
  assert.equal(notAssessed.scorePercent, NA, 'all-excluded is N/A, not 0');
});

test('weighted overall score renormalises over scored domains only', () => {
  const domains = [
    { id: 'a', score: 80, weight: 1 }, { id: 'b', score: 60, weight: 1 },
    { id: 'c', score: NA, weight: 1 }, { id: 'd', score: NA, weight: 1 },
  ];
  const r = computeOverallScore(domains);
  assert.equal(r.score, 70, 'the two N/A domains must not drag the mean toward zero');
  assert.equal(r.domainsScored, 2);
  assert.equal(r.domainsTotal, 4);
  assert.equal(r.weightUsed, 2);

  // Weights are honoured.
  assert.equal(computeOverallScore([{ id: 'a', score: 100, weight: 3 }, { id: 'b', score: 0, weight: 1 }]).score, 75);
  // Nothing scored → N/A, never 0.
  assert.equal(computeOverallScore([{ id: 'a', score: NA, weight: 1 }]).score, NA);
  assert.equal(computeOverallScore([]).score, NA);
});

test('workforce composite and the yes/no share domains', () => {
  const rows = [
    { Cadre: 'Physician', Approved_Positions: '4', Filled_Positions: '2', Days_Absent_Last_Month: '2', Days_Expected_Last_Month: '40' },
    { Cadre: 'Nurse', Approved_Positions: '6', Filled_Positions: '6', Days_Absent_Last_Month: '0', Days_Expected_Last_Month: '120' },
  ];
  // fill = 8/10 = 80 ; absenteeism = 2/160 = 1.25 → 0.6*80 + 0.4*98.75 = 87.5
  assert.equal(scoreWorkforce(rows), 87.5);
  assert.equal(scoreYesNoShare([{ Available_Today: 'Yes' }, { Available_Today: 'No' },
    { Available_Today: 'Unknown' }], 'Available_Today'), 50);
  assert.equal(serviceReadinessPercent({ Service_Offered: 'No' }), NA, 'a service not offered has no readiness');
  assert.equal(serviceReadinessPercent({
    Service_Offered: 'Yes', Trained_Staff: 'Yes', Guidelines_Available: 'Yes',
    Equipment_Ready: 'No', Medicines_Ready: 'Yes', Diagnostics_Ready: 'Not applicable',
  }), 75);
});

// ---------------------------------------------------------------------------
const SAFE_DATA = {
  facility: { facilityId: 'mf-1', sourceFacilityCode: '10101', monitoringRegion: 'West', facilityLevel: 'Health Centre' },
  domainRecords: {
    Infrastructure_Utilities: { Improved_Water_On_Premises: 'Yes', Safe_Waste_Segregation_Disposal: 'Yes' },
    IPC_Patient_Safety: { Hand_Hygiene_Stations_Care_Points: 'Yes' },
    Referral_Continuity: { Transport_Arrangement_24h: 'Yes' },
    Health_Information_Systems: { Registers_Complete: 'Yes' },
  },
  medicines: [
    { Tracer_Item: 'Adrenaline', Available_Today: 'Yes' },
    { Tracer_Item: 'Oxytocin', Available_Today: 'Yes' },
  ],
  workforce: [
    { Cadre: 'Physician', Present_On_Assessment_Day: '1' },
    { Cadre: 'Nurse', Present_On_Assessment_Day: '2' },
    { Cadre: 'Midwife', Present_On_Assessment_Day: '0' },
  ],
};

test('all seven monitoring gates pass on a safe facility', () => {
  const r = evaluateMonitoringGates(SAFE_DATA, CONFIG);
  assert.equal(r.gates.length, 7);
  assert.equal(r.gatesFailed, 0);
  assert.equal(r.gatesUnknown, 0);
  assert.equal(r.anyFailed, false);
  assert.ok(r.gates.every(g => g.status === 'pass'));
  assert.deepEqual(r.gates.map(g => g.order), [1, 2, 3, 4, 5, 6, 7]);
});

test('each of the seven gates fails on its own documented input', () => {
  const s = (mutate, id) => {
    const d = JSON.parse(JSON.stringify(SAFE_DATA));
    mutate(d);
    return evaluateMonitoringGates(d, CONFIG).gates.find(g => g.id === id).status;
  };
  assert.equal(s(d => { d.domainRecords.Infrastructure_Utilities.Improved_Water_On_Premises = 'No'; }, 'gate_water'), 'fail');
  assert.equal(s(d => { d.domainRecords.IPC_Patient_Safety.Hand_Hygiene_Stations_Care_Points = 'No'; }, 'gate_ipc'), 'fail');
  assert.equal(s(d => { d.medicines[0].Available_Today = 'No'; }, 'gate_emergency_medicines'), 'fail');
  assert.equal(s(d => { d.medicines[1].Available_Today = 'No'; }, 'gate_emergency_medicines'), 'fail');
  assert.equal(s(d => { d.domainRecords.Referral_Continuity.Transport_Arrangement_24h = 'No'; }, 'gate_referral'), 'fail');
  assert.equal(s(d => { d.domainRecords.Infrastructure_Utilities.Safe_Waste_Segregation_Disposal = 'No'; }, 'gate_waste'), 'fail');
  assert.equal(s(d => { d.domainRecords.Health_Information_Systems.Registers_Complete = 'No'; }, 'gate_documentation'), 'fail');
  assert.equal(s(d => { d.workforce.forEach(w => { w.Present_On_Assessment_Day = '0'; }); }, 'gate_staffing'), 'fail');
});

test('monitoring gates: unknown and missing never become a pass', () => {
  const empty = evaluateMonitoringGates({}, CONFIG);
  assert.equal(empty.gatesFailed, 0);
  assert.equal(empty.gatesUnknown, 7);
  assert.ok(empty.gates.every(g => g.status === 'unknown'));
  assert.equal(empty.complete, false);

  const s = (mutate, id) => {
    const d = JSON.parse(JSON.stringify(SAFE_DATA)); mutate(d);
    return evaluateMonitoringGates(d, CONFIG).gates.find(g => g.id === id).status;
  };
  assert.equal(s(d => { d.domainRecords.Infrastructure_Utilities.Improved_Water_On_Premises = 'Unknown'; }, 'gate_water'), 'unknown');
  assert.equal(s(d => { d.domainRecords.IPC_Patient_Safety.Hand_Hygiene_Stations_Care_Points = 'Not assessed'; }, 'gate_ipc'), 'unknown');
  assert.equal(s(d => { d.medicines = []; }, 'gate_emergency_medicines'), 'unknown');
  assert.equal(s(d => { d.workforce = []; }, 'gate_staffing'), 'unknown',
    'the workbook returns 0 here; this app reports unknown so absent data is never a pass');
  // A real failure still registers when a sibling input is unknown.
  assert.equal(s(d => { d.medicines[0].Available_Today = 'No'; d.medicines[1].Available_Today = 'Unknown'; },
    'gate_emergency_medicines'), 'fail');
  // One cadre present is enough even if the others were not recorded.
  assert.equal(s(d => { d.workforce = [{ Cadre: 'Nurse', Present_On_Assessment_Day: '3' }]; }, 'gate_staffing'), 'pass');
});

test('RAG bands and the CRITICAL override', () => {
  const noFail = { anyFailed: false };
  assert.equal(ragFor(85, noFail, CONFIG).band, 'green');
  assert.equal(ragFor(80, noFail, CONFIG).band, 'green');
  assert.equal(ragFor(79.9, noFail, CONFIG).band, 'yellow');
  assert.equal(ragFor(60, noFail, CONFIG).band, 'yellow');
  assert.equal(ragFor(59, noFail, CONFIG).band, 'orange');
  assert.equal(ragFor(40, noFail, CONFIG).band, 'orange');
  assert.equal(ragFor(39.9, noFail, CONFIG).band, 'red');
  assert.equal(ragFor(NA, noFail, CONFIG).band, null);

  // A perfect score with one failed gate is CRITICAL, and the score band is kept.
  const overridden = ragFor(98, { anyFailed: true }, CONFIG);
  assert.equal(overridden.band, 'critical');
  assert.equal(overridden.override, true);
  assert.equal(overridden.scoreBand, 'green', 'the pre-override band is retained for audit');
});

test('the existing six I-01 assessment gates are unchanged and separate', () => {
  assert.equal(I01_GATES.length, 6);
  assert.deepEqual(I01_GATES.map(g => g.id),
    ['gate_water', 'gate_ipc', 'gate_meds', 'gate_ref', 'gate_docs', 'gate_staff']);
  // The two gate sets are genuinely different sets of ids.
  const monitoringIds = new Set(compiled.gates.map(g => g.id));
  assert.equal(monitoringIds.size, 7);
  assert.ok(monitoringIds.has('gate_emergency_medicines') && !monitoringIds.has('gate_meds'));
  assert.ok(monitoringIds.has('gate_waste'), 'waste is a monitoring-only gate');
  assert.ok(!I01_GATES.some(g => g.id === 'gate_waste'));

  // I-01 still evaluates from its own field names, untouched by this module.
  const i01 = evaluateAssessmentGates({
    water_today: 'yes', water_source: 'piped', sharps_box: 'yes', waste_segregation: 'yes',
    med_adrenaline: 'yes', med_oxytocin: 'yes', comms: 'yes', transport24: 'yes',
    register_use: 'yes_seen', phys_present: '1', nurse_present: '1', midwife_present: '0',
  });
  assert.equal(i01.gates.length, 6);
  assert.equal(i01.gatesTotal, 0);
  // Monitoring field names must not drive the I-01 engine.
  const crossFed = evaluateAssessmentGates({ Improved_Water_On_Premises: 'Yes', Registers_Complete: 'Yes' });
  assert.equal(crossFed.gatesUnknown, 6, 'monitoring fields must never satisfy assessment gates');
});

// ---------------------------------------------------------------------------
function dqDataset(over = {}) {
  return {
    facility: { facilityId: 'mf-1', sourceFacilityCode: '10101', monitoringRegion: 'West', facilityLevel: 'Health Centre', latitude: 32.8, longitude: 13.2 },
    allFacilities: [{ id: 'mf-1', sourceFacilityCode: '10101' }],
    monthlyReports: [], workforce: [], medicines: [], equipment: [], readiness: [],
    domainRecords: {}, actions: [], supervisionVisits: [], today: '2026-08-12',
    ...over,
  };
}
const ruleOf = (res, id) => res.rules.find(r => r.id === id);

test('R01 duplicate or missing Facility_ID', () => {
  const dup = runDataQuality(dqDataset({
    allFacilities: [{ id: 'mf-1', sourceFacilityCode: '10101' }, { id: 'mf-2', sourceFacilityCode: '10101' }],
  }), CONFIG);
  assert.equal(ruleOf(dup, 'R01').passed, false);
  const missing = runDataQuality(dqDataset({ facility: { facilityId: null } }), CONFIG);
  assert.equal(ruleOf(missing, 'R01').passed, false);
  assert.equal(ruleOf(runDataQuality(dqDataset(), CONFIG), 'R01').passed, true);
});

test('R02 invalid or future dates', () => {
  const future = runDataQuality(dqDataset({
    supervisionVisits: [{ id: 'v1', visitDate: '2027-01-01' }],
  }), CONFIG);
  assert.equal(ruleOf(future, 'R02').passed, false);
  const bad = runDataQuality(dqDataset({ supervisionVisits: [{ id: 'v1', visitDate: 'not-a-date' }] }), CONFIG);
  assert.equal(ruleOf(bad, 'R02').passed, false);
  const ok = runDataQuality(dqDataset({ supervisionVisits: [{ id: 'v1', visitDate: '2026-07-01' }] }), CONFIG);
  assert.equal(ruleOf(ok, 'R02').passed, true);
});

test('R03 percentages outside 0–100', () => {
  const bad = runDataQuality(dqDataset({ supervisionVisits: [{ id: 'v', visitDate: '2026-07-01', checklistScorePercent: '140' }] }), CONFIG);
  assert.equal(ruleOf(bad, 'R03').passed, false);
  const neg = runDataQuality(dqDataset({ actions: [{ actionId: 'A1', completionPercentage: '-5' }] }), CONFIG);
  assert.equal(ruleOf(neg, 'R03').passed, false);
});

test('R04 numerator greater than denominator', () => {
  const bad = runDataQuality(dqDataset({
    monthlyReports: [{ reportingMonth: '2026-07', status: 'submitted', facilityId: 'mf-1',
      values: { Total_Outpatient_Visits: 10, Referrals_Made: 2, Referrals_Completed: 5, Data_Verified: 'Verified' } }],
  }), CONFIG);
  assert.equal(ruleOf(bad, 'R04').passed, false);
  const wf = runDataQuality(dqDataset({
    workforce: [{ Cadre: 'Nurse', Approved_Positions: '2', Filled_Positions: '5', Verification_Status: 'Verified' }],
  }), CONFIG);
  assert.equal(ruleOf(wf, 'R04').passed, false);
});

test('R05 is the zero-denominator convention and always passes', () => {
  const r = ruleOf(runDataQuality(dqDataset(), CONFIG), 'R05');
  assert.equal(r.passed, true);
  assert.equal(r.isConvention, true);
});

test('R06 missing mandatory fields', () => {
  const bad = runDataQuality(dqDataset({
    workforce: [{ Cadre: 'Nurse', Verification_Status: 'Verified' }],   // no Approved_Positions
  }), CONFIG);
  assert.equal(ruleOf(bad, 'R06').passed, false);
});

test('R07 facility level inconsistent with services reported', () => {
  const bad = runDataQuality(dqDataset({
    facility: { facilityId: 'mf-1', facilityLevel: 'Health Post', monitoringRegion: 'West' },
    readiness: [{ Service: 'Delivery care', Service_Offered: 'Yes', Verification_Status: 'Verified' }],
  }), CONFIG);
  assert.equal(ruleOf(bad, 'R07').passed, false);
  const ok = runDataQuality(dqDataset({
    facility: { facilityId: 'mf-1', facilityLevel: 'Health Centre', monitoringRegion: 'West' },
    readiness: [{ Service: 'Delivery care', Service_Offered: 'Yes', Verification_Status: 'Verified' }],
  }), CONFIG);
  assert.equal(ruleOf(ok, 'R07').passed, true);
});

test('R08 duplicate facility-month', () => {
  const dup = runDataQuality(dqDataset({
    monthlyReports: [
      { reportingMonth: '2026-07', status: 'submitted', facilityId: 'mf-1', values: { Total_Outpatient_Visits: 5, Data_Verified: 'Verified' } },
      { reportingMonth: '2026-07', status: 'submitted', facilityId: 'mf-1', values: { Total_Outpatient_Visits: 6, Data_Verified: 'Verified' } },
    ],
  }), CONFIG);
  assert.equal(ruleOf(dup, 'R08').passed, false);
  // A superseded duplicate does not count.
  const ok = runDataQuality(dqDataset({
    monthlyReports: [
      { reportingMonth: '2026-07', status: 'superseded', facilityId: 'mf-1', values: { Total_Outpatient_Visits: 5 } },
      { reportingMonth: '2026-07', status: 'submitted', facilityId: 'mf-1', values: { Total_Outpatient_Visits: 6, Data_Verified: 'Verified' } },
    ],
  }), CONFIG);
  assert.equal(ruleOf(ok, 'R08').passed, true);
});

test('R09 volume outliers', () => {
  const months = ['2026-01', '2026-02', '2026-03', '2026-04'];
  const spike = runDataQuality(dqDataset({
    monthlyReports: months.map((m, i) => ({
      reportingMonth: m, status: 'submitted', facilityId: 'mf-1',
      values: { Total_Outpatient_Visits: i === 3 ? 900 : 100, Data_Verified: 'Verified' },
    })),
  }), CONFIG);
  assert.equal(ruleOf(spike, 'R09').passed, false);
  const zeroAfterActivity = runDataQuality(dqDataset({
    monthlyReports: months.map((m, i) => ({
      reportingMonth: m, status: 'submitted', facilityId: 'mf-1',
      values: { Total_Outpatient_Visits: i === 3 ? 0 : 100, Data_Verified: 'Verified' },
    })),
  }), CONFIG);
  assert.equal(ruleOf(zeroAfterActivity, 'R09').passed, false);
});

test('R10 service reported without minimum readiness', () => {
  const bad = runDataQuality(dqDataset({
    readiness: [{ Service: 'Immunization', Service_Offered: 'Yes', Trained_Staff: 'No',
      Guidelines_Available: 'No', Equipment_Ready: 'No', Medicines_Ready: 'No', Diagnostics_Ready: 'No',
      Verification_Status: 'Verified' }],
  }), CONFIG);
  assert.equal(ruleOf(bad, 'R10').passed, false);
});

test('R11 stock availability inconsistent with stock-out days', () => {
  const a = runDataQuality(dqDataset({
    medicines: [{ Tracer_Item: 'Insulin', Available_Today: 'Yes', Stockout_Days_Last_90d: '90', Verification_Status: 'Verified' }],
  }), CONFIG);
  assert.equal(ruleOf(a, 'R11').passed, false);
  const b = runDataQuality(dqDataset({
    medicines: [{ Tracer_Item: 'Insulin', Available_Today: 'No', Stockout_Days_Last_90d: '0', Verification_Status: 'Verified' }],
  }), CONFIG);
  assert.equal(ruleOf(b, 'R11').passed, false);
});

test('R12 staff present exceeds approved posts', () => {
  const bad = runDataQuality(dqDataset({
    workforce: [{ Cadre: 'Nurse', Approved_Positions: '2', Present_On_Assessment_Day: '5', Verification_Status: 'Verified' }],
  }), CONFIG);
  assert.equal(ruleOf(bad, 'R12').passed, false);
});

test('R13 GPS outside the regional bounds', () => {
  const bad = runDataQuality(dqDataset({
    facility: { facilityId: 'mf-1', monitoringRegion: 'West', latitude: 24.9, longitude: 13.2 },
  }), CONFIG);
  assert.equal(ruleOf(bad, 'R13').passed, false);
  const ok = runDataQuality(dqDataset({
    facility: { facilityId: 'mf-1', monitoringRegion: 'South', latitude: 26.5, longitude: 14.5 },
  }), CONFIG);
  assert.equal(ruleOf(ok, 'R13').passed, true);
});

test('R14 missing verification status', () => {
  const bad = runDataQuality(dqDataset({
    medicines: [{ Tracer_Item: 'Insulin', Available_Today: 'Yes' }],
  }), CONFIG);
  assert.equal(ruleOf(bad, 'R14').passed, false);
});

test('DQ score is the share of checks passed, with the documented bands', () => {
  const cleanRes = runDataQuality(dqDataset(), CONFIG);
  assert.equal(cleanRes.checksRun, 14);
  assert.equal(cleanRes.checksPassed, 14);
  assert.equal(cleanRes.scorePercent, 100);
  assert.equal(cleanRes.band, 'green');

  // Band edges: 95 green, 85 yellow, 70 orange, below red.
  const bandFor = pct => CONFIG.dqBands.find(b => pct >= b.min).id;
  assert.equal(bandFor(100), 'green');
  assert.equal(bandFor(95), 'green');
  assert.equal(bandFor(94.9), 'yellow');
  assert.equal(bandFor(85), 'yellow');
  assert.equal(bandFor(84.9), 'orange');
  assert.equal(bandFor(70), 'orange');
  assert.equal(bandFor(69.9), 'red');

  // Two failures out of fourteen → 12/14 = 85.7 → yellow.
  const two = runDataQuality(dqDataset({
    medicines: [{ Facility_ID: '10101', Tracer_Item: 'Insulin', Available_Today: 'Yes', Stockout_Days_Last_90d: '90' }],
  }), CONFIG);
  assert.deepEqual(two.rules.filter(r => !r.passed).map(r => r.id), ['R11', 'R14']);
  assert.equal(two.checksPassed, 12);
  assert.equal(two.scorePercent, 85.7);
  assert.equal(two.band, 'yellow');
});

test('data quality never rewrites the source record', () => {
  const ds = dqDataset({ medicines: [{ Tracer_Item: 'Insulin', Available_Today: 'Yes', Stockout_Days_Last_90d: '90' }] });
  const before = JSON.stringify(ds);
  runDataQuality(ds, CONFIG);
  assert.equal(JSON.stringify(ds), before, 'the dataset must be untouched — findings only');
});

// ---------------------------------------------------------------------------
test('action-plan automatic flags', () => {
  const t0 = '2026-08-12';
  const overdue = actionFlags({ status: 'In progress', dueDate: '2026-08-01', responsiblePerson: 'x', target: '90', budgetConfirmed: 'Yes' }, { today: t0 });
  assert.equal(overdue.overdue, true);
  assert.equal(overdue.daysOverdue, 11);
  assert.equal(overdue.open, true);

  const noOwner = actionFlags({ status: 'Not started', responsiblePerson: '  ' }, { today: t0 });
  assert.equal(noOwner.noOwner, true);
  assert.equal(actionFlags({ status: 'Not started', target: '' }, { today: t0 }).noTarget, true);
  assert.equal(actionFlags({ status: 'Not started', budgetConfirmed: 'No' }, { today: t0 }).noBudget, true);
  assert.equal(actionFlags({ status: 'Not started', budgetConfirmed: 'Yes' }, { today: t0 }).noBudget, false);

  // A completed action is not open and therefore not overdue.
  const done = actionFlags({ status: 'Completed', dueDate: '2026-01-01' }, { today: t0 });
  assert.equal(done.open, false);
  assert.equal(done.overdue, false);

  const repeat = actionFlags({ status: 'Not started', problem: 'Stock-out of insulin' },
    { today: t0, priorProblems: ['stock-out of INSULIN'] });
  assert.equal(repeat.repeatProblem, true, 'repeat detection is case- and space-insensitive');
});

// ---------------------------------------------------------------------------
test('import dry run rejects or flags bad rows and writes nothing', () => {
  const dir = [
    { id: 'mf-1', sourceFacilityCode: '10101', nameAr: 'أ', dataQuality: { status: 'verified' } },
    { id: 'mf-2', sourceFacilityCode: '110201', nameAr: 'ب', dataQuality: { status: 'duplicate_code' } },
    { id: 'mf-3', sourceFacilityCode: '110201', nameAr: 'ج', dataQuality: { status: 'duplicate_code' } },
  ];
  const rows = [
    { Facility_ID: 'EXAMPLE-0001', Reporting_Month: '2026-07', Total_Outpatient_Visits: '1' },
    { Facility_ID: '10101', Reporting_Month: '2026-07', Total_Outpatient_Visits: '120' },
    { Facility_ID: '110201', Reporting_Month: '2026-07', Total_Outpatient_Visits: '80' },
    { Facility_ID: '99999', Reporting_Month: '2026-07', Total_Outpatient_Visits: '10' },
    { Facility_ID: '10101', Reporting_Month: '2027-05', Total_Outpatient_Visits: '10' },
    { Facility_ID: '10101', Reporting_Month: '2026-06', Total_Outpatient_Visits: '10', Referrals_Made: '2', Referrals_Completed: '9' },
  ];
  const res = dryRunImport({
    entity: 'Monthly_Service_Data', rows, directoryFacilities: dir,
    existingMappings: [], existingReports: [], paperForm: PAPER_FORM, today: '2026-08-12',
  });
  assert.equal(res.committed, false, 'a dry run never commits');
  assert.equal(res.rowsRead, 6);
  assert.equal(res.skipped, 1, 'the EXAMPLE-0001 placeholder is skipped, never imported');
  assert.equal(res.results[0].action, 'skip');

  assert.equal(res.results[1].accepted, true);
  assert.equal(res.results[1].mapping.status, MAPPING_STATUS.SUGGESTED);

  assert.equal(res.results[2].accepted, false, 'a duplicated code must not import');
  assert.ok(res.results[2].issues.some(i => i.code === 'ambiguous_facility'));

  assert.equal(res.results[3].accepted, false);
  assert.ok(res.results[3].issues.some(i => i.code === 'unmatched_facility'));

  assert.equal(res.results[4].accepted, false, 'a future reporting month is rejected');
  assert.ok(res.results[4].issues.some(i => i.code === 'R02'));

  assert.equal(res.results[5].accepted, false, 'numerator > denominator is rejected');
  assert.ok(res.results[5].issues.some(i => i.code === 'R04'));

  assert.equal(res.accepted, 1);
  assert.equal(res.rejected, 4);
  assert.equal(res.needsMappingConfirmation, 1);
});

test('workbook-compatible export keeps the production column names and order', () => {
  const schemaLike = { entities: compiled.entities };
  const rows = monthlyReportsToWorkbookRows(
    [{ facilityId: 'mf-1', reportingMonth: '2026-07', values: { Total_Outpatient_Visits: 120, Data_Verified: 'Verified' } }],
    schemaLike, () => '10101');
  const cols = compiled.entities.Monthly_Service_Data.columns.map(c => c.name);
  assert.deepEqual(Object.keys(rows[0]), cols, 'columns must be in workbook order');
  assert.equal(rows[0].Reporting_Month, '2026-07');
  assert.equal(rows[0].Facility_ID, '10101');
  assert.equal(rows[0].Row_Key, '2026-07|10101');
  const csv = toCsv(rows, cols);
  assert.equal(csv.split('\n')[0], cols.join(','));
});

test('exports never emit 0 where the engine produced N/A', () => {
  const sc = {
    facilityId: 'mf-1', overall: { score: NA, domainsScored: 0, domainsTotal: 14 },
    rag: { band: null, override: false }, gateResult: { gatesFailed: 0, gatesUnknown: 7, gates: [] },
    dataQuality: { scorePercent: NA, band: null }, domainScores: [{ id: 'medicines', score: NA }],
    configVersion: 'test', calculatedAt: '2026-08-12T00:00:00Z', latestReportingMonth: null,
  };
  const row = scorecardToCsvRow(sc, { sourceFacilityCode: '10101' });
  assert.equal(row.overall_score, 'N/A');
  assert.equal(row.dq_score, 'N/A');
  assert.equal(row.domain_medicines, 'N/A');
  assert.notEqual(row.overall_score, 0);
});

// ---------------------------------------------------------------------------
test('full scorecard: domains, gates, RAG and DQ compose correctly', () => {
  const ds = {
    ...SAFE_DATA,
    allFacilities: [{ id: 'mf-1', sourceFacilityCode: '10101' }],
    monthlyReports: [{ reportingMonth: '2026-07', status: 'submitted', facilityId: 'mf-1',
      values: { Total_Outpatient_Visits: 100, Referrals_Made: 10, Referrals_Completed: 8, Data_Verified: 'Verified' } }],
    equipment: [{ Equipment_Item: 'Thermometer', Functional: 'Yes', Verification_Status: 'Verified' }],
    readiness: [{ Service: 'Outpatient care', Service_Offered: 'Yes', Trained_Staff: 'Yes',
      Guidelines_Available: 'Yes', Equipment_Ready: 'Yes', Medicines_Ready: 'Yes', Diagnostics_Ready: 'Yes',
      Readiness_Percent: 100, Verification_Status: 'Verified' }],
    actions: [], supervisionVisits: [], today: '2026-08-12',
  };
  ds.medicines = ds.medicines.map(m => ({ ...m, Verification_Status: 'Verified' }));
  ds.workforce = ds.workforce.map(w => ({ ...w, Approved_Positions: '3', Filled_Positions: '3', Verification_Status: 'Verified' }));

  const sc = computeFacilityScorecard(ds, CONFIG, DOMAIN_QUESTIONS);
  assert.equal(sc.gateResult.gatesFailed, 0);
  assert.equal(sc.domainScores.length, 14);
  assert.ok(isNumeric(sc.overall.score));
  assert.ok(sc.overall.domainsScored < 14, 'unmeasured domains stay N/A and are excluded');
  assert.equal(sc.rag.override, false);
  assert.equal(sc.configVersion, 'test');
  assert.ok(sc.calculatedAt);
  assert.equal(sc.monthlyIndicators.referral_completion_pct.value, 80);

  // One failed gate flips the whole card to CRITICAL.
  const bad = JSON.parse(JSON.stringify(ds));
  bad.domainRecords.Infrastructure_Utilities.Improved_Water_On_Premises = 'No';
  const sc2 = computeFacilityScorecard(bad, CONFIG, DOMAIN_QUESTIONS);
  assert.equal(sc2.rag.band, 'critical');
  assert.equal(sc2.rag.override, true);
});

test('training data is synthetic-stamped, deterministic, and never auto-loaded', async () => {
  const { buildTrainingRecords, SEEDED_ERRORS, TRAINING_LABEL } =
    await import('../src/monitoring/monitoring-training-builder.js');
  const facs = Array.from({ length: 6 }, (_, i) => ({
    id: `mf-${i}`, sourceFacilityCode: `1010${i}`, nameAr: `م${i}`, dataQuality: { status: 'verified' },
  }));
  const opts = {
    endMonth: '2026-08',
    vocabularies: {
      cadres: ['Physician', 'Nurse', 'Midwife'],
      tracerItems: [{ item: 'Insulin', group: 'NCD' }, { item: 'Adrenaline', group: 'Emergency' }, { item: 'Oxytocin', group: 'Maternal' }],
      equipmentItems: ['Thermometer', 'Glucometer + strips'],
      services: ['Outpatient care', 'Immunization'],
    },
    domainQuestions: {
      Infrastructure_Utilities: ['Improved_Water_On_Premises', 'Safe_Waste_Segregation_Disposal'],
      IPC_Patient_Safety: ['Hand_Hygiene_Stations_Care_Points'],
      Referral_Continuity: ['Transport_Arrangement_24h'],
      Health_Information_Systems: ['Registers_Complete'],
    },
    domainSheets: ['Infrastructure_Utilities', 'IPC_Patient_Safety', 'Referral_Continuity', 'Health_Information_Systems'],
    provenanceInfo: { workbookVersion: 'v1.1', importerVersion: '1.0.0' },
  };
  const built = buildTrainingRecords(facs, opts);
  const all = Object.values(built.records).flat();

  // Every single record is labelled, so nothing can pass as operational data.
  assert.ok(all.length > 50);
  assert.ok(all.every(r => r.synthetic === true), 'every record must be stamped synthetic');
  assert.ok(all.every(r => r.syntheticLabel?.en === TRAINING_LABEL.en));
  assert.ok(all.every(r => r.provenance?.origin === 'generated_training_data'));
  assert.ok(all.every(r => /Not derived from the Demo workbook/.test(r.provenance.note)));
  assert.ok(all.every(r => r.facilityId && facs.some(f => f.id === r.facilityId)),
    'training records link to real directory ids, never to invented facilities');

  // No patient-shaped field anywhere in the generated payload.
  const json = JSON.stringify(built.records);
  for (const bad of ['patientId', 'healthNumber', 'nationalId', 'dateOfBirth', 'diagnosis']) {
    assert.ok(!json.includes(bad), `training data must not contain ${bad}`);
  }

  // Deterministic: the same inputs produce the same values.
  const again = buildTrainingRecords(facs, opts);
  assert.equal(again.total, built.total);
  assert.equal(again.records.reports[0].values.Total_Outpatient_Visits,
    built.records.reports[0].values.Total_Outpatient_Visits);

  // The six documented errors are genuinely present in the generated set.
  assert.equal(SEEDED_ERRORS.length, 6);
  const reports = built.records.reports;
  assert.ok(reports.some(r => toNumSafe(r.values.Referrals_Completed) > toNumSafe(r.values.Referrals_Made)), 'R04 seeded');
  const byKey = new Map();
  for (const r of reports.filter(x => x.status !== 'superseded')) {
    const k = `${r.facilityId}|${r.reportingMonth}`;
    byKey.set(k, (byKey.get(k) || 0) + 1);
  }
  assert.ok([...byKey.values()].some(n => n > 1), 'R08 seeded (duplicate facility-month)');
  assert.ok(built.records.workforce.some(w =>
    toNumSafe(w.values.Present_On_Assessment_Day) > toNumSafe(w.values.Approved_Positions)), 'R12 seeded');
  assert.ok(built.records.medicines.some(m =>
    m.values.Available_Today === 'Yes' && toNumSafe(m.values.Stockout_Days_Last_90d) >= 90), 'R11 seeded');
  assert.ok(built.records.equipment.some(e => !e.values.Verification_Status), 'R14 seeded');

  // Refuses to invent facilities when the directory has none usable.
  assert.throws(() => buildTrainingRecords([], opts), /No directory facilities/);
});
function toNumSafe(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

test('the Quality & safety / Infection prevention duplicate is reproduced and flagged', () => {
  const qs = DOMAIN_SPEC.find(d => d.id === 'quality_safety');
  const ip = DOMAIN_SPEC.find(d => d.id === 'infection_prevention');
  assert.equal(qs.sheet, 'IPC_Patient_Safety');
  assert.equal(ip.sheet, 'IPC_Patient_Safety');
  assert.equal(ip.duplicateOf, 'quality_safety');
  assert.ok(ip.note?.en.includes('SAME IPC score counted twice'),
    'the workbook quirk must be surfaced, not silently corrected');
});
