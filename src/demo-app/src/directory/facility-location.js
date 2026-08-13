// PURE rules for governed facility-location capture. No Dexie, no React.
//
// Design invariant: a captured coordinate NEVER overwrites the source record.
// Observations accumulate in their own table and only become a facility's
// active location after a human review. Three kinds of position stay visibly
// distinct for the whole lifetime of the record:
//
//   source_workbook      — supplied by the Ministry workbook (18 facilities)
//   verified_observation — captured in the field and reviewed by a named person
//   municipality_centre  — an approximation, never a facility position
//
// Nothing here mutates a directory record.

export const LOCATION_STATUS = {
  PROPOSED: 'proposed',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
  SUPERSEDED: 'superseded',
};

export const CAPTURE_METHOD = {
  DEVICE: 'device_gps',
  MANUAL: 'manual_entry',
  CSV: 'csv_batch',
};

export const METHOD_LABELS = {
  [CAPTURE_METHOD.DEVICE]: { en: 'Device GPS', ar: 'تحديد بالجهاز' },
  [CAPTURE_METHOD.MANUAL]: { en: 'Manual entry', ar: 'إدخال يدوي' },
  [CAPTURE_METHOD.CSV]: { en: 'CSV batch', ar: 'استيراد دفعة' },
};

export const LOCATION_SOURCE = {
  SOURCE_WORKBOOK: 'source_workbook',
  VERIFIED_OBSERVATION: 'verified_observation',
  MUNICIPALITY_CENTRE: 'municipality_centre',
  NONE: 'none',
};

export const SOURCE_LABELS = {
  [LOCATION_SOURCE.SOURCE_WORKBOOK]: { en: 'Workbook-supplied', ar: 'من ملف المصدر' },
  [LOCATION_SOURCE.VERIFIED_OBSERVATION]: { en: 'Field-verified', ar: 'مُتحقَّق ميدانياً' },
  [LOCATION_SOURCE.MUNICIPALITY_CENTRE]: { en: 'Municipality centre (approximate)', ar: 'مركز البلدية (تقريبي)' },
  [LOCATION_SOURCE.NONE]: { en: 'No location', ar: 'لا يوجد موقع' },
};

// Libya's national bounding box. Anything outside is refused outright.
export const LIBYA_BOUNDS = { latMin: 19.5, latMax: 33.5, lonMin: 9.0, lonMax: 25.5 };

// Accuracy policy, in metres.
export const ACCURACY = { good: 25, acceptable: 50, warnAbove: 100 };

// Two facilities closer than this are flagged as a possible duplicate location.
export const DUPLICATE_RADIUS_M = 50;

const num = v => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Great-circle distance in metres. */
export function distanceMetres(aLat, aLon, bLat, bLon) {
  const R = 6371000;
  const toRad = d => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(s))));
}

/**
 * Validate a proposed coordinate. Returns { valid, errors, warnings }.
 * Errors block acceptance; warnings require a reviewer's judgement.
 *
 * `regionBounds` is the workbook's per-region box (Data_Validation GPS_BOUNDS).
 * `others` are the active locations of other facilities, for duplicate checks.
 */
export function validateLocation({ latitude, longitude, accuracyMetres = null, region = null,
  regionBounds = [], others = [], facilityId = null }) {
  const errors = []; const warnings = [];
  const lat = num(latitude); const lon = num(longitude);

  if (lat === null || lon === null) {
    errors.push({ code: 'missing_coordinates', message: 'Latitude and longitude are both required' });
    return { valid: false, errors, warnings };
  }
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    errors.push({ code: 'not_a_coordinate', message: 'Values are outside the valid latitude/longitude range' });
    return { valid: false, errors, warnings };
  }
  // A very common field error: latitude and longitude entered the wrong way round.
  const insideLibya = lat >= LIBYA_BOUNDS.latMin && lat <= LIBYA_BOUNDS.latMax
    && lon >= LIBYA_BOUNDS.lonMin && lon <= LIBYA_BOUNDS.lonMax;
  if (!insideLibya) {
    const swapped = lon >= LIBYA_BOUNDS.latMin && lon <= LIBYA_BOUNDS.latMax
      && lat >= LIBYA_BOUNDS.lonMin && lat <= LIBYA_BOUNDS.lonMax;
    errors.push({
      code: 'outside_libya',
      message: swapped
        ? 'Outside Libya — latitude and longitude look swapped'
        : `Outside Libya (${LIBYA_BOUNDS.latMin}–${LIBYA_BOUNDS.latMax} lat, ${LIBYA_BOUNDS.lonMin}–${LIBYA_BOUNDS.lonMax} lon)`,
      swapped,
    });
  }

  // Regional consistency, using the workbook's own per-region boxes.
  if (region && regionBounds.length) {
    const b = regionBounds.find(x => x.region === region);
    if (b && (lat < b.latMin || lat > b.latMax || lon < b.lonMin || lon > b.lonMax)) {
      warnings.push({
        code: 'outside_region_bounds',
        message: `Inside Libya but outside the ${region} bounds (${b.latMin}–${b.latMax}, ${b.lonMin}–${b.lonMax}) — confirm the facility's region`,
      });
    }
  }

  const acc = num(accuracyMetres);
  if (acc === null) {
    warnings.push({ code: 'accuracy_unknown', message: 'No accuracy recorded — a reviewer cannot judge how precise this is' });
  } else if (acc < 0) {
    errors.push({ code: 'accuracy_negative', message: 'Accuracy cannot be negative' });
  } else if (acc > ACCURACY.warnAbove) {
    warnings.push({ code: 'accuracy_poor', message: `Accuracy ${acc} m is worse than the ${ACCURACY.warnAbove} m threshold — recapture closer to the entrance` });
  } else if (acc > ACCURACY.acceptable) {
    warnings.push({ code: 'accuracy_marginal', message: `Accuracy ${acc} m exceeds the ${ACCURACY.acceptable} m target` });
  }

  // Possible duplicate: another facility already sits on this spot.
  for (const o of others) {
    if (!o || o.facilityId === facilityId) continue;
    const oLat = num(o.latitude); const oLon = num(o.longitude);
    if (oLat === null || oLon === null) continue;
    const d = distanceMetres(lat, lon, oLat, oLon);
    if (d <= DUPLICATE_RADIUS_M) {
      warnings.push({
        code: 'possible_duplicate_location',
        message: `${d} m from ${o.nameAr || o.nameEn || o.facilityId} — confirm these are genuinely different facilities`,
        otherFacilityId: o.facilityId, distanceMetres: d,
      });
    }
  }

  return { valid: errors.length === 0, errors, warnings, latitude: lat, longitude: lon, accuracyMetres: acc };
}

/** Build an observation record. Never writes; the caller persists it. */
export function makeLocationObservation({
  facilityId, latitude, longitude, accuracyMetres = null, method, collector,
  capturedAt = null, evidence = null, notes = null, sourceRef = null,
}) {
  if (!facilityId) throw new Error('A location observation must belong to a directory facility.');
  if (!Object.values(CAPTURE_METHOD).includes(method)) throw new Error(`Unknown capture method "${method}".`);
  if (!String(collector ?? '').trim()) throw new Error('A location observation must record who captured it.');
  return {
    facilityId,
    latitude: num(latitude), longitude: num(longitude),
    accuracyMetres: num(accuracyMetres),
    method, collector: String(collector).trim(),
    capturedAt: capturedAt || new Date().toISOString(),
    evidence: evidence ? String(evidence).trim() : null,
    notes: notes ? String(notes).trim() : null,
    sourceRef,
    status: LOCATION_STATUS.PROPOSED,
    reviewer: null, reviewedAt: null, reviewNote: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
}

/**
 * Resolve which position a facility should display, and say plainly where it
 * came from. A verified field observation outranks the workbook coordinate;
 * the municipality centre is only ever a labelled fallback.
 */
export function resolveFacilityLocation(facility, observations = [], municipality = null) {
  const verified = observations
    .filter(o => o.facilityId === facility.id && o.status === LOCATION_STATUS.VERIFIED)
    .sort((a, b) => String(b.reviewedAt ?? b.capturedAt).localeCompare(String(a.reviewedAt ?? a.capturedAt)))[0];
  if (verified) {
    return {
      latitude: verified.latitude, longitude: verified.longitude,
      source: LOCATION_SOURCE.VERIFIED_OBSERVATION,
      accuracyMetres: verified.accuracyMetres, observationId: verified.id,
      reviewer: verified.reviewer, reviewedAt: verified.reviewedAt,
      approximate: false,
    };
  }
  if (num(facility.latitude) !== null && num(facility.longitude) !== null) {
    return {
      latitude: num(facility.latitude), longitude: num(facility.longitude),
      source: LOCATION_SOURCE.SOURCE_WORKBOOK,
      accuracyMetres: null,
      sourceRef: facility.coordinateSource ?? null,
      approximate: false,
    };
  }
  if (municipality && num(municipality.latitude) !== null) {
    return {
      latitude: num(municipality.latitude), longitude: num(municipality.longitude),
      source: LOCATION_SOURCE.MUNICIPALITY_CENTRE,
      accuracyMetres: null, approximate: true,
      municipalityId: municipality.id,
    };
  }
  return { latitude: null, longitude: null, source: LOCATION_SOURCE.NONE, approximate: false };
}

/** Directory/map filter buckets for location state. */
export const LOCATION_FILTERS = {
  ALL: '',
  MISSING: 'missing_gps',
  PROPOSED: 'proposed',
  VERIFIED: 'verified',
  NEEDS_REVIEW: 'needs_review',
  SOURCE_ONLY: 'source_only',
  APPROXIMATE: 'approximate_only',
};

export const LOCATION_FILTER_LABELS = {
  [LOCATION_FILTERS.MISSING]: { en: 'Missing GPS', ar: 'بلا إحداثيات' },
  [LOCATION_FILTERS.PROPOSED]: { en: 'Proposed', ar: 'مقترحة' },
  [LOCATION_FILTERS.VERIFIED]: { en: 'Field-verified', ar: 'مُتحقَّقة ميدانياً' },
  [LOCATION_FILTERS.NEEDS_REVIEW]: { en: 'Needs review', ar: 'تحتاج مراجعة' },
  [LOCATION_FILTERS.SOURCE_ONLY]: { en: 'Workbook coordinate only', ar: 'إحداثيات المصدر فقط' },
  [LOCATION_FILTERS.APPROXIMATE]: { en: 'Municipality approximation only', ar: 'تقريب البلدية فقط' },
};

/** Does a facility match a location filter, given its observations? */
export function matchesLocationFilter(filter, facility, observations = [], municipality = null) {
  if (!filter) return true;
  const own = observations.filter(o => o.facilityId === facility.id);
  const resolved = resolveFacilityLocation(facility, observations, municipality);
  switch (filter) {
    case LOCATION_FILTERS.MISSING:
      return resolved.source === LOCATION_SOURCE.NONE
        || resolved.source === LOCATION_SOURCE.MUNICIPALITY_CENTRE;
    case LOCATION_FILTERS.PROPOSED:
      return own.some(o => o.status === LOCATION_STATUS.PROPOSED);
    case LOCATION_FILTERS.VERIFIED:
      return resolved.source === LOCATION_SOURCE.VERIFIED_OBSERVATION;
    case LOCATION_FILTERS.NEEDS_REVIEW:
      return own.some(o => o.status === LOCATION_STATUS.PROPOSED);
    case LOCATION_FILTERS.SOURCE_ONLY:
      return resolved.source === LOCATION_SOURCE.SOURCE_WORKBOOK;
    case LOCATION_FILTERS.APPROXIMATE:
      return resolved.source === LOCATION_SOURCE.MUNICIPALITY_CENTRE;
    default:
      return true;
  }
}

/** Roll-up for the directory overview. */
export function locationCoverage(facilities, observations = [], municipalityById = new Map()) {
  const c = { total: facilities.length, verified: 0, sourceOnly: 0, approximate: 0, none: 0, proposedPending: 0, rejected: 0 };
  const pendingByFacility = new Set(observations
    .filter(o => o.status === LOCATION_STATUS.PROPOSED).map(o => o.facilityId));
  c.rejected = observations.filter(o => o.status === LOCATION_STATUS.REJECTED).length;
  for (const f of facilities) {
    const r = resolveFacilityLocation(f, observations, municipalityById.get(f.municipalityId));
    if (r.source === LOCATION_SOURCE.VERIFIED_OBSERVATION) c.verified++;
    else if (r.source === LOCATION_SOURCE.SOURCE_WORKBOOK) c.sourceOnly++;
    else if (r.source === LOCATION_SOURCE.MUNICIPALITY_CENTRE) c.approximate++;
    else c.none++;
    if (pendingByFacility.has(f.id)) c.proposedPending++;
  }
  return c;
}
