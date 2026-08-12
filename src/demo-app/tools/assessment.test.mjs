// Unit tests for the PHC assessment module: XLSForm compilation, relevance and
// required logic, all six critical gates, the RAG gate override, the
// unknown-never-passes rule, exit-interview anonymity and facility linkage.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { compileXlsForm, compileBudget, IMPORTER_VERSION } from './import-assessment.mjs';
import {
  evaluateExpression, buildGroupStack, isRelevant, validateQuestion, validateForm,
  completeness, evaluateGates, scoreAssessment, ragFromScore, GATE_DEFINITIONS,
  computeCalculations,
} from '../src/assessment/xlsform.js';
import { SCORING_CONFIG, coverageSummary } from '../src/assessment/scoring-config.js';
import { stripIdentifiers, EXIT_INTERVIEW_FORBIDDEN_KEYS, toCsv, assessmentsToCsvRows, exitInterviewsToCsvRows }
  from '../src/assessment/assessment-data.js';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, '../../../source-data/phc-assessment');
const i01 = compileXlsForm(readFileSync(join(SRC, 'PHC_I01_Facility_Manager_Core_EN_AR.xlsx')), 'i01');
const i07 = compileXlsForm(readFileSync(join(SRC, 'PHC_I07_Patient_Exit_Interview_EN_AR.xlsx')), 'i07');

// A facility that passes every gate — the baseline the tests mutate.
const SAFE = {
  facility_status: 'functional', consent: 'yes',
  water_today: 'yes', water_source: 'piped',
  sharps_box: 'yes', waste_segregation: 'yes',
  med_adrenaline: 'yes', med_oxytocin: 'yes',
  comms: 'yes', transport24: 'yes',
  register_use: 'yes_seen',
  phys_present: '1', nurse_present: '2', midwife_present: '0',
};

// ---------------------------------------------------------------------------
test('XLSForm compilation: settings, questions, choices and provenance', () => {
  assert.equal(i01.formId, 'phc_i01_manager_core');
  assert.equal(i01.formVersion, '2026080801');
  assert.equal(i01.counts.surveyRows, 116);
  assert.equal(i07.formId, 'phc_i07_exit_interview');

  // select_one <list> is split into type + listName
  const region = i01.questions.find(q => q.name === 'region');
  assert.equal(region.type, 'select_one');
  assert.equal(region.listName, 'region');
  assert.ok(i01.choices.region.length === 3);

  // bilingual labels survive
  const water = i01.questions.find(q => q.name === 'water_source');
  assert.equal(water.labels.en, 'Main water source');
  assert.equal(water.labels.ar, 'مصدر الماء الرئيسي');

  // choice_filter extra columns are retained for cascades
  assert.equal(i01.choices.district.find(c => c.name === 'tripoli').extra.region, 'west');

  // every question carries its source row
  assert.ok(i01.questions.every(q => Number.isInteger(q.sourceRow) && q.sourceRow > 1));

  // the six gate calculations are present and captured verbatim
  for (const def of GATE_DEFINITIONS) {
    const q = i01.questions.find(x => x.name === def.id);
    assert.ok(q, `${def.id} missing from compiled form`);
    assert.equal(q.type, 'calculate');
    assert.equal(q.calculation.replace(/\s+/g, ''), def.xlsform.replace(/\s+/g, ''),
      `${def.id} calculation drifted from the source XLSForm`);
  }
});

test('XLSForm compilation surfaces the source hint/constraint contradiction', () => {
  const w = i01.warnings.filter(x => x.kind === 'hint_violates_constraint');
  assert.equal(w.length, 10, 'all ten stock-out fields say "enter 98" against a 0–90 constraint');
  assert.ok(w.every(x => /enter 98/.test(x.detail)));
});

test('budget model compiles with three options and indicative labelling', () => {
  const b = compileBudget(readFileSync(join(SRC, 'PHC_Assessment_Budget_Model.xlsx')));
  assert.deepEqual(b.options, ['Hybrid', 'Census', 'Sample-only']);
  assert.equal(b.currency, 'USD');
  assert.equal(b.indicative, true);
  const total = b.modelLines.find(l => l.label === 'TOTAL');
  assert.equal(total.hybrid, 1482482);
  assert.equal(total.census, 1975595);
  assert.equal(total.sampleOnly, 1118674);
  assert.ok(b.sensitivity.rows.length >= 5);
  assert.ok(b.funding.length >= 5);
});

// ---------------------------------------------------------------------------
test('expression evaluation covers the constructs both forms use', () => {
  assert.equal(evaluateExpression("${a}='x'", { a: 'x' }), true);
  assert.equal(evaluateExpression("${a}='x'", { a: 'y' }), false);
  assert.equal(evaluateExpression("${a}='x'", {}), false, 'blank never equals a value');
  assert.equal(evaluateExpression("${a}='x' or ${b}='y'", { b: 'y' }), true);
  assert.equal(evaluateExpression("(${a}='x' or ${b}='y') and ${c}='z'", { a: 'x', c: 'z' }), true);
  assert.equal(evaluateExpression("(${a}='x' or ${b}='y') and ${c}='z'", { a: 'x', c: 'q' }), false);
  assert.equal(evaluateExpression("selected(${services},'imm')", { services: ['opd', 'imm'] }), true);
  assert.equal(evaluateExpression("selected(${services},'imm')", { services: 'opd anc' }), false);
  assert.equal(evaluateExpression('${gates_total} > 0', { gates_total: 2 }), true);
  assert.equal(evaluateExpression('${a}+${b}+${c}', { a: '1', b: '2', c: '3' }), 6);
  // `.` is the field's own value, used by constraints
  assert.equal(evaluateExpression('. >= 0 and . <= 240', {}, 12), true);
  assert.equal(evaluateExpression('. >= 0 and . <= 240', {}, 999), false);
  assert.equal(evaluateExpression('. >= 0 and . <= ${phys_approved}', { phys_approved: '5' }, 3), true);
  assert.equal(evaluateExpression('. >= 0 and . <= ${phys_approved}', { phys_approved: '5' }, 9), false);
});

test('relevance: group ancestry gates its children, and irrelevant fields are not validated', () => {
  const gs = buildGroupStack(i01.questions);
  const q = name => i01.questions.find(x => x.name === name);

  // Section D is relevant only when functional/partial AND consented.
  assert.equal(isRelevant(q('open_days'), { facility_status: 'functional', consent: 'yes' }, gs), true);
  assert.equal(isRelevant(q('open_days'), { facility_status: 'functional', consent: 'no' }, gs), false);
  assert.equal(isRelevant(q('open_days'), { facility_status: 'closed' }, gs), false);

  // Closed-facility section is the mirror image.
  assert.equal(isRelevant(q('closed_reason'), { facility_status: 'closed' }, gs), true);
  assert.equal(isRelevant(q('closed_reason'), { facility_status: 'functional' }, gs), false);

  // Cold chain only when immunisation is offered; temp log only when it works.
  const base = { facility_status: 'functional', consent: 'yes' };
  assert.equal(isRelevant(q('cold_chain'), { ...base, services: ['opd'] }, gs), false);
  assert.equal(isRelevant(q('cold_chain'), { ...base, services: ['opd', 'imm'] }, gs), true);
  assert.equal(isRelevant(q('temp_log'), { ...base, services: ['imm'], cold_chain: 'notavail' }, gs), false);
  assert.equal(isRelevant(q('temp_log'), { ...base, services: ['imm'], cold_chain: 'func' }, gs), true);

  // A required-but-irrelevant question raises no error.
  assert.equal(validateQuestion(q('open_days'), { facility_status: 'closed' }, gs).length, 0);
  // The same question, relevant and blank, does.
  const errs = validateQuestion(q('open_days'), base, gs);
  assert.equal(errs.length, 1);
  assert.equal(errs[0].kind, 'required');
});

test('constraints are enforced on relevant answers only, with bilingual messages', () => {
  const gs = buildGroupStack(i01.questions);
  const q = i01.questions.find(x => x.name === 'open_days');
  const base = { facility_status: 'functional', consent: 'yes' };
  assert.equal(validateQuestion(q, { ...base, open_days: '7' }, gs).length, 0);
  const bad = validateQuestion(q, { ...base, open_days: '9' }, gs, 'en');
  assert.equal(bad[0].kind, 'constraint');
  assert.equal(bad[0].message, '0–7 days');
  const badAr = validateQuestion(q, { ...base, open_days: '9' }, gs, 'ar');
  assert.equal(badAr[0].message, 'من ٠ إلى ٧ أيام');

  // Cross-field constraint: present cannot exceed filled.
  const pres = i01.questions.find(x => x.name === 'phys_present');
  assert.equal(validateQuestion(pres, { ...base, phys_filled: '3', phys_present: '2' }, gs).length, 0);
  assert.equal(validateQuestion(pres, { ...base, phys_filled: '3', phys_present: '4' }, gs).length, 1);
});

test('calculate rows are evaluated in order and feed downstream relevance', () => {
  // The XLSForm computes six gate_* calculates then sums them into gates_total,
  // and the critical-alert note is relevant only when gates_total > 0.
  const safe = computeCalculations(i01, SAFE);
  assert.equal(safe.gate_water, 0);
  assert.equal(safe.gate_meds, 0);
  assert.equal(safe.gates_total, 0, 'a safe facility totals zero failed gates');

  const oneDown = computeCalculations(i01, { ...SAFE, med_adrenaline: 'no' });
  assert.equal(oneDown.gate_meds, 1);
  assert.equal(oneDown.gates_total, 1, 'gates_total must see the earlier calculates');

  const twoDown = computeCalculations(i01, { ...SAFE, med_adrenaline: 'no', comms: 'no' });
  assert.equal(twoDown.gates_total, 2);

  // Regression: the alert note stayed hidden when calculates were not evaluated.
  const gs = buildGroupStack(i01.questions);
  const note = i01.questions.find(q => q.name === 'critical_note');
  assert.equal(isRelevant(note, safe, gs), false, 'no alert when nothing failed');
  assert.equal(isRelevant(note, oneDown, gs), true, 'alert shows once a gate fails');

  // A user-entered value must never be overwritten by a calculation.
  const pinned = computeCalculations(i01, { ...SAFE, gates_total: 99 });
  assert.equal(pinned.gates_total, 99);
});

test('completeness counts only relevant answerable questions', () => {
  const closed = { facility_status: 'closed', closed_reason: 'staff' };
  const c1 = completeness(i01, closed);
  const c2 = completeness(i01, { ...SAFE });
  assert.ok(c1.total < c2.total, 'a closed facility has far fewer relevant questions');
  assert.ok(c1.answered >= 1);
  assert.ok(c2.percent > 0 && c2.percent <= 100);
});

// ---------------------------------------------------------------------------
test('all six critical gates pass on a safe facility', () => {
  const r = evaluateGates(SAFE);
  assert.equal(r.gates.length, 6);
  assert.equal(r.gatesTotal, 0);
  assert.equal(r.gatesUnknown, 0);
  assert.equal(r.anyFailed, false);
  assert.equal(r.complete, true);
  assert.ok(r.gates.every(g => g.status === 'pass'));
});

test('gate_water fails on no water today, or an unprotected or absent source', () => {
  const g = res => evaluateGates({ ...SAFE, ...res }).gates.find(x => x.id === 'gate_water').status;
  assert.equal(g({ water_today: 'no' }), 'fail');
  assert.equal(g({ water_source: 'none' }), 'fail');
  assert.equal(g({ water_source: 'unprotected' }), 'fail');
  assert.equal(g({ water_source: 'tank' }), 'pass');
  assert.equal(g({ water_source: 'well' }), 'pass');
});

test('gate_ipc, gate_meds, gate_ref and gate_docs fail on their documented inputs', () => {
  const s = (res, id) => evaluateGates({ ...SAFE, ...res }).gates.find(x => x.id === id).status;
  assert.equal(s({ sharps_box: 'no' }, 'gate_ipc'), 'fail');
  assert.equal(s({ waste_segregation: 'no' }, 'gate_ipc'), 'fail');
  assert.equal(s({ med_adrenaline: 'no' }, 'gate_meds'), 'fail');
  assert.equal(s({ med_oxytocin: 'no' }, 'gate_meds'), 'fail');
  assert.equal(s({ comms: 'no' }, 'gate_ref'), 'fail');
  assert.equal(s({ transport24: 'no' }, 'gate_ref'), 'fail');
  assert.equal(s({ register_use: 'no' }, 'gate_docs'), 'fail');
  // yndoc: reported-but-not-seen is still not a "no"
  assert.equal(s({ register_use: 'yes_rep' }, 'gate_docs'), 'pass');
});

test('gate_staff: fails only when every cadre is known and zero', () => {
  const s = res => evaluateGates({ ...SAFE, ...res }).gates.find(x => x.id === 'gate_staff').status;
  assert.equal(s({ phys_present: '0', nurse_present: '0', midwife_present: '0' }), 'fail');
  assert.equal(s({ phys_present: '0', nurse_present: '0', midwife_present: '1' }), 'pass');
  // one cadre present is enough even if a sibling was skipped
  assert.equal(s({ phys_present: '2', nurse_present: undefined, midwife_present: undefined }), 'pass');
  // zero known and the rest missing cannot confirm anyone is there
  assert.equal(s({ phys_present: '0', nurse_present: undefined, midwife_present: undefined }), 'unknown');
});

test('UNKNOWN NEVER BECOMES A PASS — missing, unknown and n/a all yield unknown', () => {
  const empty = evaluateGates({});
  assert.equal(empty.gatesTotal, 0, 'nothing is failed on an empty form…');
  assert.equal(empty.gatesUnknown, 6, '…but nothing is passed either');
  assert.ok(empty.gates.every(g => g.status === 'unknown'));
  assert.equal(empty.complete, false);

  // explicit non-answers
  const s = (res, id) => evaluateGates({ ...SAFE, ...res }).gates.find(x => x.id === id).status;
  assert.equal(s({ sharps_box: 'unknown' }, 'gate_ipc'), 'unknown');
  assert.equal(s({ sharps_box: 'na' }, 'gate_ipc'), 'unknown');
  assert.equal(s({ med_adrenaline: undefined }, 'gate_meds'), 'unknown');
  assert.equal(s({ water_today: undefined }, 'gate_water'), 'unknown');
  assert.equal(s({ water_source: undefined }, 'gate_water'), 'unknown');
  assert.equal(s({ register_use: '' }, 'gate_docs'), 'unknown');

  // a failure still registers even when a sibling input is unknown
  assert.equal(s({ sharps_box: 'no', waste_segregation: 'unknown' }, 'gate_ipc'), 'fail');
});

// ---------------------------------------------------------------------------
test('scoring: domains report coverage honestly and never invent a measure', () => {
  const cov = coverageSummary();
  assert.equal(cov.approved, false, 'the shipped config must not claim Ministry approval');
  assert.equal(cov.notMeasured, 2, 'readiness and IPC are not measurable by this form');
  const byId = Object.fromEntries(cov.domains.map(d => [d.id, d]));
  assert.equal(byId.D9_readiness.coverage, 'insufficient');
  assert.equal(byId.D10_ipc.coverage, 'insufficient');
  assert.equal(byId.D6_medicines.coverage, 'partial');
  assert.deepEqual(byId.D6_medicines.unmapped, ['stockcard_uptodate']);
  assert.deepEqual(byId.D7_equipment.unmapped, ['thermometer', 'stethoscope']);

  // Every mapped field must actually exist in the compiled form.
  const names = new Set(i01.questions.map(q => q.name));
  for (const d of SCORING_CONFIG.domains) {
    for (const it of d.items) {
      if (!it.field) continue;
      assert.ok(names.has(it.field), `${d.id}: mapped field "${it.field}" is not in the I-01 form`);
    }
  }
  // And the R starter's names that do not exist must be left unmapped.
  for (const missing of ['thermometer', 'stethoscope', 'guidelines_available', 'trained_staff_ncd', 'soap_water_now', 'gloves_available', 'stockcard_uptodate']) {
    assert.ok(!names.has(missing), `test premise: ${missing} should be absent from I-01`);
  }
});

test('scoring: not-measured domains are withheld and excluded from the composite', () => {
  const responses = {
    ...SAFE, power_today: 'yes', sanitation: 'yes',
    med_amoxdt: 'yes', med_ors: 'yes', med_metformin: 'yes', med_amlodipine: 'yes', med_salbutamol: 'yes',
    eq_bp: 'func', eq_gluco: 'func', eq_scale_a: 'func', eq_steril: 'func',
  };
  const gates = evaluateGates(responses);
  const s = scoreAssessment(responses, SCORING_CONFIG, gates);
  assert.equal(s.provisional, true);
  assert.equal(s.approved, false);
  const d = Object.fromEntries(s.domains.map(x => [x.id, x]));
  assert.equal(d.D9_readiness.score, null);
  assert.equal(d.D9_readiness.scoreWithheldReason, 'not_measured_by_this_form');
  assert.equal(d.D10_ipc.score, null);
  assert.equal(s.domainsNotMeasured, 2);
  assert.equal(s.domainsScored, 3);
  assert.equal(d.D5_infrastructure.score, 100);
  assert.ok(s.composite > 0 && s.composite <= 100);
  assert.equal(s.compositeMethod, 'geometric_mean_of_available_domains');
});

test('scoring: unknown/na are excluded from the denominator, not counted as failures', () => {
  const all = { ...SAFE, power_today: 'yes', sanitation: 'yes' };
  const withNa = { ...all, comms: 'na' };
  const a = scoreAssessment(all, SCORING_CONFIG, evaluateGates(all));
  const b = scoreAssessment(withNa, SCORING_CONFIG, evaluateGates(withNa));
  const dA = a.domains.find(d => d.id === 'D5_infrastructure');
  const dB = b.domains.find(d => d.id === 'D5_infrastructure');
  assert.equal(dA.score, 100);
  assert.equal(dB.score, 100, 'an n/a answer must not drag the domain score down');
  assert.equal(dB.itemsScored, dA.itemsScored - 1, 'it leaves the denominator instead');
});

test('RAG bands and the gate override', () => {
  assert.equal(ragFromScore(95), 'good');
  assert.equal(ragFromScore(80), 'good');
  assert.equal(ragFromScore(79.9), 'acceptable');
  assert.equal(ragFromScore(60), 'acceptable');
  assert.equal(ragFromScore(59), 'weak');
  assert.equal(ragFromScore(40), 'weak');
  assert.equal(ragFromScore(39.9), 'critical');
  assert.equal(ragFromScore(null), null);

  // A perfect-scoring facility with one failed gate is Critical, not Good.
  const perfect = {
    ...SAFE, power_today: 'yes', sanitation: 'yes',
    med_amoxdt: 'yes', med_ors: 'yes', med_metformin: 'yes', med_amlodipine: 'yes', med_salbutamol: 'yes',
    eq_bp: 'func', eq_gluco: 'func', eq_scale_a: 'func', eq_steril: 'func',
  };
  const good = scoreAssessment(perfect, SCORING_CONFIG, evaluateGates(perfect));
  assert.equal(good.rag, 'good');
  assert.equal(good.gateOverrideApplied, false);

  const oneGateDown = { ...perfect, med_adrenaline: 'no' };
  const gates = evaluateGates(oneGateDown);
  assert.equal(gates.gatesTotal, 1);
  const overridden = scoreAssessment(oneGateDown, SCORING_CONFIG, gates);
  assert.equal(overridden.gateOverrideApplied, true);
  assert.equal(overridden.rag, 'critical');
  assert.notEqual(overridden.ragBeforeGateOverride, 'critical',
    'the pre-override band is retained so the override is auditable');
});

// ---------------------------------------------------------------------------
test('exit interviews are anonymous: no patient id, name, phone or health number', () => {
  const hostile = {
    consent: 'yes', satisfaction: '4', respect: 'mostly',
    patientId: 'p-123', patient_id: 'p-123', name: 'Fatima', fullName: 'Fatima X',
    phone: '0912345678', mobile: '0912345678', healthNumber: 'LY-2026-1', health_number: 'LY-2026-1',
    national_id: '119', email: 'x@y.z', address: 'Tripoli',
  };
  const { clean, removed } = stripIdentifiers(hostile);
  for (const k of ['patientId', 'patient_id', 'name', 'fullName', 'phone', 'mobile', 'healthNumber', 'health_number', 'national_id', 'email', 'address']) {
    assert.ok(!(k in clean), `${k} must not survive the write boundary`);
    assert.ok(removed.includes(k));
  }
  assert.equal(clean.satisfaction, '4', 'legitimate survey answers are kept');
  assert.equal(clean.consent, 'yes');

  // The compiled I-07 form itself must not ask for an identifier.
  for (const q of i07.questions) {
    assert.ok(!EXIT_INTERVIEW_FORBIDDEN_KEYS.test(q.name),
      `I-07 question "${q.name}" looks like a patient identifier`);
  }
  // …and it must not reference the clinical patient record at all.
  assert.ok(!i07.questions.some(q => /patient(id)?$/i.test(q.name)));
});

test('exit interview CSV carries no identifier column and keeps the facility link', () => {
  const rows = exitInterviewsToCsvRows([{
    id: 'e1', facilityId: 'mf-r47', facilityAssessmentId: 'a1',
    formId: 'phc_i07_exit_interview', formVersion: '2026080801',
    consent: 'yes', consentGiven: true, retentionPolicy: 'full_responses',
    createdAt: '2026-08-12T00:00:00.000Z',
    responses: { satisfaction: '5', sex: 'female', age: '34' },
  }]);
  const csv = toCsv(rows);
  const header = csv.split('\n')[0];
  for (const bad of ['patient', 'name', 'phone', 'health_number']) {
    assert.ok(!new RegExp(`(^|,)(q_)?${bad}`, 'i').test(header), `CSV header leaks "${bad}"`);
  }
  assert.ok(header.includes('facility_directory_id'));
  assert.ok(header.includes('q_satisfaction'));
});

test('facility linkage uses the directory id and preserves duplicate/quality flags', () => {
  const rows = assessmentsToCsvRows([{
    id: 'a1', facilityId: 'mf-r215', assessmentDate: '2026-08-12', status: 'completed', inDepthFlag: false,
    formId: 'phc_i01_manager_core', formVersion: '2026080801',
    facilitySnapshot: {
      sourceFacilityCode: '110201', nameAr: 'مركز الرعاية الصحية شحات(1)',
      municipalityId: 'LY010601', healthZoneId: 'zone5', region: 'East',
      dataQuality: { status: 'duplicate_code', issues: ['duplicate_code'] },
    },
    derivedMetrics: {
      completeness: { percent: 90 },
      gates: evaluateGates(SAFE),
      scoring: scoreAssessment(SAFE, SCORING_CONFIG, evaluateGates(SAFE)),
    },
    rag: 'good', responses: { facility_status: 'functional' },
  }]);
  const r = rows[0];
  // identity is the directory id; the duplicated code is a snapshot only
  assert.equal(r.facility_directory_id, 'mf-r215');
  assert.equal(r.source_facility_code, '110201');
  assert.equal(r.facility_data_quality, 'duplicate_code',
    'a duplicate-code facility keeps its flag through the assessment export');
  assert.equal(r.scoring_approved, 0, 'exports state plainly that scoring is unapproved');
  assert.equal(r.gate_water_status, 'pass');
  assert.ok('D9_readiness_coverage' in r && r.D9_readiness_coverage === 'insufficient');
  assert.equal(r.D9_readiness_score, '', 'a not-measured domain exports blank, never 0');
});

test('importer version is stamped and stable', () => {
  assert.match(IMPORTER_VERSION, /^\d+\.\d+\.\d+$/);
});
