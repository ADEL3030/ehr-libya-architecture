import React, { useEffect, useMemo, useState } from 'react';
import { scoreDomainRecord, serviceReadinessPercent, NA } from './monitoring-engine.js';
import { Score, StatusTag } from './MonitoringShared.jsx';
import {
  monitoringSchema, monitoringDictionary, DOMAIN_QUESTIONS, DOMAIN_SHEET_LIST,
  createRound, setRoundStatus, saveDomainResponse, listDomainResponses,
  listRoundsForFacility, saveGridRows, listGrid,
} from './monitoring-store.js';

// Assessment-domain forms and the four operational grids.
// Answer semantics come from the workbook: only Yes and No score; Unknown,
// Not applicable and Not assessed leave BOTH numerator and denominator.

const YN4 = ['Yes', 'No', 'Unknown', 'Not applicable', 'Not assessed'];
const AR_ANSWER = {
  Yes: 'نعم', No: 'لا', Unknown: 'غير معروف',
  'Not applicable': 'لا ينطبق', 'Not assessed': 'لم يُقيَّم',
};

const glossaryFor = (sheet, term) =>
  monitoringDictionary.glossary.find(g => g.term === term && (!g.sheet || g.sheet === sheet))?.ar
  || monitoringDictionary.glossary.find(g => g.term === term)?.ar
  || null;

const humanise = s => s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

function AnswerSelect({ t, value, onChange, disabled }) {
  return (
    <select value={value ?? ''} onChange={e => onChange(e.target.value || undefined)} disabled={disabled}>
      <option value="">{t('— لم يُجب —', '— unanswered —')}</option>
      {YN4.map(a => <option key={a} value={a}>{t(AR_ANSWER[a], a)}</option>)}
    </select>
  );
}

// ---------------------------------------------------------------------------
export function DomainAssessment({ t, lang, facility, round, onRoundChange }) {
  const [sheet, setSheet] = useState(DOMAIN_SHEET_LIST[0]);
  const [responses, setResponses] = useState({});
  const [meta, setMeta] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!round) return;
    listDomainResponses(round.id).then(rows => {
      const byS = {}; const m = {};
      for (const r of rows) { byS[r.sheet] = r.answers || {}; m[r.sheet] = r; }
      setResponses(byS); setMeta(m);
    });
  }, [round]);

  if (!round) {
    return (
      <div className="card">
        <h3>{t('لا توجد جولة تقييم مفتوحة', 'No open assessment round')}</h3>
        <div className="muted">{t(
          'أنشئ جولة تقييم لتسجيل مجالات المتابعة. هذه جولات متابعة تشغيلية، منفصلة عن تقييم I-01.',
          'Create an assessment round to record the monitoring domains. These are operational monitoring rounds, separate from the I-01 assessment.',
        )}</div>
      </div>
    );
  }

  const questions = DOMAIN_QUESTIONS[sheet] || [];
  const answers = responses[sheet] || {};
  const scored = scoreDomainRecord(answers, questions);
  const setAnswer = (q, v) => setResponses(r => ({ ...r, [sheet]: { ...(r[sheet] || {}), [q]: v } }));

  async function save(status) {
    setBusy(true);
    const rec = await saveDomainResponse({
      round, facility, sheet, answers,
      dataSource: meta[sheet]?.dataSource ?? 'facility_assessment',
      verificationStatus: meta[sheet]?.verificationStatus ?? null,
      comments: meta[sheet]?.comments ?? null,
      status,
    });
    setMeta(m => ({ ...m, [sheet]: rec }));
    setBusy(false);
  }

  return (
    <>
      <div className="card">
        <div className="mon-form-head">
          <div>
            <h3 style={{ margin: 0 }}>{t('مجالات التقييم', 'Assessment domains')} — {round.roundLabel}</h3>
            <div className="muted"><bdi>{round.assessmentDate}</bdi> · <StatusTag t={t} status={round.status} /></div>
          </div>
          <div className="mon-actions" style={{ padding: 0 }}>
            {round.status === 'draft' && (
              <button className="btn secondary" style={{ padding: '6px 14px' }}
                onClick={async () => onRoundChange(await setRoundStatus(round.id, 'submitted'))}>
                {t('إرسال الجولة', 'Submit round')}
              </button>
            )}
            {round.status === 'submitted' && (
              <button className="btn" style={{ padding: '6px 14px' }}
                onClick={async () => onRoundChange(await setRoundStatus(round.id, 'verified', 'district reviewer'))}>
                ✓ {t('اعتماد التحقق', 'Mark verified')}
              </button>
            )}
          </div>
        </div>
        <div className="chips" style={{ marginTop: 10 }}>
          {DOMAIN_SHEET_LIST.map(s => {
            const done = responses[s] ? scoreDomainRecord(responses[s], DOMAIN_QUESTIONS[s] || []) : null;
            return (
              <button key={s} className={sheet === s ? 'on' : ''} onClick={() => setSheet(s)}>
                {humanise(s)}
                {done && (done.itemsYes + done.itemsNo) > 0 && (
                  <span className="mon-chip-score"> {done.scorePercent}%</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="card">
        <div className="mon-form-head">
          <h3 style={{ margin: 0 }}>{humanise(sheet)}
            {glossaryFor(sheet, sheet) && <span className="muted"> · {glossaryFor(sheet, sheet)}</span>}
          </h3>
          <div className="mon-progress">
            <div className="num"><Score value={scored.scorePercent} suffix="%" t={t} /></div>
            <div className="muted">{scored.itemsYes}✓ / {scored.itemsNo}✕ · {scored.itemsExcluded} {t('مُستبعد', 'excluded')}</div>
          </div>
        </div>
        <div className="muted" style={{ marginBottom: 10 }}>
          {t(monitoringSchema.answerSemantics.rule.ar, monitoringSchema.answerSemantics.rule.en)}
        </div>
        <div className="tw">
          <table className="list">
            <thead><tr>
              <th style={{ width: '55%' }}>{t('البند', 'Item')}</th>
              <th>{t('الإجابة', 'Answer')}</th>
            </tr></thead>
            <tbody>
              {questions.map(q => (
                <tr key={q}>
                  <td>
                    {humanise(q)}
                    {glossaryFor(sheet, q) && <div className="muted" dir="rtl" style={{ fontSize: 12 }}>{glossaryFor(sheet, q)}</div>}
                    <div className="mono mon-col-name">{q}</div>
                  </td>
                  <td style={{ minWidth: 180 }}>
                    <AnswerSelect t={t} value={answers[q]} onChange={v => setAnswer(q, v)}
                      disabled={round.status === 'verified'} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid4" style={{ marginTop: 10 }}>
          <div>
            <label>{t('مصدر البيانات', 'Data source')}</label>
            <input value={meta[sheet]?.dataSource ?? ''} onChange={e => setMeta(m => ({ ...m, [sheet]: { ...(m[sheet] || {}), dataSource: e.target.value } }))} />
          </div>
          <div>
            <label>{t('حالة التحقق', 'Verification status')}</label>
            <select value={meta[sheet]?.verificationStatus ?? ''}
              onChange={e => setMeta(m => ({ ...m, [sheet]: { ...(m[sheet] || {}), verificationStatus: e.target.value } }))}>
              <option value="">{t('— اختر —', '— select —')}</option>
              {['Verified', 'Reported only', 'Not assessed'].map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
          <div style={{ gridColumn: 'span 2' }}>
            <label>{t('ملاحظات', 'Comments')}</label>
            <input value={meta[sheet]?.comments ?? ''} onChange={e => setMeta(m => ({ ...m, [sheet]: { ...(m[sheet] || {}), comments: e.target.value } }))} />
          </div>
        </div>
        <div className="mon-actions" style={{ paddingTop: 12 }}>
          <button className="btn secondary" disabled={busy || round.status === 'verified'} onClick={() => save('draft')}>
            💾 {t('حفظ مسودة', 'Save draft')}
          </button>
          <button className="btn" disabled={busy || round.status === 'verified'} onClick={() => save('submitted')}>
            ✓ {t('حفظ وإرسال', 'Save & submit')}
          </button>
          {meta[sheet] && <StatusTag t={t} status={meta[sheet].status} />}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
const GRIDS = {
  workforce: {
    kind: 'workforce', sheet: 'Workforce', keyField: 'cadre', keyColumn: 'Cadre',
    labels: { ar: 'الكوادر', en: 'Workforce' },
    itemsFrom: v => v.cadres,
    columns: ['Approved_Positions', 'Filled_Positions', 'Present_On_Assessment_Day', 'Trained_Last_12m',
      'Days_Absent_Last_Month', 'Days_Expected_Last_Month', 'Left_Last_12m', 'Supervision_Visit_Last_90d',
      'Wellbeing_Concern_Reported', 'Available_During_Opening_Hours'],
  },
  medicines: {
    kind: 'medicines', sheet: 'Medicines_Commodities', keyField: 'tracerItem', keyColumn: 'Tracer_Item',
    labels: { ar: 'الأدوية والمستلزمات', en: 'Medicines & commodities' },
    itemsFrom: v => v.tracerItems.map(x => x.item),
    groupFor: (v, item) => v.tracerItems.find(x => x.item === item)?.group ?? null,
    columns: ['Available_Today', 'Stockout_Days_Last_90d', 'Expired_Stock_On_Shelf', 'Stock_Card_Accurate', 'Storage_Adequate'],
  },
  equipment: {
    kind: 'equipment', sheet: 'Equipment_Diagnostics', keyField: 'equipmentItem', keyColumn: 'Equipment_Item',
    labels: { ar: 'التجهيزات والتشخيص', en: 'Equipment & diagnostics' },
    itemsFrom: v => v.equipmentItems,
    columns: ['Available', 'Functional', 'Calibrated_Or_Checked', 'Maintenance_Arrangement', 'Staff_Competent'],
  },
  readiness: {
    kind: 'readiness', sheet: 'Service_Readiness', keyField: 'service', keyColumn: 'Service',
    labels: { ar: 'جاهزية الخدمات', en: 'Service readiness' },
    itemsFrom: v => v.services,
    columns: ['Service_Offered', 'Trained_Staff', 'Guidelines_Available', 'Equipment_Ready', 'Medicines_Ready', 'Diagnostics_Ready'],
  },
};

const NUMERIC_COLS = new Set(['Approved_Positions', 'Filled_Positions', 'Present_On_Assessment_Day',
  'Trained_Last_12m', 'Days_Absent_Last_Month', 'Days_Expected_Last_Month', 'Left_Last_12m', 'Stockout_Days_Last_90d']);

export function EntryGrid({ t, lang, facility, kind, roundId }) {
  const spec = GRIDS[kind];
  const vocab = monitoringSchema.vocabularies;
  const [rows, setRows] = useState({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(null);

  useEffect(() => {
    listGrid(kind, facility.id).then(recs => {
      const m = {};
      for (const r of recs) m[r[spec.keyField]] = { ...r.values, __id: r.id, __status: r.status };
      setRows(m);
    });
  }, [kind, facility.id]);

  const items = spec.itemsFrom(vocab);
  const set = (item, col, v) => setRows(r => ({ ...r, [item]: { ...(r[item] || {}), [col]: v || undefined } }));

  async function saveAll() {
    setBusy(true);
    const payload = items
      .filter(i => rows[i] && Object.keys(rows[i]).some(k => !k.startsWith('__') && rows[i][k]))
      .map(i => ({ [spec.keyField]: i, values: { ...rows[i], [spec.keyColumn]: i,
        ...(spec.groupFor ? { Item_Group: spec.groupFor(vocab, i) } : {}) }, status: 'submitted' }));
    await saveGridRows(kind, { facility, roundId, rows: payload });
    setSaved(`${payload.length}`);
    setBusy(false);
    setTimeout(() => setSaved(null), 3000);
  }

  return (
    <div className="card">
      <div className="mon-form-head">
        <h3 style={{ margin: 0 }}>{t(spec.labels.ar, spec.labels.en)}</h3>
        <div className="muted">{t('حبيبة البيانات:', 'Grain:')} {monitoringSchema.grains[spec.sheet]}</div>
      </div>
      <div className="tw">
        <table className="list mon-grid">
          <thead><tr>
            <th className="mon-sticky">{t(spec.keyColumn === 'Cadre' ? 'الفئة' : spec.keyColumn === 'Service' ? 'الخدمة' : 'الصنف', humanise(spec.keyColumn))}</th>
            {spec.columns.map(c => <th key={c}>{humanise(c)}</th>)}
            {kind === 'readiness' && <th>{t('الجاهزية', 'Readiness')}</th>}
            <th>{t('التحقق', 'Verification')}</th>
            <th>{t('ملاحظات', 'Comments')}</th>
          </tr></thead>
          <tbody>
            {items.map(item => {
              const row = rows[item] || {};
              return (
                <tr key={item}>
                  <td className="mon-sticky"><b>{item}</b>
                    {spec.groupFor && <div className="muted" style={{ fontSize: 11 }}>{spec.groupFor(vocab, item)}</div>}
                  </td>
                  {spec.columns.map(c => (
                    <td key={c}>
                      {NUMERIC_COLS.has(c)
                        ? <input inputMode="numeric" style={{ width: 74 }} value={row[c] ?? ''}
                            onChange={e => set(item, c, e.target.value.replace(/[^\d]/g, ''))} />
                        : <AnswerSelect t={t} value={row[c]} onChange={v => set(item, c, v)} />}
                    </td>
                  ))}
                  {kind === 'readiness' && (
                    <td><Score value={serviceReadinessPercent({ ...row, Service_Offered: row.Service_Offered })} suffix="%" t={t} /></td>
                  )}
                  <td>
                    <select value={row.Verification_Status ?? ''} onChange={e => set(item, 'Verification_Status', e.target.value)}>
                      <option value="">—</option>
                      {['Verified', 'Reported only'].map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </td>
                  <td><input value={row.Comments ?? ''} onChange={e => set(item, 'Comments', e.target.value)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mon-actions" style={{ paddingTop: 12 }}>
        <button className="btn" disabled={busy} onClick={saveAll}>💾 {t('حفظ كل الصفوف', 'Save all rows')}</button>
        {saved && <span className="tag green">✓ {saved} {t('صف محفوظ', 'rows saved')}</span>}
        <span className="muted">{t('اترك الصف فارغاً إذا لم يُقيَّم — الفراغ لا يُحتسب إخفاقاً.',
          'Leave a row blank if it was not assessed — blank is never counted as a failure.')}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function RoundManager({ t, facility, rounds, onCreated, onSelect, selected }) {
  const [label, setLabel] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  return (
    <div className="card">
      <h3>{t('جولات تقييم المتابعة', 'Monitoring assessment rounds')}</h3>
      <div className="muted" style={{ marginBottom: 8 }}>
        {t('حبيبة البيانات: مرفق واحد × جولة تقييم. منفصلة عن لقطات تقييم I-01.',
          'Grain: one facility × assessment round. Separate from the I-01 assessment snapshots.')}
      </div>
      {rounds.length > 0 && (
        <div className="tw">
          <table className="list">
            <thead><tr><th>{t('الجولة', 'Round')}</th><th>{t('التاريخ', 'Date')}</th><th>{t('الحالة', 'Status')}</th><th></th></tr></thead>
            <tbody>
              {rounds.map(r => (
                <tr key={r.id} className={selected?.id === r.id ? 'mon-row-sel' : ''}>
                  <td><b>{r.roundLabel}</b></td>
                  <td><bdi>{r.assessmentDate}</bdi></td>
                  <td><StatusTag t={t} status={r.status} /></td>
                  <td><button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={() => onSelect(r)}>{t('فتح', 'Open')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="grid4" style={{ marginTop: 10 }}>
        <div style={{ gridColumn: 'span 2' }}>
          <label>{t('اسم الجولة', 'Round label')}</label>
          <input value={label} onChange={e => setLabel(e.target.value)} placeholder={t('مثال: الربع الثالث ٢٠٢٦', 'e.g. 2026 Q3')} />
        </div>
        <div>
          <label>{t('تاريخ التقييم', 'Assessment date')}</label>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} />
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end' }}>
          <button className="btn" disabled={!label.trim()}
            onClick={async () => { const r = await createRound({ facility, roundLabel: label.trim(), assessmentDate: date }); setLabel(''); onCreated(r); }}>
            ＋ {t('جولة جديدة', 'New round')}
          </button>
        </div>
      </div>
    </div>
  );
}
