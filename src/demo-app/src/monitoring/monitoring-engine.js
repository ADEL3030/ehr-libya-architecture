// Pure calculation engine for the PHC Monitoring Workbook v1.1.
// No Dexie, no React, no JSON imports — every function takes plain data and a
// configuration object, so it is directly unit-testable under `node --test`.
//
// This engine is SEPARATE from the I-01 facility-assessment engine in
// src/assessment/xlsform.js. The two have different gate sets (7 monitoring
// gates vs 6 assessment gates) and are never interchanged.

export const NA = 'N/A';

/** Answer semantics: only Yes and No score. Everything else leaves the denominator. */
export const SCORED_ANSWERS = ['Yes', 'No'];
export const EXCLUDED_ANSWERS = ['Unknown', 'Not applicable', 'Not assessed'];

const isBlank = v => v === null || v === undefined || v === '';
export const toNum = v => {
  if (isBlank(v)) return null;
  const n = Number(String(v).replace(/[,%\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/**
 * The workbook's universal ratio rule: a zero (or missing) denominator yields
 * N/A — never a divide-by-zero, never 0, never an invented percentage.
 */
export function ratio(numerator, denominator, { round = 1, cap = null } = {}) {
  const n = toNum(numerator); const d = toNum(denominator);
  if (n === null || d === null || d === 0) return NA;
  let v = (n / d) * 100;
  if (cap !== null && v > cap) v = cap;
  const f = 10 ** round;
  return Math.round(v * f) / f;
}

export const isNumeric = v => typeof v === 'number' && Number.isFinite(v);

// ---------------------------------------------------------------------------
// Assessment-domain scoring (Yes/No sheets)
// ---------------------------------------------------------------------------

/**
 * Score one assessment-domain record: 100 × Yes / (Yes + No).
 * Unknown / Not applicable / Not assessed are excluded from BOTH numerator and
 * denominator, so an honest non-answer never lowers the score. All-excluded
 * (or empty) returns N/A.
 */
export function scoreDomainRecord(record, questionColumns) {
  let yes = 0, no = 0, excluded = 0, unanswered = 0;
  for (const col of questionColumns) {
    const v = record?.[col];
    if (isBlank(v)) { unanswered++; continue; }
    const s = String(v).trim();
    if (s === 'Yes') yes++;
    else if (s === 'No') no++;
    else if (EXCLUDED_ANSWERS.includes(s)) excluded++;
    else unanswered++;
  }
  const denom = yes + no;
  return {
    itemsYes: yes, itemsNo: no, itemsExcluded: excluded, itemsUnanswered: unanswered,
    scorePercent: denom === 0 ? NA : Math.round((100 * yes / denom) * 10) / 10,
  };
}

/** Workforce composite (Calculations!J): 0.6 × fill rate + 0.4 × attendance. */
export function scoreWorkforce(rows = []) {
  const sum = k => rows.reduce((a, r) => a + (toNum(r?.[k]) ?? 0), 0);
  const approved = sum('Approved_Positions');
  if (rows.length === 0 || approved === 0) return NA;
  const filled = sum('Filled_Positions');
  const expected = sum('Days_Expected_Last_Month');
  const absent = sum('Days_Absent_Last_Month');
  const absenteeism = expected === 0 ? 0 : (100 * absent / expected);
  const v = 0.6 * (100 * filled / approved) + 0.4 * (100 - absenteeism);
  return Math.round(v * 10) / 10;
}

/** Share of rows whose `column` is Yes, over Yes+No (Calculations!K/L/M). */
export function scoreYesNoShare(rows = [], column) {
  let yes = 0, no = 0;
  for (const r of rows) {
    const v = String(r?.[column] ?? '').trim();
    if (v === 'Yes') yes++; else if (v === 'No') no++;
  }
  return (yes + no) === 0 ? NA : Math.round((100 * yes / (yes + no)) * 10) / 10;
}

/** Mean Readiness_Percent across offered services, excluding N/A and blanks. */
export function meanReadiness(rows = []) {
  const vals = rows.map(r => toNum(r?.Readiness_Percent)).filter(v => v !== null);
  if (!vals.length) return NA;
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
}

/** Readiness_Percent for one service row: Yes ÷ (Yes+No) over the 5 components. */
export const READINESS_COMPONENTS = ['Trained_Staff', 'Guidelines_Available', 'Equipment_Ready', 'Medicines_Ready', 'Diagnostics_Ready'];
export function serviceReadinessPercent(row) {
  if (String(row?.Service_Offered ?? '').trim() !== 'Yes') return NA;
  return scoreDomainRecord(row, READINESS_COMPONENTS).scorePercent;
}

/**
 * All 14 domain scores for one facility, in workbook order.
 * `data` = { domainRecords: {SheetName: record}, workforce: [], medicines: [],
 *            equipment: [], readiness: [] }
 * `domainQuestions` maps sheet name → its question column list.
 */
export function computeDomainScores(data, config, domainQuestions) {
  return config.domains.map(d => {
    let score = NA;
    switch (d.method) {
      case 'sheet_score_percent': {
        const rec = data.domainRecords?.[d.sheet];
        score = rec ? scoreDomainRecord(rec, domainQuestions[d.sheet] || []).scorePercent : NA;
        break;
      }
      case 'workforce_composite':
        score = scoreWorkforce(data.workforce || []); break;
      case 'yes_no_share': {
        const rows = d.sheet === 'Medicines_Commodities' ? data.medicines
          : d.sheet === 'Equipment_Diagnostics' ? data.equipment
          : data.readiness;
        score = scoreYesNoShare(rows || [], d.column); break;
      }
      case 'mean_readiness_percent':
        score = meanReadiness(data.readiness || []); break;
      case 'mean_of_two_sheet_scores': {
        const parts = d.sheets.map(s => {
          const rec = data.domainRecords?.[s];
          return rec ? scoreDomainRecord(rec, domainQuestions[s] || []).scorePercent : NA;
        });
        // The workbook wraps the sum in IFERROR: if either side is missing the
        // whole domain is N/A rather than a half-measure.
        score = parts.every(isNumeric) ? Math.round(((parts[0] + parts[1]) / 2) * 10) / 10 : NA;
        break;
      }
      default: score = NA;
    }
    return {
      id: d.id, labels: d.labels, weight: d.weight, method: d.method,
      duplicateOf: d.duplicateOf || null, note: d.note || null,
      score, scored: isNumeric(score),
    };
  });
}

/**
 * Overall PHC score (Calculations!W): weighted mean over SCORED domains only.
 * An N/A domain leaves both numerator and denominator, so it cannot drag the
 * score down. Returns N/A when no domain is scored.
 */
export function computeOverallScore(domainScores) {
  const scored = domainScores.filter(d => isNumeric(d.score));
  if (!scored.length) {
    return { score: NA, weightUsed: 0, domainsScored: 0, domainsTotal: domainScores.length };
  }
  const wSum = scored.reduce((a, d) => a + (d.weight ?? 0), 0);
  if (wSum === 0) return { score: NA, weightUsed: 0, domainsScored: scored.length, domainsTotal: domainScores.length };
  const wProd = scored.reduce((a, d) => a + d.score * (d.weight ?? 0), 0);
  return {
    score: Math.round((wProd / wSum) * 10) / 10,
    weightUsed: wSum,
    domainsScored: scored.length,
    domainsTotal: domainScores.length,
  };
}

// ---------------------------------------------------------------------------
// The seven monitoring safety gates
// ---------------------------------------------------------------------------
// Distinct from, and never merged with, the six I-01 assessment gates.
// The workbook treats an absent input as "not equal to No", i.e. a silent
// pass. This engine reports it as `unknown` instead, so missing data is never
// displayed as a pass. `gatesFailed` still mirrors the workbook exactly.

export const GATE_FAIL = 'fail', GATE_PASS = 'pass', GATE_UNKNOWN = 'unknown';

export function evaluateMonitoringGates(data, config) {
  const gates = config.gates.map(g => {
    let status = GATE_UNKNOWN;
    const evidence = {};

    if (g.id === 'gate_emergency_medicines') {
      const rows = (data.medicines || []).filter(r => g.tracerItems.includes(String(r?.Tracer_Item ?? '').trim()));
      for (const item of g.tracerItems) {
        const row = rows.find(r => String(r.Tracer_Item).trim() === item);
        evidence[item] = row ? (row.Available_Today ?? null) : null;
      }
      const values = g.tracerItems.map(i => evidence[i]);
      if (values.some(v => String(v ?? '').trim() === 'No')) status = GATE_FAIL;
      else if (values.every(v => String(v ?? '').trim() === 'Yes')) status = GATE_PASS;
      else status = GATE_UNKNOWN;
    } else if (g.id === 'gate_staffing') {
      const rows = (data.workforce || []).filter(r => g.cadres.includes(String(r?.Cadre ?? '').trim()));
      let known = 0, total = 0;
      for (const cadre of g.cadres) {
        const row = rows.find(r => String(r.Cadre).trim() === cadre);
        const v = row ? toNum(row.Present_On_Assessment_Day) : null;
        evidence[cadre] = v;
        if (v !== null) { known++; total += v; }
      }
      if (total > 0) status = GATE_PASS;                 // someone is present
      else if (known === g.cadres.length) status = GATE_FAIL; // all known, all zero
      else status = GATE_UNKNOWN;                        // cannot confirm anyone
    } else {
      const rec = data.domainRecords?.[g.sheet];
      const v = rec ? rec[g.column] : null;
      evidence[g.column] = v ?? null;
      const s = String(v ?? '').trim();
      if (s === 'No') status = GATE_FAIL;
      else if (s === 'Yes') status = GATE_PASS;
      else status = GATE_UNKNOWN;   // blank, Unknown, Not applicable, Not assessed
    }

    return {
      id: g.id, order: g.order, labels: g.labels, failWhen: g.failWhen,
      sheet: g.sheet, column: g.column || null, note: g.note || null,
      status, evidence,
    };
  }).sort((a, b) => a.order - b.order);

  const failed = gates.filter(g => g.status === GATE_FAIL);
  const unknown = gates.filter(g => g.status === GATE_UNKNOWN);
  return {
    gates,
    gatesFailed: failed.length,
    gatesUnknown: unknown.length,
    anyFailed: failed.length > 0,
    complete: unknown.length === 0,
    failedIds: failed.map(g => g.id),
  };
}

// ---------------------------------------------------------------------------
// RAG
// ---------------------------------------------------------------------------

/** Four bands plus the CRITICAL override (Calculations!X). */
export function ragFor(score, gateResult, config) {
  if (gateResult?.anyFailed) {
    return { band: 'critical', override: true, scoreBand: bandOf(score, config) };
  }
  const b = bandOf(score, config);
  return { band: b, override: false, scoreBand: b };
}
function bandOf(score, config) {
  if (!isNumeric(score)) return null;
  const t = config.ragThresholds;
  if (score >= t.green) return 'green';
  if (score >= t.yellow) return 'yellow';
  if (score >= t.orange) return 'orange';
  return 'red';
}

// ---------------------------------------------------------------------------
// Monthly indicators
// ---------------------------------------------------------------------------

/** Compute the monthly indicator set for one report. `facility` supplies denominators. */
export function computeMonthlyIndicators(report, facility, config) {
  const out = {};
  for (const spec of config.monthlyIndicators) {
    if (spec.method === 'stockout_days_over_tracer_days') {
      out[spec.id] = { value: NA, labels: spec.labels, note: 'Computed from Medicines_Commodities, not the monthly report.' };
      continue;
    }
    let n = toNum(report?.[spec.numerator]);
    if (n !== null && spec.numeratorDivisor) n = n / spec.numeratorDivisor;
    let d;
    if (spec.denominator) d = toNum(report?.[spec.denominator]);
    else if (spec.denominatorFrom === 'facility.populationUnder5') d = toNum(facility?.populationUnder5);
    else if (spec.denominatorFrom === 'facility.womenOfReproductiveAge') d = toNum(facility?.womenOfReproductiveAge);
    if (d !== null && spec.denominatorFactor) d = d * spec.denominatorFactor;
    if (d !== null && spec.denominatorDivisor) d = d / spec.denominatorDivisor;
    out[spec.id] = {
      value: ratio(n, d, { cap: spec.cap ?? null }),
      labels: spec.labels, direction: spec.direction,
      numerator: n, denominator: d,
      proxy: Boolean(spec.cap),
    };
  }
  return out;
}

/** Stock-out rate across tracer items: days ÷ (90 × tracers with data). */
export function stockoutRate(medicineRows = []) {
  const withData = medicineRows.filter(r => toNum(r?.Stockout_Days_Last_90d) !== null);
  if (!withData.length) return NA;
  const days = withData.reduce((a, r) => a + toNum(r.Stockout_Days_Last_90d), 0);
  return ratio(days, 90 * withData.length);
}

/** Compare an indicator value against its configured target and minimum. */
export function indicatorStatus(value, indicatorName, config) {
  const t = config.indicatorTargets.find(x => x.indicator === indicatorName);
  if (!t || !isNumeric(value)) return { status: null, target: t?.target ?? null, minimum: t?.minimumStandard ?? null };
  const lowerBetter = /vacancy|absenteeism|stock-out/i.test(indicatorName);
  const meets = lowerBetter ? value <= t.target : value >= t.target;
  const aboveMin = lowerBetter ? value <= t.minimumStandard : value >= t.minimumStandard;
  return {
    status: meets ? 'meets_target' : aboveMin ? 'above_minimum' : 'below_minimum',
    target: t.target, minimum: t.minimumStandard, lowerBetter,
  };
}

// ---------------------------------------------------------------------------
// Data quality: R01–R14
// ---------------------------------------------------------------------------

const MANDATORY = {
  Monthly_Service_Data: ['Reporting_Month', 'Facility_ID', 'Total_Outpatient_Visits'],
  Workforce: ['Facility_ID', 'Cadre', 'Approved_Positions'],
  Medicines_Commodities: ['Facility_ID', 'Tracer_Item', 'Available_Today'],
  Equipment_Diagnostics: ['Facility_ID', 'Equipment_Item', 'Available'],
  Service_Readiness: ['Facility_ID', 'Service', 'Service_Offered'],
};

const NUM_DEN_PAIRS = [
  ['Hypertension_Patients_Controlled', 'Hypertension_Patients_Seen'],
  ['Diabetes_Patients_Controlled', 'Diabetes_Patients_Seen'],
  ['Positive_HIV_Tests', 'HIV_Tests'],
  ['Referrals_Completed', 'Referrals_Made'],
  ['Complaints_Resolved', 'Patient_Complaints'],
  ['Staff_Days_Absent', 'Total_Staff_Days_Expected'],
  ['TB_Cases_Identified', 'TB_Suspects_Tested'],
];

/** Services a Health Post is not expected to provide (rule R07). */
const LEVEL_SERVICE_LIMITS = {
  'Health Post': ['Delivery care', 'Cervical cancer screening', 'Rehabilitation (basic)', 'Palliative care (basic)'],
};

const median = arr => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Run all fourteen rules over one facility's data.
 * `dataset` = { facility, allFacilities, monthlyReports, workforce, medicines,
 *               equipment, readiness, domainRecords }
 * Returns per-rule results, a DQ score (share of checks passed) and its band.
 * Nothing is corrected — findings are reported for a human to act on.
 */
export function runDataQuality(dataset, config) {
  const f = dataset.facility || {};
  const findings = [];
  const add = (ruleId, entity, recordRef, message, detail = null) =>
    findings.push({ ruleId, entity, recordRef, message, detail });

  const rules = config.dqRules;
  const byId = id => rules.find(r => r.id === id);
  const today = dataset.today || new Date().toISOString().slice(0, 10);

  // R01 duplicate or missing Facility_ID
  if (!f.facilityId) add('R01', 'Facility', null, 'Record is not linked to a directory facility');
  const codeSiblings = (dataset.allFacilities || []).filter(x =>
    x.sourceFacilityCode && f.sourceFacilityCode && x.sourceFacilityCode === f.sourceFacilityCode);
  if (codeSiblings.length > 1) {
    add('R01', 'Facility', f.facilityId,
      `Source facility code ${f.sourceFacilityCode} is shared by ${codeSiblings.length} directory records`,
      { facilityIds: codeSiblings.map(x => x.id ?? x.facilityId) });
  }

  // R02 invalid or future dates
  const checkDate = (value, entity, ref, field) => {
    if (isBlank(value)) return;
    const s = String(value).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
      add('R02', entity, ref, `${field} is not a valid date: ${value}`);
    } else if (s > today) {
      add('R02', entity, ref, `${field} is in the future: ${s}`);
    }
  };
  for (const r of dataset.monthlyReports || []) checkDate(r.submittedDate, 'Monthly_Service_Data', r.reportingMonth, 'Submitted date');
  for (const [sheet, rec] of Object.entries(dataset.domainRecords || {})) {
    if (rec?.Assessment_Date) checkDate(rec.Assessment_Date, sheet, rec.assessmentRoundId ?? null, 'Assessment_Date');
  }
  for (const v of dataset.supervisionVisits || []) checkDate(v.visitDate, 'Supervision_Log', v.id, 'Visit_Date');

  // R03 percentages outside 0–100
  const checkPct = (value, entity, ref, field) => {
    const n = toNum(value);
    if (n === null) return;
    if (n < 0 || n > 100) add('R03', entity, ref, `${field} is outside 0–100: ${n}`);
  };
  for (const r of dataset.readiness || []) checkPct(r.Readiness_Percent, 'Service_Readiness', r.Service, 'Readiness_Percent');
  for (const v of dataset.supervisionVisits || []) checkPct(v.checklistScorePercent, 'Supervision_Log', v.id, 'Checklist_Score_Percent');
  for (const a of dataset.actions || []) checkPct(a.completionPercentage, 'Action_Plan', a.actionId, 'Completion_Percentage');

  // R04 numerator greater than denominator
  for (const r of dataset.monthlyReports || []) {
    for (const [n, d] of NUM_DEN_PAIRS) {
      const nv = toNum(r.values?.[n]); const dv = toNum(r.values?.[d]);
      if (nv !== null && dv !== null && nv > dv) {
        add('R04', 'Monthly_Service_Data', r.reportingMonth, `${n} (${nv}) exceeds ${d} (${dv})`);
      }
    }
  }
  for (const w of dataset.workforce || []) {
    const fl = toNum(w.Filled_Positions); const ap = toNum(w.Approved_Positions);
    if (fl !== null && ap !== null && fl > ap) add('R04', 'Workforce', w.Cadre, `Filled (${fl}) exceeds approved (${ap})`);
  }

  // R05 is a convention, not a violation — it always passes and is recorded so
  // the rule list matches the workbook one-for-one.

  // R06 missing mandatory fields
  const checkMandatory = (rows, sheet, keyField) => {
    for (const row of rows || []) {
      for (const col of MANDATORY[sheet] || []) {
        const v = sheet === 'Monthly_Service_Data'
          ? (col === 'Reporting_Month' ? row.reportingMonth : col === 'Facility_ID' ? row.facilityId : row.values?.[col])
          : row[col];
        if (isBlank(v)) add('R06', sheet, row[keyField] ?? row.reportingMonth ?? null, `Missing mandatory field ${col}`);
      }
    }
  };
  checkMandatory(dataset.monthlyReports, 'Monthly_Service_Data', 'reportingMonth');
  checkMandatory(dataset.workforce, 'Workforce', 'Cadre');
  checkMandatory(dataset.medicines, 'Medicines_Commodities', 'Tracer_Item');
  checkMandatory(dataset.equipment, 'Equipment_Diagnostics', 'Equipment_Item');
  checkMandatory(dataset.readiness, 'Service_Readiness', 'Service');

  // R07 facility level inconsistent with services reported
  const limits = LEVEL_SERVICE_LIMITS[f.facilityLevel];
  if (limits) {
    for (const r of dataset.readiness || []) {
      if (String(r.Service_Offered).trim() === 'Yes' && limits.includes(r.Service)) {
        add('R07', 'Service_Readiness', r.Service, `${f.facilityLevel} reports offering "${r.Service}"`);
      }
    }
  }

  // R08 duplicate facility-month
  const seenMonths = new Map();
  for (const r of dataset.monthlyReports || []) {
    if (r.status === 'superseded') continue;
    const k = r.reportingMonth;
    seenMonths.set(k, (seenMonths.get(k) || 0) + 1);
  }
  for (const [m, n] of seenMonths) {
    if (n > 1) add('R08', 'Monthly_Service_Data', m, `${n} active reports exist for ${m}`);
  }

  // R09 volume outliers: >3× the facility's own median, or 0 after prior activity
  const series = (dataset.monthlyReports || [])
    .filter(r => r.status !== 'superseded')
    .sort((a, b) => String(a.reportingMonth).localeCompare(String(b.reportingMonth)));
  const opd = series.map(r => toNum(r.values?.Total_Outpatient_Visits)).filter(v => v !== null);
  if (opd.length >= 3) {
    const med = median(opd);
    for (const r of series) {
      const v = toNum(r.values?.Total_Outpatient_Visits);
      if (v === null) continue;
      if (med && v > 3 * med) add('R09', 'Monthly_Service_Data', r.reportingMonth, `Outpatient visits ${v} exceed 3× the facility median (${med})`);
      if (v === 0 && med > 0) add('R09', 'Monthly_Service_Data', r.reportingMonth, 'Zero outpatient visits reported after prior activity');
    }
  }

  // R10 service reported without minimum readiness
  for (const r of dataset.readiness || []) {
    if (String(r.Service_Offered).trim() !== 'Yes') continue;
    const p = serviceReadinessPercent(r);
    if (isNumeric(p) && p === 0) {
      add('R10', 'Service_Readiness', r.Service, `"${r.Service}" is offered but no readiness component is in place`);
    }
  }

  // R11 stock availability inconsistent with stock-out days
  for (const m of dataset.medicines || []) {
    const avail = String(m.Available_Today ?? '').trim();
    const days = toNum(m.Stockout_Days_Last_90d);
    if (days === null) continue;
    if (avail === 'Yes' && days >= 90) add('R11', 'Medicines_Commodities', m.Tracer_Item, `Available today but out of stock for all ${days} days`);
    if (avail === 'No' && days === 0) add('R11', 'Medicines_Commodities', m.Tracer_Item, 'Not available today but zero stock-out days recorded');
  }

  // R12 staff present > approved establishment
  for (const w of dataset.workforce || []) {
    const pr = toNum(w.Present_On_Assessment_Day); const ap = toNum(w.Approved_Positions);
    if (pr !== null && ap !== null && pr > ap) add('R12', 'Workforce', w.Cadre, `Present (${pr}) exceeds approved posts (${ap})`);
  }

  // R13 GPS outside the expected regional bounds
  const lat = toNum(f.latitude); const lon = toNum(f.longitude);
  if (lat !== null && lon !== null && f.monitoringRegion) {
    const b = (config.gpsBounds || []).find(x => x.region === f.monitoringRegion);
    if (b && (lat < b.latMin || lat > b.latMax || lon < b.lonMin || lon > b.lonMax)) {
      add('R13', 'Facility_Master_List', f.facilityId,
        `Coordinates ${lat}, ${lon} fall outside the ${b.region} bounds (${b.latMin}–${b.latMax}, ${b.lonMin}–${b.lonMax})`);
    }
  }

  // R14 missing verification status
  const checkVerify = (rows, sheet, keyField) => {
    for (const row of rows || []) {
      const v = row.Verification_Status ?? row.verificationStatus;
      if (isBlank(v)) add('R14', sheet, row[keyField] ?? row.reportingMonth ?? null, 'Verification status not recorded');
    }
  };
  checkVerify(dataset.workforce, 'Workforce', 'Cadre');
  checkVerify(dataset.medicines, 'Medicines_Commodities', 'Tracer_Item');
  checkVerify(dataset.equipment, 'Equipment_Diagnostics', 'Equipment_Item');
  checkVerify(dataset.readiness, 'Service_Readiness', 'Service');
  for (const r of dataset.monthlyReports || []) {
    if (isBlank(r.values?.Data_Verified) && r.status !== 'draft') {
      add('R14', 'Monthly_Service_Data', r.reportingMonth, 'Verification status not recorded');
    }
  }

  // Per-rule roll-up. A rule "passes" when it produced no finding.
  const perRule = rules.map(r => {
    const hits = findings.filter(x => x.ruleId === r.id);
    return {
      id: r.id, labels: r.labels, severity: r.severity,
      remediation: r.remediation, workbookText: r.workbookText,
      implemented: r.implemented !== false,
      isConvention: Boolean(r.isConvention),
      violations: hits.length,
      passed: hits.length === 0,
      findings: hits,
    };
  });

  const counted = perRule.filter(r => r.implemented);
  const passed = counted.filter(r => r.passed).length;
  const scorePercent = counted.length ? Math.round((100 * passed / counted.length) * 10) / 10 : NA;
  const band = isNumeric(scorePercent)
    ? (config.dqBands.find(b => scorePercent >= b.min)?.id ?? 'red')
    : null;

  return {
    facilityId: f.facilityId ?? null,
    rules: perRule,
    checksRun: counted.length,
    checksPassed: passed,
    violations: findings.length,
    scorePercent, band,
    computedAt: new Date().toISOString(),
    configVersion: config.configVersion,
  };
}

// ---------------------------------------------------------------------------
// Action plan flags
// ---------------------------------------------------------------------------

const OPEN_STATUSES = ['Not started', 'In progress'];

/**
 * The workbook's automatic Action_Plan flags. `priorProblems` are problem
 * strings already seen at this facility, used for the repeat-problem flag.
 */
export function actionFlags(action, { today = new Date().toISOString().slice(0, 10), priorProblems = [] } = {}) {
  const status = String(action?.status ?? '').trim();
  const open = OPEN_STATUSES.includes(status);
  const due = action?.dueDate ? String(action.dueDate).slice(0, 10) : null;
  const norm = s => String(s ?? '').trim().toLowerCase();
  return {
    open,
    overdue: Boolean(open && due && due < today),
    noOwner: !String(action?.responsiblePerson ?? '').trim(),
    noTarget: !String(action?.target ?? '').trim(),
    noBudget: String(action?.budgetConfirmed ?? '').trim() !== 'Yes',
    repeatProblem: priorProblems.filter(p => norm(p) === norm(action?.problem)).length > 0,
    daysOverdue: (open && due && due < today)
      ? Math.round((Date.parse(today) - Date.parse(due)) / 86400000) : 0,
  };
}

// ---------------------------------------------------------------------------
// Whole-facility roll-up
// ---------------------------------------------------------------------------

/**
 * Everything a facility scorecard needs, computed against one configuration
 * version. Raw values, derived measures, the config version and the timestamp
 * are all retained so a historic calculation can be reproduced.
 */
export function computeFacilityScorecard(dataset, config, domainQuestions) {
  const domainScores = computeDomainScores(dataset, config, domainQuestions);
  const overall = computeOverallScore(domainScores);
  const gateResult = evaluateMonitoringGates(dataset, config);
  const rag = ragFor(overall.score, gateResult, config);
  const dq = runDataQuality(dataset, config);
  const latestMonth = (dataset.monthlyReports || [])
    .filter(r => r.status !== 'superseded')
    .sort((a, b) => String(b.reportingMonth).localeCompare(String(a.reportingMonth)))[0];
  const monthly = latestMonth
    ? computeMonthlyIndicators(latestMonth.values, dataset.facility, config) : null;
  if (monthly) monthly.stockout_rate_pct = { value: stockoutRate(dataset.medicines), labels: { en: 'Stock-out rate', ar: 'معدل نفاد المخزون' }, direction: 'lower_better' };

  return {
    facilityId: dataset.facility?.facilityId ?? null,
    domainScores, overall, gateResult, rag, dataQuality: dq,
    latestReportingMonth: latestMonth?.reportingMonth ?? null,
    monthlyIndicators: monthly,
    // What this score was computed from. Travels with the scorecard so the
    // CSV and the printed card state their basis, not just the screen.
    basis: {
      ...(dataset.provenance || {}),
      roundLabel: dataset.round?.roundLabel ?? null,
      roundDate: dataset.round?.assessmentDate ?? null,
      roundVerifiedBy: dataset.round?.verifiedBy ?? null,
    },
    configVersion: config.configVersion,
    calculatedAt: new Date().toISOString(),
  };
}
