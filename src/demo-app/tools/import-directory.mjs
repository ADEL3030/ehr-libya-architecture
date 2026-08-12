// Build-time importer: converts the source workbook «Adel Laswed .xlsx» into
// reviewed JSON fixtures under src/directory/data/. The browser never parses
// Excel — it bundles the JSON generated here. Rerun with:
//   node tools/import-directory.mjs
// See DIRECTORY_IMPORT.md for the full mapping and policy documentation.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as XLSX from 'xlsx';
import {
  cleanCell, normalizeArabic, normalizeLatin, preserveCode, canonicalType,
  FACILITY_TYPES, findDuplicateCodeGroups, buildMunicipalityIndex, matchMunicipality,
} from '../src/directory/directory-utils.js';
import { MUNICIPALITY_ALIASES, ALIASES_REVISION } from './municipality-aliases.mjs';
import { POLYCLINIC_LINKS } from './polyclinic-links.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const WORKBOOK_PATH = join(here, '../../../source-data/Adel Laswed .xlsx');
const OUT_DIR = join(here, '../src/directory/data');

// Exact sheet names (several carry trailing spaces in the workbook).
const SHEET = {
  master: 'جميع المرافق الصحية ',
  typeRef: 'Names and codes of Medical faci',
  hospitals: 'Name of Hospitals ',
  polyclinics: 'Name of Polyclinic English and ',
  zones: 'integrated health zone',
  population: 'TOTAL POPULATION',
};
// Sheets deliberately NOT imported (aggregates, page scans, or excluded data).
const SHEETS_EXCLUDED = {
  'مدراء الخدمات الصحية ': 'EXCLUDED — personal names and phone numbers; never imported',
  'Sheet2': 'derived subset of TOTAL POPULATION (duplicate demographics)',
  'Number of inpatient beds by typ': 'aggregate report — reference only',
  'type and numbers of facilites ': 'aggregate report — reference only',
  'Number Of Facility PAGE 1': 'aggregate report — reference only',
  'Number Of Facility PAGE 2': 'aggregate report — reference only',
  'Number Of Facility PAGE 3': 'aggregate report — reference only',
  'Number Of Facility PAGE 4 ': 'aggregate report — reference only',
  'Fifth Zone )': 'zone questionnaire — only source-reported population is read',
  'Sixth Zone (GREAB Benghazi)': 'zone questionnaire — only source-reported population is read',
  'قائمة مخازن الأمداد': 'warehouse list — duplicates master-sheet records (cross-reference only)',
  'فروع جهاز الامداد ': 'supply branches — duplicates master-sheet records',
  'فروع ومكاتب جهاز الاسعاف والطوا': 'ambulance branches — duplicates master-sheet records',
  'Sheet1': 'empty/scratch', 'ALL ': 'scratch', 'ALL 2': 'scratch',
  ' health facilities with their t': 'scratch',
  'Page061': 'page scan', 'Page062': 'page scan', 'Page063': 'page scan', 'Page064': 'page scan',
  'Table011 (Page 12)': 'page scan', 'Table012 (Page 13)': 'page scan',
};

const buf = readFileSync(WORKBOOK_PATH);
const workbookHash = createHash('sha256').update(buf).digest('hex');
const wb = XLSX.read(buf, { type: 'buffer', cellText: true });
// raw:false → formatted cell text (.w): preserves leading zeros in codes.
const grid = name => XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: null });

const importedAt = new Date().toISOString();
const issues = [];
let issueSeq = 0;
const addIssue = (kind, detail, refs = [], source = null) =>
  issues.push({ id: `iss-${++issueSeq}`, kind, detail, refs, source });

const parseNum = v => {
  const s = cleanCell(v);
  if (s === null) return null;
  if (/^-+$/.test(s)) return 0; // accounting "-" = zero in this workbook
  const n = Number(s.replace(/,/g, '').replace(/\s+/g, ''));
  return Number.isFinite(n) ? n : null;
};

// ---------------------------------------------------------------------------
// 1. Health zones («integrated health zone», six column-pairs of EN names)
// ---------------------------------------------------------------------------
// Arabic zone titles: zones 5–6 appear in their questionnaire sheets; 1–4 are
// curated renderings of the same naming pattern (documented in DIRECTORY_IMPORT.md).
const ZONE_DEFS = [
  { id: 'zone1', col: 0,  nameEn: 'First zone — Tripoli region',   nameAr: 'المنطقة الصحية الأولى — إقليم طرابلس' },
  { id: 'zone2', col: 3,  nameEn: 'Second zone — West region',     nameAr: 'المنطقة الصحية الثانية — المنطقة الغربية' },
  { id: 'zone3', col: 6,  nameEn: 'Third zone — Middle region',    nameAr: 'المنطقة الصحية الثالثة — المنطقة الوسطى' },
  { id: 'zone4', col: 9,  nameEn: 'Fourth zone — South region',    nameAr: 'المنطقة الصحية الرابعة — المنطقة الجنوبية' },
  { id: 'zone5', col: 12, nameEn: 'Fifth zone — East region',      nameAr: 'المنطقة الصحية الخامسة — المنطقة الشرقية' },
  { id: 'zone6', col: 15, nameEn: 'Sixth zone — Great Benghazi',   nameAr: 'المنطقة الصحية السادسة — بنغازي الكبرى' },
];
const zoneGrid = grid(SHEET.zones);
const zoneMembersRaw = new Map(ZONE_DEFS.map(z => [z.id, []]));
for (let i = 2; i < zoneGrid.length; i++) {
  for (const z of ZONE_DEFS) {
    const name = cleanCell(zoneGrid[i]?.[z.col + 1]);
    // Skip footer/summary rows ("TOTAL OFFICIAL MUNICIPLATIES = 101") — they
    // are tallies, not municipality names.
    if (name && !/total|=/i.test(name)) zoneMembersRaw.get(z.id).push({ name, row: i + 1 });
  }
}
// Source-reported zone populations (questionnaire sheets, row 3 / col C).
const zonePop = {};
for (const [zid, sheetName] of [['zone5', 'Fifth Zone )'], ['zone6', 'Sixth Zone (GREAB Benghazi)']]) {
  const v = parseNum(grid(sheetName)[2]?.[2]);
  if (v) zonePop[zid] = { value: v, source: { sheet: sheetName, row: 3 } };
}
const healthZones = ZONE_DEFS.map(z => ({
  id: z.id, nameAr: z.nameAr, nameEn: z.nameEn,
  sourceReportedPopulation: zonePop[z.id] || null,
  source: { workbookHash, sheet: SHEET.zones, importedAt },
}));

// ---------------------------------------------------------------------------
// 2. Municipalities + population profiles («TOTAL POPULATION», data rows 6+)
// ---------------------------------------------------------------------------
const popGrid = grid(SHEET.population);
const municipalities = [];
const populationProfiles = [];
for (let i = 5; i < popGrid.length; i++) {
  const r = popGrid[i] || [];
  const pcode = cleanCell(r[5]);
  const nameAr = cleanCell(r[4]);
  const nameEn = cleanCell(r[3]);
  if (!pcode || !/^LY\d+$/.test(pcode) || !nameAr) continue; // header/blank rows
  const excelRow = i + 1;
  municipalities.push({
    id: pcode,
    nameAr, nameEn,
    districtEn: cleanCell(r[1]), districtAr: cleanCell(r[2]),
    region: cleanCell(r[0]),
    latitude: parseNum(r[6]), longitude: parseNum(r[7]),
    healthZoneId: null, // filled from zone membership below
    source: { workbookHash, sheet: SHEET.population, row: excelRow, importedAt },
  });
  populationProfiles.push({
    id: `pop-${pcode}`,
    municipalityId: pcode,
    girlsUnder18: parseNum(r[48]), boysUnder18: parseNum(r[49]),
    womenOver18: parseNum(r[50]), menOver18: parseNum(r[51]),
    idps: parseNum(r[16]), returnees: parseNum(r[25]), nonDisplaced: parseNum(r[34]),
    migrants: parseNum(r[39]), refugees: parseNum(r[46]),
    totalPopulation: parseNum(r[52]),
    source: { workbookHash, sheet: SHEET.population, row: excelRow, importedAt },
  });
}

// Zone membership: EN name → canonical municipality (exact normalized or alias).
const munIndex = buildMunicipalityIndex(municipalities, MUNICIPALITY_ALIASES);
munIndex.collisions.forEach(c =>
  addIssue('municipality_name_collision', `Ambiguous ${c.kind} name key "${c.key}"`, c.ids));
const unmatchedZoneNames = [];
for (const z of ZONE_DEFS) {
  for (const { name, row } of zoneMembersRaw.get(z.id)) {
    const hit = matchMunicipality(name, munIndex, 'en');
    if (hit) {
      const m = municipalities.find(x => x.id === hit.id);
      if (m.healthZoneId && m.healthZoneId !== z.id)
        addIssue('zone_membership_conflict', `${m.nameEn} listed in ${m.healthZoneId} and ${z.id}`, [m.id]);
      else m.healthZoneId = z.id;
    } else {
      unmatchedZoneNames.push(name);
      addIssue('zone_membership_unmatched', `Zone list name not matched to a municipality: "${name}"`, [],
        { sheet: SHEET.zones, row });
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Facility master («جميع المرافق الصحية», data rows 4+)
// ---------------------------------------------------------------------------
// Note on merged cells: the only merges in the master sheet are subtotal
// labels spanning two rows, with the value stored in the top row — so no merge
// expansion is needed (or wanted: expanding manufactures phantom label rows).
// The البيضاء block's 34 rows genuinely contain only serial + code in the
// source; they are preserved as `incomplete`, and the subtotal cross-check
// records the resulting count gap.
const masterGrid = grid(SHEET.master);
const facilities = [];
const subtotals = []; // municipality subtotal separator rows → validation only
for (let i = 3; i < masterGrid.length; i++) {
  const r = masterGrid[i] || [];
  const excelRow = i + 1;
  const [c0, c1, c2, c3, c4] = [r[0], r[1], r[2], r[3], r[4]].map(cleanCell);
  const gps = cleanCell(r[12]);
  if (!c0 && !c1 && !c2 && !c3 && !c4) continue; // blank
  // Subtotal separator: no serial/municipality, numeric count in the type
  // column, municipality name in the name column, no code.
  if (!c0 && !c1 && c2 && /^\d+$/.test(c2) && c3 && !c4) {
    subtotals.push({ municipalityRaw: c3, declared: Number(c2), row: excelRow });
    continue;
  }
  // A real record row must carry at least a name, a code, or a textual type.
  // Rows holding only a serial and/or a municipality value are structural
  // remnants (spacer rows inside merged municipality blocks), not facilities.
  if (!c3 && !c4 && (!c2 || /^\d+$/.test(c2))) continue;
  const code = preserveCode(c4);
  const typeInfo = canonicalType(c2 && !/^\d+$/.test(c2) ? c2 : null);
  const quality = [];
  if (!c3) quality.push('missing_name');
  if (!code) quality.push(c4 ? 'invalid_code' : 'missing_code');
  if (!c2 || /^\d+$/.test(c2)) quality.push('missing_type');
  else if (!typeInfo.matched) quality.push('unrecognized_type');
  if (!c1) quality.push('missing_municipality');
  facilities.push({
    id: `mf-r${excelRow}`,
    sourceFacilityCode: code,
    sourceRow: { sheet: SHEET.master, row: excelRow },
    nameAr: c3, nameEn: cleanCell(r[11]) || null,
    municipalityAr: c1, municipalityEn: null, municipalityId: null,
    region: null, healthZoneId: null,
    facilityTypeRawAr: c2 && !/^\d+$/.test(c2) ? c2 : null,
    facilityType: typeInfo.type,
    category: FACILITY_TYPES[typeInfo.type].category,
    latitude: null, longitude: null,
    mapUrl: gps && /^https?:\/\//.test(gps) ? gps : null,
    status: 'unknown', // workbook does not state operational status
    aliases: [],
    dataQuality: { status: 'verified', issues: quality },
    source: { workbookHash, sheet: SHEET.master, row: excelRow, importedAt },
  });
}

// Municipality linkage for facilities (deterministic AR match / alias only).
const unmatchedMunCounts = new Map();
for (const f of facilities) {
  if (!f.municipalityAr) continue;
  const hit = matchMunicipality(f.municipalityAr, munIndex, 'ar');
  if (hit) {
    const m = municipalities.find(x => x.id === hit.id);
    f.municipalityId = m.id;
    f.municipalityEn = m.nameEn;
    f.region = m.region;
    f.healthZoneId = m.healthZoneId;
  } else {
    f.dataQuality.issues.push('unmatched_municipality');
    unmatchedMunCounts.set(f.municipalityAr, (unmatchedMunCounts.get(f.municipalityAr) || 0) + 1);
  }
}
for (const [name, count] of unmatchedMunCounts) {
  addIssue('unmatched_municipality', `Master-sheet municipality "${name}" (${count} facilities) has no canonical match`,
    facilities.filter(f => f.municipalityAr === name).map(f => f.id));
}

// ---------------------------------------------------------------------------
// 4. Enrichment — hospitals (join by exact code), polyclinics (unique AR name)
// ---------------------------------------------------------------------------
const byCode = new Map();
for (const f of facilities) {
  if (!f.sourceFacilityCode) continue;
  (byCode.get(f.sourceFacilityCode) || byCode.set(f.sourceFacilityCode, []).get(f.sourceFacilityCode)).push(f);
}
// The master sheet contains no hospital rows (verified: no مستشفى-type values
// in its type column), so «Name of Hospitals» is the record source for
// hospitals. A hospital row whose code already exists in the master sheet
// enriches that record instead of creating a second one.
const hospGrid = grid(SHEET.hospitals);
let hospEnriched = 0;
let hospitalRecords = 0;
for (let i = 2; i < hospGrid.length; i++) {
  const r = hospGrid[i] || [];
  const nameAr = cleanCell(r[1]);
  const code = preserveCode(r[2]);
  if (!nameAr && !code) continue;
  const excelRow = i + 1;
  const nameEn = cleanCell(r[3]);
  const region = cleanCell(r[4]);
  const gps = cleanCell(r[5]);
  const mapUrl = gps && /^https?:\/\//.test(gps) ? gps : null;
  const targets = code ? byCode.get(code) || [] : [];
  if (targets.length === 1) {
    const f = targets[0];
    if (nameEn && !f.nameEn) f.nameEn = nameEn;
    if (region && !f.region) f.region = region;
    if (mapUrl && !f.mapUrl) f.mapUrl = mapUrl;
    if (nameAr && normalizeArabic(nameAr) !== normalizeArabic(f.nameAr || '')) f.aliases.push(nameAr);
    hospEnriched++;
  } else if (targets.length > 1) {
    addIssue('enrichment_ambiguous', `Hospital sheet code ${code} matches ${targets.length} master records — not enriched`,
      targets.map(f => f.id), { sheet: SHEET.hospitals, row: excelRow });
  } else {
    // New hospital record. The sheet asserts hospital-ness but not the subtype
    // (rural/general/specialized), so the canonical type comes from the name
    // only when the name itself states it; otherwise other_unknown with the
    // category pinned to "hospital". Informational gaps go to `notes`, not to
    // dataQuality.issues, because they are sheet-level (no municipality/type
    // columns exist), not row-level defects.
    const typeInfo = canonicalType(nameAr);
    const useNameType = typeInfo.matched && FACILITY_TYPES[typeInfo.type].category !== 'phc';
    const quality = [];
    if (!nameAr) quality.push('missing_name');
    if (!code) quality.push(r[2] ? 'invalid_code' : 'missing_code');
    facilities.push({
      id: `hf-r${excelRow}`,
      sourceFacilityCode: code,
      sourceRow: { sheet: SHEET.hospitals, row: excelRow },
      nameAr, nameEn,
      municipalityAr: null, municipalityEn: null, municipalityId: null,
      region, healthZoneId: null,
      facilityTypeRawAr: null,
      facilityType: useNameType ? typeInfo.type : 'other_unknown',
      category: 'hospital',
      latitude: null, longitude: null,
      mapUrl,
      status: 'unknown',
      aliases: [],
      notes: ['hospital_subtype_unstated_in_source', 'no_municipality_column_in_source'],
      dataQuality: { status: 'verified', issues: quality },
      source: { workbookHash, sheet: SHEET.hospitals, row: excelRow, importedAt },
    });
    hospitalRecords++;
  }
}
const polyByName = new Map();
for (const f of facilities) {
  if (f.facilityType !== 'polyclinic' || !f.nameAr) continue;
  const k = normalizeArabic(f.nameAr);
  (polyByName.get(k) || polyByName.set(k, []).get(k)).push(f);
}
const polyGrid = grid(SHEET.polyclinics);
// Applies one polyclinic-sheet row onto a master facility. Coordinates carry
// their provenance and a "workbook_supplied" accuracy label — the app must
// never present them as surveyed/verified positions.
function applyPolyclinicRow(f, r, excelRow, via) {
  const nameAr = cleanCell(r[8]);
  const nameEn = cleanCell(r[1]);
  const region = cleanCell(r[4]);
  const gps = cleanCell(r[5]);
  const coords = (cleanCell(r[7]) || '').match(/(\d{2}\.\d+)[,\s]+(\d{2}\.\d+)/);
  if (nameEn && !f.nameEn) f.nameEn = nameEn;
  if (region && !f.region) f.region = region;
  if (gps && /^https?:\/\//.test(gps) && !f.mapUrl) f.mapUrl = gps;
  if (nameAr && normalizeArabic(nameAr) !== normalizeArabic(f.nameAr || '')) f.aliases.push(nameAr);
  if (coords && f.latitude === null) {
    const [lat, lng] = [Number(coords[1]), Number(coords[2])];
    if (lat >= 19 && lat <= 34 && lng >= 9 && lng <= 26) {
      f.latitude = lat; f.longitude = lng;
      f.coordinateSource = { sheet: SHEET.polyclinics, row: excelRow, accuracy: 'workbook_supplied', via };
    }
  }
}
let polyEnriched = 0;
let polyLinkedCurated = 0;
const curatedByRow = new Map(POLYCLINIC_LINKS.map(l => [l.row, l]));
for (let i = 2; i < polyGrid.length; i++) {
  const r = polyGrid[i] || [];
  const nameAr = cleanCell(r[8]);
  if (!nameAr) continue;
  const excelRow = i + 1;
  const targets = polyByName.get(normalizeArabic(nameAr)) || [];
  const curated = curatedByRow.get(excelRow);
  if (targets.length === 1) {
    applyPolyclinicRow(targets[0], r, excelRow, 'exact_name');
    polyEnriched++;
  } else if (curated) {
    // Human-reviewed link (tools/polyclinic-links.mjs) — never automatic.
    const f = facilities.find(x => x.id === curated.facilityId);
    if (f) {
      applyPolyclinicRow(f, r, excelRow, 'curated_link');
      polyLinkedCurated++;
    } else {
      addIssue('polyclinic_link_broken', `Curated link for sheet row ${excelRow} points at missing facility ${curated.facilityId}`,
        [], { sheet: SHEET.polyclinics, row: excelRow });
    }
  } else {
    addIssue('polyclinic_row_unmatched',
      `Polyclinic "${nameAr}" ${targets.length > 1 ? 'matches multiple master records' : 'has no exact or curated master match'} — not enriched`,
      targets.map(f => f.id), { sheet: SHEET.polyclinics, row: excelRow });
  }
}

// ---------------------------------------------------------------------------
// 5. Duplicates + final data-quality status
// ---------------------------------------------------------------------------
const dupGroups = findDuplicateCodeGroups(facilities);
const dupIds = new Set(dupGroups.flatMap(g => g.facilityIds));
for (const g of dupGroups) {
  const names = g.facilityIds.map(id => facilities.find(f => f.id === id)?.nameAr || '?');
  addIssue('duplicate_code', `Code ${g.code} used by ${g.facilityIds.length} records: ${names.join(' / ')}`, g.facilityIds);
}
for (const f of facilities) {
  const iss = f.dataQuality.issues;
  if (dupIds.has(f.id)) { iss.push('duplicate_code'); f.dataQuality.status = 'duplicate_code'; }
  else if (iss.some(x => ['missing_name', 'missing_code', 'invalid_code', 'missing_type', 'missing_municipality'].includes(x)))
    f.dataQuality.status = 'incomplete';
  else if (iss.length) f.dataQuality.status = 'needs_review';
  else f.dataQuality.status = 'verified';
}

// ---------------------------------------------------------------------------
// 6. Validation — subtotal cross-check + reference type table
// ---------------------------------------------------------------------------
// A municipality can appear as several subtotal blocks (أوباري: 8 + 8), and a
// subtotal label can be compound («الشرقية / ام الارانب»), so: aggregate
// declared counts per normalized label, and match facilities against any
// slash-separated segment of the label.
const stripMun = s => normalizeArabic(String(s || '').replace(/بلدية\s*/g, ''));
const subtotalAgg = new Map();
for (const st of subtotals) {
  const key = stripMun(st.municipalityRaw);
  const agg = subtotalAgg.get(key) || { municipalityRaw: st.municipalityRaw, rows: [], declared: 0 };
  agg.rows.push(st.row);
  agg.declared += st.declared;
  subtotalAgg.set(key, agg);
}
const subtotalChecks = [];
for (const [key, agg] of subtotalAgg) {
  const segments = key.split('/').map(s => s.trim()).filter(Boolean);
  const actual = facilities.filter(f =>
    f.municipalityAr && segments.includes(stripMun(f.municipalityAr))).length;
  subtotalChecks.push({ ...agg, actual, ok: actual === agg.declared });
}
const typeRefRows = grid(SHEET.typeRef).slice(2)
  .map((r, i) => ({ code: cleanCell(r[0]), nameAr: cleanCell(r[1]), nameEn: cleanCell(r[6]), row: i + 3 }))
  .filter(x => x.code);

// ---------------------------------------------------------------------------
// 7. Manifest + write
// ---------------------------------------------------------------------------
const counts = {
  facilities: facilities.length,
  withCode: facilities.filter(f => f.sourceFacilityCode).length,
  verified: facilities.filter(f => f.dataQuality.status === 'verified').length,
  needsReview: facilities.filter(f => f.dataQuality.status === 'needs_review').length,
  incomplete: facilities.filter(f => f.dataQuality.status === 'incomplete').length,
  duplicateCode: facilities.filter(f => f.dataQuality.status === 'duplicate_code').length,
  duplicateGroups: dupGroups.length,
  municipalities: municipalities.length,
  municipalitiesInZones: municipalities.filter(m => m.healthZoneId).length,
  populationProfiles: populationProfiles.length,
  healthZones: healthZones.length,
  facilitiesFromMasterSheet: facilities.filter(f => f.id.startsWith('mf-')).length,
  facilitiesFromHospitalSheet: hospitalRecords,
  hospitalRowsEnriched: hospEnriched,
  polyclinicRowsEnriched: polyEnriched,
  polyclinicRowsLinkedCurated: polyLinkedCurated,
  facilitiesWithCoordinates: facilities.filter(f => f.latitude !== null).length,
  facilitiesWithMapUrl: facilities.filter(f => f.mapUrl).length,
  issues: issues.length,
  subtotalRowsDetected: subtotals.length,
  subtotalMismatches: subtotalChecks.filter(s => !s.ok).length,
};
const payload = { facilities, municipalities, healthZones, populationProfiles, issues };
const contentHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
const manifest = {
  directoryVersion: `${workbookHash.slice(0, 12)}.${contentHash.slice(0, 12)}.r${ALIASES_REVISION}`,
  sourceFile: 'Adel Laswed .xlsx',
  workbookSha256: workbookHash,
  importedAt,
  sheetsUsed: Object.values(SHEET),
  sheetsExcluded: SHEETS_EXCLUDED,
  facilityTypeReference: typeRefRows,
  counts,
  validation: { subtotalChecks, unmatchedMunicipalities: [...unmatchedMunCounts.entries()].map(([name, n]) => ({ name, facilities: n })) },
  note: 'Source-imported reference data. The workbook is a working document, not an authoritative national registry: duplicates and gaps are preserved and flagged, never silently merged or invented.',
};

mkdirSync(OUT_DIR, { recursive: true });
const write = (file, data) => writeFileSync(join(OUT_DIR, file), JSON.stringify(data, null, 1) + '\n', 'utf8');
write('facilities.json', facilities);
write('municipalities.json', municipalities);
write('health-zones.json', healthZones);
write('population-profiles.json', populationProfiles);
write('import-issues.json', issues);
write('manifest.json', manifest);

console.log('directoryVersion:', manifest.directoryVersion);
console.log(JSON.stringify(counts, null, 1));
console.log('\nUnmatched municipality names (curate aliases in tools/municipality-aliases.mjs):');
for (const [name, n] of [...unmatchedMunCounts.entries()].sort((a, b) => b[1] - a[1]))
  console.log(`  ${n}\t${name}`);
console.log('\nUnmatched zone-list names:');
for (const n of unmatchedZoneNames) console.log('  ' + n);
console.log('\nSubtotal mismatches:', subtotalChecks.filter(s => !s.ok).length, 'of', subtotalChecks.length);
