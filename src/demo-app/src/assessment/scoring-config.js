// VERSIONED SCORING CONFIGURATION — PHC facility assessment (I-01)
// ===========================================================================
// THIS CONFIGURATION IS NOT MINISTRY-APPROVED. `approved: false` makes every
// score the app renders carry a provisional label. Do not remove that flag
// without a signed indicator mapping from the PHC Directorate.
//
// Why an explicit config exists
// ---------------------------------------------------------------------------
// The supplied analysis starter (phc_assessment_analysis_starter.R) declares
// five domains with illustrative item vectors and says, in its own comments,
// "TODO: replace the illustrative item vectors with the final export names."
// Those names do NOT all exist in the supplied I-01 XLSForm. Silently
// substituting a similar-sounding field would produce a readiness score that
// looks authoritative and is wrong. So every item below records:
//
//   sourceItem  – the name used by the R starter
//   field       – the real I-01 field, or null when the form cannot measure it
//   mapping     – exact | renamed | derived | unmapped
//   rationale   – why this substitution is defensible (or why none was made)
//
// A domain is only scored when its coverage is 'complete' or 'partial'.
// Coverage 'insufficient' means the current form cannot measure the domain:
// it is reported as "not measured" and excluded from the composite entirely.
// ===========================================================================

export const SCORING_CONFIG_VERSION = '0.3.0-provisional';

// Choice-value scoring conventions, applied consistently across domains.
//  yesno : yes = 1, no = 0
//  yndoc : document seen = 1, reported-not-seen = 0.5, no = 0
//          (the assessment design's rule that self-report alone never scores full)
//  func3 : functional = 1, available-but-not-functional = 0.5, not available = 0
//          (mirrors the national workbook's "Yes + 0.5 x Partial" convention)
// 'unknown' and 'na' are excluded from the denominator, never counted as failure.
const YES = { scoreWhen: ['yes'] };
const YNDOC = { scoreWhen: ['yes_seen'], partialWhen: ['yes_rep'] };
const FUNC3 = { scoreWhen: ['func'], partialWhen: ['notfunc'] };

export const SCORING_CONFIG = {
  version: SCORING_CONFIG_VERSION,
  formId: 'phc_i01_manager_core',
  formVersion: '2026080801',
  approved: false,
  approvalAuthority: 'MoH Primary Health Care Directorate / PHC Measurement & Quality Committee',
  provisionalLabel: {
    en: 'Provisional — pending Ministry-approved indicator mapping',
    ar: 'مبدئي — بانتظار اعتماد الوزارة لخريطة المؤشرات',
  },
  basis: 'Domain structure from phc_assessment_analysis_starter.R (section 3); item names reconciled by hand against PHC_I01_Facility_Manager_Core_EN_AR.xlsx v2026080801.',
  geometricFloor: 5,
  compositeMethod: 'geometric_mean_of_available_domains',
  ragBands: { good: 80, acceptable: 60, weak: 40 },
  gateOverride: 'Any failed critical gate forces RAG to Critical regardless of score.',

  // Domains whose coverage is high enough to score are listed with the exact
  // field each item resolves to. Nothing is inferred at runtime.
  domains: [
    {
      id: 'D5_infrastructure',
      labels: { en: 'Infrastructure & utilities', ar: 'البنية التحتية والمرافق' },
      coverage: 'complete',
      sourceItemCount: 5,
      note: {
        en: 'All five source items resolve to real I-01 fields. Two are renamed and one is derived from the water-source choice list.',
        ar: 'جميع البنود الخمسة تقابل حقولاً فعلية في النموذج؛ اثنان بإعادة تسمية وواحد مشتق من قائمة مصادر المياه.',
      },
      items: [
        { sourceItem: 'water_improved', field: 'water_source', mapping: 'derived', ...{ scoreWhen: ['piped', 'tank', 'well'] },
          rationale: 'JMP "improved source" = piped / protected tank / protected well. Unprotected and none score 0. Same choice list the water gate uses.' },
        { sourceItem: 'power_functional', field: 'power_today', mapping: 'renamed', ...YES,
          rationale: 'I-01 asks whether electricity is available now from mains or generator — the same construct.' },
        { sourceItem: 'sanitation_ok', field: 'sanitation', mapping: 'renamed', ...YES,
          rationale: 'I-01 asks for a functioning improved patient toilet.' },
        { sourceItem: 'waste_segregation', field: 'waste_segregation', mapping: 'exact', ...YES,
          rationale: 'Identical field name and construct.' },
        { sourceItem: 'comm_equipment', field: 'comms', mapping: 'renamed', ...YES,
          rationale: 'I-01 asks for a working phone or radio to the referral hospital.' },
      ],
      unmappedSourceItems: [],
      formFieldsNotInSourceDomain: ['backup_power', 'privacy_room', 'disability_access', 'sharps_box', 'cold_chain', 'temp_log', 'oxygen', 'transport24'],
    },
    {
      id: 'D6_medicines',
      labels: { en: 'Tracer medicines', ar: 'الأدوية الدليلية' },
      coverage: 'partial',
      sourceItemCount: 8,
      note: {
        en: 'Seven of eight source items map to real fields. Stock-card currency is not asked by I-01, so the domain is scored on availability alone and is not comparable to a full medicines-management score.',
        ar: 'سبعة من ثمانية بنود تقابل حقولاً فعلية. لا يسأل النموذج عن تحديث بطاقة الصنف، لذا يُحتسب المجال على التوفر فقط.',
      },
      items: [
        { sourceItem: 'med_amoxicillin', field: 'med_amoxdt', mapping: 'renamed', ...YES,
          rationale: 'I-01 specifies the dispersible-tablet formulation, which is the WHO-recommended paediatric tracer.' },
        { sourceItem: 'med_ors', field: 'med_ors', mapping: 'exact', ...YES, rationale: 'Identical.' },
        { sourceItem: 'med_metformin', field: 'med_metformin', mapping: 'exact', ...YES, rationale: 'Identical.' },
        { sourceItem: 'med_amlodipine', field: 'med_amlodipine', mapping: 'exact', ...YES, rationale: 'Identical.' },
        { sourceItem: 'med_salbutamol', field: 'med_salbutamol', mapping: 'exact', ...YES, rationale: 'Identical.' },
        { sourceItem: 'med_oxytocin', field: 'med_oxytocin', mapping: 'exact', ...YES, rationale: 'Identical.' },
        { sourceItem: 'med_adrenaline', field: 'med_adrenaline', mapping: 'exact', ...YES, rationale: 'Identical.' },
        { sourceItem: 'stockcard_uptodate', field: null, mapping: 'unmapped', rationale: 'I-01 has no stock-card currency question. The so_* fields record stock-out DAYS, which is a different construct and must not be substituted.' },
      ],
      unmappedSourceItems: ['stockcard_uptodate'],
      formFieldsNotInSourceDomain: ['med_insulin', 'med_mgso4', 'med_ferrous'],
      formFieldsNote: {
        en: 'I-01 also asks about insulin, magnesium sulfate and ferrous+folic acid. They are deliberately NOT added here: changing the item set would silently change what the domain score means.',
        ar: 'يسأل النموذج أيضاً عن الإنسولين وكبريتات المغنيسيوم والحديد؛ لم تُضف عمداً حتى لا يتغيّر معنى درجة المجال.',
      },
    },
    {
      id: 'D7_equipment',
      labels: { en: 'Equipment', ar: 'التجهيزات' },
      coverage: 'partial',
      sourceItemCount: 6,
      note: {
        en: 'Four of six source items map. Thermometer and stethoscope are not asked by I-01, so the domain covers diagnostic and sterilisation equipment only.',
        ar: 'أربعة من ستة بنود تقابل حقولاً فعلية. لا يسأل النموذج عن الترمومتر والسماعة الطبية.',
      },
      items: [
        { sourceItem: 'bp_apparatus', field: 'eq_bp', mapping: 'renamed', ...FUNC3, rationale: 'I-01 asks for a BP apparatus with an adult cuff.' },
        { sourceItem: 'adult_scale', field: 'eq_scale_a', mapping: 'renamed', ...FUNC3, rationale: 'Identical construct, renamed field.' },
        { sourceItem: 'glucometer', field: 'eq_gluco', mapping: 'renamed', ...FUNC3, rationale: 'I-01 asks for a glucometer with strips.' },
        { sourceItem: 'sterilizer_functional', field: 'eq_steril', mapping: 'renamed', ...FUNC3, rationale: 'I-01 asks for a sterilizer/autoclave on the same three-way functionality scale.' },
        { sourceItem: 'thermometer', field: null, mapping: 'unmapped', rationale: 'Not present in I-01. No comparable field exists; none substituted.' },
        { sourceItem: 'stethoscope', field: null, mapping: 'unmapped', rationale: 'Not present in I-01. No comparable field exists; none substituted.' },
      ],
      unmappedSourceItems: ['thermometer', 'stethoscope'],
      formFieldsNotInSourceDomain: ['eq_oxi', 'eq_scale_i', 'eq_resus'],
    },
    {
      id: 'D9_readiness',
      labels: { en: 'Service readiness', ar: 'جاهزية الخدمات' },
      coverage: 'insufficient',
      sourceItemCount: 4,
      note: {
        en: 'NOT MEASURED by this form. Guidelines availability and NCD-trained staff are not asked at all. I-01 asks visual and auditory privacy as a single combined question, so it cannot supply two independent items without double-weighting one answer.',
        ar: 'غير مقيس بهذا النموذج. لا يسأل عن توفر الأدلة الإرشادية ولا عن تدريب الكوادر على الأمراض غير السارية، ويجمع الخصوصية البصرية والسمعية في سؤال واحد.',
      },
      items: [
        { sourceItem: 'guidelines_available', field: null, mapping: 'unmapped', rationale: 'Not present in I-01.' },
        { sourceItem: 'trained_staff_ncd', field: null, mapping: 'unmapped', rationale: 'Not present in I-01. I-01 records no training variables at all.' },
        { sourceItem: 'privacy_visual', field: null, mapping: 'unmapped', rationale: 'I-01 field `privacy_room` asks about visual AND auditory privacy together. Using it for both source items would count one answer twice.' },
        { sourceItem: 'privacy_auditory', field: null, mapping: 'unmapped', rationale: 'Same combined question as above — see privacy_visual.' },
      ],
      unmappedSourceItems: ['guidelines_available', 'trained_staff_ncd', 'privacy_visual', 'privacy_auditory'],
      candidateFieldsForFutureMapping: ['privacy_room'],
    },
    {
      id: 'D10_ipc',
      labels: { en: 'Infection prevention & control', ar: 'مكافحة العدوى' },
      coverage: 'insufficient',
      sourceItemCount: 5,
      note: {
        en: 'NOT MEASURED by this form. Only 1 of 5 source items exists. I-01 has no handwashing-station, soap-and-water-now, or gloves question. `waste_segregation` measures segregation at the point of care, not safe final disposal, and is already used in Infrastructure — reusing it here would double-count one answer under a different name.',
        ar: 'غير مقيس بهذا النموذج. بند واحد فقط من خمسة متوفر. لا يسأل النموذج عن نقطة غسل اليدين أو توفر الماء والصابون أو القفازات.',
      },
      items: [
        { sourceItem: 'handwash_station', field: null, mapping: 'unmapped', rationale: 'Not present in I-01.' },
        { sourceItem: 'soap_water_now', field: null, mapping: 'unmapped', rationale: 'Not present in I-01. This is the item the R starter also uses in its IPC gate.' },
        { sourceItem: 'sharps_box', field: 'sharps_box', mapping: 'exact', ...YES, rationale: 'Identical field name and construct — but one item cannot carry a domain.' },
        { sourceItem: 'safe_waste_disposal', field: null, mapping: 'unmapped', rationale: 'I-01 asks only about point-of-care segregation (`waste_segregation`), which is a different construct and is already scored under Infrastructure.' },
        { sourceItem: 'gloves_available', field: null, mapping: 'unmapped', rationale: 'Not present in I-01.' },
      ],
      unmappedSourceItems: ['handwash_station', 'soap_water_now', 'safe_waste_disposal', 'gloves_available'],
    },
  ],

  // Analyses this app deliberately refuses to render until their inputs exist.
  blockedAnalyses: [
    {
      id: 'weighted_national_estimates',
      labels: { en: 'Weighted national estimates', ar: 'التقديرات الوطنية المرجّحة' },
      requires: ['sampling frame with strata (region x level x urban/rural)', 'frame counts per stratum', 'selection probabilities', 'non-response adjustment', 'finite population correction'],
      reason: { en: 'No sampling frame has been imported. Unweighted counts from submitted assessments cannot be presented as national figures.', ar: 'لم يُستورد إطار للمعاينة. لا يمكن تقديم الأعداد غير المرجّحة كأرقام وطنية.' },
    },
    {
      id: 'confidence_intervals',
      labels: { en: 'Confidence intervals', ar: 'فترات الثقة' },
      requires: ['survey design object (PSU, strata, weights)'],
      reason: { en: 'Variance estimation requires the survey design declaration described in the analysis starter.', ar: 'يتطلب تقدير التباين إعلان تصميم المسح.' },
    },
    {
      id: 'equity_gaps',
      labels: { en: 'Equity gaps', ar: 'فجوات الإنصاف' },
      requires: ['weighted estimates', 'validated urban/rural and region strata'],
      reason: { en: 'Equity gaps compare weighted sub-population estimates, which are not available.', ar: 'تقارن فجوات الإنصاف تقديرات مرجّحة غير متاحة حالياً.' },
    },
    {
      id: 'national_rag_distribution',
      labels: { en: 'National RAG distribution', ar: 'توزيع التصنيف الوطني' },
      requires: ['complete census layer or weighted sample', 'Ministry-approved scoring configuration'],
      reason: { en: 'A RAG distribution over a handful of local records would misrepresent the national picture.', ar: 'توزيع التصنيف على سجلات محلية قليلة يعطي صورة وطنية مضللة.' },
    },
  ],
};

/** Flat coverage report for the UI and the docs. */
export function coverageSummary(config = SCORING_CONFIG) {
  const rows = config.domains.map(d => ({
    id: d.id,
    labels: d.labels,
    coverage: d.coverage,
    mapped: d.items.filter(i => i.field).length,
    requested: d.sourceItemCount,
    unmapped: d.unmappedSourceItems,
  }));
  return {
    version: config.version,
    approved: config.approved,
    domains: rows,
    scorable: rows.filter(r => r.coverage !== 'insufficient').length,
    notMeasured: rows.filter(r => r.coverage === 'insufficient').length,
  };
}
