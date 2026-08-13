// Tests for governed facility-location capture: validation against Libya and
// regional bounds, accuracy policy, duplicate detection, the review lifecycle,
// and the rule that a captured coordinate never becomes a facility's position
// without a named reviewer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCATION_STATUS, CAPTURE_METHOD, LOCATION_SOURCE, LIBYA_BOUNDS, ACCURACY, DUPLICATE_RADIUS_M,
  validateLocation, makeLocationObservation, resolveFacilityLocation, distanceMetres,
  matchesLocationFilter, locationCoverage, LOCATION_FILTERS,
} from '../src/directory/facility-location.js';

const REGION_BOUNDS = [
  { region: 'West', latMin: 31.8, latMax: 33, lonMin: 12, lonMax: 15.3 },
  { region: 'East', latMin: 31, latMax: 33, lonMin: 19.5, lonMax: 23.5 },
  { region: 'South', latMin: 24.5, latMax: 28.5, lonMin: 13, lonMax: 17.5 },
];
const TRIPOLI = { latitude: 32.88, longitude: 13.19 };

test('coordinates are validated against Libya, with a swap hint', () => {
  const ok = validateLocation({ ...TRIPOLI, accuracyMetres: 8 });
  assert.equal(ok.valid, true);
  assert.equal(ok.errors.length, 0);

  // Cairo is outside Libya.
  const outside = validateLocation({ latitude: 30.04, longitude: 31.24 });
  assert.equal(outside.valid, false);
  assert.ok(outside.errors.some(e => e.code === 'outside_libya'));

  // Swapped lat/long is the common field error and is called out as such.
  const swapped = validateLocation({ latitude: 13.19, longitude: 32.88 });
  assert.equal(swapped.valid, false);
  const err = swapped.errors.find(e => e.code === 'outside_libya');
  assert.equal(err.swapped, true);
  assert.match(err.message, /swapped/);

  assert.equal(validateLocation({ latitude: null, longitude: 13 }).valid, false);
  assert.equal(validateLocation({ latitude: 999, longitude: 13 }).valid, false);
  assert.ok(LIBYA_BOUNDS.latMin < LIBYA_BOUNDS.latMax);
});

test('regional consistency warns without blocking', () => {
  // A genuine Libyan coordinate, but in the wrong region for this facility.
  const r = validateLocation({ ...TRIPOLI, accuracyMetres: 10, region: 'East', regionBounds: REGION_BOUNDS });
  assert.equal(r.valid, true, 'a region mismatch is a warning, not a block');
  assert.ok(r.warnings.some(w => w.code === 'outside_region_bounds'));

  const good = validateLocation({ ...TRIPOLI, accuracyMetres: 10, region: 'West', regionBounds: REGION_BOUNDS });
  assert.equal(good.warnings.filter(w => w.code === 'outside_region_bounds').length, 0);
});

test('accuracy policy: unknown, marginal and poor are all surfaced', () => {
  assert.ok(validateLocation({ ...TRIPOLI }).warnings.some(w => w.code === 'accuracy_unknown'));
  assert.equal(validateLocation({ ...TRIPOLI, accuracyMetres: ACCURACY.good }).warnings.length, 0);
  assert.ok(validateLocation({ ...TRIPOLI, accuracyMetres: 75 }).warnings.some(w => w.code === 'accuracy_marginal'));
  assert.ok(validateLocation({ ...TRIPOLI, accuracyMetres: 400 }).warnings.some(w => w.code === 'accuracy_poor'));
  assert.equal(validateLocation({ ...TRIPOLI, accuracyMetres: -5 }).valid, false);
});

test('possible duplicate locations are flagged, not blocked', () => {
  const others = [{ facilityId: 'mf-2', latitude: 32.8801, longitude: 13.1901, nameAr: 'مرفق آخر' }];
  const near = validateLocation({ ...TRIPOLI, accuracyMetres: 5, others, facilityId: 'mf-1' });
  assert.equal(near.valid, true);
  const dup = near.warnings.find(w => w.code === 'possible_duplicate_location');
  assert.ok(dup, 'a facility 15 m away must be flagged');
  assert.ok(dup.distanceMetres <= DUPLICATE_RADIUS_M);
  assert.equal(dup.otherFacilityId, 'mf-2');

  // Far enough away is fine, and a facility never duplicates itself.
  const far = validateLocation({ latitude: 32.95, longitude: 13.30, accuracyMetres: 5, others, facilityId: 'mf-1' });
  assert.equal(far.warnings.filter(w => w.code === 'possible_duplicate_location').length, 0);
  const self = validateLocation({ ...TRIPOLI, accuracyMetres: 5, facilityId: 'mf-2', others });
  assert.equal(self.warnings.filter(w => w.code === 'possible_duplicate_location').length, 0);

  assert.ok(distanceMetres(32.88, 13.19, 32.88, 13.19) === 0);
  assert.ok(distanceMetres(32.88, 13.19, 32.89, 13.19) > 1000);
});

test('an observation records who captured it, how, and lands as PROPOSED', () => {
  const o = makeLocationObservation({
    facilityId: 'mf-1', ...TRIPOLI, accuracyMetres: 9,
    method: CAPTURE_METHOD.DEVICE, collector: '  Field assessor  ', evidence: 'main entrance',
  });
  assert.equal(o.status, LOCATION_STATUS.PROPOSED, 'capture alone never sets a location');
  assert.equal(o.collector, 'Field assessor');
  assert.equal(o.method, CAPTURE_METHOD.DEVICE);
  assert.ok(o.capturedAt);
  assert.equal(o.reviewer, null);

  assert.throws(() => makeLocationObservation({ facilityId: 'mf-1', ...TRIPOLI, method: CAPTURE_METHOD.DEVICE }), /who captured it/);
  assert.throws(() => makeLocationObservation({ ...TRIPOLI, method: CAPTURE_METHOD.DEVICE, collector: 'x' }), /directory facility/);
  assert.throws(() => makeLocationObservation({ facilityId: 'mf-1', ...TRIPOLI, method: 'guessing', collector: 'x' }), /Unknown capture method/);
});

test('the three kinds of position stay distinct, and a proposal never wins', () => {
  const facility = { id: 'mf-1', latitude: null, longitude: null, municipalityId: 'LY021104' };
  const withSource = { ...facility, latitude: 32.9, longitude: 13.2, coordinateSource: { accuracy: 'workbook_supplied' } };
  const municipality = { id: 'LY021104', latitude: 32.88, longitude: 13.19 };

  // Nothing at all.
  assert.equal(resolveFacilityLocation(facility, [], null).source, LOCATION_SOURCE.NONE);

  // Municipality centre is a labelled approximation, never a facility position.
  const approx = resolveFacilityLocation(facility, [], municipality);
  assert.equal(approx.source, LOCATION_SOURCE.MUNICIPALITY_CENTRE);
  assert.equal(approx.approximate, true);

  // A workbook coordinate outranks the approximation.
  const src = resolveFacilityLocation(withSource, [], municipality);
  assert.equal(src.source, LOCATION_SOURCE.SOURCE_WORKBOOK);
  assert.equal(src.approximate, false);

  // A PROPOSED observation does NOT become the location.
  const proposed = [{ id: 'o1', facilityId: 'mf-1', latitude: 32.95, longitude: 13.25, status: LOCATION_STATUS.PROPOSED }];
  assert.equal(resolveFacilityLocation(withSource, proposed, municipality).source, LOCATION_SOURCE.SOURCE_WORKBOOK,
    'an unreviewed proposal must never override the source coordinate');
  assert.equal(resolveFacilityLocation(facility, proposed, municipality).source, LOCATION_SOURCE.MUNICIPALITY_CENTRE);

  // Once verified, it outranks everything and carries its reviewer.
  const verified = [{ id: 'o2', facilityId: 'mf-1', latitude: 32.951, longitude: 13.251,
    accuracyMetres: 6, status: LOCATION_STATUS.VERIFIED, reviewer: 'District GIS officer', reviewedAt: '2026-08-12T00:00:00Z' }];
  const v = resolveFacilityLocation(withSource, verified, municipality);
  assert.equal(v.source, LOCATION_SOURCE.VERIFIED_OBSERVATION);
  assert.equal(v.reviewer, 'District GIS officer');
  assert.equal(v.latitude, 32.951);
  assert.equal(v.approximate, false);

  // Rejected and superseded observations are ignored.
  const dead = [
    { id: 'o3', facilityId: 'mf-1', latitude: 30, longitude: 20, status: LOCATION_STATUS.REJECTED },
    { id: 'o4', facilityId: 'mf-1', latitude: 31, longitude: 21, status: LOCATION_STATUS.SUPERSEDED },
  ];
  assert.equal(resolveFacilityLocation(withSource, dead, municipality).source, LOCATION_SOURCE.SOURCE_WORKBOOK);
});

test('directory location filters and coverage roll-up', () => {
  const facilities = [
    { id: 'a', municipalityId: 'M1' },                                    // approximation only
    { id: 'b', latitude: 32.9, longitude: 13.2, municipalityId: 'M1' },   // workbook coordinate
    { id: 'c', municipalityId: 'M1' },                                    // has a pending proposal
    { id: 'd', municipalityId: 'M1' },                                    // field-verified
    { id: 'e' },                                                          // nothing at all
  ];
  const obs = [
    { id: 'o1', facilityId: 'c', latitude: 32.7, longitude: 13.1, status: LOCATION_STATUS.PROPOSED },
    { id: 'o2', facilityId: 'd', latitude: 32.6, longitude: 13.0, status: LOCATION_STATUS.VERIFIED, reviewer: 'R', reviewedAt: '2026-08-01' },
  ];
  const munById = new Map([['M1', { id: 'M1', latitude: 32.88, longitude: 13.19 }]]);
  const mun = f => munById.get(f.municipalityId);

  const ids = filter => facilities.filter(f => matchesLocationFilter(filter, f, obs, mun(f))).map(f => f.id);
  assert.deepEqual(ids(LOCATION_FILTERS.VERIFIED), ['d']);
  assert.deepEqual(ids(LOCATION_FILTERS.SOURCE_ONLY), ['b']);
  assert.deepEqual(ids(LOCATION_FILTERS.NEEDS_REVIEW), ['c']);
  assert.deepEqual(ids(LOCATION_FILTERS.PROPOSED), ['c']);
  assert.deepEqual(ids(LOCATION_FILTERS.APPROXIMATE), ['a', 'c']);
  assert.deepEqual(ids(LOCATION_FILTERS.MISSING), ['a', 'c', 'e'], 'an approximation counts as missing a real coordinate');
  assert.equal(ids('').length, 5);

  const cov = locationCoverage(facilities, obs, munById);
  assert.equal(cov.total, 5);
  assert.equal(cov.verified, 1);
  assert.equal(cov.sourceOnly, 1);
  assert.equal(cov.approximate, 2);
  assert.equal(cov.none, 1);
  assert.equal(cov.proposedPending, 1);
});
