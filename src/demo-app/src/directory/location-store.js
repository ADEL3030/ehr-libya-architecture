// Dexie access for governed facility-location capture.
//
// INVARIANT: this module never writes to the `facilities` table. A captured
// coordinate is an observation with its own lifecycle; the directory's
// source-imported record and its provenance stay exactly as imported.
import { db } from '../db.js';
import {
  LOCATION_STATUS, CAPTURE_METHOD, makeLocationObservation, validateLocation,
  resolveFacilityLocation, locationCoverage, matchesLocationFilter, distanceMetres,
} from './facility-location.js';

export {
  LOCATION_STATUS, CAPTURE_METHOD, validateLocation, resolveFacilityLocation,
  locationCoverage, matchesLocationFilter, distanceMetres,
};

const uid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `loc-${Date.now().toString(36)}-${n++}`);
let n = 0;
const now = () => new Date().toISOString();

export const listObservations = () => db.facilityLocationObservations.toArray();
export const listObservationsFor = fid =>
  db.facilityLocationObservations.where('facilityId').equals(fid).toArray();
export const listPendingReview = () =>
  db.facilityLocationObservations.where('status').equals(LOCATION_STATUS.PROPOSED).toArray();

/** The active positions of every other facility, for duplicate detection. */
async function otherActiveLocations(facilities, excludeFacilityId) {
  const obs = await listObservations();
  const out = [];
  for (const f of facilities) {
    if (f.id === excludeFacilityId) continue;
    const r = resolveFacilityLocation(f, obs, null);
    if (r.latitude !== null && !r.approximate) {
      out.push({ facilityId: f.id, latitude: r.latitude, longitude: r.longitude, nameAr: f.nameAr, nameEn: f.nameEn });
    }
  }
  return out;
}

/**
 * Record a PROPOSED observation. Validation errors block the write; warnings
 * are stored with the record so the reviewer sees exactly what to check.
 * Always lands as `proposed` — capture alone never sets a facility's location.
 */
export async function proposeLocation({ facility, latitude, longitude, accuracyMetres,
  method, collector, evidence = null, notes = null, sourceRef = null, facilities = [], regionBounds = [] }) {
  const others = await otherActiveLocations(facilities, facility.id);
  const check = validateLocation({
    latitude, longitude, accuracyMetres, region: facility.monitoringRegion ?? facility.region ?? null,
    regionBounds, others, facilityId: facility.id,
  });
  if (!check.valid) {
    const err = new Error(check.errors.map(e => e.message).join('; '));
    err.validation = check;
    throw err;
  }
  const rec = {
    ...makeLocationObservation({
      facilityId: facility.id, latitude: check.latitude, longitude: check.longitude,
      accuracyMetres: check.accuracyMetres, method, collector, evidence, notes, sourceRef,
    }),
    id: uid(),
    facilitySnapshot: {
      sourceFacilityCode: facility.sourceFacilityCode ?? null,
      nameAr: facility.nameAr ?? null, nameEn: facility.nameEn ?? null,
      municipalityId: facility.municipalityId ?? null, region: facility.region ?? null,
    },
    validationWarnings: check.warnings,
  };
  await db.facilityLocationObservations.put(rec);
  await audit(rec.id, 'proposed', { method, collector, warnings: check.warnings.length });
  return rec;
}

/**
 * Accept an observation as the facility's active location. Requires a named
 * reviewer. Any previously verified observation for the same facility is
 * superseded, never deleted.
 */
export async function verifyLocation(observationId, { reviewer, note = null }) {
  if (!String(reviewer ?? '').trim()) throw new Error('Verifying a location requires a named reviewer.');
  const rec = await db.facilityLocationObservations.get(observationId);
  if (!rec) throw new Error('Observation not found.');
  if (rec.status === LOCATION_STATUS.VERIFIED) return rec;
  const siblings = await db.facilityLocationObservations
    .where('[facilityId+status]').equals([rec.facilityId, LOCATION_STATUS.VERIFIED]).toArray();
  await db.transaction('rw', db.facilityLocationObservations, async () => {
    for (const s of siblings) {
      await db.facilityLocationObservations.update(s.id, {
        status: LOCATION_STATUS.SUPERSEDED, supersededBy: observationId, updatedAt: now(),
      });
    }
    await db.facilityLocationObservations.update(observationId, {
      status: LOCATION_STATUS.VERIFIED, reviewer: String(reviewer).trim(),
      reviewedAt: now(), reviewNote: note ? String(note).trim() : null, updatedAt: now(),
    });
  });
  for (const s of siblings) await audit(s.id, 'superseded', { by: observationId });
  await audit(observationId, 'verified', { reviewer: String(reviewer).trim(), note });
  return db.facilityLocationObservations.get(observationId);
}

export async function rejectLocation(observationId, { reviewer, reason }) {
  if (!String(reviewer ?? '').trim()) throw new Error('Rejecting a location requires a named reviewer.');
  if (!String(reason ?? '').trim()) throw new Error('Rejecting a location requires a reason.');
  await db.facilityLocationObservations.update(observationId, {
    status: LOCATION_STATUS.REJECTED, reviewer: String(reviewer).trim(),
    reviewedAt: now(), reviewNote: String(reason).trim(), updatedAt: now(),
  });
  await audit(observationId, 'rejected', { reviewer: String(reviewer).trim(), reason });
  return db.facilityLocationObservations.get(observationId);
}

/**
 * Batch CSV proposal. Dry-run first: nothing is written unless commit is true.
 * Expected columns: Facility_ID, Latitude, Longitude, Accuracy_Metres, Collector, Evidence, Notes.
 */
export async function importLocationCsv({ rows, facilities, regionBounds = [], collector, commit = false }) {
  const obs = await listObservations();
  const results = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNumber = i + 2;
    const code = String(row.Facility_ID ?? '').trim();
    const matches = facilities.filter(f => f.sourceFacilityCode === code);
    if (code === 'EXAMPLE-0001') {
      results.push({ rowNumber, code, action: 'skip', issues: [{ severity: 'info', message: 'Template placeholder row' }] });
      continue;
    }
    if (matches.length !== 1) {
      results.push({
        rowNumber, code, action: 'reject',
        issues: [{ severity: 'error', message: matches.length === 0
          ? `No directory facility carries code ${code || '(blank)'}`
          : `Code ${code} matches ${matches.length} directory records — resolve the mapping first` }],
      });
      continue;
    }
    const facility = matches[0];
    const others = [];
    for (const f of facilities) {
      if (f.id === facility.id) continue;
      const r = resolveFacilityLocation(f, obs, null);
      if (r.latitude !== null && !r.approximate) others.push({ facilityId: f.id, latitude: r.latitude, longitude: r.longitude, nameAr: f.nameAr });
    }
    const check = validateLocation({
      latitude: row.Latitude, longitude: row.Longitude, accuracyMetres: row.Accuracy_Metres,
      region: facility.region, regionBounds, others, facilityId: facility.id,
    });
    const issues = [
      ...check.errors.map(e => ({ severity: 'error', message: e.message })),
      ...check.warnings.map(w => ({ severity: 'warning', message: w.message })),
    ];
    results.push({
      rowNumber, code, facilityId: facility.id,
      facilityName: facility.nameAr ?? facility.nameEn,
      action: check.valid ? 'propose' : 'reject', issues, check,
      row,
    });
  }

  const accepted = results.filter(r => r.action === 'propose');
  if (!commit) {
    return { committed: false, rowsRead: rows.length, accepted: accepted.length,
      rejected: results.filter(r => r.action === 'reject').length,
      skipped: results.filter(r => r.action === 'skip').length, results };
  }
  if (!String(collector ?? '').trim()) throw new Error('A collector name is required to import locations.');
  let written = 0;
  for (const r of accepted) {
    const facility = facilities.find(f => f.id === r.facilityId);
    await proposeLocation({
      facility, latitude: r.check.latitude, longitude: r.check.longitude,
      accuracyMetres: r.check.accuracyMetres, method: CAPTURE_METHOD.CSV,
      collector, evidence: r.row.Evidence ?? null, notes: r.row.Notes ?? null,
      sourceRef: { importRow: r.rowNumber }, facilities, regionBounds,
    });
    written++;
  }
  return { committed: true, rowsRead: rows.length, accepted: accepted.length, written,
    rejected: results.filter(r => r.action === 'reject').length,
    skipped: results.filter(r => r.action === 'skip').length, results,
    note: 'Imported rows are PROPOSED. Each still needs a reviewer before it becomes a facility location.' };
}

async function audit(observationId, action, detail = null) {
  return db.monitoringAuditEvents.add({
    entityType: 'facilityLocation', entityId: observationId, action, detail, at: now(),
  });
}
