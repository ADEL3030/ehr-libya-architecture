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

/**
 * Why a record was kept out of the clean layer. The code is stable and
 * groupable; the prose reason is for a single record's detail line.
 */
export const EXCLUSION = {
  NOT_VERIFIED: 'not_verified',
  NO_STATE: 'no_verification_state',
  NOT_AFFIRMATIVE: 'verification_not_affirmative',
  NO_REVIEWER: 'no_reviewer',
};

export const EXCLUSION_LABELS = {
  not_verified: { en: 'Not verified by the district', ar: 'لم تعتمده المديرية' },
  no_verification_state: { en: 'No verification state recorded', ar: 'لا حالة تحقق مسجلة' },
  verification_not_affirmative: { en: 'Marked reported-only or not assessed', ar: 'مُبلَّغ عنه فقط أو غير مُقيَّم' },
  no_reviewer: { en: 'Verified but no reviewer named', ar: 'معتمد دون مراجع مُسمّى' },
};

/** Split reports into clean and excluded, explaining every exclusion. */
export function partitionByCleanliness(reports = []) {
  const clean = []; const excluded = [];
  for (const r of reports) {
    if (isCleanMonthlyReport(r)) { clean.push(r); continue; }
    const v = readVerification(r);
    const [code, reason] = r?.status !== 'verified'
      ? [EXCLUSION.NOT_VERIFIED, `status is "${r?.status ?? 'missing'}", not verified`]
      : !v.state ? [EXCLUSION.NO_STATE, 'no verification state recorded']
      : !v.isVerified ? [EXCLUSION.NOT_AFFIRMATIVE, `verification state is "${v.state}"`]
      : [EXCLUSION.NO_REVIEWER, 'verified but no reviewer recorded'];
    excluded.push({ report: r, code, reason, status: r?.status ?? null });
  }
  return { clean, excluded, cleanCount: clean.length, excludedCount: excluded.length };
}
