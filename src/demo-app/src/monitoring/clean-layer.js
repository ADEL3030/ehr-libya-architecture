// PURE clean-layer selection. No Dexie, no React, no JSON imports.
//
// One rule, applied everywhere a number is computed: a score may only be
// derived from district-verified data. Unverified records are not deleted or
// hidden — they are counted and reported, so "excluded" never reads as
// "does not exist". The predicate for monthly reports is the one the MIS v2
// boundary already uses, so the two can never diverge into a silent mismatch.
import { isCleanMonthlyReport, partitionByCleanliness, EXCLUSION, EXCLUSION_LABELS } from './mis-v2-rules.js';
import { readVerification } from './verification.js';

export { EXCLUSION, EXCLUSION_LABELS, isCleanMonthlyReport, partitionByCleanliness };

/**
 * An assessment round is clean under the same rule as a monthly report:
 * verified, by somebody named. A round verified by nobody is not auditable,
 * so it cannot carry a published domain score.
 */
export function isCleanRound(round) {
  if (!round || round.status !== 'verified') return false;
  const named = String(round.verifiedBy ?? readVerification(round).by ?? '').trim();
  return Boolean(named);
}

/** Split rounds the same way, so the UI can explain what it left out. */
export function partitionRounds(rounds = []) {
  const clean = []; const excluded = [];
  for (const r of rounds) {
    if (isCleanRound(r)) { clean.push(r); continue; }
    const code = r?.status !== 'verified' ? EXCLUSION.NOT_VERIFIED : EXCLUSION.NO_REVIEWER;
    excluded.push({ round: r, code, status: r?.status ?? null });
  }
  return { clean, excluded, cleanCount: clean.length, excludedCount: excluded.length };
}

const byDateDesc = key => (a, b) => String(b?.[key] ?? '').localeCompare(String(a?.[key] ?? ''));

/** The newest verified round, or null. There is no fallback to a draft. */
export function selectCleanRound(rounds = []) {
  return rounds.filter(isCleanRound).sort(byDateDesc('assessmentDate'))[0] || null;
}

/** Group exclusions by code so a banner can say "3 draft, 1 unnamed reviewer". */
export function summariseExclusions(excluded = []) {
  const byCode = new Map();
  for (const e of excluded) byCode.set(e.code, (byCode.get(e.code) || 0) + 1);
  return [...byCode.entries()]
    .map(([code, count]) => ({ code, count, labels: EXCLUSION_LABELS[code] || { en: code, ar: code } }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Reduce one facility's raw records to the subset a score may be built from,
 * with the provenance of that reduction attached. `scorable` is false when
 * nothing survived: the caller must then publish no score at all, rather than
 * a zero or an average over an empty set.
 */
export function cleanFacilityData({ reports = [], rounds = [] } = {}) {
  const monthly = partitionByCleanliness(reports);
  const roundPart = partitionRounds(rounds);
  const round = selectCleanRound(rounds);
  return {
    reports: monthly.clean,
    round,
    rounds: roundPart.clean.sort(byDateDesc('assessmentDate')),
    provenance: {
      monthly: {
        total: reports.length, clean: monthly.cleanCount, excluded: monthly.excludedCount,
        byReason: summariseExclusions(monthly.excluded),
      },
      rounds: {
        total: rounds.length, clean: roundPart.cleanCount, excluded: roundPart.excludedCount,
        byReason: summariseExclusions(roundPart.excluded),
      },
      scorable: monthly.cleanCount > 0 || roundPart.cleanCount > 0,
    },
  };
}

/**
 * Roll the per-facility provenance up to whatever scope is on screen, so a
 * dashboard can state how much of the picture it is actually showing.
 * `withheld` facilities hold data that no reviewer has verified: they are
 * counted in the denominator, never scored.
 */
export function cleanCoverage(entries = []) {
  const out = {
    facilitiesWithData: 0, facilitiesScored: 0, facilitiesWithheld: 0,
    reportsTotal: 0, reportsClean: 0, reportsExcluded: 0,
    roundsTotal: 0, roundsClean: 0,
    byReason: [], withheldFacilities: [],
  };
  const excluded = [];
  for (const { facility, provenance } of entries) {
    const p = provenance || {};
    const m = p.monthly || { total: 0, clean: 0, excluded: 0, byReason: [] };
    const r = p.rounds || { total: 0, clean: 0, excluded: 0, byReason: [] };
    if (m.total + r.total === 0) continue;
    out.facilitiesWithData += 1;
    out.reportsTotal += m.total; out.reportsClean += m.clean; out.reportsExcluded += m.excluded;
    out.roundsTotal += r.total; out.roundsClean += r.clean;
    if (p.scorable) out.facilitiesScored += 1;
    else {
      out.facilitiesWithheld += 1;
      out.withheldFacilities.push({ facility, pending: m.total + r.total });
    }
    for (const g of [...(m.byReason || []), ...(r.byReason || [])]) {
      for (let i = 0; i < g.count; i++) excluded.push({ code: g.code });
    }
  }
  out.byReason = summariseExclusions(excluded);
  out.percentClean = out.reportsTotal ? Math.round((100 * out.reportsClean) / out.reportsTotal) : null;
  return out;
}
