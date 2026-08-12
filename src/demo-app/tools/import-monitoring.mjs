// Build-time compiler for the PHC Monitoring Workbook v1.1 (Production CLEAN).
//   node tools/import-monitoring.mjs      (or: npm run import:monitoring)
// See MONITORING_IMPORT.md.
//
// Compiles the TEMPLATE ONLY: sheet schemas, indicator dictionary, targets,
// weights, validation lists, GPS bounds, DQ rules and the Arabic glossary.
// The placeholder row EXAMPLE-0001 is never imported as a facility, and the
// Demo workbook's records are never compiled into app data — only its item
// vocabularies (tracer names, equipment names, cadres, services), which are
// schema, not observations.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as XLSX from 'xlsx';
import {
  WORKBOOK_VERSION, GATE_SPEC, DOMAIN_SPEC, MONTHLY_INDICATOR_SPEC, DQ_RULE_SPEC, DQ_BANDS,
  ANSWER_SEMANTICS, ENTITY_GRAINS, DOMAIN_SHEETS, OPERATIONAL_SHEETS, REFERENCE_SHEETS,
  EXCLUDED_SHEETS, PLACEHOLDER_FACILITY_ID, PAPER_FORM, MONTHLY_WORKFLOW,
} from './monitoring-spec.mjs';

export const MONITORING_IMPORTER_VERSION = '1.0.0';

const here = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(here, '../../../source-data/monitoring');
const OUT_DIR = join(here, '../src/monitoring/data');

const SOURCES = {
  production: 'PHC_Monitoring_Workbook_v1.1_Production_CLEAN.xlsx',
  demo: 'PHC_Monitoring_Workbook_v1.1_Demo.xlsx',
  legacy: 'PHC_Monitoring_Workbook_v1.0.xlsx',
  technicalGuide: 'PHC_Monitoring_Workbook_Technical_Guide.docx',
  paperForm: 'PHC_Monthly_Paper_Form_EN_AR.docx',
  quickStartAr: 'PHC_Workbook_QuickStart_AR.docx',
};

const sha256 = b => createHash('sha256').update(b).digest('hex');
const clean = v => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/[‎‏‪-‮⁦-⁩؜]/g, '').replace(/\s+/g, ' ').trim();
  return s.length ? s : null;
};
const num = v => {
  const c = clean(v);
  if (c === null) return null;
  const n = Number(c.replace(/[,%\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const grid = (wb, s) => (wb.Sheets[s]
  ? XLSX.utils.sheet_to_json(wb.Sheets[s], { header: 1, raw: false, defval: null })
  : []);

/** Infer a column's storage type from its name and the workbook conventions. */
function inferType(colName, sheet) {
  if (/^Facility_ID$/.test(colName)) return 'facility_code';
  if (/_Date$|^Visit_Date$|^Follow_Up_(Due|Done)$/.test(colName)) return 'date';
  if (/^Reporting_Month$/.test(colName)) return 'month';
  if (/^Quarter$/.test(colName)) return 'quarter';
  if (/^(GPS_Latitude|GPS_Longitude)$/.test(colName)) return 'decimal';
  if (/_Percent$|^Completion_Percentage$|^Checklist_Score_Percent$/.test(colName)) return 'percent';
  if (/^(Items_Yes|Items_No)$/.test(colName)) return 'computed_integer';
  if (/^Row_Key$|^Open_Flag$|^Dist_Open_Key$|^Fac_Open_Key$|^Flag_/.test(colName)) return 'computed';
  if (/^Verification_Status$/.test(colName)) return 'list:L_Verify';
  if (/^Data_Source$/.test(colName)) return 'text';
  if (/^Status$/.test(colName) && sheet === 'Action_Plan') return 'list:L_ActStatus';
  if (/^Responsible_Level$/.test(colName)) return 'list:L_RespLevel';
  if (/^Cadre$/.test(colName)) return 'list:L_Cadre';
  if (/^Service$/.test(colName)) return 'list:L_Service';
  if (/^Region$/.test(colName)) return 'list:L_Region';
  if (/^District$/.test(colName)) return 'list:L_District';
  if (/^Facility_Level$/.test(colName)) return 'list:L_Level';
  if (/^Ownership$/.test(colName)) return 'list:L_Owner';
  if (/^Urban_Rural$/.test(colName)) return 'list:L_UR';
  if (/^Facility_Status$/.test(colName)) return 'list:L_Status';
  if (/^(Comments|Notes|Key_Findings|Actions_Agreed|Problem|Root_Cause|Intervention|Indicator|Audit_Topic|Supervisor_Comments|Evidence_Link|Required_Resources|Verification_Method|Responsible_Person|Supervisor_Name|Assessment_Team|Referral_Hospital|Facility_Name|Opening_Days|Opening_Hours|Duplicate_Check|Action_ID|Linked_Action_ID|Municipality|Item_Group|Tracer_Item|Equipment_Item|Supervision_Level|Baseline|Target)$/.test(colName)) return 'text';
  // Domain sheets are Yes/No/Unknown/Not applicable/Not assessed questions.
  if (DOMAIN_SHEETS.includes(sheet)) return 'list:L_YN4';
  if (/^(Available_Today|Available|Functional|Service_Offered|Trained_Staff|Guidelines_Available|Equipment_Ready|Medicines_Ready|Diagnostics_Ready|Expired_Stock_On_Shelf|Stock_Card_Accurate|Storage_Adequate|Calibrated_Or_Checked|Maintenance_Arrangement|Staff_Competent|Trained_Last_12m|Supervision_Visit_Last_90d|Wellbeing_Concern_Reported|Available_During_Opening_Hours|QI_Team_Met|Audit_Done|Data_Reviewed_With_Staff|Improvement_Documented|Budget_Confirmed|Escalation_Required|Data_Verified)$/.test(colName)) return 'list:L_YN4';
  return 'integer';
}

function compileWorkbook(buf) {
  const wb = XLSX.read(buf, { type: 'buffer', cellText: true, cellFormula: true });
  const warnings = [];

  // --- entity schemas ------------------------------------------------------
  const entities = {};
  for (const sheet of [...OPERATIONAL_SHEETS, ...DOMAIN_SHEETS]) {
    if (!wb.Sheets[sheet]) { warnings.push({ kind: 'missing_sheet', detail: sheet }); continue; }
    const rows = grid(wb, sheet);
    const headers = (rows[0] || []).map(clean).filter(Boolean);
    const example = rows[1] || [];
    entities[sheet] = {
      sheet,
      grain: ENTITY_GRAINS[sheet] || null,
      kind: DOMAIN_SHEETS.includes(sheet) ? 'assessment_domain' : 'operational',
      columns: headers.map((name, i) => ({
        name, index: i,
        type: inferType(name, sheet),
        exampleValue: clean(example[i]),
      })),
      columnCount: headers.length,
      sourceRow: 1,
    };
  }

  // --- indicator dictionary ------------------------------------------------
  const idRows = grid(wb, 'Indicator_Dictionary');
  const idHead = (idRows[0] || []).map(clean);
  const indicators = idRows.slice(1).map((r, i) => {
    const o = { sourceRow: i + 2 };
    idHead.forEach((h, c) => { if (h) o[h] = clean(r?.[c]); });
    return o;
  }).filter(o => o.Indicator);

  // --- targets, thresholds, weights ---------------------------------------
  const tb = grid(wb, 'Targets_Benchmarks');
  const at = (r, c) => clean(tb[r - 1]?.[c - 1]);
  const ragThresholds = {
    green: num(at(6, 2)), yellow: num(at(7, 2)), orange: num(at(8, 2)),
    sourceRows: [6, 7, 8],
  };
  const currentReportingMonth = at(9, 6);
  const domainWeights = [];
  for (let r = 12; r <= 25; r++) {
    const label = at(r, 1); const w = num(at(r, 2));
    if (label && w !== null) domainWeights.push({ weightLabel: label, weight: w, sourceRow: r });
  }
  const indicatorTargets = [];
  for (let r = 29; r <= tb.length; r++) {
    const name = at(r, 1);
    if (!name) continue;
    indicatorTargets.push({
      indicator: name, target: num(at(r, 2)), minimumStandard: num(at(r, 3)),
      unit: at(r, 4), sourceRow: r,
    });
  }
  // Bind each domain in DOMAIN_SPEC to its weight row, failing loudly on drift.
  const domains = DOMAIN_SPEC.map(d => {
    const w = domainWeights.find(x => x.sourceRow === d.weightRow);
    if (!w) warnings.push({ kind: 'missing_domain_weight', detail: `${d.id} expected weight at Targets_Benchmarks row ${d.weightRow}` });
    else if (w.weightLabel !== d.weightLabel) {
      warnings.push({ kind: 'domain_weight_label_drift', detail: `row ${d.weightRow}: workbook says "${w.weightLabel}", spec expects "${d.weightLabel}"` });
    }
    return { ...d, weight: w ? w.weight : null, weightLabelInWorkbook: w ? w.weightLabel : null };
  });

  // --- validation lists, district map, GPS bounds --------------------------
  const dv = grid(wb, 'Data_Validation');
  const listHeader = (dv[3] || []).map(clean);
  const lists = {};
  listHeader.forEach((name, c) => {
    if (!name || !/^L_/.test(name)) return;
    const values = [];
    for (let r = 4; r < dv.length; r++) {
      const v = clean(dv[r]?.[c]);
      if (v === null) continue;
      // The list block ends before the "Region→District map" heading rows.
      if (/^(Region→District|GPS bounds|Automated data-quality)/.test(v)) break;
      values.push(v);
    }
    lists[name] = values;
  });
  // Region → district map (rows 22–24, cols A..C headed by region at row 21)
  const regionDistricts = {};
  const mapRegions = (dv[20] || []).slice(0, 3).map(clean);
  mapRegions.forEach((reg, c) => {
    if (!reg) return;
    const ds = [];
    for (let r = 21; r <= 23; r++) { const v = clean(dv[r]?.[c]); if (v) ds.push(v); }
    regionDistricts[reg] = ds;
  });
  const gpsBounds = [];
  for (let r = 28; r <= 30; r++) {
    const region = clean(dv[r]?.[0]);
    if (!region) continue;
    gpsBounds.push({
      region, latMin: num(dv[r][1]), latMax: num(dv[r][2]),
      lonMin: num(dv[r][3]), lonMax: num(dv[r][4]), sourceRow: r + 1,
    });
  }
  // DQ rule text straight from the workbook (rows 35–48)
  const workbookRules = [];
  for (let r = 34; r < dv.length; r++) {
    const id = clean(dv[r]?.[0]); const text = clean(dv[r]?.[1]);
    if (id && /^R\d\d$/.test(id)) workbookRules.push({ id, text, sourceRow: r + 1 });
  }
  for (const spec of DQ_RULE_SPEC) {
    const wr = workbookRules.find(x => x.id === spec.id);
    if (!wr) warnings.push({ kind: 'missing_dq_rule', detail: `${spec.id} not found in Data_Validation` });
    else if (wr.text !== spec.workbookText) {
      warnings.push({ kind: 'dq_rule_text_drift', detail: `${spec.id}: workbook "${wr.text}" vs spec "${spec.workbookText}"` });
    }
  }

  // --- Arabic glossary -----------------------------------------------------
  const gl = grid(wb, 'Column_Glossary_AR');
  const glossary = [];
  for (let r = 4; r < gl.length; r++) {
    const sheet = clean(gl[r]?.[0]); const term = clean(gl[r]?.[1]); const ar = clean(gl[r]?.[2]);
    if (!term || !ar) continue;
    glossary.push({ sheet, term, ar, sourceRow: r + 1 });
  }

  // --- gate formula verification ------------------------------------------
  const calc = wb.Sheets.Calculations;
  const gates = GATE_SPEC.map(g => {
    const cell = calc?.[`${g.calcColumn}5`];
    const actual = cell?.f ? String(cell.f) : null;
    const normalise = s => (s || '').replace(/\s+/g, '');
    // Exact comparison (whitespace-insensitive): any change to the workbook's
    // gate logic must surface as a warning, never be absorbed silently.
    if (!actual) warnings.push({ kind: 'gate_formula_missing', detail: `${g.id} at Calculations!${g.calcColumn}5` });
    else if (normalise(actual) !== normalise(g.formula)) {
      warnings.push({ kind: 'gate_formula_drift', detail: `${g.id}: workbook formula differs from the transcribed spec` });
    }
    return { ...g, workbookFormula: actual };
  });

  // --- placeholder check ---------------------------------------------------
  const fml = grid(wb, 'Facility_Master_List');
  const exampleId = clean(fml[1]?.[0]);
  const placeholderPresent = exampleId === PLACEHOLDER_FACILITY_ID;
  const realFacilityRows = fml.slice(1).filter(r => {
    const id = clean(r?.[0]);
    return id && id !== PLACEHOLDER_FACILITY_ID;
  }).length;
  if (realFacilityRows > 0) {
    warnings.push({
      kind: 'production_workbook_not_empty',
      detail: `${realFacilityRows} non-placeholder facility row(s) found. The compiler imports schema only and ignores them.`,
    });
  }

  return {
    workbookVersion: WORKBOOK_VERSION,
    sheetNames: wb.SheetNames,
    entities, indicators,
    config: {
      ragThresholds, currentReportingMonth, domainWeights, indicatorTargets,
      lists, regionDistricts, gpsBounds,
    },
    gates, domains,
    workbookRules,
    glossary,
    placeholder: { id: PLACEHOLDER_FACILITY_ID, present: placeholderPresent, imported: false, realFacilityRows },
    warnings,
    counts: {
      sheets: wb.SheetNames.length,
      entities: Object.keys(entities).length,
      indicators: indicators.length,
      validationLists: Object.keys(lists).length,
      glossaryTerms: glossary.length,
      dqRules: workbookRules.length,
      domainWeights: domainWeights.length,
      indicatorTargets: indicatorTargets.length,
    },
  };
}

/** Item vocabularies. These are controlled lists, not observations. */
function extractVocabularies(demoBuf) {
  const wb = XLSX.read(demoBuf, { type: 'buffer', cellText: true });
  const g = s => XLSX.utils.sheet_to_json(wb.Sheets[s], { header: 1, raw: false, defval: null });
  const distinct = (sheet, col) => {
    if (!wb.Sheets[sheet]) return [];
    return [...new Set(g(sheet).slice(1).map(r => clean(r?.[col])).filter(Boolean))];
  };
  const tracerRows = wb.Sheets.Medicines_Commodities ? g('Medicines_Commodities').slice(1) : [];
  const tracerGroup = new Map();
  for (const r of tracerRows) {
    const item = clean(r?.[1]); const group = clean(r?.[2]);
    if (item && !tracerGroup.has(item)) tracerGroup.set(item, group);
  }
  return {
    note: 'Controlled item vocabularies only. No demo records, values or observations are imported.',
    tracerItems: [...tracerGroup.entries()].map(([item, group]) => ({ item, group })),
    equipmentItems: distinct('Equipment_Diagnostics', 1),
    cadres: distinct('Workforce', 1),
    services: distinct('Service_Readiness', 1),
  };
}

// ---------------------------------------------------------------------------
function main() {
  const importedAt = new Date().toISOString();
  const artifacts = {};
  const read = key => {
    const name = SOURCES[key];
    const p = join(SRC_DIR, name);
    if (!existsSync(p)) throw new Error(`Missing source artifact: ${name} in ${SRC_DIR}`);
    const buf = readFileSync(p);
    artifacts[key] = { fileName: name, sha256: sha256(buf), bytes: buf.length };
    return buf;
  };

  const prodBuf = read('production');
  const compiled = compileWorkbook(prodBuf);
  const vocab = extractVocabularies(read('demo'));
  read('legacy'); read('technicalGuide'); read('paperForm'); read('quickStartAr');

  artifacts.demo.usage = 'Training-only synthetic dataset. Item vocabularies extracted; NO records imported. Never mixed with operational data.';
  artifacts.legacy.usage = 'Legacy v1.0 reference only. Not the active schema; retained for a future documented migration/crosswalk.';
  artifacts.technicalGuide.usage = 'Specification context. Not parsed into app data.';
  artifacts.paperForm.usage = 'Field specification for the monthly digital form and its printout (transcribed into monitoring-spec.mjs).';
  artifacts.quickStartAr.usage = 'Arabic terminology, RAG semantics and monthly workflow (transcribed into monitoring-spec.mjs).';

  mkdirSync(OUT_DIR, { recursive: true });
  const write = (f, d) => writeFileSync(join(OUT_DIR, f), JSON.stringify(d, null, 1) + '\n', 'utf8');

  write('monitoring-schema.json', {
    workbookVersion: compiled.workbookVersion,
    entities: compiled.entities,
    grains: ENTITY_GRAINS,
    paperForm: PAPER_FORM,
    vocabularies: vocab,
    answerSemantics: ANSWER_SEMANTICS,
    source: { ...artifacts.production, importedAt, importerVersion: MONITORING_IMPORTER_VERSION },
  });

  // The scoring/gate/threshold configuration is versioned and governed: it is
  // seeded as the ACTIVE baseline, and any local edit becomes a DRAFT that
  // needs an explicit documented approval before it can become active.
  const configVersion = `${WORKBOOK_VERSION}+${sha256(prodBuf).slice(0, 12)}`;
  write('monitoring-config.json', {
    configVersion,
    effectiveDate: importedAt.slice(0, 10),
    approvalStatus: 'workbook_baseline',
    approvalNote: 'Imported unchanged from the production workbook. Local edits create a draft that must be explicitly approved before becoming active.',
    sourceHash: artifacts.production.sha256,
    ragThresholds: compiled.config.ragThresholds,
    ragBands: [
      { id: 'green', labels: { en: 'Green', ar: 'أخضر' }, gloss: { en: 'Good', ar: 'جيد' }, symbol: '●' },
      { id: 'yellow', labels: { en: 'Yellow', ar: 'أصفر' }, gloss: { en: 'Needs attention', ar: 'يحتاج انتباهاً' }, symbol: '◐' },
      { id: 'orange', labels: { en: 'Orange', ar: 'برتقالي' }, gloss: { en: 'Weak', ar: 'ضعيف' }, symbol: '◔' },
      { id: 'red', labels: { en: 'Red', ar: 'أحمر' }, gloss: { en: 'Serious', ar: 'حرج' }, symbol: '○' },
      { id: 'critical', labels: { en: 'CRITICAL', ar: 'حرِج' }, gloss: { en: 'Safety override', ar: 'إنذار سلامة يتجاوز الدرجة' }, symbol: '⛔', override: true },
    ],
    currentReportingMonth: compiled.config.currentReportingMonth,
    domains: compiled.domains,
    gates: compiled.gates,
    monthlyIndicators: MONTHLY_INDICATOR_SPEC,
    indicatorTargets: compiled.config.indicatorTargets,
    dqRules: DQ_RULE_SPEC.map(r => ({
      ...r, workbookRow: compiled.workbookRules.find(w => w.id === r.id)?.sourceRow ?? null,
    })),
    dqBands: DQ_BANDS,
    answerSemantics: ANSWER_SEMANTICS,
    monthlyWorkflow: MONTHLY_WORKFLOW,
    lists: compiled.config.lists,
    regionDistricts: compiled.config.regionDistricts,
    gpsBounds: compiled.config.gpsBounds,
    source: { ...artifacts.production, importedAt, importerVersion: MONITORING_IMPORTER_VERSION },
  });

  write('monitoring-dictionary.json', {
    indicators: compiled.indicators,
    glossary: compiled.glossary,
    source: { ...artifacts.production, importedAt, importerVersion: MONITORING_IMPORTER_VERSION },
  });

  const manifest = {
    importerVersion: MONITORING_IMPORTER_VERSION,
    importedAt,
    workbookVersion: WORKBOOK_VERSION,
    configVersion,
    sourceDirectory: 'source-data/monitoring/',
    activeSchemaSource: SOURCES.production,
    artifacts,
    sheetNames: compiled.sheetNames,
    sheetsCompiled: { operational: OPERATIONAL_SHEETS, assessmentDomains: DOMAIN_SHEETS, reference: REFERENCE_SHEETS },
    sheetsExcluded: EXCLUDED_SHEETS,
    counts: compiled.counts,
    placeholder: compiled.placeholder,
    warnings: compiled.warnings,
    policy: {
      productionWorkbook: 'Authoritative schema. Compiled here.',
      demoWorkbook: 'Training-only. Vocabularies extracted; records never imported and never mixed with operational data.',
      legacyWorkbook: 'v1.0 reference only. Not active.',
      userData: 'No monitoring records are compiled at build time. All operational data is entered or imported by the user at runtime, with a dry-run first.',
      patientData: 'No monitoring entity holds any patient identifier. No names, health numbers, phone numbers, notes or diagnoses.',
    },
  };
  write('monitoring-manifest.json', manifest);

  console.log(`monitoring importer ${MONITORING_IMPORTER_VERSION} — ${importedAt}`);
  console.log(`  workbook ${WORKBOOK_VERSION}, config ${configVersion}`);
  const c = compiled.counts;
  console.log(`  ${c.sheets} sheets · ${c.entities} entities · ${c.indicators} indicators · ${c.domainWeights} domain weights · ${c.indicatorTargets} targets`);
  console.log(`  ${c.validationLists} validation lists · ${c.dqRules} DQ rules · ${c.glossaryTerms} Arabic glossary terms`);
  console.log(`  gates: ${compiled.gates.length} (formulas verified against Calculations)`);
  console.log(`  vocabularies: ${vocab.tracerItems.length} tracers, ${vocab.equipmentItems.length} equipment, ${vocab.cadres.length} cadres, ${vocab.services.length} services`);
  console.log(`  placeholder ${compiled.placeholder.id}: present=${compiled.placeholder.present}, imported=false`);
  if (compiled.warnings.length) {
    console.log('\nWarnings:');
    for (const w of compiled.warnings) console.log(`  ${w.kind}: ${w.detail}`);
  } else {
    console.log('\nNo warnings — workbook matches the transcribed specification.');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
export { compileWorkbook, extractVocabularies, SOURCES };
