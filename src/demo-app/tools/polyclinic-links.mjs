// Curated links: «Name of Polyclinic English and » sheet row → master facility.
// The importer auto-enriches a polyclinic row ONLY on an exact normalized
// Arabic-name match. The rows below did NOT match exactly; each was reviewed
// by hand against the master polyclinic list (name token + municipality must
// both agree) before being linked. Coordinates imported through these links
// are labeled accuracy "workbook_supplied" with the sheet/row they came from.
//
// Rows deliberately NOT linked (they stay in facilityImportIssues):
//   row 7  قرطبة، الحي الإسلامي — no plausible candidate among the remaining
//          حي الأندلس polyclinics (فندق التوغار / 2 مارس / 2003)
//   row 8  زاوية الدهماني — only central-Tripoli master polyclinic is ميزران;
//          different neighbourhood, no name agreement
//   row 14 ابو عيسى (غرب الزاوية) — master has no polyclinic in that municipality
//   row 15 الحرشة (غرب الزاوية) — same
//   row 16 العلالقة (صبراتة) — same
//   row 17 سوق الخميس — master has no polyclinic in سوق الخميس امسيحل
//          (distinct from الخمس/Khoms, row 30)
//   row 24 اولاد تليس (العزيزية) — master has no polyclinic there
//   row 25 الحرية — name matches مجمعة الحرية but the sheet says Ain Zara while
//          the master record sits in سوق الجمعة: geographic conflict → review
//   row 26 العجيلات — master has no polyclinic there
//   rows 29/31 (تندميرة، الرياينة) carry no coordinates — nothing to import.

export const POLYCLINIC_LINKS = [
  // sheetRow, master facility id, reviewed reasoning
  { row: 5,  facilityId: 'mf-r1380', note: 'الصحي ابوسليم → العيادة المجمعة أبو سليم — same municipality (أبوسليم), only remaining Abu Salim polyclinic' },
  { row: 11, facilityId: 'mf-r1094', note: 'زاوية المحجوب → المحجوب للعيادات التخصصية — unique المحجوب token, both مصراتة' },
  { row: 12, facilityId: 'mf-r1800', note: 'مجمع العيادات - غريان → العيادة المجمعة غريان — only polyclinic in غريان' },
  { row: 13, facilityId: 'mf-r1303', note: 'العيادات المجمعة الزاوية → العيادة المجمعة الزاوية — only polyclinic in الزاوية (centre)' },
  { row: 18, facilityId: 'mf-r843',  note: 'القرضة (Sebha) → العيادة المجمعة القرضة سبها — El-Gorda district of سبها; suffix blocked exact match' },
  { row: 20, facilityId: 'mf-r1516', note: 'ترهونة → عيادة مجمعة ترهونة — only polyclinic in ترهونة' },
  { row: 21, facilityId: 'mf-r1739', note: 'الزنتان → العيادة المجمعة الزنتان — only polyclinic in الزنتان' },
  { row: 23, facilityId: 'mf-r1095', note: 'شهداء الغيران → العيادات الغيران — unique الغيران token, both مصراتة' },
  { row: 27, facilityId: 'mf-r1053', note: 'مستوصف الحوريات → مجمع عيادات الحوريات — unique الحوريات token, both زليتن' },
  { row: 28, facilityId: 'mf-r1586', note: 'القره بوللي → العيادة المجمعة القره بوللي — word order/article blocked exact match' },
  { row: 30, facilityId: 'mf-r1556', note: 'العيادة المجمعة الخمس → عيادة مجمعة الخمس — article blocked exact match; الخمس (Khoms), not سوق الخميس' },
];
