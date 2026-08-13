// Declarative specification of the PHC Monitoring Workbook v1.1 calculation
// layer, transcribed from the workbook's own formulas. Each entry carries the
// verbatim Excel formula it came from, and `tools/monitoring.test.mjs` asserts
// the workbook still contains that formula — so if the workbook changes, the
// test fails instead of the app silently computing something else.
//
// Nothing here is invented. Where a workbook behaviour could not be reproduced
// faithfully it is marked `implemented: false` and surfaced in the app as
// "requires approval / not implemented" rather than replaced by a substitute.

export const WORKBOOK_VERSION = 'v1.1';

/** Sheet + column each gate reads, and the value that trips it. */
export const GATE_SPEC = [
  {
    id: 'gate_water', order: 1,
    labels: { en: 'Safe water', ar: 'مياه آمنة' },
    sheet: 'Infrastructure_Utilities', column: 'Improved_Water_On_Premises',
    failValue: 'No', calcColumn: 'Y',
    formula: 'IF($A5="","",IF(IFERROR(INDEX(Infrastructure_Utilities!$C$2:$C$400,MATCH($A5,Infrastructure_Utilities!$A$2:$A$400,0)),"x")="No",1,0))',
    failWhen: { en: 'No improved water source on the premises', ar: 'لا يوجد مصدر مياه محسّن داخل المرفق' },
  },
  {
    id: 'gate_ipc', order: 2,
    labels: { en: 'IPC basics', ar: 'أساسيات مكافحة العدوى' },
    sheet: 'IPC_Patient_Safety', column: 'Hand_Hygiene_Stations_Care_Points',
    failValue: 'No', calcColumn: 'Z',
    formula: 'IF($A5="","",IF(IFERROR(INDEX(IPC_Patient_Safety!$C$2:$C$400,MATCH($A5,IPC_Patient_Safety!$A$2:$A$400,0)),"x")="No",1,0))',
    failWhen: { en: 'No hand-hygiene station at care points', ar: 'لا توجد نقطة لغسل اليدين عند مواضع الرعاية' },
  },
  {
    id: 'gate_emergency_medicines', order: 3,
    labels: { en: 'Emergency medicines', ar: 'أدوية الطوارئ' },
    sheet: 'Medicines_Commodities', column: 'Available_Today',
    tracerItems: ['Adrenaline', 'Oxytocin'], failValue: 'No', calcColumn: 'AA',
    formula: 'IF($A5="","",IF(COUNTIFS(Medicines_Commodities!$A$2:$A$3500,$A5,Medicines_Commodities!$B$2:$B$3500,"Adrenaline",Medicines_Commodities!$D$2:$D$3500,"No")+COUNTIFS(Medicines_Commodities!$A$2:$A$3500,$A5,Medicines_Commodities!$B$2:$B$3500,"Oxytocin",Medicines_Commodities!$D$2:$D$3500,"No")>0,1,0))',
    failWhen: { en: 'Adrenaline or oxytocin not available today', ar: 'الأدرينالين أو الأوكسيتوسين غير متوفر اليوم' },
  },
  {
    id: 'gate_referral', order: 4,
    labels: { en: 'Referral/communication', ar: 'الإحالة والاتصال' },
    sheet: 'Referral_Continuity', column: 'Transport_Arrangement_24h',
    failValue: 'No', calcColumn: 'AB',
    formula: 'IF($A5="","",IF(IFERROR(INDEX(Referral_Continuity!$F$2:$F$400,MATCH($A5,Referral_Continuity!$A$2:$A$400,0)),"x")="No",1,0))',
    failWhen: { en: 'No 24-hour emergency transport arrangement', ar: 'لا يوجد ترتيب لنقل الطوارئ على مدار الساعة' },
  },
  {
    id: 'gate_waste', order: 5,
    labels: { en: 'Waste disposal', ar: 'التخلص من النفايات' },
    sheet: 'Infrastructure_Utilities', column: 'Safe_Waste_Segregation_Disposal',
    failValue: 'No', calcColumn: 'AC',
    formula: 'IF($A5="","",IF(IFERROR(INDEX(Infrastructure_Utilities!$J$2:$J$400,MATCH($A5,Infrastructure_Utilities!$A$2:$A$400,0)),"x")="No",1,0))',
    failWhen: { en: 'Clinical waste not safely segregated and disposed of', ar: 'النفايات الطبية لا تُفرز ويُتخلص منها بأمان' },
  },
  {
    id: 'gate_documentation', order: 6,
    labels: { en: 'Documentation', ar: 'التوثيق' },
    sheet: 'Health_Information_Systems', column: 'Registers_Complete',
    failValue: 'No', calcColumn: 'AD',
    formula: 'IF($A5="","",IF(IFERROR(INDEX(Health_Information_Systems!$E$2:$E$400,MATCH($A5,Health_Information_Systems!$A$2:$A$400,0)),"x")="No",1,0))',
    failWhen: { en: 'Registers not complete', ar: 'السجلات غير مكتملة' },
  },
  {
    id: 'gate_staffing', order: 7,
    labels: { en: 'Minimum staffing', ar: 'الحد الأدنى من الكوادر' },
    sheet: 'Workforce', column: 'Present_On_Assessment_Day',
    cadres: ['Physician', 'Nurse', 'Midwife'], calcColumn: 'AE',
    formula: 'IF($A5="","",IF(COUNTIF(Workforce!$A$2:$A$2500,$A5)=0,0,IF(SUMIFS(Workforce!$D$2:$D$2500,Workforce!$A$2:$A$2500,$A5,Workforce!$B$2:$B$2500,"Physician")+SUMIFS(Workforce!$D$2:$D$2500,Workforce!$A$2:$A$2500,$A5,Workforce!$B$2:$B$2500,"Nurse")+SUMIFS(Workforce!$D$2:$D$2500,Workforce!$A$2:$A$2500,$A5,Workforce!$B$2:$B$2500,"Midwife")=0,1,0)))',
    failWhen: { en: 'No physician, nurse or midwife present on the assessment day', ar: 'لا يوجد طبيب أو ممرض أو قابلة حاضر يوم التقييم' },
    note: {
      en: 'The workbook returns 0 (not failed) when a facility has no Workforce rows at all. This app reports that case as "unknown" instead, so absent data is never displayed as a pass.',
      ar: 'يعيد المصنف صفراً عند غياب صفوف الكوادر تماماً؛ يعرضها هذا التطبيق «غير معروف» بدل اعتبارها ناجحة.',
    },
  },
];

/**
 * The 14 domains of the overall PHC score, in workbook column order I..V.
 * `weightRow` is the row in Targets_Benchmarks the weight comes from.
 */
export const DOMAIN_SPEC = [
  { id: 'infrastructure', calcColumn: 'I', weightRow: 12, weightLabel: 'Infrastructure',
    labels: { en: 'Infrastructure', ar: 'البنية التحتية' },
    method: 'sheet_score_percent', sheet: 'Infrastructure_Utilities' },
  { id: 'workforce', calcColumn: 'J', weightRow: 13, weightLabel: 'Workforce',
    labels: { en: 'Workforce', ar: 'الكوادر' },
    method: 'workforce_composite', sheet: 'Workforce',
    detail: '0.6 × (filled ÷ approved × 100) + 0.4 × (100 − absenteeism%). N/A when approved posts total zero.',
    formula: 'IF(SUMIFS(Workforce!$C:$C,...)=0,"N/A",ROUND(0.6*100*SUMIFS(filled)/SUMIFS(approved)+0.4*(100-IF(SUMIFS(expected)=0,0,100*SUMIFS(absent)/SUMIFS(expected))),1))' },
  { id: 'medicines', calcColumn: 'K', weightRow: 14, weightLabel: 'Medicines',
    labels: { en: 'Medicines', ar: 'الأدوية' },
    method: 'yes_no_share', sheet: 'Medicines_Commodities', column: 'Available_Today' },
  { id: 'equipment', calcColumn: 'L', weightRow: 15, weightLabel: 'Equipment',
    labels: { en: 'Equipment', ar: 'التجهيزات' },
    method: 'yes_no_share', sheet: 'Equipment_Diagnostics', column: 'Functional' },
  { id: 'service_availability', calcColumn: 'M', weightRow: 16, weightLabel: 'Service availability',
    labels: { en: 'Service availability', ar: 'توافر الخدمات' },
    method: 'yes_no_share', sheet: 'Service_Readiness', column: 'Service_Offered' },
  { id: 'service_readiness', calcColumn: 'N', weightRow: 17, weightLabel: 'Service readiness',
    labels: { en: 'Service readiness', ar: 'جاهزية الخدمات' },
    method: 'mean_readiness_percent', sheet: 'Service_Readiness', column: 'Readiness_Percent',
    detail: 'Mean of Readiness_Percent across offered services, excluding N/A and blanks.' },
  { id: 'quality_safety', calcColumn: 'O', weightRow: 18, weightLabel: 'Quality & safety',
    labels: { en: 'Quality & safety', ar: 'الجودة والسلامة' },
    method: 'sheet_score_percent', sheet: 'IPC_Patient_Safety' },
  { id: 'infection_prevention', calcColumn: 'P', weightRow: 19, weightLabel: 'Infection prevention',
    labels: { en: 'Infection prevention', ar: 'مكافحة العدوى' },
    method: 'sheet_score_percent', sheet: 'IPC_Patient_Safety',
    duplicateOf: 'quality_safety',
    note: {
      en: 'The workbook sets this column to =O5, so "Quality & safety" and "Infection prevention" are the SAME IPC score counted twice, each carrying its own weight. Reproduced faithfully and flagged — it is a workbook design question, not a defect to fix silently.',
      ar: 'يضبط المصنف هذا العمود ليساوي عمود الجودة والسلامة، فتُحتسب درجة مكافحة العدوى مرتين. أُعيد إنتاج السلوك كما هو مع الإشارة إليه.',
    } },
  { id: 'information_systems', calcColumn: 'Q', weightRow: 20, weightLabel: 'Information systems',
    labels: { en: 'Information systems', ar: 'نظم المعلومات' },
    method: 'sheet_score_percent', sheet: 'Health_Information_Systems' },
  { id: 'patient_experience', calcColumn: 'R', weightRow: 21, weightLabel: 'Patient experience',
    labels: { en: 'Patient experience', ar: 'تجربة المريض' },
    method: 'sheet_score_percent', sheet: 'Patient_Experience' },
  { id: 'referral_system', calcColumn: 'S', weightRow: 22, weightLabel: 'Referral system',
    labels: { en: 'Referral system', ar: 'نظام الإحالة' },
    method: 'sheet_score_percent', sheet: 'Referral_Continuity' },
  { id: 'emergency_resilience', calcColumn: 'T', weightRow: 23, weightLabel: 'Emergency resilience',
    labels: { en: 'Emergency resilience', ar: 'الجاهزية للطوارئ' },
    method: 'sheet_score_percent', sheet: 'Emergency_Resilience' },
  { id: 'management', calcColumn: 'U', weightRow: 24, weightLabel: 'Management',
    labels: { en: 'Management', ar: 'الإدارة' },
    method: 'sheet_score_percent', sheet: 'Facility_Profile' },
  { id: 'mnch_immunization', calcColumn: 'V', weightRow: 25, weightLabel: 'MNCH & immunization',
    labels: { en: 'MNCH & immunization', ar: 'صحة الأم والطفل والتطعيم' },
    method: 'mean_of_two_sheet_scores', sheets: ['Maternal_Newborn_Child', 'Immunization'],
    detail: 'Mean of the two sheet Score_Percent values; N/A if either is missing (the workbook wraps the sum in IFERROR).' },
];

/** Monthly indicators computed per facility-month (Calculations AN..BB). */
export const MONTHLY_INDICATOR_SPEC = [
  { id: 'absenteeism_pct', labels: { en: 'Staff absenteeism rate', ar: 'معدل غياب الكوادر' },
    numerator: 'Staff_Days_Absent', denominator: 'Total_Staff_Days_Expected', direction: 'lower_better' },
  { id: 'referral_completion_pct', labels: { en: 'Referral completion', ar: 'إتمام الإحالة' },
    numerator: 'Referrals_Completed', denominator: 'Referrals_Made', direction: 'higher_better' },
  { id: 'complaint_resolution_pct', labels: { en: 'Complaint resolution', ar: 'حل الشكاوى' },
    numerator: 'Complaints_Resolved', denominator: 'Patient_Complaints', direction: 'higher_better' },
  { id: 'htn_control_pct', labels: { en: 'HTN control rate', ar: 'انضباط ضغط الدم' },
    numerator: 'Hypertension_Patients_Controlled', denominator: 'Hypertension_Patients_Seen', direction: 'higher_better' },
  { id: 'dm_control_pct', labels: { en: 'DM control rate', ar: 'انضباط السكري' },
    numerator: 'Diabetes_Patients_Controlled', denominator: 'Diabetes_Patients_Seen', direction: 'higher_better' },
  { id: 'penta3_coverage_pct', labels: { en: 'Penta3 coverage (proxy)', ar: 'تغطية الخماسي (تقديري)' },
    numerator: 'DPT_or_Penta_Doses', numeratorDivisor: 3,
    denominatorFrom: 'facility.populationUnder5', denominatorDivisor: 60,
    cap: 150, direction: 'higher_better',
    detail: 'Penta doses ÷ 3 against (under-5 population ÷ 60). Proxy only; capped at 150 per the indicator dictionary.' },
  { id: 'anc1_coverage_pct', labels: { en: 'ANC1 coverage (proxy)', ar: 'تغطية الحمل الأولى (تقديري)' },
    numerator: 'Antenatal_First_Visits',
    denominatorFrom: 'facility.womenOfReproductiveAge', denominatorFactor: 0.033, denominatorDivisor: 12,
    cap: 150, direction: 'higher_better',
    detail: 'ANC first visits against (WRA × 3.3% ÷ 12). Fertility assumption is national, not local.' },
  { id: 'stockout_rate_pct', labels: { en: 'Stock-out rate', ar: 'معدل نفاد المخزون' },
    method: 'stockout_days_over_tracer_days', direction: 'lower_better',
    detail: 'Stock-out days across tracers ÷ (90 × tracers with data).' },
];

/** R01–R14, transcribed verbatim from Data_Validation rows 35–48. */
export const DQ_RULE_SPEC = [
  { id: 'R01', workbookText: 'Duplicate or missing Facility_ID', severity: 'critical',
    labels: { en: 'Duplicate or missing Facility_ID', ar: 'رمز مرفق مكرر أو مفقود' },
    remediation: { en: 'Resolve the facility mapping before submitting.', ar: 'عالج ربط المرفق قبل الإرسال.' }, implemented: true },
  { id: 'R02', workbookText: 'Invalid or future dates', severity: 'major',
    labels: { en: 'Invalid or future dates', ar: 'تواريخ غير صحيحة أو مستقبلية' },
    remediation: { en: 'Correct the date at source.', ar: 'صحّح التاريخ في المصدر.' }, implemented: true },
  { id: 'R03', workbookText: 'Percentages outside 0–100', severity: 'major',
    labels: { en: 'Percentages outside 0–100', ar: 'نسب خارج النطاق ٠–١٠٠' },
    remediation: { en: 'Check the entered percentage.', ar: 'راجع النسبة المُدخلة.' }, implemented: true },
  { id: 'R04', workbookText: 'Numerator greater than denominator', severity: 'critical',
    labels: { en: 'Numerator greater than denominator', ar: 'البسط أكبر من المقام' },
    remediation: { en: 'Recount both figures from the register.', ar: 'أعد العد من السجل.' }, implemented: true },
  { id: 'R05', workbookText: 'Denominator zero → indicator shows N/A, never an error', severity: 'info',
    labels: { en: 'Zero denominator handled as N/A', ar: 'المقام صفر يظهر N/A' },
    remediation: { en: 'No action — the indicator is correctly withheld.', ar: 'لا إجراء — المؤشر محجوب بشكل صحيح.' },
    implemented: true, isConvention: true },
  { id: 'R06', workbookText: 'Missing mandatory fields', severity: 'major',
    labels: { en: 'Missing mandatory fields', ar: 'حقول إلزامية مفقودة' },
    remediation: { en: 'Complete the required fields.', ar: 'أكمل الحقول المطلوبة.' }, implemented: true },
  { id: 'R07', workbookText: 'Facility level inconsistent with services reported', severity: 'warning',
    labels: { en: 'Facility level inconsistent with services', ar: 'مستوى المرفق لا يتفق مع الخدمات' },
    remediation: { en: 'Confirm the level or the reported service.', ar: 'أكّد المستوى أو الخدمة.' }, implemented: true,
    detail: 'A Health Post reporting delivery care is flagged for review, not blocked.' },
  { id: 'R08', workbookText: 'Duplicate facility-month rows in Monthly_Service_Data', severity: 'critical',
    labels: { en: 'Duplicate facility-month report', ar: 'تكرار تقرير المرفق للشهر نفسه' },
    remediation: { en: 'Keep one report per facility per month.', ar: 'تقرير واحد لكل مرفق لكل شهر.' }, implemented: true },
  { id: 'R09', workbookText: 'Service volume outliers (>3× facility median or 0 with prior activity)', severity: 'warning',
    labels: { en: 'Service volume outlier', ar: 'قيمة شاذة في حجم الخدمة' },
    remediation: { en: 'Verify against the register before accepting.', ar: 'تحقق من السجل قبل القبول.' }, implemented: true },
  { id: 'R10', workbookText: 'Service reported without minimum readiness', severity: 'warning',
    labels: { en: 'Service reported without minimum readiness', ar: 'خدمة مُبلَّغ عنها دون الحد الأدنى من الجاهزية' },
    remediation: { en: 'Check readiness components for that service.', ar: 'راجع مكونات الجاهزية لتلك الخدمة.' }, implemented: true },
  { id: 'R11', workbookText: 'Stock availability inconsistent with stock-out days', severity: 'major',
    labels: { en: 'Stock availability inconsistent with stock-out days', ar: 'التوفر لا يتفق مع أيام النفاد' },
    remediation: { en: 'Reconcile against the stock card.', ar: 'طابق مع بطاقة الصنف.' }, implemented: true,
    detail: 'Available today = Yes with 90 stock-out days, or = No with 0 stock-out days.' },
  { id: 'R12', workbookText: 'Staff present > approved establishment', severity: 'major',
    labels: { en: 'Staff present exceeds approved posts', ar: 'الحاضرون أكثر من الوظائف المعتمدة' },
    remediation: { en: 'Recount by walking the facility.', ar: 'أعد العد بالجولة الميدانية.' }, implemented: true },
  { id: 'R13', workbookText: 'GPS outside the expected regional bounds', severity: 'major',
    labels: { en: 'GPS outside regional bounds', ar: 'الإحداثيات خارج حدود المنطقة' },
    remediation: { en: 'Recapture coordinates at the main entrance.', ar: 'أعد التقاط الإحداثيات عند المدخل.' }, implemented: true },
  { id: 'R14', workbookText: 'Missing verification status', severity: 'major',
    labels: { en: 'Missing verification status', ar: 'حالة التحقق مفقودة' },
    remediation: { en: 'Record whether the value was verified or reported only.', ar: 'سجّل ما إذا كانت القيمة متحقَّقاً منها أم مُبلَّغة فقط.' }, implemented: true },
];

/** DQ score bands from the technical guide. */
export const DQ_BANDS = [
  { id: 'green', min: 95, labels: { en: 'Green', ar: 'أخضر' } },
  { id: 'yellow', min: 85, labels: { en: 'Yellow', ar: 'أصفر' } },
  { id: 'orange', min: 70, labels: { en: 'Orange', ar: 'برتقالي' } },
  { id: 'red', min: 0, labels: { en: 'Red', ar: 'أحمر' } },
];

/** Answer semantics — Instructions row 19, stated in both languages. */
export const ANSWER_SEMANTICS = {
  scored: ['Yes', 'No'],
  excluded: ['Unknown', 'Not applicable', 'Not assessed'],
  rule: {
    en: 'Scores count only Yes and No. Unknown, Not applicable and Not assessed are excluded from both numerator and denominator, so honesty is never punished. Zero denominators display N/A, never an error or a fake 0%.',
    ar: 'تُحتسب الدرجات من إجابات «نعم» و«لا» فقط — أما «غير معروف» و«لا ينطبق» و«لم يُقيَّم» فتُستبعد من البسط والمقام معاً، فلا يُعاقَب الصدق أبداً. وعند انعدام المقام تظهر N/A وليس خطأً أو صفراً زائفاً.',
  },
};

/** Entity grains, as stated in the brief and matching the workbook tables. */
export const ENTITY_GRAINS = {
  Facility_Master_List: 'one facility',
  Monthly_Service_Data: 'one facility × one reporting month',
  Workforce: 'one facility × one cadre',
  Medicines_Commodities: 'one facility × one tracer item',
  Equipment_Diagnostics: 'one facility × one equipment item',
  Service_Readiness: 'one facility × one service',
  Facility_Profile: 'one facility × assessment round',
  Infrastructure_Utilities: 'one facility × assessment round',
  Maternal_Newborn_Child: 'one facility × assessment round',
  Immunization: 'one facility × assessment round',
  NCD_Mental_Health: 'one facility × assessment round',
  Communicable_Diseases: 'one facility × assessment round',
  Referral_Continuity: 'one facility × assessment round',
  IPC_Patient_Safety: 'one facility × assessment round',
  Community_Engagement: 'one facility × assessment round',
  Patient_Experience: 'one facility × assessment round',
  Health_Information_Systems: 'one facility × assessment round',
  Emergency_Resilience: 'one facility × assessment round',
  Quality_Improvement: 'one facility × quarter',
  Action_Plan: 'one corrective action',
  Supervision_Log: 'one supervision visit',
};

/** Sheets that hold Yes/No assessment domains (Items_Yes / Items_No / Score_Percent). */
export const DOMAIN_SHEETS = [
  'Facility_Profile', 'Infrastructure_Utilities', 'Maternal_Newborn_Child', 'Immunization',
  'NCD_Mental_Health', 'Communicable_Diseases', 'Referral_Continuity', 'IPC_Patient_Safety',
  'Community_Engagement', 'Patient_Experience', 'Health_Information_Systems', 'Emergency_Resilience',
];

/** Operational (non-domain) entity sheets the app stores. */
export const OPERATIONAL_SHEETS = [
  'Facility_Master_List', 'Monthly_Service_Data', 'Workforce', 'Medicines_Commodities',
  'Equipment_Diagnostics', 'Service_Readiness', 'Quality_Improvement', 'Action_Plan', 'Supervision_Log',
];

/** Reference sheets compiled into configuration rather than stored as records. */
export const REFERENCE_SHEETS = [
  'Indicator_Dictionary', 'Targets_Benchmarks', 'Data_Validation', 'Column_Glossary_AR', 'Instructions',
];

/** Sheets the importer deliberately does not compile. */
export const EXCLUDED_SHEETS = {
  Calculations: 'Formula engine — reproduced in code as monitoring-engine.js, with the formulas transcribed into monitoring-spec.mjs.',
  Chart_Data: 'Pre-shaped chart blocks — the app computes its own from stored records.',
  National_Dashboard: 'Presentation sheet — reproduced as a React view.',
  Regional_Dashboard: 'Presentation sheet — reproduced as a React view.',
  District_Dashboard: 'Presentation sheet — reproduced as a React view.',
  Facility_Dashboard: 'Presentation sheet — reproduced as a React view.',
  Data_Quality_Report: 'Computed output — reproduced by the DQ engine.',
};

/** The placeholder row in the production workbook. Never imported as a facility. */
export const PLACEHOLDER_FACILITY_ID = 'EXAMPLE-0001';

// ---------------------------------------------------------------------------
// Monthly paper form (PHC_Monthly_Paper_Form_EN_AR.docx)
// ---------------------------------------------------------------------------
// Section order, labels and sequence are the PAPER order, which differs from
// the workbook's column order in three places (emergency cases; HTN/DM seen
// vs controlled). The digital form and its printout follow the paper.

export const PAPER_FORM = {
  titles: {
    en: 'MONTHLY FACILITY REPORT — PRIMARY HEALTH CARE',
    ar: 'التقرير الشهري للمرفق — الرعاية الصحية الأولية',
  },
  subtitles: {
    en: 'One form per facility per month. Facilities without a computer use the paper form; the district health office enters it.',
    ar: 'نموذج واحد لكل مرفق عن كل شهر. المرافق التي لا يتوفر لديها حاسوب تستخدم النموذج الورقي ويُدخله مكتب البلدية الصحي.',
  },
  declaration: {
    en: 'Declaration: figures are taken from facility registers and are complete for the month.',
    ar: 'إقرار: الأرقام مأخوذة من سجلات المرفق وهي كاملة عن الشهر.',
  },
  footerNote: {
    en: 'Ministry of Health — PHC · 2026',
    ar: 'وزارة الصحة — الرعاية الصحية الأولية',
  },
  // Header metadata. `column` is the Monthly_Service_Data column, or null when
  // the field has no digital counterpart (see `attestation` below).
  header: [
    { id: 'facility_name', en: 'Facility name', ar: 'اسم المرفق', type: 'text', column: null, from: 'facility' },
    { id: 'facility_id', en: 'Facility ID', ar: 'رمز المرفق', type: 'text', column: 'Facility_ID', from: 'facility' },
    { id: 'reporting_month', en: 'Reporting month (YYYY-MM)', ar: 'شهر الإبلاغ', type: 'month', column: 'Reporting_Month' },
    { id: 'district', en: 'District', ar: 'البلدية', type: 'text', column: null, from: 'facility' },
    { id: 'completed_by', en: 'Completed by (name & role)', ar: 'أعدّه (الاسم والصفة)', type: 'text', column: null, attestation: true },
    { id: 'completed_date', en: 'Date', ar: 'التاريخ', type: 'date', column: null, attestation: true },
  ],
  // Signature/receipt block. Kept as attestation metadata on the digital
  // record — the workbook drops these entirely on transcription.
  attestation: [
    { id: 'facility_head', en: 'Facility head — name', ar: 'رئيس المرفق — الاسم', type: 'text' },
    { id: 'district_officer_received', en: 'District officer — received on', ar: 'موظف البلدية — تاريخ الاستلام', type: 'date' },
  ],
  sections: [
    {
      id: 'A', en: 'Outpatient care', ar: 'العيادات الخارجية',
      fields: [
        { column: 'Total_Outpatient_Visits', en: 'Total outpatient visits', ar: 'إجمالي زيارات العيادات الخارجية' },
        { column: 'New_Outpatient_Visits', en: 'New outpatient visits', ar: 'الزيارات الجديدة' },
        { column: 'Follow_Up_Visits', en: 'Follow-up visits', ar: 'زيارات المتابعة' },
        { column: 'Children_Under_5_Visits', en: 'Children under 5 visits', ar: 'زيارات الأطفال دون الخامسة' },
        { column: 'Emergency_Cases', en: 'Emergency cases', ar: 'حالات الطوارئ' },
      ],
    },
    {
      id: 'B', en: 'Maternal & newborn', ar: 'صحة الأم والوليد',
      fields: [
        { column: 'Antenatal_First_Visits', en: 'Antenatal first visits (ANC1)', ar: 'زيارات رعاية الحمل الأولى' },
        { column: 'Antenatal_Fourth_or_Eighth_Visits', en: 'Antenatal 4th/8th visits', ar: 'زيارات رعاية الحمل الرابعة/الثامنة' },
        { column: 'Deliveries', en: 'Deliveries (if applicable)', ar: 'الولادات (إن وجدت)', optional: true },
        { column: 'Postnatal_Visits', en: 'Postnatal visits', ar: 'زيارات ما بعد الولادة' },
        { column: 'Family_Planning_Clients', en: 'Family planning clients', ar: 'منتفعات تنظيم الأسرة' },
      ],
    },
    {
      id: 'C', en: 'Immunization', ar: 'التطعيم',
      fields: [
        { column: 'Fully_Immunized_Children', en: 'Fully immunized children', ar: 'الأطفال مكتملو التطعيم' },
        { column: 'DPT_or_Penta_Doses', en: 'DPT/Penta doses given', ar: 'جرعات الخماسي المعطاة' },
        { column: 'Measles_Doses', en: 'Measles doses given', ar: 'جرعات الحصبة المعطاة' },
      ],
    },
    {
      id: 'D', en: 'Chronic diseases', ar: 'الأمراض المزمنة',
      fields: [
        { column: 'Hypertension_Patients_Seen', en: 'Hypertension patients seen', ar: 'مرضى الضغط المراجعون' },
        { column: 'Hypertension_Patients_Controlled', en: '— of them, controlled', ar: 'ومنهم المنضبطون', sub: true, subsetOf: 'Hypertension_Patients_Seen' },
        { column: 'Diabetes_Patients_Seen', en: 'Diabetes patients seen', ar: 'مرضى السكري المراجعون' },
        { column: 'Diabetes_Patients_Controlled', en: '— of them, controlled', ar: 'ومنهم المنضبطون', sub: true, subsetOf: 'Diabetes_Patients_Seen' },
      ],
    },
    {
      id: 'E', en: 'Infectious diseases', ar: 'الأمراض المعدية',
      fields: [
        { column: 'TB_Suspects_Tested', en: 'TB suspects tested / referred', ar: 'المشتبه بالسل المفحوصون/المحالون' },
        { column: 'TB_Cases_Identified', en: 'TB cases identified', ar: 'حالات السل المكتشفة' },
        { column: 'HIV_Tests', en: 'HIV tests done', ar: 'فحوص فيروس نقص المناعة' },
        { column: 'Positive_HIV_Tests', en: '— of them, positive', ar: 'ومنها الإيجابية', sub: true, subsetOf: 'HIV_Tests' },
      ],
    },
    {
      id: 'F', en: 'Referral & complaints', ar: 'الإحالة والشكاوى',
      fields: [
        { column: 'Referrals_Made', en: 'Referrals made', ar: 'الإحالات الصادرة' },
        { column: 'Referrals_Completed', en: 'Referrals completed (arrived)', ar: 'الإحالات المكتملة (وصلت)', subsetOf: 'Referrals_Made' },
        { column: 'Patient_Complaints', en: 'Patient complaints received', ar: 'الشكاوى المستلمة' },
        { column: 'Complaints_Resolved', en: 'Complaints resolved', ar: 'الشكاوى المحلولة', subsetOf: 'Patient_Complaints' },
      ],
    },
    {
      id: 'G', en: 'Staffing & supplies', ar: 'الكوادر والإمدادات',
      fields: [
        { column: 'Stockout_Days', en: 'Days any essential medicine out of stock', ar: 'أيام نفاد أي دواء أساسي', max: 31 },
        { column: 'Staff_Days_Absent', en: 'Staff-days absent (unapproved)', ar: 'أيام غياب الموظفين (غير المُجاز)' },
        { column: 'Total_Staff_Days_Expected', en: 'Total staff-days expected', ar: 'إجمالي أيام العمل المتوقعة', subsetParent: true },
      ],
    },
  ],
  // Digital-only columns the clerk supplies outside the paper form.
  digitalOnly: [
    { column: 'Row_Key', reason: 'Computed duplicate key (facility|month) — never keyed.' },
    { column: 'Reports_Submitted_On_Time', reason: 'Timeliness numerator; no paper capture.' },
    { column: 'Reports_Expected', reason: 'Timeliness denominator; no paper capture.' },
    { column: 'Data_Verified', reason: 'Verification status (DQ rule R14); no paper counterpart.' },
  ],
  // Numerator/denominator pairs the digital form validates inline (rule R04).
  subsetPairs: [
    ['Hypertension_Patients_Controlled', 'Hypertension_Patients_Seen'],
    ['Diabetes_Patients_Controlled', 'Diabetes_Patients_Seen'],
    ['Positive_HIV_Tests', 'HIV_Tests'],
    ['Referrals_Completed', 'Referrals_Made'],
    ['Complaints_Resolved', 'Patient_Complaints'],
    ['Staff_Days_Absent', 'Total_Staff_Days_Expected'],
    ['TB_Cases_Identified', 'TB_Suspects_Tested'],
  ],
};

/** Workflow calendar from the Arabic quick-start and Instructions §9. */
export const MONTHLY_WORKFLOW = [
  { days: '1–5', en: 'Collect facility reports and enter them', ar: 'جمع وإدخال التقارير' },
  { days: '6', en: 'Run data quality; clear every red cell before the monthly meeting', ar: 'فحص جودة البيانات قبل الاجتماع الشهري' },
  { days: '7', en: 'Review the district dashboard and update the action plan', ar: 'مراجعة لوحة البلدية وتحديث الإجراءات' },
  { days: '8', en: 'Print facility scorecards and send them as feedback', ar: 'طباعة بطاقات المرافق وإرسالها' },
  { days: '48h', en: 'Any CRITICAL facility requires action within 48 hours, before any other improvement', ar: 'أي مرفق حرِج يستوجب إجراءً خلال ٤٨ ساعة قبل أي تحسين آخر', critical: true },
];
