// PURE form specifications for the MIS v2 entry screens.
// No Dexie, no React, no JSON imports — the compiled schema is passed in.
//
// Field NAMES, TYPES, RANGES and REQUIRED flags all come from the workbook's
// 33_Data_Dictionary via the importer. Only the bilingual display labels and
// the section grouping are authored here, because the workbook carries no
// Arabic for these sheets. Column names are never renamed: they are the
// contract Power Query, DHIS2 and the export layer depend on.

export const V2_SHEET = {
  QUARTERLY: '26_Quarterly_Quality_Data',
  ANNUAL: '27_Annual_Indicators',
  PDSA: '28_Quality_Improvement',
};

// Columns the app manages itself rather than asking a user to type.
const SYSTEM_COLUMNS = new Set([
  'Record_ID', 'Project_ID', 'Facility_ID', 'Reporting_Quarter', 'Year',
  'Verification_Status', 'Patient_Experience_Score',
]);

/** Bilingual labels, authored per column. */
export const V2_LABELS = {
  // 26 — quarterly quality
  Records_Reviewed_N: { en: 'Records reviewed', ar: 'عدد السجلات المراجَعة', hint: { en: 'Sample size for this quarter’s audit', ar: 'حجم العينة لمراجعة هذا الربع' } },
  Pct_Complete_Documentation: { en: 'Documentation complete', ar: 'اكتمال التوثيق' },
  Pct_Correct_Diagnosis_Audit: { en: 'Diagnosis correct on audit', ar: 'صحة التشخيص عند المراجعة' },
  Pct_Rational_Prescribing: { en: 'Rational prescribing', ar: 'الوصف الدوائي الرشيد' },
  Pct_Antibiotic_URI: { en: 'Antibiotic for URI', ar: 'المضاد الحيوي لالتهاب الجهاز التنفسي العلوي', lowerIsBetter: true },
  HandHygiene_Compliance_Pct: { en: 'Hand-hygiene compliance (observed)', ar: 'الالتزام بنظافة اليدين (بالملاحظة)' },
  Adverse_Events_Reported: { en: 'Adverse events reported', ar: 'الأحداث الضارة المُبلَّغ عنها' },
  Adverse_Events_Reviewed: { en: 'Adverse events reviewed', ar: 'الأحداث الضارة المراجَعة' },
  Clinical_Audit_Done: { en: 'Clinical audits done', ar: 'عدد المراجعات السريرية' },
  MM_Review_Done: { en: 'Mortality/morbidity reviews done', ar: 'مراجعات الوفيات والاعتلال' },
  Pct_Referrals_With_Form: { en: 'Referrals with a completed form', ar: 'الإحالات المرفقة بنموذج مكتمل' },
  Complaints_Received: { en: 'Complaints received', ar: 'الشكاوى المستلمة' },
  Complaints_Resolved: { en: 'Complaints resolved', ar: 'الشكاوى المحلولة' },
  QI_Project_Active: { en: 'Active QI projects', ar: 'مشاريع تحسين الجودة النشطة' },
  Data_Collector: { en: 'Data collector', ar: 'جامع البيانات' },
  Notes: { en: 'Notes', ar: 'ملاحظات' },
  Patient_Experience_Score: { en: 'Patient experience score', ar: 'درجة تجربة المريض' },

  // 27 — annual indicators
  Catchment_Population: { en: 'Catchment population', ar: 'سكان منطقة الخدمة' },
  ANC4_Coverage_Pct: { en: 'ANC4 coverage', ar: 'تغطية الزيارة الرابعة للحمل' },
  FIC_Coverage_Pct: { en: 'Fully immunised children', ar: 'الأطفال مكتملو التطعيم' },
  Modern_FP_Uptake_Pct: { en: 'Modern family-planning uptake', ar: 'استخدام وسائل تنظيم الأسرة الحديثة' },
  HTN_Control_Rate_Pct: { en: 'Hypertension control rate', ar: 'معدل انضباط ضغط الدم' },
  DM_Control_Rate_Pct: { en: 'Diabetes control rate', ar: 'معدل انضباط السكري' },
  OPD_Visits_Per_Capita: { en: 'Outpatient visits per capita', ar: 'زيارات العيادات لكل فرد' },
  OOP_Payment_Pct: { en: 'Out-of-pocket payment reported', ar: 'الدفع من الجيب', lowerIsBetter: true },
  Staff_Turnover_Pct: { en: 'Staff turnover', ar: 'دوران الكوادر', lowerIsBetter: true },
  Budget_Received_vs_Planned_Pct: { en: 'Budget received vs planned', ar: 'الميزانية المستلمة مقابل المخططة' },
  Mortality_Events_Reviewed_N: { en: 'Mortality events reviewed', ar: 'وفيات جرت مراجعتها' },

  // 28 — PDSA
  Problem_Statement: { en: 'Problem statement', ar: 'صياغة المشكلة' },
  Change_Idea: { en: 'Change idea', ar: 'فكرة التغيير' },
  Prediction: { en: 'Prediction', ar: 'التوقع', hint: { en: 'What do you expect to happen, and by how much?', ar: 'ما الذي تتوقع حدوثه وبأي مقدار؟' } },
  Measurement_Plan: { en: 'Measurement plan', ar: 'خطة القياس' },
  Linked_Indicator_ID: { en: 'Linked indicator', ar: 'المؤشر المرتبط' },
  Baseline_Value: { en: 'Baseline value', ar: 'قيمة خط الأساس' },
  Target_Value: { en: 'Target value', ar: 'القيمة المستهدفة' },
  Test_Start: { en: 'Test start', ar: 'بداية الاختبار' },
  Test_End: { en: 'Test end', ar: 'نهاية الاختبار' },
  Result: { en: 'Result', ar: 'النتيجة' },
  Decision: { en: 'Decision', ar: 'القرار' },
  Status: { en: 'Status', ar: 'الحالة' },
};

/** The PDSA decision vocabulary — the classic adopt / adapt / abandon. */
export const PDSA_DECISIONS = [
  { value: 'Adopt', en: 'Adopt', ar: 'اعتماد', hint: { en: 'It worked — make it standard practice', ar: 'نجح — اجعله ممارسة معتمدة' } },
  { value: 'Adapt', en: 'Adapt', ar: 'تعديل', hint: { en: 'Promising — change it and test again', ar: 'واعد — عدّله واختبره مجدداً' } },
  { value: 'Abandon', en: 'Abandon', ar: 'إيقاف', hint: { en: 'It did not work — try a different idea', ar: 'لم ينجح — جرّب فكرة أخرى' } },
];

export const PDSA_STATUSES = [
  { value: 'planned', en: 'Planned', ar: 'مخطط' },
  { value: 'testing', en: 'Testing', ar: 'قيد الاختبار' },
  { value: 'complete', en: 'Complete', ar: 'مكتمل' },
  { value: 'abandoned', en: 'Abandoned', ar: 'متوقف' },
];

/** Section grouping, so a 21-column sheet is not one flat wall of inputs. */
const SECTIONS = {
  [V2_SHEET.QUARTERLY]: [
    { id: 'audit', en: 'Record review', ar: 'مراجعة السجلات',
      columns: ['Records_Reviewed_N', 'Pct_Complete_Documentation', 'Pct_Correct_Diagnosis_Audit'] },
    { id: 'prescribing', en: 'Prescribing', ar: 'الوصف الدوائي',
      columns: ['Pct_Rational_Prescribing', 'Pct_Antibiotic_URI'] },
    { id: 'safety', en: 'Safety & IPC', ar: 'السلامة ومكافحة العدوى',
      columns: ['HandHygiene_Compliance_Pct', 'Adverse_Events_Reported', 'Adverse_Events_Reviewed'] },
    { id: 'governance', en: 'Review & improvement', ar: 'المراجعة والتحسين',
      columns: ['Clinical_Audit_Done', 'MM_Review_Done', 'QI_Project_Active'] },
    { id: 'continuity', en: 'Referral & complaints', ar: 'الإحالة والشكاوى',
      columns: ['Pct_Referrals_With_Form', 'Complaints_Received', 'Complaints_Resolved'] },
    { id: 'admin', en: 'Collection', ar: 'الجمع', columns: ['Data_Collector', 'Notes'] },
  ],
  [V2_SHEET.ANNUAL]: [
    { id: 'denominator', en: 'Denominator', ar: 'المقام', columns: ['Catchment_Population'] },
    { id: 'coverage', en: 'Coverage', ar: 'التغطية',
      columns: ['ANC4_Coverage_Pct', 'FIC_Coverage_Pct', 'Modern_FP_Uptake_Pct', 'OPD_Visits_Per_Capita'] },
    { id: 'outcomes', en: 'Outcomes', ar: 'النتائج',
      columns: ['HTN_Control_Rate_Pct', 'DM_Control_Rate_Pct', 'Mortality_Events_Reviewed_N'] },
    { id: 'system', en: 'System & financing', ar: 'النظام والتمويل',
      columns: ['OOP_Payment_Pct', 'Staff_Turnover_Pct', 'Budget_Received_vs_Planned_Pct'] },
    { id: 'admin', en: 'Collection', ar: 'الجمع', columns: ['Data_Collector', 'Notes'] },
  ],
  [V2_SHEET.PDSA]: [
    { id: 'plan', en: 'Plan', ar: 'خطّط',
      columns: ['Problem_Statement', 'Change_Idea', 'Prediction', 'Measurement_Plan', 'Linked_Indicator_ID', 'Baseline_Value', 'Target_Value'] },
    { id: 'do', en: 'Do', ar: 'نفّذ', columns: ['Test_Start', 'Test_End'] },
    { id: 'study', en: 'Study', ar: 'ادرس', columns: ['Result'] },
    { id: 'act', en: 'Act', ar: 'اعمل', columns: ['Decision', 'Status', 'Notes'] },
  ],
};

const LONG_TEXT = new Set(['Problem_Statement', 'Change_Idea', 'Prediction', 'Measurement_Plan', 'Result', 'Notes']);

/** Derive the field kind from the compiled dictionary constraint. */
function fieldKind(name, constraint) {
  if (name === 'Decision') return 'select_decision';
  if (name === 'Status') return 'select_status';
  if (/^Test_(Start|End)$/.test(name)) return 'date';
  if (LONG_TEXT.has(name)) return 'textarea';
  if (constraint?.min === 0 && constraint?.max === 100) return 'percent';
  if (constraint?.integerNonNegative) return 'integer';
  return 'text';
}

/**
 * Build the renderable form spec for a v2 sheet from the compiled schema.
 * Any dictionary column not placed in a section still appears, so a workbook
 * change can never silently drop a field from the UI.
 */
export function buildV2FormSpec(schema, sheet) {
  const table = schema?.tables?.[sheet];
  if (!table) return null;
  const byName = new Map(table.columns.map(c => [c.name, c]));
  const placed = new Set();
  const sections = (SECTIONS[sheet] || []).map(sec => ({
    id: sec.id, en: sec.en, ar: sec.ar,
    fields: sec.columns.filter(n => byName.has(n)).map(n => {
      placed.add(n);
      const col = byName.get(n);
      const label = V2_LABELS[n] || { en: n.replace(/_/g, ' '), ar: n.replace(/_/g, ' ') };
      return {
        column: n, kind: fieldKind(n, col.constraint), constraint: col.constraint || null,
        labels: { en: label.en, ar: label.ar }, hint: label.hint || null,
        lowerIsBetter: Boolean(label.lowerIsBetter),
      };
    }),
  })).filter(sec => sec.fields.length);

  const unplaced = table.columns
    .filter(c => !placed.has(c.name) && !SYSTEM_COLUMNS.has(c.name))
    .map(c => ({
      column: c.name, kind: fieldKind(c.name, c.constraint), constraint: c.constraint || null,
      labels: { en: c.name.replace(/_/g, ' '), ar: c.name.replace(/_/g, ' ') }, hint: null,
    }));
  if (unplaced.length) {
    sections.push({ id: 'other', en: 'Other workbook fields', ar: 'حقول أخرى من المصنف', fields: unplaced });
  }

  return {
    sheet, grain: table.grain, headerRow: table.headerRow,
    columnCount: table.columns.length,
    sections,
    systemColumns: table.columns.filter(c => SYSTEM_COLUMNS.has(c.name)).map(c => c.name),
  };
}

export const allFields = spec => (spec?.sections || []).flatMap(s => s.fields);

const num = v => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).trim());
  return Number.isFinite(n) ? n : NaN;
};

/**
 * Validate values against the compiled dictionary constraints.
 * Errors block save; warnings are advisory (e.g. a subset that exceeds its
 * parent, which the workbook does not formally forbid but which is wrong).
 */
export function validateV2Values(spec, values = {}, extra = {}) {
  const errors = []; const warnings = [];
  for (const f of allFields(spec)) {
    const raw = values[f.column];
    const blank = raw === null || raw === undefined || raw === '';
    if (f.constraint?.required && blank) {
      errors.push({ field: f.column, message: 'This field is required' });
      continue;
    }
    if (blank) continue;
    if (f.kind === 'integer' || f.kind === 'percent') {
      const n = num(raw);
      if (Number.isNaN(n)) { errors.push({ field: f.column, message: 'Enter a number' }); continue; }
      if (f.constraint?.integerNonNegative && (!Number.isInteger(n) || n < 0)) {
        errors.push({ field: f.column, message: 'Enter a whole number of 0 or more' }); continue;
      }
      const { min, max } = f.constraint || {};
      if (min !== null && min !== undefined && n < min) errors.push({ field: f.column, message: `Must be at least ${min}` });
      if (max !== null && max !== undefined && n > max) errors.push({ field: f.column, message: `Must be at most ${max}` });
    }
  }

  // Cross-field sense checks the dictionary cannot express.
  const pair = (a, b, msg) => {
    const av = num(values[a]); const bv = num(values[b]);
    if (av !== null && bv !== null && !Number.isNaN(av) && !Number.isNaN(bv) && av > bv) {
      errors.push({ field: a, message: msg });
    }
  };
  pair('Complaints_Resolved', 'Complaints_Received', 'Cannot exceed complaints received');
  pair('Adverse_Events_Reviewed', 'Adverse_Events_Reported', 'Cannot exceed adverse events reported');

  if (spec?.sheet === V2_SHEET.PDSA) {
    const s = String(values.Test_Start ?? ''); const e = String(values.Test_End ?? '');
    if (s && e && e < s) errors.push({ field: 'Test_End', message: 'Test end is before test start' });
    if (values.Decision && !values.Result) {
      warnings.push({ field: 'Result', message: 'A decision without a recorded result cannot be justified' });
    }
  }
  if (spec?.sheet === V2_SHEET.QUARTERLY) {
    const reviewed = num(values.Records_Reviewed_N);
    if (reviewed !== null && !Number.isNaN(reviewed) && reviewed > 0 && reviewed < 10) {
      warnings.push({ field: 'Records_Reviewed_N', message: 'Fewer than 10 records reviewed — percentages will be very unstable' });
    }
  }
  if (extra.periodRequired && !extra.period) {
    errors.push({ field: extra.periodField || 'period', message: extra.periodMessage || 'A reporting period is required' });
  }
  return { valid: errors.length === 0, errors, warnings };
}

/** Completion counter for the progress readout. */
export function v2Completeness(spec, values = {}) {
  const fields = allFields(spec);
  const answered = fields.filter(f => {
    const v = values[f.column];
    return v !== null && v !== undefined && v !== '';
  }).length;
  return { total: fields.length, answered, percent: fields.length ? Math.round((answered / fields.length) * 100) : null };
}

/** YYYY-Qn helpers. */
export const QUARTER_RE = /^\d{4}-Q[1-4]$/;
export function recentQuarters(count = 8, from = new Date()) {
  const out = [];
  let y = from.getFullYear();
  let q = Math.floor(from.getMonth() / 3) + 1;
  for (let i = 0; i < count; i++) {
    out.push(`${y}-Q${q}`);
    q -= 1;
    if (q === 0) { q = 4; y -= 1; }
  }
  return out;
}
export function recentYears(count = 6, from = new Date()) {
  const y = from.getFullYear();
  return Array.from({ length: count }, (_, i) => String(y - i));
}
