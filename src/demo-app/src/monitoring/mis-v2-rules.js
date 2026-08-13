// PURE rules for the MIS v2 verified-data boundary. No Dexie, no JSON imports.
//
// The boundary reads ONE canonical verification state (see verification.js).
// It no longer compares display strings, so the v1.1 form vocabulary and the
// v2 workbook vocabulary can never diverge into a silent mismatch again.
import { readVerification, VERIFICATION } from './verification.js';

export { VERIFICATION };

/** Has this record been verified, whatever vocabulary it was written in? */
export function isVerifiedValue(value) {
  // Kept for callers holding a bare field value rather than a record.
  return readVerification({ verificationStatus: value }).isVerified;
}

/**
 * A monthly report is "clean" only when BOTH gates pass:
 *   1. district review moved it to status `verified`, and
 *   2. the record's own verification state is `verified`, with a named reviewer.
 * Draft, submitted, rejected and superseded rows never qualify.
 */
export function isCleanMonthlyReport(report) {
  if (!report) return false;
  if (report.status !== 'verified') return false;
  const v = readVerification(report);
  if (!v.isVerified) return false;
  // A verification with no reviewer is not auditable, so it is not clean.
  return Boolean(v.by && String(v.by).trim());
}

/**
 * Lifecycle shared by the v2 entry records (quarterly quality, annual
 * indicators, PDSA cycles). Entry staff own `draft` and `submitted`; only a
 * district reviewer moves a record to `verified` or back to `returned`.
 */
export const RECORD_STATUS = {
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  VERIFIED: 'verified',
  RETURNED: 'returned',
  SUPERSEDED: 'superseded',
};

export const RECORD_STATUS_LABELS = {
  draft: { en: 'Draft', ar: 'مسودة' },
  submitted: { en: 'Submitted for review', ar: 'مُرسل للمراجعة' },
  verified: { en: 'Verified', ar: 'مُعتمد' },
  returned: { en: 'Returned for correction', ar: 'مُعاد للتصحيح' },
  superseded: { en: 'Superseded', ar: 'مُستبدل' },
};

const TRANSITIONS = {
  draft: ['submitted', 'superseded'],
  submitted: ['verified', 'returned', 'draft', 'superseded'],
  returned: ['submitted', 'draft', 'superseded'],
  verified: ['superseded'],
  superseded: [],
};

/** Is this lifecycle move allowed? Verified records are frozen by design. */
export function canTransition(from, to) {
  if (!from) return to === RECORD_STATUS.DRAFT || to === RECORD_STATUS.SUBMITTED;
  return (TRANSITIONS[from] || []).includes(to);
}

/**
 * A verified record may not be edited in place — its values are the ones the
 * district signed off on. Changing one requires an auditable correction.
 */
export function requiresCorrection(record) {
  return record?.status === RECORD_STATUS.VERIFIED;
}

/** Which fields actually changed between two value maps. */
export function diffValues(previous = {}, next = {}) {
  const keys = new Set([...Object.keys(previous || {}), ...Object.keys(next || {})]);
  const changes = [];
  for (const key of keys) {
    const a = previous?.[key]; const b = next?.[key];
    const blank = v => v === null || v === undefined || v === '';
    if (blank(a) && blank(b)) continue;
    if (String(a ?? '') !== String(b ?? '')) changes.push({ field: key, previousValue: a ?? null, nextValue: b ?? null });
  }
  return changes;
}

/** Split reports into clean and excluded, explaining every exclusion. */
export function partitionByCleanliness(reports = []) {
  const clean = []; const excluded = [];
  for (const r of reports) {
    if (isCleanMonthlyReport(r)) { clean.push(r); continue; }
    const v = readVerification(r);
    const reason = r?.status !== 'verified'
      ? `status is "${r?.status ?? 'missing'}", not verified`
      : !v.state ? 'no verification state recorded'
      : !v.isVerified ? `verification state is "${v.state}"`
      : 'verified but no reviewer recorded';
    excluded.push({ report: r, reason });
  }
  return { clean, excluded, cleanCount: clean.length, excludedCount: excluded.length };
}
