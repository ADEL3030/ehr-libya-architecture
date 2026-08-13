// Dexie access for the PHC assessment module: form definitions, facility
// assessments, anonymous exit interviews, audit events and budget scenarios.
//
// PRIVACY INVARIANT: an exit interview is linked to a FACILITY, never to a
// patient. `stripIdentifiers` below is the single write path and it removes any
// identifier-shaped key defensively, so a future form edit cannot leak one in.
import { db } from '../db.js';
import { SCORING_CONFIG } from './scoring-config.js';
import {
  deriveAssessment, stripIdentifiers, EXIT_INTERVIEW_FORBIDDEN_KEYS,
  toCsv, assessmentsToCsvRows, exitInterviewsToCsvRows,
} from './assessment-data.js';
import manifest from './data/assessment-manifest.json';

export { manifest as assessmentManifest };
// Re-exported so UI code has one import site; the pure implementations live in
// assessment-data.js (no Dexie, no JSON) so they can be unit-tested directly.
export {
  deriveAssessment, stripIdentifiers, EXIT_INTERVIEW_FORBIDDEN_KEYS,
  toCsv, assessmentsToCsvRows, exitInterviewsToCsvRows,
};

const uid = () => (globalThis.crypto?.randomUUID
  ? globalThis.crypto.randomUUID()
  : 'id-' + Math.abs(Date.now() ^ (performance?.now?.() | 0)).toString(36) + '-' + (assessmentStoreSeq++));
let assessmentStoreSeq = 0;
const now = () => new Date().toISOString();

/** Seed the compiled form definitions; re-seeds when a form version changes. */
export async function seedAssessmentDefinitionsIfNeeded() {
  const meta = await db.assessmentMetadata.get('manifest');
  const stamp = `${manifest.importerVersion}:${manifest.forms.map(f => `${f.formId}@${f.formVersion}`).join(',')}`;
  if (meta?.stamp === stamp) return false;
  const [i01, i07] = await Promise.all([
    import('./data/form-i01.json'),
    import('./data/form-i07.json'),
  ]).then(m => m.map(x => x.default));
  await db.transaction('rw', [db.assessmentDefinitions, db.assessmentMetadata], async () => {
    for (const form of [i01, i07]) {
      await db.assessmentDefinitions.put({ ...form, seededAt: now() });
    }
    await db.assessmentMetadata.put({
      key: 'manifest', stamp,
      importerVersion: manifest.importerVersion,
      importedAt: manifest.importedAt,
      artifacts: manifest.artifacts,
      warnings: manifest.warnings,
      seededAt: now(),
    });
  });
  return true;
}

export const getForm = formId => db.assessmentDefinitions.get(formId);
export const listForms = () => db.assessmentDefinitions.toArray();

export async function audit(entityType, entityId, action, detail = null) {
  return db.assessmentAuditEvents.add({ entityType, entityId, action, detail, at: now() });
}
export const listAudit = (entityId) => (entityId
  ? db.assessmentAuditEvents.where('entityId').equals(entityId).toArray()
  : db.assessmentAuditEvents.toArray());

// ---------------------------------------------------------------------------
// Facility assessments (I-01)
// ---------------------------------------------------------------------------

/**
 * Create or update a facility assessment.
 * `facility` is the directory record — we snapshot its code and quality flags
 * but the durable link is always the directory `id`, never the code (codes are
 * duplicated in the source and must not be used as identity).
 */
export async function saveAssessment({ id, facility, form, responses, status = 'draft', inDepthFlag = false }) {
  const derived = deriveAssessment(form, responses);
  const existing = id ? await db.facilityAssessments.get(id) : null;
  if (existing && existing.status === 'completed' && status === 'completed') {
    throw new Error('This assessment is already completed. Create a new one to supersede it.');
  }
  const rec = {
    id: id || uid(),
    facilityId: facility.id,
    facilitySnapshot: {
      sourceFacilityCode: facility.sourceFacilityCode ?? null,
      nameAr: facility.nameAr ?? null,
      nameEn: facility.nameEn ?? null,
      municipalityId: facility.municipalityId ?? null,
      healthZoneId: facility.healthZoneId ?? null,
      region: facility.region ?? null,
      facilityType: facility.facilityType ?? null,
      category: facility.category ?? null,
      dataQuality: facility.dataQuality ?? null,
      capturedAt: now(),
    },
    formId: form.formId,
    formVersion: form.formVersion,
    assessmentDate: responses.today || (existing?.assessmentDate ?? now().slice(0, 10)),
    assessorRef: responses.enum_id ?? null,      // the XLSForm asks for a code, not a name
    respondentPosition: responses.resp_position ?? null,
    inDepthFlag: Boolean(inDepthFlag),
    status,
    responses: { ...responses },
    derivedMetrics: {
      gates: derived.gateResult,
      scoring: derived.scoring,
      completeness: derived.completeness,
      facilityStatus: responses.facility_status ?? null,
      consent: responses.consent ?? null,
    },
    rag: derived.scoring.rag,
    validationWarnings: derived.validationWarnings,
    provenance: {
      sourceFile: manifest.artifacts.i01.fileName,
      sourceSha256: manifest.artifacts.i01.sha256,
      importerVersion: manifest.importerVersion,
      importedAt: manifest.importedAt,
      scoringConfigVersion: SCORING_CONFIG.version,
      scoringApproved: SCORING_CONFIG.approved,
      capturedIn: 'browser-local demo (IndexedDB) — not a production system of record',
    },
    createdAt: existing?.createdAt || now(),
    updatedAt: now(),
  };
  await db.facilityAssessments.put(rec);
  await audit('facilityAssessment', rec.id, existing ? 'update' : 'create',
    { status, gatesFailed: derived.gateResult.gatesTotal, completeness: derived.completeness.percent });
  return rec;
}

/** Mark previously completed assessments for the same facility as superseded. */
export async function completeAssessment(id) {
  const rec = await db.facilityAssessments.get(id);
  if (!rec) throw new Error('Assessment not found');
  const prior = await db.facilityAssessments
    .where('[facilityId+status]').equals([rec.facilityId, 'completed']).toArray();
  await db.transaction('rw', [db.facilityAssessments, db.assessmentAuditEvents], async () => {
    for (const p of prior) {
      if (p.id === id) continue;
      await db.facilityAssessments.update(p.id, { status: 'superseded', updatedAt: now() });
      await audit('facilityAssessment', p.id, 'superseded', { by: id });
    }
    await db.facilityAssessments.update(id, { status: 'completed', updatedAt: now() });
    await audit('facilityAssessment', id, 'completed', { gatesFailed: rec.derivedMetrics?.gates?.gatesTotal ?? null });
  });
  return db.facilityAssessments.get(id);
}

export const listAssessments = () => db.facilityAssessments.toArray();
export const listAssessmentsForFacility = fid =>
  db.facilityAssessments.where('facilityId').equals(fid).toArray();
export const getAssessment = id => db.facilityAssessments.get(id);
export async function deleteAssessment(id) {
  await db.facilityAssessments.delete(id);
  await audit('facilityAssessment', id, 'delete');
}

// ---------------------------------------------------------------------------
// Exit interviews (I-07) — anonymous by construction
// ---------------------------------------------------------------------------

/**
 * Save an anonymous exit interview.
 * Consent policy (documented in PHC_ASSESSMENT_IMPORT.md): when consent is not
 * given we keep ONLY the consent outcome and the facility, so refusals can be
 * counted for response-rate accounting. No other answer is retained.
 */
export async function saveExitInterview({ id, facilityId, facilityAssessmentId = null, form, responses }) {
  const consent = responses.consent ?? null;
  const consented = consent === 'yes';
  const source = consented ? responses : { consent, enum_id: responses.enum_id ?? null, today: responses.today ?? null };
  const { clean, removed } = stripIdentifiers(source);
  const existing = id ? await db.exitInterviews.get(id) : null;
  const rec = {
    id: id || uid(),
    facilityId,
    facilityAssessmentId,
    formId: form.formId,
    formVersion: form.formVersion,
    consent,
    consentGiven: consented,
    retentionPolicy: consented ? 'full_responses' : 'consent_outcome_only',
    responses: clean,
    anonymous: true,
    provenance: {
      sourceFile: manifest.artifacts.i07.fileName,
      sourceSha256: manifest.artifacts.i07.sha256,
      importerVersion: manifest.importerVersion,
      scoringConfigVersion: null,
      note: 'Anonymous survey response. Not clinical care data. No patient linkage exists.',
    },
    createdAt: existing?.createdAt || now(),
    updatedAt: now(),
  };
  if (removed.length) rec.strippedKeys = removed;
  await db.exitInterviews.put(rec);
  await audit('exitInterview', rec.id, existing ? 'update' : 'create', { facilityId, consentGiven: consented });
  return rec;
}

export const listExitInterviews = () => db.exitInterviews.toArray();
export const listExitInterviewsForFacility = fid =>
  db.exitInterviews.where('facilityId').equals(fid).toArray();

// ---------------------------------------------------------------------------
// Budget scenarios
// ---------------------------------------------------------------------------

export async function saveBudgetScenario(scenario) {
  const rec = {
    id: scenario.id || uid(),
    name: scenario.name,
    option: scenario.option,
    overrides: scenario.overrides || {},
    computed: scenario.computed || null,
    baselineProvenance: {
      sourceFile: manifest.artifacts.budget.fileName,
      sourceSha256: manifest.artifacts.budget.sha256,
      importerVersion: manifest.importerVersion,
    },
    indicative: true,
    createdAt: scenario.createdAt || now(),
    updatedAt: now(),
  };
  await db.assessmentBudgetScenarios.put(rec);
  await audit('budgetScenario', rec.id, scenario.id ? 'update' : 'create', { option: rec.option });
  return rec;
}
export const listBudgetScenarios = () => db.assessmentBudgetScenarios.toArray();
export async function deleteBudgetScenario(id) {
  await db.assessmentBudgetScenarios.delete(id);
  await audit('budgetScenario', id, 'delete');
}

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------

export function downloadCsv(filename, csv) {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
