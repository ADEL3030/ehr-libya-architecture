// Pure, dependency-free functions shared by the build-time workbook importer
// (tools/import-directory.mjs, Node) and the browser Facility Directory UI.
// Everything here is unit-testable without Dexie, React, or the workbook.
import { normalizeArabicName } from '../clinical.js';

// ---------------------------------------------------------------------------
// Text cleanup
// ---------------------------------------------------------------------------

// Bidi control characters that break display when Arabic cells are pasted into
// LTR contexts: LRM/RLM, LRE/RLE/PDF, LRO/RLO, isolates LRI/RLI/FSI/PDI, ALM.
const BIDI_CONTROLS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c]/g;

/** Strip bidi controls and collapse whitespace. Returns null for empty. */
export function cleanCell(value) {
  if (value === null || value === undefined) return null;
  const s = String(value)
    .replace(BIDI_CONTROLS, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length ? s : null;
}

/** Arabic normalization for search/indexing only — display text is kept as-is. */
export function normalizeArabic(s = '') {
  return normalizeArabicName(cleanCell(s) || '');
}

/** Latin normalization for matching English names (municipalities, zones). */
export function normalizeLatin(s = '') {
  return (cleanCell(s) || '')
    .toLowerCase()
    .replace(/municipality|munnicipality|municiplaity/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Facility codes are opaque strings; leading zeros are meaningful.
 * Accepts only plausible codes (digits, may contain a stray space) and returns
 * the exact string, never a number. Anything else → null.
 */
export function preserveCode(value) {
  const s = cleanCell(value);
  if (!s) return null;
  const compact = s.replace(/\s+/g, '');
  return /^\d{3,}$/.test(compact) ? compact : null;
}

// ---------------------------------------------------------------------------
// Canonical facility types
// ---------------------------------------------------------------------------

// Canonical enum ↔ bilingual labels ↔ category. The order of RULES matters:
// first match wins. Raw Arabic type text is always retained alongside.
export const FACILITY_TYPES = {
  phc_unit:            { ar: 'وحدة رعاية صحية أولية',   en: 'PHC unit',                 category: 'phc' },
  phc_centre:          { ar: 'مركز رعاية صحية أولية',   en: 'PHC centre',               category: 'phc' },
  polyclinic:          { ar: 'عيادة مجمعة',             en: 'Polyclinic',               category: 'phc' },
  rural_hospital:      { ar: 'مستشفى قروي',             en: 'Rural hospital',           category: 'hospital' },
  general_hospital:    { ar: 'مستشفى عام / مركز طبي',   en: 'General hospital / medical centre', category: 'hospital' },
  specialized:         { ar: 'مستشفى / مركز تخصصي',     en: 'Specialized hospital / centre', category: 'specialized' },
  dialysis:            { ar: 'مركز غسيل الكلى',         en: 'Dialysis centre',          category: 'specialized' },
  laboratory:          { ar: 'مختبر طبي',               en: 'Medical laboratory',       category: 'support' },
  blood_bank:          { ar: 'مصرف دم',                 en: 'Blood bank',               category: 'support' },
  dental:              { ar: 'عيادة أسنان',             en: 'Dental clinic',            category: 'specialized' },
  supply_warehouse:    { ar: 'مخزن إمداد طبي',          en: 'Supply warehouse',         category: 'support' },
  ambulance_emergency: { ar: 'إسعاف وطوارئ',            en: 'Ambulance / emergency',    category: 'emergency' },
  other_unknown:       { ar: 'أخرى / غير مصنّف',        en: 'Other / unknown',          category: 'other' },
};

export const CATEGORY_LABELS = {
  phc:         { ar: 'رعاية أولية',   en: 'Primary care' },
  hospital:    { ar: 'مستشفيات',      en: 'Hospitals' },
  specialized: { ar: 'خدمات تخصصية',  en: 'Specialized' },
  support:     { ar: 'خدمات مساندة',  en: 'Support services' },
  emergency:   { ar: 'إسعاف وطوارئ',  en: 'Emergency' },
  other:       { ar: 'أخرى',          en: 'Other' },
};

// Documented mapping from raw Arabic type spellings (normalized) to the enum.
// Sources: sheet «Names and codes of Medical faci» (codes 0-1 … 0-17) plus the
// spelling variants actually observed in «جميع المرافق الصحية». Substring rules
// run on normalizeArabic(raw); first hit wins.
const TYPE_RULES = [
  ['وحده رعايه',        'phc_unit'],        // وحدة رعاية صحية أولية
  ['وحده الرعايه',      'phc_unit'],
  ['مركز رعايه',        'phc_centre'],      // مركز رعاية صحية أولية
  ['مركز عايه',         'phc_centre'],      // observed typo of مركز رعاية
  ['عياده مجمعه',       'polyclinic'],
  ['العياده المجمعه',   'polyclinic'],
  ['العياده مجمعه',     'polyclinic'],
  ['عيادات مجمعه',      'polyclinic'],
  ['مستشفي قروي',       'rural_hospital'],  // ى→ي via normalization
  ['قرويه',             'rural_hospital'],
  ['مستشفي عام',        'general_hospital'],
  ['مركز طبي',          'general_hospital'],
  ['تخصصي',             'specialized'],
  ['غسيل',              'dialysis'],        // مركز غسيل الكلى / غسيل كلى / مركز غسيل
  ['مركز كلي',          'dialysis'],
  ['مختبر',             'laboratory'],
  ['مصرف الدم',         'blood_bank'],
  ['مصارف الدم',        'blood_bank'],
  ['اسنان',             'dental'],          // عيادة/مركز أسنان
  ['مخازن',             'supply_warehouse'],// مخازن الأدوية / مخازن الإمداد
  ['مخزن',              'supply_warehouse'],
  ['الصيدليه المركزيه', 'supply_warehouse'],// الصيدلية المركزية — medicines store
  ['الصيداليه المركزيه','supply_warehouse'],// observed spelling
  ['اسعاف',             'ambulance_emergency'], // جهاز الإسعاف / الأسعاف
  ['طوارئ',             'ambulance_emergency'],
  // Named specialty centres observed in the master sheet → specialized:
  ['سكر',               'specialized'],     // مركز علاج السكر والغدد الصماء
  ['غدد',               'specialized'],
  ['عقم',               'specialized'],
  ['اورام',             'specialized'],
  ['قلب',               'specialized'],
  ['كبد',               'specialized'],
  ['تنظير',             'specialized'],
  ['نساء',              'specialized'],     // مركز النساء والولادة
  ['ولاده',             'specialized'],
  ['نفسيه',             'specialized'],     // الصحة النفسية
  ['علاج طبيعي',        'specialized'],
  ['العلاج الطبيعي',    'specialized'],
  ['اشعه',              'specialized'],     // الأشعة التشخيصية
];

/**
 * Map a raw Arabic facility-type string to the canonical enum.
 * Returns { type, matched } where matched=false means fallthrough to
 * other_unknown (caller should flag needs_review).
 */
export function canonicalType(rawAr) {
  const n = normalizeArabic(rawAr || '');
  if (!n) return { type: 'other_unknown', matched: false };
  for (const [needle, type] of TYPE_RULES) {
    if (n.includes(needle)) return { type, matched: true };
  }
  return { type: 'other_unknown', matched: false };
}

// ---------------------------------------------------------------------------
// Duplicate detection
// ---------------------------------------------------------------------------

/**
 * Group facilities by exact source code string ("0480105" ≠ "480105").
 * Returns [{ code, facilityIds }] for every code used by 2+ records.
 * Never merges — marking is the caller's job.
 */
export function findDuplicateCodeGroups(facilities) {
  const byCode = new Map();
  for (const f of facilities) {
    if (!f.sourceFacilityCode) continue;
    const list = byCode.get(f.sourceFacilityCode) || [];
    list.push(f.id);
    byCode.set(f.sourceFacilityCode, list);
  }
  return [...byCode.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([code, facilityIds]) => ({ code, facilityIds }));
}

// ---------------------------------------------------------------------------
// Municipality matching (deterministic; no fuzzy auto-links)
// ---------------------------------------------------------------------------

/**
 * Build lookup maps for municipalities: normalized Arabic name → id,
 * normalized English name → id, plus curated aliases (already normalized by
 * the caller). Collisions are recorded, not silently overwritten.
 */
export function buildMunicipalityIndex(municipalities, aliases = { ar: {}, en: {} }) {
  const ar = new Map();
  const en = new Map();
  const collisions = [];
  for (const m of municipalities) {
    const na = normalizeArabic(m.nameAr || '');
    const ne = normalizeLatin(m.nameEn || '');
    if (na) {
      if (ar.has(na) && ar.get(na) !== m.id) collisions.push({ kind: 'ar', key: na, ids: [ar.get(na), m.id] });
      else ar.set(na, m.id);
    }
    if (ne) {
      if (en.has(ne) && en.get(ne) !== m.id) collisions.push({ kind: 'en', key: ne, ids: [en.get(ne), m.id] });
      else en.set(ne, m.id);
    }
  }
  for (const [alias, id] of Object.entries(aliases.ar || {})) ar.set(normalizeArabic(alias), id);
  for (const [alias, id] of Object.entries(aliases.en || {})) en.set(normalizeLatin(alias), id);
  return { ar, en, collisions };
}

/**
 * Deterministic match of a raw municipality string against the index:
 * 1. exact normalized name; 2. curated alias (already merged into the index).
 * Returns { id, via } or null — never guesses.
 */
export function matchMunicipality(raw, index, lang = 'ar') {
  const key = lang === 'ar' ? normalizeArabic(raw || '') : normalizeLatin(raw || '');
  if (!key) return null;
  const map = lang === 'ar' ? index.ar : index.en;
  const id = map.get(key);
  return id ? { id, via: 'normalized_or_alias' } : null;
}

// ---------------------------------------------------------------------------
// Map projection (offline schematic map — equirectangular over Libya's bbox)
// ---------------------------------------------------------------------------

export const MAP_BOUNDS = { lng0: 9, lng1: 25.6, lat0: 19, lat1: 33.5 };
const MAP_K = 34;
const MAP_XSCALE = Math.cos((26.2 * Math.PI) / 180); // aspect correction at mid-latitude

/** [lng,lat] → [x,y] in SVG user units. Pure and total for any finite input. */
export function projectLngLat(lng, lat) {
  return [
    (lng - MAP_BOUNDS.lng0) * MAP_K * MAP_XSCALE,
    (MAP_BOUNDS.lat1 - lat) * MAP_K,
  ];
}
export const MAP_SIZE = {
  w: Math.round((MAP_BOUNDS.lng1 - MAP_BOUNDS.lng0) * MAP_K * MAP_XSCALE),
  h: Math.round((MAP_BOUNDS.lat1 - MAP_BOUNDS.lat0) * MAP_K),
};

// ---------------------------------------------------------------------------
// Directory search
// ---------------------------------------------------------------------------

/**
 * Score a facility against a free-text query (Arabic-tolerant).
 * Code prefix > exact name hit > alias hit > municipality hit.
 */
export function facilitySearchScore(f, query) {
  const q = cleanCell(query);
  if (!q) return 0;
  const qDigits = q.replace(/\D/g, '');
  if (qDigits.length >= 3 && f.sourceFacilityCode && f.sourceFacilityCode.startsWith(qDigits)) return 100;
  const qa = normalizeArabic(q);
  const ql = normalizeLatin(q);
  if (qa && f._nameArNorm) {
    if (f._nameArNorm.includes(qa)) return 90;
    // Token-AND: every query word appears somewhere in the name, so queries
    // that skip middle words («وحده الرعايه ام ركبه») still hit.
    const toks = qa.split(' ').filter(x => x.length >= 2);
    if (toks.length > 1 && toks.every(tk => f._nameArNorm.includes(tk))) return 70;
  }
  if (ql && f._nameEnNorm) {
    if (f._nameEnNorm.includes(ql)) return 85;
    const toks = ql.split(' ').filter(x => x.length >= 2);
    if (toks.length > 1 && toks.every(tk => f._nameEnNorm.includes(tk))) return 65;
  }
  if (qa && f._aliasesNorm && f._aliasesNorm.some(a => a.includes(qa))) return 75;
  if (qa && f._munArNorm && f._munArNorm.includes(qa)) return 60;
  if (ql && f._munEnNorm && f._munEnNorm.includes(ql)) return 55;
  return 0;
}

/** Precompute normalized fields once (call after loading from Dexie). */
export function indexFacility(f) {
  return {
    ...f,
    _nameArNorm: normalizeArabic(f.nameAr || ''),
    _nameEnNorm: normalizeLatin(f.nameEn || ''),
    _munArNorm: normalizeArabic(f.municipalityAr || ''),
    _munEnNorm: normalizeLatin(f.municipalityEn || ''),
    _aliasesNorm: (f.aliases || []).map(a => normalizeArabic(a)),
  };
}

/**
 * Search + filter pre-indexed facilities. filters supports: healthZoneId,
 * region, municipalityId, facilityType, category, dataQuality.
 */
export function searchFacilities(indexed, query, filters = {}, limit = 100) {
  const active = Object.entries(filters).filter(([, v]) => v);
  let out = [];
  for (const f of indexed) {
    let ok = true;
    for (const [k, v] of active) {
      const val = k === 'dataQuality' ? f.dataQuality?.status : f[k];
      if (val !== v) { ok = false; break; }
    }
    if (!ok) continue;
    if (query && cleanCell(query)) {
      const s = facilitySearchScore(f, query);
      if (s <= 0) continue;
      out.push({ f, s });
    } else {
      out.push({ f, s: 0 });
    }
  }
  // Named records first (unnamed source rows stay visible, but at the end).
  out.sort((a, b) => b.s - a.s
    || (b.f.nameAr ? 1 : 0) - (a.f.nameAr ? 1 : 0)
    || (a.f.nameAr || '').localeCompare(b.f.nameAr || '', 'ar'));
  return { total: out.length, items: out.slice(0, limit).map(x => x.f) };
}
