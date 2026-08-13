// One-off inspection helper: dumps sheet names, sizes, and sample rows so the
// import mapping in import-directory.mjs can be written against real structure.
// Usage: node tools/inspect-workbook.mjs [--out file.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as XLSX from 'xlsx';

const here = dirname(fileURLToPath(import.meta.url));
const WORKBOOK = join(here, '../../../source-data/Adel Laswed .xlsx');
// Personnel sheet: never sample its content (names + phone numbers).
const EXCLUDED_CONTENT = ['مدراء الخدمات الصحية'];

const wb = XLSX.read(readFileSync(WORKBOOK), { type: 'buffer', cellText: true });
const report = {};
for (const name of wb.SheetNames) {
  const ws = wb.Sheets[name];
  const ref = ws['!ref'] || 'A1:A1';
  const range = XLSX.utils.decode_range(ref);
  const info = { ref, rows: range.e.r + 1, cols: range.e.c + 1 };
  if (EXCLUDED_CONTENT.some(x => name.includes(x))) {
    info.note = 'content excluded (personal data)';
  } else {
    // raw:false → formatted strings, preserving leading zeros etc.
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: null });
    info.sample = rows.slice(0, 8);
    info.lastRows = rows.slice(-2);
  }
  report[name] = info;
}
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null;
const text = JSON.stringify(report, null, 1);
if (out) writeFileSync(out, text); else console.log(text);
