// MIS v2 workflow helpers. v2 is an additive contract over Monitoring v1.1.
import { db } from '../db.js';
import v2Schema from './data/mis-v2-schema.json';
import v2Manifest from './data/mis-v2-manifest.json';
import { isCleanMonthlyReport, partitionByCleanliness, isVerifiedValue } from './mis-v2-rules.js';
import { makeVerification, readVerification, VERIFICATION } from './verification.js';

export { v2Schema, v2Manifest };
export { isCleanMonthlyReport, partitionByCleanliness, isVerifiedValue };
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

export async function saveQuarterlyQuality(record) {
  const safe = stripUnsafeFields(record.values);
  if (!record.facilityId || !/^\d{4}-Q[1-4]$/.test(record.reportingQuarter || '')) throw new Error('Facility and reporting quarter (YYYY-Qn) are required.');
  const duplicate = await db.misV2QuarterlyQuality.where('[facilityId+reportingQuarter]').equals([record.facilityId, record.reportingQuarter]).first();
  if (duplicate && duplicate.id !== record.id && duplicate.status !== 'superseded') throw new Error('An active quarterly-quality record already exists for this facility and quarter.');
  const next = { ...record, id: record.id || id('qtr'), values: safe, status: record.status || 'draft', updatedAt: now(), createdAt: record.createdAt || now() };
  await db.misV2QuarterlyQuality.put(next); await audit('quarterlyQuality', next.id, next.status); return next;
}

export async function savePdsaCycle(record) {
  if (!record.facilityId || !String(record.problemStatement || '').trim() || !String(record.changeIdea || '').trim()) throw new Error('Facility, problem statement and change idea are required.');
  const next = { ...record, id: record.id || id('pdsa'), projectId: record.projectId || id('PDSA'), status: record.status || 'draft', updatedAt: now(), createdAt: record.createdAt || now() };
  await db.misV2PdsaCycles.put(next); await audit('pdsa', next.id, next.status); return next;
}

export async function verifyMonthlyReport(reportId, reviewer) {
  if (!String(reviewer || '').trim()) throw new Error('District reviewer name is required to verify a report.');
  const report = await db.monthlyServiceReports.get(reportId); if (!report) throw new Error('Monthly report not found.');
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
