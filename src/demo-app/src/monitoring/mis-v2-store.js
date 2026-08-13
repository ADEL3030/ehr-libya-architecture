// MIS v2 workflow helpers. v2 is an additive contract over Monitoring v1.1.
import { db } from '../db.js';
import v2Schema from './data/mis-v2-schema.json';
import v2Manifest from './data/mis-v2-manifest.json';
import {
  isCleanMonthlyReport, partitionByCleanliness, isVerifiedValue,
  RECORD_STATUS, RECORD_STATUS_LABELS, canTransition, requiresCorrection, diffValues,
} from './mis-v2-rules.js';
import { makeVerification, readVerification, VERIFICATION } from './verification.js';
import { requireActor, requireActorReview, currentActorName } from '../actor.js';
import { PERMISSION } from '../roles.js';

export { v2Schema, v2Manifest };
export { isCleanMonthlyReport, partitionByCleanliness, isVerifiedValue };
export { RECORD_STATUS, RECORD_STATUS_LABELS, canTransition, requiresCorrection, diffValues };
export { makeVerification, readVerification, VERIFICATION };
const now = () => new Date().toISOString();
const id = prefix => `${prefix}-${crypto.randomUUID()}`;
const patientKey = /patient|health.?number|national.?id|phone|mobile|email|address|diagnos|clinical.?note/i;

export async function seedMisV2IfNeeded() {
  const existing = await db.misV2Metadata.get('manifest');
  if (existing?.sha256 === v2Manifest.sha256) return false;
  await db.transaction('rw', [db.misV2Definitions, db.misV2Metadata], async () => {
    await db.misV2Definitions.put({ key: 'schema', ...v2Schema, seededAt: now() });
    await db.misV2Metadata.put({ key: 'manifest', ...v2Manifest, seededAt: now() });
  });
  return true;
}

export const stripUnsafeFields = values => Object.fromEntries(Object.entries(values || {}).filter(([key]) => !patientKey.test(key)));
const audit = (entityType, entityId, action, detail = {}) => db.misV2ApprovalEvents.add({ entityType, entityId, action, detail, at: now() });

/**
 * Quarterly quality and annual indicators are structurally identical: one
 * record per facility per period, same lifecycle, same duplicate rule. They
 * share this writer so the two screens can never drift apart in behaviour.
 */
const PERIODIC = {
  quarterlyQuality: {
    table: () => db.misV2QuarterlyQuality, prefix: 'qtr', periodField: 'reportingQuarter',
    index: '[facilityId+reportingQuarter]', pattern: /^\d{4}-Q[1-4]$/,
    message: 'Facility and reporting quarter (YYYY-Qn) are required.',
    duplicate: 'An active quarterly-quality record already exists for this facility and quarter.',
  },
  annualIndicators: {
    table: () => db.misV2AnnualIndicators, prefix: 'yr', periodField: 'year',
    index: '[facilityId+year]', pattern: /^\d{4}$/,
    message: 'Facility and reporting year (YYYY) are required.',
    duplicate: 'An active annual-indicator record already exists for this facility and year.',
  },
};

async function savePeriodic(entityType, record) {
  requireActor(PERMISSION.MONITORING_ENTER, 'entering v2 records');
  const spec = PERIODIC[entityType];
  const period = String(record[spec.periodField] ?? '');
  if (!record.facilityId || !spec.pattern.test(period)) throw new Error(spec.message);

  const existing = record.id ? await spec.table().get(record.id) : null;
  // A verified record is frozen: its values may only change through a logged
  // correction, so a plain save must not quietly rewrite them.
  if (requiresCorrection(existing)) {
    throw new Error('This record is verified. Use "Log a correction" to change a verified value.');
  }
  if (existing && record.status && record.status !== existing.status && !canTransition(existing.status, record.status)) {
    throw new Error(`Cannot move a ${existing.status} record to ${record.status}.`);
  }

  const duplicate = await spec.table().where(spec.index).equals([record.facilityId, period]).first();
  if (duplicate && duplicate.id !== record.id && duplicate.status !== RECORD_STATUS.SUPERSEDED) throw new Error(spec.duplicate);

  const next = {
    ...record, id: record.id || id(spec.prefix), values: stripUnsafeFields(record.values),
    status: record.status || existing?.status || RECORD_STATUS.DRAFT,
    updatedAt: now(), createdAt: existing?.createdAt || record.createdAt || now(),
    createdBy: existing?.createdBy ?? currentActorName(),
    submittedBy: (record.status === RECORD_STATUS.SUBMITTED)
      ? (existing?.submittedBy ?? currentActorName()) : (existing?.submittedBy ?? null),
  };
  await spec.table().put(next);
  await audit(entityType, next.id, next.status, { [spec.periodField]: period, facilityId: next.facilityId });
  return next;
}

export const saveQuarterlyQuality = record => savePeriodic('quarterlyQuality', record);
export const saveAnnualIndicators = record => savePeriodic('annualIndicators', record);

export const listQuarterlyQuality = facilityId => (facilityId
  ? db.misV2QuarterlyQuality.where('facilityId').equals(facilityId).toArray()
  : db.misV2QuarterlyQuality.toArray());
export const listAnnualIndicators = facilityId => (facilityId
  ? db.misV2AnnualIndicators.where('facilityId').equals(facilityId).toArray()
  : db.misV2AnnualIndicators.toArray());
export const listPdsaCycles = facilityId => (facilityId
  ? db.misV2PdsaCycles.where('facilityId').equals(facilityId).toArray()
  : db.misV2PdsaCycles.toArray());
export const listCorrections = entityId => (entityId
  ? db.misV2Corrections.where('entityId').equals(entityId).toArray()
  : db.misV2Corrections.toArray());

const TABLES = {
  quarterlyQuality: () => db.misV2QuarterlyQuality,
  annualIndicators: () => db.misV2AnnualIndicators,
  pdsa: () => db.misV2PdsaCycles,
};

/**
 * The district review decision. Verifying stamps a named reviewer; returning
 * requires a reason the facility can act on. Neither is possible anonymously.
 */
export async function reviewRecord({ entityType, entityId, decision, reviewer, note }) {
  const table = TABLES[entityType]?.(); if (!table) throw new Error(`Unknown record type: ${entityType}`);
  if (!String(reviewer || '').trim()) throw new Error('A named reviewer is required to record a review decision.');
  const record = await table.get(entityId); if (!record) throw new Error('Record not found.');
  requireActorReview(record);

  const target = decision === 'verify' ? RECORD_STATUS.VERIFIED : RECORD_STATUS.RETURNED;
  if (target === RECORD_STATUS.RETURNED && !String(note || '').trim()) {
    throw new Error('Explain what needs correcting when returning a record.');
  }
  if (!canTransition(record.status, target)) throw new Error(`Cannot ${decision} a ${record.status} record.`);

  const verification = target === RECORD_STATUS.VERIFIED
    ? makeVerification({ state: VERIFICATION.VERIFIED, by: reviewer, note, method: 'district_review' })
    : null;
  const patch = {
    status: target, updatedAt: now(),
    reviewedBy: reviewer.trim(), reviewedAt: now(), reviewNote: String(note || '').trim() || null,
    ...(verification ? { verification, verifiedBy: verification.by, verifiedAt: verification.at } : {}),
  };
  await table.update(entityId, patch);
  await audit(entityType, entityId, target, { reviewer: reviewer.trim(), note: patch.reviewNote });
  return table.get(entityId);
}

export async function savePdsaCycle(record) {
  requireActor(PERMISSION.MONITORING_ENTER, 'entering a PDSA cycle');
  if (!record.facilityId || !String(record.problemStatement || '').trim() || !String(record.changeIdea || '').trim()) throw new Error('Facility, problem statement and change idea are required.');
  const existing = record.id ? await db.misV2PdsaCycles.get(record.id) : null;
  const next = { ...record, id: record.id || id('pdsa'), projectId: record.projectId || existing?.projectId || id('PDSA'), values: stripUnsafeFields(record.values), status: record.status || 'draft', updatedAt: now(), createdAt: existing?.createdAt || record.createdAt || now() };
  await db.misV2PdsaCycles.put(next); await audit('pdsa', next.id, next.status); return next;
}

export async function verifyMonthlyReport(reportId, reviewer) {
  if (!String(reviewer || '').trim()) throw new Error('District reviewer name is required to verify a report.');
  const report = await db.monthlyServiceReports.get(reportId); if (!report) throw new Error('Monthly report not found.');
  requireActorReview(report);
  const verification = makeVerification({ state: VERIFICATION.VERIFIED, by: reviewer, method: 'district_review' });
  await db.monthlyServiceReports.update(reportId, {
    status: 'verified', verification,
    values: { ...(report.values || {}), Data_Verified: 'Verified' },   // workbook mirror
    verifiedBy: verification.by, verifiedAt: verification.at, updatedAt: now(),
  });
  await audit('monthlyReport', reportId, 'verified', { reviewer: reviewer.trim() });
  return db.monthlyServiceReports.get(reportId);
}

export async function logCorrection({ entityType, entityId, facilityId, field, previousValue, nextValue, reason, correctedBy, approvedBy }) {
  if (!String(reason || '').trim() || !String(correctedBy || '').trim() || !String(approvedBy || '').trim()) throw new Error('Reason, correcting officer and approver are required for an auditable correction.');
  const rec = { id: id('corr'), entityType, entityId, facilityId, field, previousValue, nextValue, reason: reason.trim(), correctedBy: correctedBy.trim(), approvedBy: approvedBy.trim(), at: now() };
  await db.misV2Corrections.put(rec); await audit(entityType, entityId, 'correction_logged', { field }); return rec;
}

/**
 * Change a verified record's values through the audit trail. The correction
 * rows and the record update land in one transaction, so a value can never
 * change without the matching "who, why and who approved it" record.
 */
export async function applyCorrection({ entityType, entityId, nextValues, reason, correctedBy, approvedBy }) {
  requireActor(PERMISSION.CORRECTION_APPROVE, 'approving a correction to verified data');
  const table = TABLES[entityType]?.(); if (!table) throw new Error(`Unknown record type: ${entityType}`);
  if (!String(reason || '').trim() || !String(correctedBy || '').trim() || !String(approvedBy || '').trim()) {
    throw new Error('Reason, correcting officer and approver are required for an auditable correction.');
  }
  const record = await table.get(entityId); if (!record) throw new Error('Record not found.');
  const safe = stripUnsafeFields(nextValues);
  const changes = diffValues(record.values || {}, safe);
  if (!changes.length) throw new Error('Nothing changed — a correction must record an actual change.');

  const at = now();
  const rows = changes.map(c => ({
    id: id('corr'), entityType, entityId, facilityId: record.facilityId, ...c,
    reason: reason.trim(), correctedBy: correctedBy.trim(), approvedBy: approvedBy.trim(), at,
  }));
  await db.transaction('rw', [table, db.misV2Corrections, db.misV2ApprovalEvents], async () => {
    await db.misV2Corrections.bulkPut(rows);
    await table.update(entityId, { values: { ...(record.values || {}), ...safe }, updatedAt: at, lastCorrectedAt: at });
    await db.misV2ApprovalEvents.add({
      entityType, entityId, action: 'corrected', at,
      detail: { fields: changes.map(c => c.field), reason: reason.trim(), correctedBy: correctedBy.trim(), approvedBy: approvedBy.trim() },
    });
  });
  return { record: await table.get(entityId), corrections: rows };
}

/**
 * The verified clean-data boundary: only district-verified rows whose own
 * Data_Verified field is affirmative. See mis-v2-rules.js for the vocabulary —
 * the app stores `Verified`, not `Yes`, so matching on 'Yes' alone would
 * silently return nothing.
 */
export async function getCleanMonthlyReports() {
  return (await db.monthlyServiceReports.toArray()).filter(isCleanMonthlyReport);
}

/** Same boundary, but reporting why each excluded row did not qualify. */
export async function getMonthlyReportCleanliness() {
  return partitionByCleanliness(await db.monthlyServiceReports.toArray());
}
