// Pure clinical/matching functions — mirrors packages/clinical in the architecture.

export function normalizeArabicName(s = '') {
  return s
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىئ]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/[ً-ٰٟ]/g, '') // tashkeel
    .replace(/ـ/g, '') // tatweel
    .replace(/\s+/g, ' ')
    .trim();
}

export function nGrams(s, n = 3) {
  const t = normalizeArabicName(s).replace(/\s/g, '');
  const out = new Set();
  for (let i = 0; i <= t.length - n; i++) out.add(t.slice(i, i + n));
  return out;
}

export function searchScore(patient, query) {
  const q = normalizeArabicName(query);
  if (!q) return 0;
  if (patient.healthNumber && patient.healthNumber.includes(query.trim())) return 100;
  if (patient.phone && query.replace(/\D/g, '').length >= 4 && patient.phone.includes(query.replace(/\D/g, ''))) return 90;
  const full = normalizeArabicName(patient.fullName);
  if (full.includes(q)) return 80;
  const qg = nGrams(q), pg = nGrams(full);
  if (!qg.size) return 0;
  let inter = 0;
  qg.forEach(g => { if (pg.has(g)) inter++; });
  const score = Math.round((inter / qg.size) * 70);
  return score >= 25 ? score : 0;
}

export function ageParts(birthDate, at = new Date()) {
  const b = new Date(birthDate);
  let y = at.getFullYear() - b.getFullYear();
  let m = at.getMonth() - b.getMonth();
  let d = at.getDate() - b.getDate();
  if (d < 0) { m--; d += 30; }
  if (m < 0) { y--; m += 12; }
  return { y, m, d };
}
export function ageDays(birthDate, at = new Date()) {
  return Math.floor((at - new Date(birthDate)) / 86400000);
}
export function formatAge(birthDate) {
  const { y, m, d } = ageParts(birthDate);
  if (y >= 5) return `${y} سنة`;
  if (y >= 1) return `${y} س ${m} ش`;
  if (m >= 1) return `${m} شهر ${d} يوم`;
  return `${d} يوم`;
}

// Simplified EPI schedule (WHO/EMRO-aligned demo placeholder — PLACEHOLDER_REQUIRES_MOH_APPROVAL)
export const EPI_SCHEDULE = [
  { key: 'bcg',    ar: 'بي سي جي (السل)',        en: 'BCG',     ageDays: 0 },
  { key: 'hepb0',  ar: 'التهاب الكبد ب — جرعة الولادة', en: 'HepB birth', ageDays: 0 },
  { key: 'penta1', ar: 'الخماسي ١',              en: 'Penta 1', ageDays: 60 },
  { key: 'opv1',   ar: 'شلل الأطفال الفموي ١',   en: 'OPV 1',   ageDays: 60 },
  { key: 'pcv1',   ar: 'المكورات الرئوية ١',     en: 'PCV 1',   ageDays: 60 },
  { key: 'penta2', ar: 'الخماسي ٢',              en: 'Penta 2', ageDays: 120 },
  { key: 'opv2',   ar: 'شلل الأطفال الفموي ٢',   en: 'OPV 2',   ageDays: 120 },
  { key: 'ipv',    ar: 'شلل الأطفال الحقني',     en: 'IPV',     ageDays: 120 },
  { key: 'penta3', ar: 'الخماسي ٣',              en: 'Penta 3', ageDays: 180 },
  { key: 'opv3',   ar: 'شلل الأطفال الفموي ٣',   en: 'OPV 3',   ageDays: 180 },
  { key: 'mcv1',   ar: 'الحصبة ١',               en: 'MCV 1',   ageDays: 270 },
  { key: 'mcv2',   ar: 'الحصبة ٢',               en: 'MCV 2',   ageDays: 540 },
];
const GRACE_DAYS = 30;

export function epiStatus(patient, immunizations) {
  const age = ageDays(patient.birthDate);
  const given = new Set(immunizations.map(i => i.vaccineKey));
  return EPI_SCHEDULE.map(v => {
    let status = 'future';
    if (given.has(v.key)) status = 'given';
    else if (age >= v.ageDays + GRACE_DAYS) status = 'overdue';
    else if (age >= v.ageDays) status = 'due';
    return { ...v, status };
  });
}
export function overdueDoses(patient, immunizations) {
  return epiStatus(patient, immunizations).filter(v => v.status === 'overdue');
}

export function vitalFlag(kind, value, patient) {
  const v = parseFloat(value);
  if (Number.isNaN(v)) return null;
  const adult = ageParts(patient.birthDate).y >= 14;
  switch (kind) {
    case 'temp': return v >= 39 ? 'danger' : v >= 38 ? 'warn' : v < 35 ? 'danger' : null;
    case 'sbp': return adult ? (v >= 180 ? 'danger' : v >= 140 ? 'warn' : v < 90 ? 'warn' : null) : null;
    case 'dbp': return adult ? (v >= 110 ? 'danger' : v >= 90 ? 'warn' : null) : null;
    case 'pulse': return adult ? (v > 120 ? 'danger' : v > 100 ? 'warn' : v < 50 ? 'warn' : null) : null;
    case 'spo2': return v < 90 ? 'danger' : v < 94 ? 'warn' : null;
    default: return null;
  }
}

// Mini EML (demo subset)
export const EML = [
  { id: 'amoxicillin', ar: 'أموكسيسيلين ٥٠٠ ملغ كبسول', en: 'Amoxicillin 500 mg caps', cls: 'penicillin' },
  { id: 'paracetamol', ar: 'باراسيتامول ٥٠٠ ملغ أقراص', en: 'Paracetamol 500 mg tabs', cls: 'analgesic' },
  { id: 'metformin', ar: 'ميتفورمين ٥٠٠ ملغ أقراص', en: 'Metformin 500 mg tabs', cls: 'antidiabetic' },
  { id: 'amlodipine', ar: 'أملوديبين ٥ ملغ أقراص', en: 'Amlodipine 5 mg tabs', cls: 'antihypertensive' },
  { id: 'salbutamol', ar: 'سالبوتامول بخاخ', en: 'Salbutamol inhaler', cls: 'bronchodilator' },
  { id: 'ors', ar: 'أملاح الإماهة الفموية', en: 'ORS sachets', cls: 'rehydration' },
  { id: 'ibuprofen', ar: 'إيبوبروفين ٤٠٠ ملغ أقراص', en: 'Ibuprofen 400 mg tabs', cls: 'nsaid' },
  { id: 'omeprazole', ar: 'أوميبرازول ٢٠ ملغ كبسول', en: 'Omeprazole 20 mg caps', cls: 'ppi' },
  { id: 'ferrous', ar: 'حديد + حمض الفوليك أقراص', en: 'Ferrous + folic acid tabs', cls: 'supplement' },
  { id: 'ceftriaxone', ar: 'سفترياكسون ١ غ حقن', en: 'Ceftriaxone 1 g inj', cls: 'cephalosporin' },
];

export const FREQ = [
  { id: 'od', ar: 'مرة واحدة يومياً', en: 'once daily' },
  { id: 'bid', ar: 'مرتين يومياً', en: 'twice daily' },
  { id: 'tid', ar: 'ثلاث مرات يومياً', en: 'three times daily' },
  { id: 'qid', ar: 'أربع مرات يومياً', en: 'four times daily' },
  { id: 'prn', ar: 'عند اللزوم', en: 'as needed' },
];

export function arabicSig(drug, dose, freqId, days) {
  const f = FREQ.find(x => x.id === freqId);
  return `${dose} — ${f ? f.ar : ''} لمدة ${days} ${days === '1' ? 'يوم' : 'أيام'}`;
}

// Small bilingual diagnosis list (ICPC-2-flavoured demo subset)
export const DIAGNOSES = [
  { code: 'K86', ar: 'ارتفاع ضغط الدم', en: 'Hypertension' },
  { code: 'T90', ar: 'السكري النوع الثاني', en: 'Diabetes mellitus type 2' },
  { code: 'R74', ar: 'التهاب الجهاز التنفسي العلوي', en: 'Upper respiratory infection' },
  { code: 'R96', ar: 'الربو', en: 'Asthma' },
  { code: 'D73', ar: 'التهاب معدي معوي', en: 'Gastroenteritis' },
  { code: 'A03', ar: 'حمى', en: 'Fever' },
  { code: 'L03', ar: 'ألم أسفل الظهر', en: 'Low back pain' },
  { code: 'B80', ar: 'فقر دم بعوز الحديد', en: 'Iron-deficiency anaemia' },
  { code: 'R75', ar: 'التهاب الجيوب الأنفية', en: 'Sinusitis' },
  { code: 'S88', ar: 'التهاب جلد تماسي', en: 'Contact dermatitis' },
];

export const REASONS = ['فحص عام', 'حمى', 'سعال', 'متابعة ضغط', 'متابعة سكري', 'إسهال', 'ألم حلق', 'ألم بطن', 'صداع', 'تطعيم'];
