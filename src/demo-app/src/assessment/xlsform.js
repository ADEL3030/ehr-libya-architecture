// Pure XLSForm runtime: expression evaluation, relevance, constraints,
// critical-safety gates and provisional scoring. No Dexie, no React, no Excel.
// Everything here is unit-testable in isolation (tools/assessment.test.mjs).

// ---------------------------------------------------------------------------
// Expression language
// ---------------------------------------------------------------------------
// Supports exactly what the two supplied XLSForms use:
//   ${field}='value' | or | and | ( ) | selected(${f},'v') | if(c,a,b)
//   . >= 0 and . <= ${other} | + - * | numeric comparison
// Unknown constructs raise, so a silently-wrong evaluation is impossible.

const OPS2 = ['>=', '<=', '!='];
const OPS1 = ['=', '>', '<', '+', '-', '*', ','];

export function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || c === ')') { out.push({ t: c }); i++; continue; }
    if (src.startsWith('${', i)) {
      const end = src.indexOf('}', i);
      if (end === -1) throw new Error(`Unterminated \${ in: ${src}`);
      out.push({ t: 'var', v: src.slice(i + 2, end) });
      i = end + 1; continue;
    }
    if (c === "'" || c === '"') {
      const end = src.indexOf(c, i + 1);
      if (end === -1) throw new Error(`Unterminated string in: ${src}`);
      out.push({ t: 'str', v: src.slice(i + 1, end) });
      i = end + 1; continue;
    }
    const two = src.slice(i, i + 2);
    if (OPS2.includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if (OPS1.includes(c)) { out.push({ t: c === ',' ? ',' : 'op', v: c }); i++; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let j = i; while (j < src.length && /[0-9.]/.test(src[j])) j++;
      out.push({ t: 'num', v: Number(src.slice(i, j)) }); i = j; continue;
    }
    if (c === '.') { out.push({ t: 'dot' }); i++; continue; }
    if (/[A-Za-z_]/.test(c)) {
      let j = i; while (j < src.length && /[A-Za-z0-9_-]/.test(src[j])) j++;
      const w = src.slice(i, j);
      const lower = w.toLowerCase();
      if (lower === 'and' || lower === 'or' || lower === 'div' || lower === 'mod') out.push({ t: 'op', v: lower });
      else out.push({ t: 'ident', v: w });
      i = j; continue;
    }
    throw new Error(`Unexpected character "${c}" in: ${src}`);
  }
  return out;
}

function parse(tokens) {
  let p = 0;
  const peek = () => tokens[p];
  const eat = (t, v) => {
    const tk = tokens[p];
    if (!tk || tk.t !== t || (v !== undefined && tk.v !== v)) {
      throw new Error(`Parse error at ${p}: expected ${v || t}`);
    }
    p++; return tk;
  };
  const isOp = v => peek() && peek().t === 'op' && peek().v === v;

  function primary() {
    const tk = peek();
    if (!tk) throw new Error('Unexpected end of expression');
    if (tk.t === '(') { eat('('); const e = orExpr(); eat(')'); return e; }
    if (tk.t === 'var') { p++; return { k: 'var', name: tk.v }; }
    if (tk.t === 'str') { p++; return { k: 'lit', v: tk.v }; }
    if (tk.t === 'num') { p++; return { k: 'lit', v: tk.v }; }
    if (tk.t === 'dot') { p++; return { k: 'self' }; }
    if (tk.t === 'ident') {
      p++;
      if (peek() && peek().t === '(') {
        eat('(');
        const args = [];
        if (!(peek() && peek().t === ')')) {
          args.push(orExpr());
          while (peek() && peek().t === ',') { p++; args.push(orExpr()); }
        }
        eat(')');
        return { k: 'call', fn: tk.v.toLowerCase(), args };
      }
      return { k: 'lit', v: tk.v };
    }
    throw new Error(`Unexpected token ${tk.t}`);
  }
  function addExpr() {
    let l = primary();
    while (isOp('+') || isOp('-') || isOp('*') || isOp('div') || isOp('mod')) {
      const op = tokens[p++].v; l = { k: 'bin', op, l, r: primary() };
    }
    return l;
  }
  function cmpExpr() {
    let l = addExpr();
    while (isOp('=') || isOp('!=') || isOp('>=') || isOp('<=') || isOp('>') || isOp('<')) {
      const op = tokens[p++].v; l = { k: 'cmp', op, l, r: addExpr() };
    }
    return l;
  }
  function andExpr() {
    let l = cmpExpr();
    while (isOp('and')) { p++; l = { k: 'and', l, r: cmpExpr() }; }
    return l;
  }
  function orExpr() {
    let l = andExpr();
    while (isOp('or')) { p++; l = { k: 'or', l, r: andExpr() }; }
    return l;
  }
  const ast = orExpr();
  if (p !== tokens.length) throw new Error(`Trailing tokens at ${p}`);
  return ast;
}

const astCache = new Map();
export function parseExpression(src) {
  if (!astCache.has(src)) astCache.set(src, parse(tokenize(src)));
  return astCache.get(src);
}

const asNum = v => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function evalNode(n, ctx) {
  switch (n.k) {
    case 'lit': return n.v;
    case 'self': return ctx.self;
    case 'var': return ctx.responses[n.name];
    case 'call': {
      if (n.fn === 'selected') {
        const hay = evalNode(n.args[0], ctx);
        const needle = evalNode(n.args[1], ctx);
        if (hay === null || hay === undefined) return false;
        if (Array.isArray(hay)) return hay.includes(needle);
        return String(hay).split(/\s+/).includes(String(needle));
      }
      if (n.fn === 'if') return evalNode(n.args[0], ctx) ? evalNode(n.args[1], ctx) : evalNode(n.args[2], ctx);
      if (n.fn === 'count-selected') {
        const hay = evalNode(n.args[0], ctx);
        if (Array.isArray(hay)) return hay.length;
        return hay ? String(hay).split(/\s+/).filter(Boolean).length : 0;
      }
      if (n.fn === 'string-length') {
        const v = evalNode(n.args[0], ctx);
        return v === null || v === undefined ? 0 : String(v).length;
      }
      throw new Error(`Unsupported function "${n.fn}()"`);
    }
    case 'bin': {
      const l = asNum(evalNode(n.l, ctx)); const r = asNum(evalNode(n.r, ctx));
      if (l === null || r === null) return null;
      switch (n.op) {
        case '+': return l + r; case '-': return l - r; case '*': return l * r;
        case 'div': return r === 0 ? null : l / r; case 'mod': return r === 0 ? null : l % r;
        default: throw new Error(`Unsupported operator ${n.op}`);
      }
    }
    case 'cmp': {
      const lv = evalNode(n.l, ctx); const rv = evalNode(n.r, ctx);
      if (n.op === '=' || n.op === '!=') {
        // Blank never equals a value — an unanswered question is not a match.
        const blank = x => x === null || x === undefined || x === '';
        const eq = blank(lv) && blank(rv) ? true : (blank(lv) || blank(rv) ? false : String(lv) === String(rv));
        return n.op === '=' ? eq : !eq;
      }
      const l = asNum(lv); const r = asNum(rv);
      if (l === null || r === null) return false;
      switch (n.op) {
        case '>': return l > r; case '<': return l < r;
        case '>=': return l >= r; case '<=': return l <= r;
        default: throw new Error(`Unsupported comparison ${n.op}`);
      }
    }
    case 'and': return Boolean(evalNode(n.l, ctx)) && Boolean(evalNode(n.r, ctx));
    case 'or': return Boolean(evalNode(n.l, ctx)) || Boolean(evalNode(n.r, ctx));
    default: throw new Error(`Unknown node ${n.k}`);
  }
}

/** Evaluate an XLSForm expression. `self` is the value of `.` (the current field). */
export function evaluateExpression(src, responses, self = null) {
  return evalNode(parseExpression(src), { responses: responses || {}, self });
}

// ---------------------------------------------------------------------------
// Relevance, constraints, required
// ---------------------------------------------------------------------------

/**
 * Evaluate every `calculate` row in document order and return a context of
 * responses merged with the computed values. Later calculations can therefore
 * read earlier ones (e.g. `gates_total` sums the six `gate_*` fields), and
 * `relevant` expressions can reference a calculate — which the I-01 critical
 * alert does. User answers always win over a computed value of the same name.
 */
export function computeCalculations(form, responses = {}) {
  const ctx = { ...responses };
  for (const q of form.questions) {
    if (q.type !== 'calculate' || !q.calculation) continue;
    if (Object.prototype.hasOwnProperty.call(responses, q.name)) continue;
    try { ctx[q.name] = evaluateExpression(q.calculation, ctx); }
    catch { ctx[q.name] = null; }
  }
  return ctx;
}

/**
 * A question is relevant when its own `relevant` passes AND every enclosing
 * group's `relevant` passes. Groups are resolved from the flat question list.
 * Pass a context from `computeCalculations` when the form uses calculates.
 */
export function buildGroupStack(questions) {
  const stack = [];
  const out = new Map();
  for (const q of questions) {
    if (q.type === 'end_group') { stack.pop(); continue; }
    out.set(q.name, [...stack]);
    if (q.type === 'begin_group') stack.push(q);
  }
  return out;
}

export function isRelevant(question, responses, groupStack) {
  const ancestors = groupStack?.get(question.name) || [];
  for (const g of ancestors) {
    if (g.relevant && !evaluateExpression(g.relevant, responses)) return false;
  }
  if (question.relevant && !evaluateExpression(question.relevant, responses)) return false;
  return true;
}

const isBlank = v => v === null || v === undefined || v === ''
  || (Array.isArray(v) && v.length === 0);

/**
 * Validate one answered question. Irrelevant questions are never validated.
 * Returns [] when valid, otherwise a list of {name, kind, message}.
 */
export function validateQuestion(question, responses, groupStack, lang = 'en') {
  const errs = [];
  if (!isRelevant(question, responses, groupStack)) return errs;
  if (question.type === 'note' || question.type === 'calculate'
      || question.type === 'begin_group' || question.type === 'end_group') return errs;
  const v = responses[question.name];
  if (question.required && isBlank(v)) {
    errs.push({ name: question.name, kind: 'required',
      message: lang === 'ar' ? 'هذا الحقل مطلوب' : 'This field is required' });
    return errs;
  }
  if (!isBlank(v) && question.constraint) {
    let ok = true;
    try { ok = Boolean(evaluateExpression(question.constraint, responses, v)); }
    catch { ok = true; } // never block data entry on an expression we cannot parse
    if (!ok) {
      const m = question.constraintMessages?.[lang] || question.constraintMessages?.en;
      errs.push({ name: question.name, kind: 'constraint',
        message: m || (lang === 'ar' ? 'قيمة غير مقبولة' : 'Value not allowed') });
    }
  }
  if (!isBlank(v) && (question.type === 'integer' || question.type === 'decimal')) {
    if (asNum(v) === null) {
      errs.push({ name: question.name, kind: 'type',
        message: lang === 'ar' ? 'أدخل رقماً' : 'Enter a number' });
    }
  }
  return errs;
}

/** Validate a whole form. Only relevant questions are considered. */
export function validateForm(form, responses, lang = 'en') {
  const gs = buildGroupStack(form.questions);
  const ctx = computeCalculations(form, responses);
  const errors = [];
  for (const q of form.questions) errors.push(...validateQuestion(q, ctx, gs, lang));
  return errors;
}

/** Fraction of relevant, answerable questions that carry an answer. */
export function completeness(form, responses) {
  const gs = buildGroupStack(form.questions);
  const ctx = computeCalculations(form, responses);
  let total = 0, answered = 0;
  for (const q of form.questions) {
    if (['note', 'calculate', 'begin_group', 'end_group', 'start', 'end', 'today', 'deviceid'].includes(q.type)) continue;
    if (!isRelevant(q, ctx, gs)) continue;
    total++;
    if (!isBlank(responses[q.name])) answered++;
  }
  return { total, answered, percent: total ? Math.round((answered / total) * 100) : null };
}

// ---------------------------------------------------------------------------
// Critical safety gates (I-01)
// ---------------------------------------------------------------------------
// Transcribed from the XLSForm `calculate` rows 105–111. The XLSForm treats a
// blank as "not equal to 'no'", i.e. a silent pass. We deliberately DO NOT:
// a missing, skipped or not-applicable input yields 'unknown', never 'pass'.

export const GATE_DEFINITIONS = [
  {
    id: 'gate_water',
    labels: { en: 'Safe water', ar: 'مياه آمنة' },
    fields: ['water_today', 'water_source'],
    xlsform: "if(${water_today}='no' or selected(${water_source},'none') or selected(${water_source},'unprotected'),1,0)",
    failWhen: { en: 'No water today, or the source is unprotected or absent', ar: 'لا يوجد ماء اليوم أو المصدر غير محمي أو غير موجود' },
  },
  {
    id: 'gate_ipc',
    labels: { en: 'Infection prevention basics', ar: 'أساسيات مكافحة العدوى' },
    fields: ['sharps_box', 'waste_segregation'],
    xlsform: "if(${sharps_box}='no' or ${waste_segregation}='no',1,0)",
    failWhen: { en: 'No sharps container in use, or waste not segregated', ar: 'لا يوجد صندوق أدوات حادة مستخدم أو لا تُفرز النفايات' },
  },
  {
    id: 'gate_meds',
    labels: { en: 'Life-saving medicines', ar: 'أدوية منقذة للحياة' },
    fields: ['med_adrenaline', 'med_oxytocin'],
    xlsform: "if(${med_adrenaline}='no' or ${med_oxytocin}='no',1,0)",
    failWhen: { en: 'Adrenaline or oxytocin not in stock', ar: 'الأدرينالين أو الأوكسيتوسين غير متوفر' },
  },
  {
    id: 'gate_ref',
    labels: { en: 'Emergency referral capability', ar: 'القدرة على الإحالة الطارئة' },
    fields: ['comms', 'transport24'],
    xlsform: "if(${comms}='no' or ${transport24}='no',1,0)",
    failWhen: { en: 'No working communication, or no 24/7 emergency transport', ar: 'لا توجد وسيلة اتصال عاملة أو لا يوجد نقل طوارئ على مدار الساعة' },
  },
  {
    id: 'gate_docs',
    labels: { en: 'Documentation in use', ar: 'استخدام السجلات' },
    fields: ['register_use'],
    xlsform: "if(${register_use}='no',1,0)",
    failWhen: { en: 'OPD register not completed for today', ar: 'سجل العيادات غير مُعبَّأ لليوم' },
  },
  {
    id: 'gate_staff',
    labels: { en: 'Qualified staff present', ar: 'وجود كوادر مؤهلة' },
    fields: ['phys_present', 'nurse_present', 'midwife_present'],
    xlsform: 'if((${phys_present}+${nurse_present}+${midwife_present})=0,1,0)',
    failWhen: { en: 'No physician, nurse or midwife physically present', ar: 'لا يوجد طبيب أو ممرض أو قابلة حاضر فعلياً' },
  },
];

const FAIL = 'fail', PASS = 'pass', UNKNOWN = 'unknown';

/**
 * Evaluate the six gates. Each result is fail | pass | unknown.
 * Rules:
 *  - any triggering answer present  -> fail (even if a sibling input is missing)
 *  - all inputs present and safe    -> pass
 *  - otherwise (missing/unknown/na) -> unknown, never pass
 */
export function evaluateGates(responses = {}) {
  const val = f => {
    const v = responses[f];
    return v === undefined || v === null || v === '' ? null : v;
  };
  const results = [];

  const simpleNo = (fields) => {
    const vals = fields.map(val);
    if (vals.some(v => v === 'no')) return FAIL;
    // 'unknown' / 'na' are explicitly not a pass.
    if (vals.every(v => v !== null && v !== 'unknown' && v !== 'na')) return PASS;
    return UNKNOWN;
  };

  for (const def of GATE_DEFINITIONS) {
    let status;
    if (def.id === 'gate_water') {
      const today = val('water_today'); const src = val('water_source');
      if (today === 'no' || src === 'none' || src === 'unprotected') status = FAIL;
      else if (today === 'yes' && src !== null && ['piped', 'tank', 'well'].includes(src)) status = PASS;
      else status = UNKNOWN;
    } else if (def.id === 'gate_staff') {
      const nums = def.fields.map(f => {
        const n = asNum(val(f));
        return n === null ? null : n;
      });
      const known = nums.filter(n => n !== null);
      const sumKnown = known.reduce((a, b) => a + b, 0);
      if (sumKnown > 0) status = PASS;                       // someone is present
      else if (known.length === def.fields.length) status = FAIL; // all known, all zero
      else status = UNKNOWN;                                  // could not confirm anyone
    } else {
      status = simpleNo(def.fields);
    }
    results.push({
      id: def.id, status,
      labels: def.labels, failWhen: def.failWhen,
      fields: def.fields,
      evidence: Object.fromEntries(def.fields.map(f => [f, val(f)])),
      xlsform: def.xlsform,
    });
  }

  const failed = results.filter(r => r.status === FAIL).length;
  const unknown = results.filter(r => r.status === UNKNOWN).length;
  return {
    gates: results,
    gatesTotal: failed,          // mirrors the XLSForm `gates_total`
    gatesUnknown: unknown,
    anyFailed: failed > 0,
    complete: unknown === 0,
  };
}

// ---------------------------------------------------------------------------
// Provisional scoring
// ---------------------------------------------------------------------------

export const RAG_BANDS = [
  { id: 'good', min: 80, labels: { en: 'Good', ar: 'جيد' } },
  { id: 'acceptable', min: 60, labels: { en: 'Acceptable', ar: 'مقبول' } },
  { id: 'weak', min: 40, labels: { en: 'Weak', ar: 'ضعيف' } },
  { id: 'critical', min: 0, labels: { en: 'Critical', ar: 'حرج' } },
];

export function ragFromScore(score) {
  if (score === null || score === undefined || Number.isNaN(score)) return null;
  return RAG_BANDS.find(b => score >= b.min)?.id ?? 'critical';
}

/**
 * Score one assessment against a scoring configuration.
 * Domains whose coverage is 'insufficient' are reported but never scored, and
 * never enter the composite. A failed critical gate forces RAG to 'critical'.
 * The result is always provisional unless config.approved === true.
 */
export function scoreAssessment(responses, config, gateResult) {
  const domains = [];
  for (const d of config.domains) {
    const items = d.items.map(it => {
      const raw = responses[it.field];
      const present = raw !== undefined && raw !== null && raw !== '';
      let value = null;
      if (present) {
        if (it.scoreWhen) value = it.scoreWhen.includes(String(raw)) ? 1 : 0;
        else if (it.partialWhen && it.partialWhen.includes(String(raw))) value = 0.5;
        else value = null;
        if (value === null && it.partialWhen) {
          value = it.partialWhen.includes(String(raw)) ? 0.5 : 0;
        }
      }
      // Explicit non-answers are excluded from the denominator, not failed.
      const excluded = present && (it.excludeWhen || ['unknown', 'na']).includes(String(raw));
      return { ...it, raw: present ? raw : null, value: excluded ? null : value, excluded, answered: present };
    });
    const scored = items.filter(i => i.value !== null);
    const score = scored.length ? Math.round((scored.reduce((a, i) => a + i.value, 0) / scored.length) * 1000) / 10 : null;
    domains.push({
      id: d.id, labels: d.labels, coverage: d.coverage,
      note: d.note,
      itemsMapped: d.items.length,
      itemsRequestedBySource: d.sourceItemCount ?? d.items.length,
      itemsAnswered: items.filter(i => i.answered).length,
      itemsScored: scored.length,
      unmappedSourceItems: d.unmappedSourceItems || [],
      score: d.coverage === 'insufficient' ? null : score,
      scoreWithheldReason: d.coverage === 'insufficient'
        ? 'not_measured_by_this_form' : null,
      items,
    });
  }

  const usable = domains.filter(d => d.score !== null && d.coverage !== 'insufficient');
  // Geometric mean penalises imbalance (per the analysis starter's design note).
  let composite = null;
  if (usable.length) {
    const floored = usable.map(d => Math.max(d.score, config.geometricFloor ?? 5));
    const logSum = floored.reduce((a, s) => a + Math.log(s), 0);
    composite = Math.round(Math.exp(logSum / floored.length) * 10) / 10;
  }

  const baseRag = ragFromScore(composite);
  const gateOverride = Boolean(gateResult?.anyFailed);
  const rag = gateOverride ? 'critical' : baseRag;

  return {
    scoringConfigVersion: config.version,
    approved: Boolean(config.approved),
    provisional: !config.approved,
    provisionalLabel: config.provisionalLabel,
    domains,
    domainsScored: usable.length,
    domainsNotMeasured: domains.filter(d => d.coverage === 'insufficient').length,
    domainsPartial: domains.filter(d => d.coverage === 'partial').length,
    composite,
    compositeMethod: 'geometric_mean_of_available_domains',
    rag,
    ragBeforeGateOverride: baseRag,
    gateOverrideApplied: gateOverride,
    gatesUnknown: gateResult?.gatesUnknown ?? null,
  };
}
