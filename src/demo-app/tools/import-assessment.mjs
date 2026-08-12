// Build-time compiler: turns the PHC assessment source artifacts into versioned
// JSON under src/assessment/data/. The browser never parses Excel.
//   node tools/import-assessment.mjs        (or: npm run import:assessment)
// See PHC_ASSESSMENT_IMPORT.md for the mapping, provenance and privacy rules.
//
// Compiles:
//   PHC_I01_Facility_Manager_Core_EN_AR.xlsx  -> form-i01.json
//   PHC_I07_Patient_Exit_Interview_EN_AR.xlsx -> form-i07.json
//   PHC_Assessment_Budget_Model.xlsx          -> budget-model.json
// and writes assessment-manifest.json describing every input by SHA-256.
//
// It compiles FORM DEFINITIONS ONLY. No submitted survey data, no patient data
// and no assessment results are read, generated or committed by this script.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as XLSX from 'xlsx';

export const IMPORTER_VERSION = '1.0.0';

const here = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(here, '../../../source-data/phc-assessment');
const OUT_DIR = join(here, '../src/assessment/data');

const SOURCES = {
  i01: 'PHC_I01_Facility_Manager_Core_EN_AR.xlsx',
  i07: 'PHC_I07_Patient_Exit_Interview_EN_AR.xlsx',
  budget: 'PHC_Assessment_Budget_Model.xlsx',
  execSummary: 'PHC_Assessment_Executive_Summary_AR.docx',
  rStarter: 'phc_assessment_analysis_starter.R',
};

const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const clean = v => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/[‎‏‪-‮⁦-⁩؜]/g, '')
    .replace(/\s+/g, ' ').trim();
  return s.length ? s : null;
};
const grid = (wb, sheet) => wb.Sheets[sheet]
  ? XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, raw: false, defval: null })
  : [];

// Header row -> {key: columnIndex}. XLSForm label columns are `label::English (en)`.
function headerMap(row) {
  const m = {};
  (row || []).forEach((h, i) => { const k = clean(h); if (k) m[k] = i; });
  return m;
}
const pick = (row, cols, key) => (cols[key] === undefined ? null : clean(row[cols[key]]));
// Language-suffixed column family, e.g. label::English (en) / label::Arabic (ar)
function langPick(row, cols, base) {
  const out = {};
  for (const [name, idx] of Object.entries(cols)) {
    if (!name.startsWith(base + '::')) continue;
    const tag = /\(([a-z]{2})\)\s*$/i.exec(name);
    const v = clean(row[idx]);
    if (v) out[tag ? tag[1].toLowerCase() : name.slice(base.length + 2)] = v;
  }
  return Object.keys(out).length ? out : null;
}

const QUESTION_TYPES = new Set([
  'text', 'integer', 'decimal', 'geopoint', 'note', 'calculate',
  'begin_group', 'end_group', 'start', 'end', 'today', 'deviceid',
]);

/** Compile one XLSForm workbook into a normalised, provenance-carrying schema. */
export function compileXlsForm(buf, fileName) {
  const wb = XLSX.read(buf, { type: 'buffer', cellText: true });
  const warnings = [];

  // --- settings -----------------------------------------------------------
  const setRows = grid(wb, 'settings');
  const setCols = headerMap(setRows[0]);
  const setRow = setRows[1] || [];
  const settings = {
    formTitle: pick(setRow, setCols, 'form_title'),
    formId: pick(setRow, setCols, 'form_id'),
    version: pick(setRow, setCols, 'version'),
    defaultLanguage: pick(setRow, setCols, 'default_language'),
  };
  if (!settings.formId) throw new Error(`${fileName}: settings sheet has no form_id`);

  // --- choices ------------------------------------------------------------
  const chRows = grid(wb, 'choices');
  const chCols = headerMap(chRows[0]);
  const knownChoiceCols = new Set(['list_name', 'name']);
  const choices = {};
  for (let i = 1; i < chRows.length; i++) {
    const r = chRows[i] || [];
    const list = pick(r, chCols, 'list_name');
    const name = pick(r, chCols, 'name');
    if (!list || name === null) continue;
    // Extra columns (e.g. `region`) drive choice_filter cascades — keep them.
    const extra = {};
    for (const [col, idx] of Object.entries(chCols)) {
      if (knownChoiceCols.has(col) || col.includes('::')) continue;
      const v = clean(r[idx]);
      if (v) extra[col] = v;
    }
    (choices[list] ||= []).push({
      name,
      labels: langPick(r, chCols, 'label') || {},
      ...(Object.keys(extra).length ? { extra } : {}),
      sourceRow: i + 1,
    });
  }

  // --- survey -------------------------------------------------------------
  const svRows = grid(wb, 'survey');
  const svCols = headerMap(svRows[0]);
  const questions = [];
  const seen = new Set();
  let depth = 0;
  for (let i = 1; i < svRows.length; i++) {
    const r = svRows[i] || [];
    const rawType = pick(r, svCols, 'type');
    const name = pick(r, svCols, 'name');
    if (!rawType || !name) continue;
    const sourceRow = i + 1;

    // `select_one <list>` / `select_multiple <list>`
    let type = rawType, listName = null;
    const sel = /^(select_one|select_multiple)\s+(\S+)$/.exec(rawType);
    if (sel) { type = sel[1]; listName = sel[2]; }
    if (!sel && !QUESTION_TYPES.has(type)) {
      warnings.push({ kind: 'unknown_type', detail: `Unrecognised type "${rawType}" for "${name}"`, sourceRow });
    }
    if (listName && !choices[listName]) {
      warnings.push({ kind: 'missing_choice_list', detail: `"${name}" references list "${listName}" which is not in the choices sheet`, sourceRow });
    }
    if (seen.has(name) && type !== 'end_group') {
      warnings.push({ kind: 'duplicate_name', detail: `Field name "${name}" appears more than once`, sourceRow });
    }
    seen.add(name);

    if (type === 'begin_group') depth++;
    const q = {
      name, type, listName,
      depth: type === 'end_group' ? Math.max(0, depth - 1) : depth,
      labels: langPick(r, svCols, 'label'),
      hints: langPick(r, svCols, 'hint'),
      required: pick(r, svCols, 'required') === 'yes',
      relevant: pick(r, svCols, 'relevant'),
      constraint: pick(r, svCols, 'constraint'),
      constraintMessages: langPick(r, svCols, 'constraint_message'),
      appearance: pick(r, svCols, 'appearance'),
      calculation: pick(r, svCols, 'calculation'),
      choiceFilter: pick(r, svCols, 'choice_filter'),
      parameters: pick(r, svCols, 'parameters'),
      sourceRow,
    };
    if (type === 'end_group') depth = Math.max(0, depth - 1);
    for (const k of Object.keys(q)) if (q[k] === null) delete q[k];
    questions.push(q);
  }
  if (depth !== 0) warnings.push({ kind: 'unbalanced_groups', detail: `begin_group/end_group are unbalanced (net ${depth})` });

  // Cross-check: a hint that instructs a value the constraint forbids.
  for (const q of questions) {
    if (!q.constraint || !q.hints) continue;
    const en = q.hints.en || '';
    const m = /enter (\d+)/i.exec(en);
    const range = /\.\s*>=\s*(-?\d+)\s+and\s+\.\s*<=\s*(-?\d+)/.exec(q.constraint);
    if (m && range) {
      const v = Number(m[1]), lo = Number(range[1]), hi = Number(range[2]);
      if (v < lo || v > hi) {
        warnings.push({
          kind: 'hint_violates_constraint',
          detail: `"${q.name}" hint says enter ${v}, but the constraint allows only ${lo}–${hi}`,
          sourceRow: q.sourceRow,
        });
      }
    }
  }

  return {
    formId: settings.formId,
    formVersion: settings.version,
    title: settings.formTitle,
    defaultLanguage: settings.defaultLanguage,
    questions,
    choices,
    warnings,
    counts: {
      surveyRows: Math.max(0, svRows.length - 1),
      choiceRows: Math.max(0, chRows.length - 1),
      questions: questions.length,
      choiceLists: Object.keys(choices).length,
    },
  };
}

/** Compile the budget workbook: assumptions, three options, summary, sensitivity. */
export function compileBudget(buf) {
  const wb = XLSX.read(buf, { type: 'buffer', cellText: true });
  const money = s => {
    const c = clean(s);
    if (c === null) return null;
    const n = Number(c.replace(/[$,\s]/g, '').replace(/%$/, ''));
    return Number.isFinite(n) ? (c.trim().endsWith('%') ? n / 100 : n) : null;
  };
  const readMe = grid(wb, 'Read_Me').map(r => clean(r?.[0])).filter(Boolean);

  const aRows = grid(wb, 'Assumptions');
  const levelVisits = [];
  for (let i = 7; i <= 11; i++) {
    const r = aRows[i] || [];
    if (!clean(r[0])) continue;
    levelVisits.push({
      level: clean(r[0]),
      hybrid: money(r[1]), census: money(r[2]), sampleOnly: money(r[3]),
      visitDays: money(r[4]), sourceRow: i + 1,
    });
  }
  const drivers = [];
  for (let i = 15; i < aRows.length; i++) {
    const r = aRows[i] || [];
    const label = clean(r[0]); const val = clean(r[1]);
    if (!label || val === null) continue;
    if (/^[A-Z]\.\s/.test(label)) continue;
    drivers.push({ label, raw: val, value: money(r[1]), isPercent: /%$/.test(val), sourceRow: i + 1 });
  }

  const mRows = grid(wb, 'Model');
  const modelLines = [];
  for (let i = 4; i < mRows.length; i++) {
    const r = mRows[i] || [];
    const label = clean(r[0]);
    if (!label || label === 'Selected option column') continue;
    modelLines.push({
      label,
      hybrid: money(r[1]), census: money(r[2]), sampleOnly: money(r[3]),
      rawHybrid: clean(r[1]), rawCensus: clean(r[2]), rawSampleOnly: clean(r[3]),
      formula: clean(r[4]), sourceRow: i + 1,
    });
  }

  const sRows = grid(wb, 'Budget_Summary');
  const phases = [];
  const funding = [];
  for (let i = 7; i < sRows.length; i++) {
    const r = sRows[i] || [];
    const label = clean(r[0]);
    if (!label) continue;
    if (/^\d+\.\s|^TOTAL$|^Cost per facility/.test(label)) {
      phases.push({ label, amount: money(r[1]), share: money(r[2]), cumulative: money(r[3]), sourceRow: i + 1 });
    } else if (money(r[1]) !== null && /%/.test(clean(r[1]) || '')) {
      funding.push({ source: label, share: money(r[1]), amount: money(r[2]), sourceRow: i + 1 });
    }
  }

  const senRows = grid(wb, 'Sensitivity');
  const senHead = (senRows[3] || []).slice(1).map(clean).filter(Boolean);
  const sensitivity = [];
  for (let i = 4; i < senRows.length; i++) {
    const r = senRows[i] || [];
    const label = clean(r[0]);
    if (!label || money(r[1]) === null) continue;
    sensitivity.push({ driver: label, values: [money(r[1]), money(r[2]), money(r[3]), money(r[4])], sourceRow: i + 1 });
  }

  return {
    currency: 'USD',
    indicative: true,
    readMe,
    options: ['Hybrid', 'Census', 'Sample-only'],
    selectedOptionInWorkbook: clean((grid(wb, 'Assumptions')[3] || [])[1]),
    levelVisits, drivers, modelLines, phases, funding,
    sensitivity: { columns: senHead, rows: sensitivity },
    note: 'Every amount is an indicative planning estimate. Replace unit costs with procurement-verified values before any submission. Not an approved budget.',
  };
}

// ---------------------------------------------------------------------------
function main() {
  const files = new Set(readdirSync(SRC_DIR));
  const importedAt = new Date().toISOString();
  const artifacts = {};
  const read = key => {
    const name = SOURCES[key];
    if (!files.has(name)) throw new Error(`Missing source artifact: ${name} in ${SRC_DIR}`);
    const buf = readFileSync(join(SRC_DIR, name));
    artifacts[key] = { fileName: name, sha256: sha256(buf), bytes: buf.length };
    return buf;
  };

  const i01 = compileXlsForm(read('i01'), SOURCES.i01);
  const i07 = compileXlsForm(read('i07'), SOURCES.i07);
  const budget = compileBudget(read('budget'));
  // Context-only artifacts: hashed and cited, never parsed into app data.
  read('execSummary'); read('rStarter');

  const stamp = (obj, key) => ({
    ...obj,
    source: {
      ...artifacts[key],
      importedAt,
      importerVersion: IMPORTER_VERSION,
      note: 'Form definition compiled from the source XLSForm. Contains no submitted data.',
    },
  });

  mkdirSync(OUT_DIR, { recursive: true });
  const write = (f, d) => writeFileSync(join(OUT_DIR, f), JSON.stringify(d, null, 1) + '\n', 'utf8');
  write('form-i01.json', stamp(i01, 'i01'));
  write('form-i07.json', stamp(i07, 'i07'));
  write('budget-model.json', stamp(budget, 'budget'));

  const manifest = {
    importerVersion: IMPORTER_VERSION,
    importedAt,
    sourceDirectory: 'source-data/phc-assessment/',
    artifacts: {
      ...artifacts,
      execSummary: { ...artifacts.execSummary, usage: 'Context only — narrative guidance. Not parsed, no results extracted.' },
      rStarter: { ...artifacts.rStarter, usage: 'Context only — analysis starter template with TODO mappings. Not executed; not authoritative.' },
    },
    forms: [
      { key: 'i01', formId: i01.formId, formVersion: i01.formVersion, title: i01.title, counts: i01.counts, warnings: i01.warnings.length },
      { key: 'i07', formId: i07.formId, formVersion: i07.formVersion, title: i07.title, counts: i07.counts, warnings: i07.warnings.length },
    ],
    warnings: [
      ...i01.warnings.map(w => ({ form: i01.formId, ...w })),
      ...i07.warnings.map(w => ({ form: i07.formId, ...w })),
    ],
    privacy: {
      submittedData: 'none — form definitions only',
      exitInterviewIdentifiers: 'I-07 collects no name, phone, health number or patient linkage by design',
      committed: 'compiled schemas and the budget model only',
    },
  };
  write('assessment-manifest.json', manifest);

  console.log(`importer ${IMPORTER_VERSION} — imported ${importedAt}`);
  for (const f of manifest.forms) {
    console.log(`  ${f.formId} v${f.formVersion}: ${f.counts.questions} questions, ${f.counts.choiceLists} choice lists, ${f.warnings} warning(s)`);
  }
  console.log(`  budget model: ${budget.modelLines.length} model lines, ${budget.phases.length} summary rows, ${budget.sensitivity.rows.length} sensitivity drivers`);
  if (manifest.warnings.length) {
    console.log('\nWarnings (surfaced in the app data-quality panel):');
    for (const w of manifest.warnings) console.log(`  [${w.form}] ${w.kind}: ${w.detail}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
