// Build-time compiler for the PHC MIS Workbook v2.0 reference design.
// It compiles table contracts and policy metadata only; the workbook's fictitious
// demo observations are deliberately never shipped or seeded into the app.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as XLSX from 'xlsx';

const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, '../../../source-data/mis-v2/PHC_MIS_Workbook_v2.0_DEMO.xlsx');
const out = join(here, '../src/monitoring/data');
export const IMPORTER_VERSION = '2.0.0';
const clean = v => v == null ? null : (String(v).replace(/[‎‏‪-‮⁦-⁩؜]/g, '').replace(/\s+/g, ' ').trim() || null);
const hash = b => createHash('sha256').update(b).digest('hex');
const rows = (wb, sheet) => XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, raw: false, defval: null });
const typeFor = n => {
  if (/^(Record_ID|Project_ID|Action_ID|Visit_ID)$/.test(n)) return 'id';
  if (/Facility_ID/.test(n)) return 'facility_code';
  if (/Date$|^Last_Updated$/.test(n)) return 'date';
  if (/Month/.test(n)) return 'month';
  if (/Quarter/.test(n)) return 'quarter';
  if (/Latitude|Longitude|Percentage|Percent|_Pct$|^Pct_/.test(n)) return 'percent_or_decimal';
  if (/Score|Flag|Days_Overdue|Open_Flag/.test(n)) return 'computed';
  if (/^(Notes|Comments|Evidence|Problem|Intervention|Root_Cause|Change_Idea|Prediction|Measurement_Plan|Result|Key_Findings|Actions_Agreed|Supervisor_Comments)$/.test(n)) return 'text';
  return 'value';
};

export function compileMisV2(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellFormula: true, cellText: true });
  const tables = {};
  for (const sheet of wb.SheetNames.filter(s => /^((0[4-9])|(1\d)|(2\d)|(30))_/.test(s))) {
    const grid = rows(wb, sheet);
    const headerIndex = grid.findIndex(r => r.some(v => clean(v) === 'Facility_ID') && r.filter(v => clean(v)).length >= 3);
    if (headerIndex < 0) continue;
    const columns = grid[headerIndex].map(clean).filter(Boolean);
    tables[sheet] = { sheet, headerRow: headerIndex + 1, columns: columns.map((name, index) => ({ name, index, type: typeFor(name) })), grain:
      sheet === '25_Monthly_Service_Data' ? 'facility × month' : sheet === '26_Quarterly_Quality_Data' ? 'facility × quarter' : sheet === '27_Annual_Indicators' ? 'facility × year' : sheet === '28_Quality_Improvement' ? 'PDSA project' : sheet === '29_Action_Plan' ? 'corrective action' : sheet === '30_Supervision_Visits' ? 'supervision visit' : 'facility assessment' };
  }
  const dict = rows(wb, '31_Indicator_Dictionary');
  const dictionary = dict.slice(6).map((r, i) => Object.fromEntries((dict[5] || []).map((h, c) => [clean(h), clean(r[c])]))).filter(r => r.Indicator_ID);
  const benchmarkRows = rows(wb, '32_Targets_Benchmarks');
  const weights = benchmarkRows.slice(6, 21).map((r, i) => ({ domain: clean(r[1]), weight: Number(r[2]), target: Number(r[3]), minimum: Number(r[4]), sourceRow: i + 7 })).filter(r => r.domain && Number.isFinite(r.weight));
  const dataRows = rows(wb, '33_Data_Dictionary');
  const pii = dataRows.slice(6).map((r, i) => ({ sheet: clean(r[0]), column: clean(r[2]), pii: clean(r[6]), sourceRow: i + 7 })).filter(r => r.column);
  return { workbookVersion: '2.0', sheets: wb.SheetNames, tables, dictionary, weights, pii, counts: { sheets: wb.SheetNames.length, tables: Object.keys(tables).length, indicators: dictionary.length, columns: pii.length } };
}

function main() {
  const buffer = readFileSync(source); const compiled = compileMisV2(buffer); const importedAt = new Date().toISOString();
  mkdirSync(out, { recursive: true });
  const artifact = { fileName: 'PHC_MIS_Workbook_v2.0_DEMO.xlsx', sha256: hash(buffer), bytes: buffer.length, importedAt, importerVersion: IMPORTER_VERSION };
  writeFileSync(join(out, 'mis-v2-schema.json'), JSON.stringify({ ...compiled, source: artifact }, null, 1) + '\n');
  writeFileSync(join(out, 'mis-v2-manifest.json'), JSON.stringify({ ...artifact, workbookVersion: '2.0', counts: compiled.counts, policy: 'Schema and dictionaries only. All workbook observations are fictitious demo data and are never imported or seeded.', warnings: ['The supplied workbook is a demo edition; certified MoH master data, targets and approvals are required before operational use.'] }, null, 1) + '\n');
  console.log(`MIS v2 compiler ${IMPORTER_VERSION}: ${compiled.counts.sheets} sheets, ${compiled.counts.tables} entry tables, ${compiled.counts.indicators} indicators; demo records excluded.`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
