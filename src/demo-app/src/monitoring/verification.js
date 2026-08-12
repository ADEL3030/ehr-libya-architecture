// ONE canonical verification state for every monitoring record.
//
// The problem this replaces: the monthly form wrote the workbook's L_Verify
// display strings ("Verified" / "Reported only" / "Not assessed") while the
// MIS v2 clean layer tested for the v2 workbook's Yes/No vocabulary. Two
// vocabularies for one concept meant a report verified in the UI never
// reached the clean layer, and string matching kept the bug invisible.
//
// From here on, the stored truth is a canonical enum plus audited reviewer
// metadata. Display labels are derived (bilingual), and the workbook's
// strings appear only at the import/export boundary — never in storage,
// never in a comparison.
//
// Pure module: no Dexie, no React, no JSON imports.

export const VERIFICATION = {
  VERIFIED: 'verified',
  REPORTED_ONLY: 'reported_only',
  NOT_ASSESSED: 'not_assessed',
};

export const VERIFICATION_STATES = [VERIFICATION.VERIFIED, VERIFICATION.REPORTED_ONLY, VERIFICATION.NOT_ASSESSED];

export const VERIFICATION_LABELS = {
  [VERIFICATION.VERIFIED]: { en: 'Verified', ar: 'مُتحقَّق منه' },
  [VERIFICATION.REPORTED_ONLY]: { en: 'Reported only', ar: 'مُبلَّغ فقط' },
  [VERIFICATION.NOT_ASSESSED]: { en: 'Not assessed', ar: 'لم يُقيَّم' },
};

/** Workbook display strings, used ONLY when reading or writing a workbook. */
const WORKBOOK_VALUE = {
  [VERIFICATION.VERIFIED]: 'Verified',
  [VERIFICATION.REPORTED_ONLY]: 'Reported only',
  [VERIFICATION.NOT_ASSESSED]: 'Not assessed',
};

// Every spelling either workbook edition uses, folded to the canonical state.
// v1.1 binds Data_Verified to L_Verify; v2.0 binds it to a Yes/No list.
const INBOUND = new Map([
  ['verified', VERIFICATION.VERIFIED],
  ['yes', VERIFICATION.VERIFIED],
  ['y', VERIFICATION.VERIFIED],
  ['true', VERIFICATION.VERIFIED],
  ['reported only', VERIFICATION.REPORTED_ONLY],
  ['reported', VERIFICATION.REPORTED_ONLY],
  ['no', VERIFICATION.REPORTED_ONLY],
  ['n', VERIFICATION.REPORTED_ONLY],
  ['false', VERIFICATION.REPORTED_ONLY],
  ['not assessed', VERIFICATION.NOT_ASSESSED],
  ['unknown', VERIFICATION.NOT_ASSESSED],
  ['not applicable', VERIFICATION.NOT_ASSESSED],
  // Arabic, in case a workbook or paste arrives translated.
  ['مُتحقَّق منه', VERIFICATION.VERIFIED],
  ['متحقق منه', VERIFICATION.VERIFIED],
  ['نعم', VERIFICATION.VERIFIED],
  ['مُبلَّغ فقط', VERIFICATION.REPORTED_ONLY],
  ['مبلغ فقط', VERIFICATION.REPORTED_ONLY],
  ['لا', VERIFICATION.REPORTED_ONLY],
  ['لم يُقيَّم', VERIFICATION.NOT_ASSESSED],
  ['لم يقيم', VERIFICATION.NOT_ASSESSED],
]);

/** Fold any inbound spelling to a canonical state, or null when absent/unrecognised. */
export function toCanonicalVerification(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? VERIFICATION.VERIFIED : VERIFICATION.REPORTED_ONLY;
  const key = String(value).trim().toLowerCase();
  if (!key) return null;
  if (VERIFICATION_STATES.includes(key)) return key;   // already canonical
  return INBOUND.get(key) ?? null;
}

/** Canonical state → the workbook string, for export only. */
export function toWorkbookVerification(state) {
  return WORKBOOK_VALUE[state] ?? '';
}

export function verificationLabel(state, t) {
  const l = VERIFICATION_LABELS[state];
  if (!l) return t ? t('غير مسجَّل', 'Not recorded') : 'Not recorded';
  return t ? t(l.ar, l.en) : l.en;
}

/**
 * Build the audited verification block that gets stored on a record.
 * `by` is required for the VERIFIED state — a verification with no named
 * reviewer is not a verification.
 */
export function makeVerification({ state, by = null, at = null, note = null, method = 'manual' }) {
  const canonical = toCanonicalVerification(state);
  if (!canonical) return null;
  if (canonical === VERIFICATION.VERIFIED && !String(by ?? '').trim()) {
    throw new Error('Marking data as verified requires a named reviewer.');
  }
  return {
    state: canonical,
    isVerified: canonical === VERIFICATION.VERIFIED,
    by: by ? String(by).trim() : null,
    at: at || new Date().toISOString(),
    note: note ? String(note).trim() : null,
    method,
  };
}

/**
 * Read the verification state off a record, tolerating legacy rows.
 * Preference order: the canonical block, then a legacy `verificationStatus`
 * field, then the workbook mirror in `values.Data_Verified`.
 */
export function readVerification(record) {
  if (!record) return { state: null, isVerified: false, by: null, at: null, source: 'missing' };
  if (record.verification?.state) {
    const state = toCanonicalVerification(record.verification.state);
    return { ...record.verification, state, isVerified: state === VERIFICATION.VERIFIED, source: 'canonical' };
  }
  const legacy = toCanonicalVerification(record.verificationStatus)
    ?? toCanonicalVerification(record.values?.Data_Verified);
  return {
    state: legacy,
    isVerified: legacy === VERIFICATION.VERIFIED,
    by: record.verifiedBy ?? null,
    at: record.verifiedAt ?? null,
    note: null,
    source: legacy ? 'legacy' : 'missing',
  };
}

export const isRecordVerified = record => readVerification(record).isVerified;

/**
 * The workbook mirror to keep alongside the canonical block, so a
 * workbook-compatible export needs no special-casing.
 */
export function verificationMirror(verification) {
  return verification?.state ? toWorkbookVerification(verification.state) : '';
}
