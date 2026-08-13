// One-off inspection helper for the PHC assessment source workbooks.
// Usage: node tools/inspect-assessment.mjs <file.xlsx> [sheet] [maxRows]
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';

const [file, only, max = '400'] = process.argv.slice(2);
const wb = XLSX.read(readFileSync(file), { type: 'buffer', cellText: true });
console.log('SHEETS:', JSON.stringify(wb.SheetNames));
for (const name of wb.SheetNames) {
  if (only && name !== only) continue;
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: null });
  console.log(`\n===== ${name} (${rows.length} rows) =====`);
  const head = (rows[0] || []).map(h => (h == null ? '' : String(h).trim()));
  console.log('COLS:', JSON.stringify(head));
  for (let i = 1; i < Math.min(rows.length, Number(max)); i++) {
    const o = {};
    (rows[i] || []).forEach((v, c) => { if (v != null && String(v).trim() !== '') o[head[c] || `c${c}`] = String(v).trim(); });
    if (Object.keys(o).length) console.log(i + 1, JSON.stringify(o));
  }
}
