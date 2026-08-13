// Pure data helpers for the Monitoring module: facility mapping, record
// shaping, import dry-run validation, and CSV/workbook-compatible export.
// No Dexie, no React, no JSON imports — unit-testable directly.
import { toNum, NA, isNumeric, actionFlags } from './monitoring-engine.js';
import { readVerification, toWorkbookVerification } from './verification.js';

export const MONITORING_STATUSES = ['draft', 'submitted', 'verified', 'rejected', 'superseded'];

// ---------------------------------------------------------------------------
// Facility identity mapping
// ---------------------------------------------------------------------------
// The directory contains duplicated, incomplete and quality-flagged codes, so
// the directory record id is the app's true identity. A workbook Facility_ID
// is only ever a *candidate* that a human confirms.

export const MAPPING_STATUS = {
  SUGGESTED: 'suggested',      // exactly one unambiguous directory match
  AMBIGUOUS: 'ambiguous',      // several directory records share the code
  UNMATCHED: 'unmatched',      // no directory record carries the code
  CONFLICT: 'conflict',        // already mapped to a different facility
  CONFIRMED: 'confirmed',      // a human accepted it
  REJECTED: 'rejected',        // a human rejected it
};

/**
 * Propose a mapping from a workbook Facility_ID to a directory record.
 * Never auto-merges, never invents, never overwrites the directory.
 * `existingMappings` lets a second workbook ID be detected as a conflict.
 */
export function proposeFacilityMapping(workbookFacilityId, directoryFacilities, existingMappings = []) {
  const code = String(workbookFacilityId ?? '').trim();
  const base = { workbookFacilityId: code, facilityId: null, candidates: [], reasons: [] };
  if (!code) return { ...base, status: MAPPING_STATUS.UNMATCHED, reasons: ['empty_workbook_facility_id'] };

  const already = existingMappings.find(m => m.workbookFacilityId === code && m.status === MAPPING_STATUS.CONFIRMED);
  if (already) return { ...base, status: MAPPING_STATUS.CONFIRMED, facilityId: already.facilityId, reasons: ['previously_confirmed'] };

  // Codes are compared as exact strings — leading zeros are significant.
  const matches = directoryFacilities.filter(f => f.sourceFacilityCode === code);
  const candidates = matches.map(f => ({
    facilityId: f.id,
    nameAr: f.nameAr ?? null, nameEn: f.nameEn ?? null,
    municipalityId: f.municipalityId ?? null,
    dataQuality: f.dataQuality?.status ?? null,
  }));

  if (matches.length === 0) {
    return { ...base, status: MAPPING_STATUS.UNMATCHED, reasons: ['no_directory_record_with_this_code'] };
  }
  if (matches.length > 1) {
    return {
      ...base, status: MAPPING_STATUS.AMBIGUOUS, candidates,
      reasons: ['duplicate_source_facility_code', `${matches.length} directory records share this code`],
    };
  }
  const only = matches[0];
  const conflicting = existingMappings.find(m =>
    m.facilityId === only.id && m.workbookFacilityId !== code && m.status === MAPPING_STATUS.CONFIRMED);
  if (conflicting) {
    return {
      ...base, status: MAPPING_STATUS.CONFLICT, candidates,
      reasons: ['directory_facility_already_mapped', `already mapped to workbook ID ${conflicting.workbookFacilityId}`],
    };
  }
  const reasons = ['unique_exact_code_match'];
  if (only.dataQuality?.status && only.dataQuality.status !== 'verified') {
    reasons.push(`directory record is flagged ${only.dataQuality.status} — review before confirming`);
  }
  return { ...base, status: MAPPING_STATUS.SUGGESTED, facilityId: only.id, candidates, reasons };
}

// ---------------------------------------------------------------------------
// Monthly report validation
// ---------------------------------------------------------------------------

/** Flatten the paper-form spec to its ordered list of numeric columns. */
export function paperFormColumns(paperForm) {
  return paperForm.sections.flatMap(s => s.fields.map(f => f.column));
}

/**
 * Validate a monthly report before submission.
 * `existing` are other reports for the same facility (for the uniqueness rule).
 */
export function validateMonthlyReport({ report, existing = [], paperForm, monthList = null, today = new Date().toISOString().slice(0, 10) }) {
  const errors = []; const warnings = [];
  const v = report.values || {};

  if (!report.facilityId) errors.push({ field: 'facilityId', rule: 'R01', message: 'Report is not linked to a directory facility' });
  if (!report.reportingMonth) {
    errors.push({ field: 'reportingMonth', rule: 'R06', message: 'Reporting month is required' });
  } else if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(report.reportingMonth)) {
    errors.push({ field: 'reportingMonth', rule: 'R02', message: 'Reporting month must be YYYY-MM' });
  } else {
    if (report.reportingMonth > today.slice(0, 7)) {
      errors.push({ field: 'reportingMonth', rule: 'R02', message: 'Reporting month is in the future' });
    }
    if (monthList && monthList.length && !monthList.includes(report.reportingMonth)) {
      warnings.push({ field: 'reportingMonth', rule: 'R02', message: `${report.reportingMonth} is outside the workbook month list — extend L_Month before exporting` });
    }
  }

  // R08: one active report per facility per month
  const clash = existing.find(r =>
    r.id !== report.id && r.facilityId === report.facilityId
    && r.reportingMonth === report.reportingMonth && r.status !== 'superseded');
  if (clash) {
    errors.push({ field: 'reportingMonth', rule: 'R08', message: `An active report already exists for ${report.reportingMonth}`, conflictId: clash.id });
  }

  // Counts must be non-negative integers
  for (const col of paperFormColumns(paperForm)) {
    const raw = v[col];
    if (raw === undefined || raw === null || raw === '') continue;
    const n = toNum(raw);
    if (n === null || !Number.isInteger(n) || n < 0) {
      errors.push({ field: col, rule: 'R03', message: 'Enter a whole number of 0 or more' });
    }
  }
  const stockout = toNum(v.Stockout_Days);
  if (stockout !== null && stockout > 31) {
    warnings.push({ field: 'Stockout_Days', rule: 'R03', message: 'More than 31 stock-out days in a single month' });
  }

  // R04 subset pairs
  for (const [n, d] of paperForm.subsetPairs) {
    const nv = toNum(v[n]); const dv = toNum(v[d]);
    if (nv !== null && dv !== null && nv > dv) {
      errors.push({ field: n, rule: 'R04', message: `Cannot exceed ${d.replace(/_/g, ' ')} (${dv})` });
    }
  }

  // R06 mandatory
  if (toNum(v.Total_Outpatient_Visits) === null) {
    errors.push({ field: 'Total_Outpatient_Visits', rule: 'R06', message: 'Total outpatient visits is required' });
  }

  // R14 verification, on submit
  if (report.status && report.status !== 'draft' && !v.Data_Verified) {
    warnings.push({ field: 'Data_Verified', rule: 'R14', message: 'Verification status not recorded' });
  }

  return { valid: errors.length === 0, errors, warnings };
}

// ---------------------------------------------------------------------------
// Import dry-run
// ---------------------------------------------------------------------------

/**
 * Validate rows for import WITHOUT writing anything.
 * Returns per-row outcomes plus a summary, so the user confirms before commit.
 */
export function dryRunImport({ entity, rows, directoryFacilities, existingMappings = [], existingReports = [], paperForm, today }) {
  const results = rows.map((row, i) => {
    const rowNumber = i + 2; // header is row 1
    const workbookId = String(row.Facility_ID ?? '').trim();
    const issues = [];
    let action = 'insert';

    if (workbookId === 'EXAMPLE-0001') {
      return { rowNumber, workbookFacilityId: workbookId, action: 'skip', accepted: false,
        issues: [{ severity: 'info', code: 'placeholder_row', message: 'Template placeholder row — never imported' }], mapping: null };
    }

    const mapping = proposeFacilityMapping(workbookId, directoryFacilities, existingMappings);
    if (mapping.status === MAPPING_STATUS.UNMATCHED) {
      issues.push({ severity: 'error', code: 'unmatched_facility', message: `No directory facility carries code ${workbookId || '(blank)'}` });
    }
    if (mapping.status === MAPPING_STATUS.AMBIGUOUS) {
      issues.push({ severity: 'error', code: 'ambiguous_facility', message: `Code ${workbookId} matches ${mapping.candidates.length} directory records — resolve the mapping first` });
    }
    if (mapping.status === MAPPING_STATUS.CONFLICT) {
      issues.push({ severity: 'error', code: 'conflicting_mapping', message: mapping.reasons.join('; ') });
    }
    if (mapping.status === MAPPING_STATUS.SUGGESTED) {
      issues.push({ severity: 'warning', code: 'mapping_needs_confirmation', message: 'Unique code match — confirm the mapping before committing' });
    }

    if (entity === 'Monthly_Service_Data') {
      const month = String(row.Reporting_Month ?? '').trim();
      const check = validateMonthlyReport({
        report: { facilityId: mapping.facilityId, reportingMonth: month, values: row, status: 'submitted' },
        existing: existingReports, paperForm, today,
      });
      for (const e of check.errors) issues.push({ severity: 'error', code: e.rule, message: `${e.field}: ${e.message}` });
      for (const w of check.warnings) issues.push({ severity: 'warning', code: w.rule, message: `${w.field}: ${w.message}` });
      const dup = existingReports.find(r => r.facilityId === mapping.facilityId && r.reportingMonth === month && r.status !== 'superseded');
      if (dup) action = 'conflict';
    }

    const hasError = issues.some(x => x.severity === 'error');
    return {
      rowNumber, workbookFacilityId: workbookId,
      action: hasError ? 'reject' : action,
      accepted: !hasError,
      issues, mapping,
    };
  });

  return {
    entity,
    rowsRead: rows.length,
    accepted: results.filter(r => r.accepted).length,
    rejected: results.filter(r => r.action === 'reject').length,
    skipped: results.filter(r => r.action === 'skip').length,
    conflicts: results.filter(r => r.action === 'conflict').length,
    // Distinct facilities awaiting confirmation — several rows usually share one.
    needsMappingConfirmation: new Set(results
      .filter(r => r.mapping?.status === MAPPING_STATUS.SUGGESTED)
      .map(r => r.workbookFacilityId)).size,
    committed: false,
    results,
  };
}

// ---------------------------------------------------------------------------
// CSV / workbook-compatible export
// ---------------------------------------------------------------------------

const csvCell = v => {
  if (v === null || v === undefined) return '';
  const s = Array.isArray(v) ? v.join(' ') : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rows, columns) {
  const cols = columns || [...new Set(rows.flatMap(r => Object.keys(r)))];
  return [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\n');
}

/**
 * Export monthly reports in the workbook's own column order and names, so the
 * file can be pasted straight into Monthly_Service_Data.
 * `workbookIdFor` resolves a directory facilityId back to its workbook code.
 */
export function monthlyReportsToWorkbookRows(reports, schema, workbookIdFor = () => '') {
  const cols = schema.entities.Monthly_Service_Data.columns.map(c => c.name);
  return reports.map(r => {
    const out = {};
    for (const c of cols) {
      if (c === 'Reporting_Month') out[c] = r.reportingMonth ?? '';
      else if (c === 'Facility_ID') out[c] = workbookIdFor(r.facilityId) || '';
      else if (c === 'Row_Key') out[c] = r.reportingMonth && r.facilityId ? `${r.reportingMonth}|${workbookIdFor(r.facilityId) || r.facilityId}` : '';
      // The workbook vocabulary is produced here, at the boundary — never stored.
      else if (c === 'Data_Verified') out[c] = toWorkbookVerification(readVerification(r).state);
      else out[c] = r.values?.[c] ?? '';
    }
    return out;
  });
}

export function workbookColumns(schema, entity) {
  return schema.entities[entity]?.columns.map(c => c.name) ?? [];
}

/** Generic operational-entity export with app metadata appended. */
export function entityToCsvRows(records, columns, extra = () => ({})) {
  return records.map(r => {
    const out = {};
    for (const c of columns) out[c] = r[c] ?? r.values?.[c] ?? '';
    return { ...out, ...extra(r) };
  });
}

/** Flatten a scorecard for CSV. Never emits 0 in place of N/A. */
export function scorecardToCsvRow(sc, facility) {
  const cell = v => (isNumeric(v) ? v : (v === NA ? 'N/A' : ''));
  const row = {
    facility_directory_id: sc.facilityId ?? '',
    source_facility_code: facility?.sourceFacilityCode ?? '',
    facility_name_ar: facility?.nameAr ?? '',
    reporting_month: sc.latestReportingMonth ?? '',
    overall_score: cell(sc.overall.score),
    domains_scored: sc.overall.domainsScored,
    domains_total: sc.overall.domainsTotal,
    rag_band: sc.rag.band ?? '',
    rag_critical_override: sc.rag.override ? 1 : 0,
    gates_failed: sc.gateResult.gatesFailed,
    gates_unknown: sc.gateResult.gatesUnknown,
    dq_score: cell(sc.dataQuality.scorePercent),
    dq_band: sc.dataQuality.band ?? '',
    config_version: sc.configVersion,
    calculated_at: sc.calculatedAt,
    // Verified-only basis, so a row can never be read as covering everything.
    basis_reports_verified: sc.basis?.monthly?.clean ?? '',
    basis_reports_entered: sc.basis?.monthly?.total ?? '',
    basis_round_label: sc.basis?.roundLabel ?? '',
    basis_round_date: sc.basis?.roundDate ?? '',
    basis_round_verified_by: sc.basis?.roundVerifiedBy ?? '',
  };
  for (const g of sc.gateResult.gates) row[`${g.id}_status`] = g.status;
  for (const d of sc.domainScores) row[`domain_${d.id}`] = cell(d.score);
  return row;
}

/** Corrective actions with their computed flags, for CSV. */
export function actionsToCsvRows(actions, { today, priorProblemsFor = () => [] } = {}) {
  return actions.map(a => {
    const f = actionFlags(a, { today, priorProblems: priorProblemsFor(a) });
    return {
      Action_ID: a.actionId ?? '', facility_directory_id: a.facilityId ?? '',
      Problem: a.problem ?? '', Indicator: a.indicator ?? '',
      Baseline: a.baseline ?? '', Target: a.target ?? '',
      Root_Cause: a.rootCause ?? '', Intervention: a.intervention ?? '',
      Responsible_Person: a.responsiblePerson ?? '', Responsible_Level: a.responsibleLevel ?? '',
      Required_Resources: a.requiredResources ?? '', Budget_Confirmed: a.budgetConfirmed ?? '',
      Start_Date: a.startDate ?? '', Due_Date: a.dueDate ?? '',
      Status: a.status ?? '', Completion_Percentage: a.completionPercentage ?? '',
      Verification_Method: a.verificationMethod ?? '', Verification_Date: a.verificationDate ?? '',
      Supervisor_Comments: a.supervisorComments ?? '', Evidence_Link: a.evidenceLink ?? '',
      Escalation_Required: a.escalationRequired ?? '',
      Flag_Overdue: f.overdue ? 'OVERDUE' : '', Flag_No_Owner: f.noOwner ? 'NO OWNER' : '',
      Flag_No_Target: f.noTarget ? 'NO TARGET' : '', Flag_No_Budget: f.noBudget ? 'NO BUDGET' : '',
      Flag_Repeat_Problem: f.repeatProblem ? 'REPEAT' : '', Open_Flag: f.open ? 'OPEN' : '',
      Days_Overdue: f.daysOverdue,
    };
  });
}
