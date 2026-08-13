// Unit tests for the pure directory functions (no Dexie, React, or workbook).
// Run: npm test   (node --test tools/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanCell, normalizeArabic, normalizeLatin, preserveCode, canonicalType,
  findDuplicateCodeGroups, buildMunicipalityIndex, matchMunicipality,
  indexFacility, searchFacilities, facilitySearchScore,
  projectLngLat, MAP_BOUNDS, MAP_SIZE,
} from '../src/directory/directory-utils.js';

test('cleanCell strips bidi controls and collapses whitespace', () => {
  assert.equal(cleanCell('‫أمساعد‬‏'), 'أمساعد');
  assert.equal(cleanCell('  a\r\n b\t c  '), 'a b c');
  assert.equal(cleanCell('‎‏'), null);
  assert.equal(cleanCell(null), null);
  assert.equal(cleanCell(''), null);
});

test('preserveCode keeps codes as strings with leading zeros', () => {
  assert.equal(preserveCode('0721101'), '0721101');
  assert.equal(preserveCode(' 10101 '), '10101');
  assert.equal(preserveCode('05 0000'), '050000');
  assert.equal(typeof preserveCode('0400101'), 'string');
  assert.equal(preserveCode('n/a'), null);
  assert.equal(preserveCode('12'), null); // too short to be a facility code
  assert.equal(preserveCode(null), null);
});

test('canonicalType maps observed spelling variants to the documented enum', () => {
  assert.equal(canonicalType('وحدة رعاية صحية أولية').type, 'phc_unit');
  assert.equal(canonicalType('‫وحدة الرعاية الصحية أم ركبة‬').type, 'phc_unit');
  assert.equal(canonicalType('مركز رعاية صحية أولية').type, 'phc_centre');
  assert.equal(canonicalType('مركز عاية صحية أولية').type, 'phc_centre'); // observed typo
  assert.equal(canonicalType('عيادة مجمعة').type, 'polyclinic');
  assert.equal(canonicalType('العيادة المجمعة').type, 'polyclinic');
  assert.equal(canonicalType('جهاز الإسعاف').type, 'ambulance_emergency');
  assert.equal(canonicalType('جهاز الأسعاف').type, 'ambulance_emergency'); // hamza variant
  assert.equal(canonicalType('مركز غسيل الكلى').type, 'dialysis');
  assert.equal(canonicalType('مركز غسيل كلى').type, 'dialysis');
  assert.equal(canonicalType('مخازن الأدوية').type, 'supply_warehouse');
  assert.equal(canonicalType('المختبر الطبي').type, 'laboratory');
  assert.equal(canonicalType('مصرف الدم').type, 'blood_bank');
  assert.equal(canonicalType('عيادة أسنان').type, 'dental');
  assert.equal(canonicalType('مركز علاج السكر و الغدد الصماء').type, 'specialized');
  const unknown = canonicalType('شيء غير معروف تماماً');
  assert.equal(unknown.type, 'other_unknown');
  assert.equal(unknown.matched, false);
  assert.equal(canonicalType(null).matched, false);
});

test('findDuplicateCodeGroups treats "0480105" and "480105" as different codes', () => {
  const fac = [
    { id: 'a', sourceFacilityCode: '480105' },
    { id: 'b', sourceFacilityCode: '0480105' },
    { id: 'c', sourceFacilityCode: '480105' },
    { id: 'd', sourceFacilityCode: null },
  ];
  const groups = findDuplicateCodeGroups(fac);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0], { code: '480105', facilityIds: ['a', 'c'] });
});

test('municipality matching: exact normalized, curated alias, never fuzzy', () => {
  const munis = [
    { id: 'LY021104', nameAr: 'طرابلس', nameEn: 'Tripoli' },
    { id: 'LY021205', nameAr: 'سواني بن آدم', nameEn: 'Swani Bin Adam' },
  ];
  const idx = buildMunicipalityIndex(munis, { ar: { 'السواني': 'LY021205' }, en: { 'Central Tripoli': 'LY021104' } });
  // Exact normalized (hamza/tashkeel-tolerant):
  assert.equal(matchMunicipality('‫طرابلس‬', idx, 'ar').id, 'LY021104');
  // Curated alias:
  assert.equal(matchMunicipality('السواني', idx, 'ar').id, 'LY021205');
  assert.equal(matchMunicipality('Central Tripoli Municipality', idx, 'en').id, 'LY021104');
  // Similar-but-unlisted names must NOT match (no fuzzy auto-link):
  assert.equal(matchMunicipality('سواني', idx, 'ar'), null);
  assert.equal(matchMunicipality('Tripolitania', idx, 'en'), null);
});

test('map projection: monotone, in-bounds for Libya, north-west origin', () => {
  const [xT, yT] = projectLngLat(13.19, 32.90); // Tripoli
  const [xK, yK] = projectLngLat(23.31, 24.18); // Kufra (SE)
  assert.ok(xT > 0 && yT > 0);
  assert.ok(xK > xT, 'east → larger x');
  assert.ok(yK > yT, 'south → larger y');
  for (const [lng, lat] of [[13.19, 32.90], [23.31, 24.18], [10.18, 24.96], [25.0, 31.6]]) {
    const [x, y] = projectLngLat(lng, lat);
    assert.ok(x >= 0 && x <= MAP_SIZE.w && y >= 0 && y <= MAP_SIZE.h, `(${lng},${lat}) inside viewBox`);
  }
  // corners map to the viewBox extremes
  assert.deepEqual(projectLngLat(MAP_BOUNDS.lng0, MAP_BOUNDS.lat1), [0, 0]);
});

test('directory search: Arabic-normalized names, code prefixes, filters, empty state', () => {
  const fac = [
    { id: '1', nameAr: 'وحدة الرعاية الصحية أم ركبة', nameEn: null, sourceFacilityCode: '10101', municipalityAr: 'أمساعد', category: 'phc', facilityType: 'phc_unit', dataQuality: { status: 'verified' }, aliases: [] },
    { id: '2', nameAr: 'مستشفى امساعــد', nameEn: 'Musaid General Hospital', sourceFacilityCode: '10401', municipalityAr: null, category: 'hospital', facilityType: 'other_unknown', dataQuality: { status: 'verified' }, aliases: ['مستشفى إمساعد العام'] },
    { id: '3', nameAr: 'مركز غسيل الكلى طبرق', nameEn: null, sourceFacilityCode: '0210901', municipalityAr: 'طبرق', category: 'specialized', facilityType: 'dialysis', dataQuality: { status: 'duplicate_code' }, aliases: [] },
  ].map(indexFacility);

  // Arabic-tolerant: ة/ه and أ/ا variants still hit.
  assert.equal(searchFacilities(fac, 'وحده الرعايه ام ركبه').items[0].id, '1');
  // Code prefix search, leading zero respected:
  assert.equal(searchFacilities(fac, '0210').items[0].id, '3');
  assert.equal(searchFacilities(fac, '104').items[0].id, '2');
  // English name:
  assert.equal(searchFacilities(fac, 'musaid general').items[0].id, '2');
  // Alias hit:
  assert.ok(facilitySearchScore(fac[1], 'مستشفى إمساعد العام') > 0);
  // Filters compose with query:
  assert.equal(searchFacilities(fac, '', { category: 'specialized' }).total, 1);
  assert.equal(searchFacilities(fac, '', { dataQuality: 'duplicate_code' }).items[0].id, '3');
  // Empty result:
  assert.equal(searchFacilities(fac, 'لا وجود له إطلاقاً').total, 0);
});
