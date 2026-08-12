// PURE rules for the MIS v2 verified-data boundary. No Dexie, no JSON imports,
// so this is directly unit-testable.
//
// Vocabulary note: the v2 workbook binds Data_Verified to a Yes/No list, but
// the app stores the `L_Verify` vocabulary the glossary defines — Verified /
// Reported only / Not assessed. Both are accepted here so a row keyed in the
// app and a row imported from the workbook are judged the same way. Anything
// else — including a blank — is NOT clean.
export const VERIFIED_VALUES = ['Verified', 'Yes'];
export const UNVERIFIED_VALUES = ['Reported only', 'Not assessed', 'No'];

/** Has the verification field been answered affirmatively? */
export function isVerifiedValue(value) {
  if (value === null || value === undefined) return false;
  return VERIFIED_VALUES.includes(String(value).trim());
}

/**
 * A monthly report is "clean" only when BOTH gates pass:
 *   1. the district review moved it to status `verified`, and
 *   2. the row itself records an affirmative Data_Verified value.
 * Draft, submitted, rejected and superseded rows never qualify.
 */
export function isCleanMonthlyReport(report) {
  if (!report) return false;
  if (report.status !== 'verified') return false;
  return isVerifiedValue(report.values?.Data_Verified);
}

/** Split a set of reports into clean and excluded, with the reason for each exclusion. */
export function partitionByCleanliness(reports = []) {
  const clean = []; const excluded = [];
  for (const r of reports) {
    if (isCleanMonthlyReport(r)) { clean.push(r); continue; }
    const reason = r?.status !== 'verified'
      ? `status is "${r?.status ?? 'missing'}", not verified`
      : `Data_Verified is "${r?.values?.Data_Verified ?? 'blank'}"`;
    excluded.push({ report: r, reason });
  }
  return { clean, excluded, cleanCount: clean.length, excludedCount: excluded.length };
}
