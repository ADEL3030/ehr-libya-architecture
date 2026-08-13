// Pure data helpers for the assessment module: derivation, the exit-interview
// anonymity boundary, and CSV shaping. No Dexie, no React, no JSON imports —
// so this module is directly unit-testable under `node --test`.
import { evaluateGates, scoreAssessment, completeness, validateForm } from './xlsform.js';
import { SCORING_CONFIG } from './scoring-config.js';

/** Recompute gates, provisional score, completeness and validation warnings. */
export function deriveAssessment(form, responses) {
  const gateResult = evaluateGates(responses);
  const scoring = scoreAssessment(responses, SCORING_CONFIG, gateResult);
  const comp = completeness(form, responses);
  const validation = validateForm(form, responses, 'en');
  return {
    gateResult,
    scoring,
    completeness: comp,
    validationWarnings: validation.map(v => ({ field: v.name, kind: v.kind, message: v.message })),
  };
}

// ---------------------------------------------------------------------------
// Exit-interview anonymity boundary
// ---------------------------------------------------------------------------
// Any key matching this is refused at the write boundary, whatever the form
// says. It is a belt-and-braces guard: I-07 asks for no identifier today, and
// this makes it impossible for a future form edit to introduce one silently.
export const EXIT_INTERVIEW_FORBIDDEN_KEYS =
  /(^|_)(patient|patientid|name|fullname|given|family|phone|mobile|tel|healthnumber|health_number|nid|national_id|address|email)($|_)/i;

/** Remove any identifier-shaped key. Returns {clean, removed}. */
export function stripIdentifiers(responses = {}) {
  const clean = {}; const removed = [];
  for (const [k, v] of Object.entries(responses)) {
    if (EXIT_INTERVIEW_FORBIDDEN_KEYS.test(k)) { removed.push(k); continue; }
    clean[k] = v;
  }
  return { clean, removed };
}

// ---------------------------------------------------------------------------
// CSV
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

/** One row per assessment. Question names are preserved verbatim under `q_`. */
export function assessmentsToCsvRows(assessments) {
  return assessments.map(a => {
    const g = a.derivedMetrics?.gates;
    const s = a.derivedMetrics?.scoring;
    const row = {
      assessment_id: a.id,
      facility_directory_id: a.facilityId,
      source_facility_code: a.facilitySnapshot?.sourceFacilityCode ?? '',
      facility_name_ar: a.facilitySnapshot?.nameAr ?? '',
      municipality_id: a.facilitySnapshot?.municipalityId ?? '',
      health_zone_id: a.facilitySnapshot?.healthZoneId ?? '',
      region: a.facilitySnapshot?.region ?? '',
      facility_data_quality: a.facilitySnapshot?.dataQuality?.status ?? '',
      form_id: a.formId, form_version: a.formVersion,
      assessment_date: a.assessmentDate, status: a.status,
      in_depth: a.inDepthFlag ? 1 : 0,
      completeness_percent: a.derivedMetrics?.completeness?.percent ?? '',
      gates_total_failed: g?.gatesTotal ?? '',
      gates_unknown: g?.gatesUnknown ?? '',
      scoring_config_version: s?.scoringConfigVersion ?? '',
      scoring_approved: s?.approved ? 1 : 0,
      composite_provisional: s?.composite ?? '',
      rag_provisional: s?.rag ?? '',
      rag_gate_override: s?.gateOverrideApplied ? 1 : 0,
    };
    for (const gate of g?.gates || []) row[`${gate.id}_status`] = gate.status;
    for (const d of s?.domains || []) {
      row[`${d.id}_score`] = d.score ?? '';       // a not-measured domain exports blank, never 0
      row[`${d.id}_coverage`] = d.coverage;
    }
    for (const [k, v] of Object.entries(a.responses || {})) row[`q_${k}`] = Array.isArray(v) ? v.join(' ') : v;
    return row;
  });
}

export function exitInterviewsToCsvRows(interviews) {
  return interviews.map(e => {
    const row = {
      interview_id: e.id,
      facility_directory_id: e.facilityId,
      facility_assessment_id: e.facilityAssessmentId ?? '',
      form_id: e.formId, form_version: e.formVersion,
      consent: e.consent ?? '', consent_given: e.consentGiven ? 1 : 0,
      retention_policy: e.retentionPolicy,
      created_at: e.createdAt,
    };
    for (const [k, v] of Object.entries(e.responses || {})) row[`q_${k}`] = Array.isArray(v) ? v.join(' ') : v;
    return row;
  });
}
