// MIS v2 entry screens: quarterly quality, annual indicators, PDSA cycles and
// the correction log. Every field is generated from the compiled workbook
// contract (mis-v2-forms.js), so a workbook change reaches the UI through the
// importer rather than through hand-edited markup.
import React, { useEffect, useMemo, useState } from 'react';
import { EmptyState, RequirePermission, RequireReview, ActorChip } from './MonitoringShared.jsx';
import { PERMISSION } from '../roles.js';
import { actorCan } from '../actor.js';
import {
  V2_SHEET, buildV2FormSpec, validateV2Values, v2Completeness, allFields,
  recentQuarters, recentYears, PDSA_DECISIONS, PDSA_STATUSES, V2_LABELS,
} from './mis-v2-forms.js';
import { db } from '../db.js';
import {
  v2Schema, v2Manifest, seedMisV2IfNeeded, saveQuarterlyQuality, saveAnnualIndicators, savePdsaCycle,
  listQuarterlyQuality, listAnnualIndicators, listPdsaCycles, listCorrections,
  getCleanMonthlyReports, verifyMonthlyReport,
  reviewRecord, applyCorrection, RECORD_STATUS, RECORD_STATUS_LABELS, requiresCorrection,
} from './mis-v2-store.js';

// MIS v2 implementation surface: retains the v1.1 entry system while adding
// the design document's verified clean layer, quarterly quality, PDSA and an
// immutable correction log. The v2 workbook is schema-only: no demo row is
// presented as operational data.
export default function MisV2Workspace({ t, lang, facilities }) {
  const [counts, setCounts] = useState(null);
  const [reports, setReports] = useState([]);
  const [reviewer, setReviewer] = useState('');
  const [reportId, setReportId] = useState('');
  const [error, setError] = useState(null);

  const refresh = async () => {
    try {
      await seedMisV2IfNeeded();
      const [clean, pdsaRows, qtr, annual, corrections, all] = await Promise.all([
        getCleanMonthlyReports(), listPdsaCycles(), listQuarterlyQuality(),
        listAnnualIndicators(), listCorrections(), db.monthlyServiceReports.toArray(),
      ]);
      setCounts({ clean: clean.length, pdsa: pdsaRows.length, qtr: qtr.length, annual: annual.length, corrections: corrections.length });
      setReports(all);
    } catch (e) { setError(e.message); }
  };
  useEffect(() => { refresh(); }, []);

  const pending = reports.filter(r => r.status !== 'verified');
  return <>
    <div className="card mon-demo-note">
      <b>🧭 {t('تكامل MIS 2.0', 'MIS v2.0 integration')}</b><br />
      {t('صُمم من مصنف وزارة الصحة v2.0 كمخطط وبيانات وصفية فقط. بيانات المصنف التجريبية الخيالية غير محمّلة. طبقة النظافة تقبل حصراً التقارير التي تحققت منها المديرية.',
        'Built from the MoH v2.0 workbook as schema and metadata only. Its fictitious demo records are not loaded. The clean layer admits only district-verified reports.')}
      <div style={{ marginTop: 6 }}><ActorChip t={t} lang={lang} /></div>
      <div className="muted mono" style={{ marginTop: 6 }}>{v2Manifest.fileName} · SHA-256 {v2Manifest.sha256?.slice(0, 16)}… · {v2Schema.counts?.tables} {t('جداول إدخال', 'entry tables')}</div>
    </div>

    <div className="grid4" style={{ marginBottom: 12 }}>
      <div className="tile"><div className="num">{counts ? counts.clean : '—'}</div><div className="lbl">{t('صفوف الطبقة النظيفة', 'Clean-layer rows')}</div></div>
      <div className="tile"><div className="num">{counts ? counts.qtr : '—'}</div><div className="lbl">{t('سجلات الجودة الفصلية', 'Quarterly quality records')}</div></div>
      <div className="tile"><div className="num">{counts ? counts.annual : '—'}</div><div className="lbl">{t('سجلات سنوية', 'Annual records')}</div></div>
      <div className="tile"><div className="num">{counts ? counts.pdsa : '—'}</div><div className="lbl">{t('دورات PDSA', 'PDSA cycles')}</div></div>
    </div>

    <div className="card">
      <h3 style={{ marginTop: 0 }}>{t('اعتماد التقرير الشهري → طبقة النظافة', 'Verify monthly report → clean layer')}</h3>
      <div className="muted">{t('لا يدخل التقرير تحليلات MIS v2 إلا بعد اعتماد مراجع مُسمّى. لا يحرر هذا الإجراء السجل الخام.',
        'A report enters MIS v2 analysis only after a named reviewer verifies it. This action never edits the raw record.')}</div>
      <RequirePermission t={t} lang={lang} permission={PERMISSION.MONITORING_REVIEW}
        what={{ ar: 'اعتماد التقارير', en: 'verify reports' }}>
      {pending.length === 0
        ? <div className="muted" style={{ marginTop: 10 }}>{t('لا تقارير شهرية بانتظار الاعتماد.', 'No monthly reports are waiting for verification.')}</div>
        : (
          <div className="grid4" style={{ marginTop: 10 }}>
            <div><label>{t('التقرير', 'Report')}</label>
              <select value={reportId} onChange={e => setReportId(e.target.value)}>
                <option value="">{t('اختر', 'Select')}</option>
                {pending.map(r => <option value={r.id} key={r.id}>{r.reportingMonth} · {facilities.find(f => f.id === r.facilityId)?.nameAr || r.facilityId}</option>)}
              </select></div>
            <div><label>{t('مراجع المديرية', 'District reviewer')}</label>
              <input value={reviewer} onChange={e => setReviewer(e.target.value)} /></div>
            <div style={{ alignSelf: 'end' }}>
              <button className="btn" disabled={!reportId || !reviewer.trim()}
                onClick={async () => { try { setError(null); await verifyMonthlyReport(reportId, reviewer); setReportId(''); await refresh(); } catch (e) { setError(e.message); } }}>
                {t('تحقق وأدخل الطبقة النظيفة', 'Verify & admit to clean layer')}</button></div>
          </div>
        )}
      </RequirePermission>
    </div>
    {error && <div className="mon-err">⚠ {error}</div>}

    <MisV2Forms t={t} lang={lang} facilities={facilities} />
  </>;
}

// ---------------------------------------------------------------------------
const SUB_TABS = [
  ['quarterly', '🔬', 'الجودة الفصلية', 'Quarterly quality'],
  ['annual', '📆', 'المؤشرات السنوية', 'Annual indicators'],
  ['pdsa', '🔁', 'دورات PDSA', 'PDSA cycles'],
  ['corrections', '🧾', 'سجل التصحيحات', 'Correction log'],
];

const facilityName = (facilities, id) => {
  const f = facilities.find(x => x.id === id);
  return f ? (f.nameAr || f.nameEn || id) : id;
};

export function MisV2Forms({ t, lang, facilities }) {
  const [sub, setSub] = useState('quarterly');
  return (
    <>
      <div className="chips no-print" style={{ marginBottom: 10 }}>
        {SUB_TABS.map(([k, ic, ar, en]) => (
          <button key={k} className={sub === k ? 'on' : ''} onClick={() => setSub(k)}>{ic} {t(ar, en)}</button>
        ))}
      </div>
      {sub === 'quarterly' && <PeriodicScreen t={t} lang={lang} facilities={facilities} kind="quarterly" />}
      {sub === 'annual' && <PeriodicScreen t={t} lang={lang} facilities={facilities} kind="annual" />}
      {sub === 'pdsa' && <PdsaScreen t={t} lang={lang} facilities={facilities} />}
      {sub === 'corrections' && <CorrectionLog t={t} facilities={facilities} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// One field, rendered from its compiled dictionary constraint.
export function V2Field({ t, lang, field, value, error, onChange, disabled = false }) {
  const { constraint: c } = field;
  const label = lang === 'ar' ? field.labels.ar : field.labels.en;
  const hint = field.hint ? (lang === 'ar' ? field.hint.ar : field.hint.en) : null;
  const range = c?.min !== null && c?.min !== undefined && c?.max !== null && c?.max !== undefined
    ? `${c.min}–${c.max}` : c?.integerNonNegative ? t('عدد صحيح ≥ 0', 'whole number ≥ 0') : null;
  const cls = error ? 'mon-input-err' : undefined;
  const set = e => onChange(field.column, e.target.value);

  let input;
  if (field.kind === 'textarea') {
    input = <textarea className={cls} rows={field.column === 'Notes' ? 2 : 3} value={value ?? ''} onChange={set} disabled={disabled} />;
  } else if (field.kind === 'date') {
    input = <input className={cls} type="date" value={value ?? ''} onChange={set} disabled={disabled} />;
  } else if (field.kind === 'select_decision') {
    input = (
      <select className={cls} value={value ?? ''} onChange={set} disabled={disabled}>
        <option value="">{t('— لم يُقرر بعد —', '— not yet decided —')}</option>
        {PDSA_DECISIONS.map(d => <option key={d.value} value={d.value}>{lang === 'ar' ? d.ar : d.en}</option>)}
      </select>
    );
  } else if (field.kind === 'select_status') {
    input = (
      <select className={cls} value={value ?? ''} onChange={set} disabled={disabled}>
        {PDSA_STATUSES.map(s => <option key={s.value} value={s.value}>{lang === 'ar' ? s.ar : s.en}</option>)}
      </select>
    );
  } else if (field.kind === 'integer' || field.kind === 'percent') {
    input = (
      <input className={cls} type="number" inputMode="numeric" value={value ?? ''} onChange={set} disabled={disabled}
        min={c?.min ?? 0} max={c?.max ?? undefined} step="1"
        placeholder={field.kind === 'percent' ? '0–100' : ''} />
    );
  } else {
    input = <input className={cls} value={value ?? ''} onChange={set} disabled={disabled} />;
  }

  const selected = field.kind === 'select_decision' ? PDSA_DECISIONS.find(d => d.value === value) : null;
  return (
    <div>
      <label>
        {label}{c?.required && <span className="asm-req"> *</span>}
        {field.kind === 'percent' && <span className="muted"> %</span>}
      </label>
      {hint && <div className="asm-hint">{hint}</div>}
      {input}
      {selected?.hint && <div className="asm-hint" style={{ marginTop: 4 }}>{lang === 'ar' ? selected.hint.ar : selected.hint.en}</div>}
      {error
        ? <div className="mon-warn">⚠ {error}</div>
        : range && <div className="asm-hint" style={{ marginTop: 3 }}>{range}{field.lowerIsBetter ? ` · ${t('الأقل أفضل', 'lower is better')}` : ''}</div>}
    </div>
  );
}

function StatusTagV2({ t, lang, status }) {
  const tone = { verified: 'green', submitted: 'blue', returned: 'amber', superseded: 'grey', draft: 'grey' }[status] || 'grey';
  const l = RECORD_STATUS_LABELS[status];
  return <span className={`tag ${tone}`}>{l ? (lang === 'ar' ? l.ar : l.en) : status}</span>;
}

// ---------------------------------------------------------------------------
// Quarterly quality and annual indicators share one screen: same grain, same
// lifecycle, same review rules — only the period dimension differs.
export const KINDS = {
  quarterly: {
    sheet: V2_SHEET.QUARTERLY, entityType: 'quarterlyQuality', periodField: 'reportingQuarter',
    save: saveQuarterlyQuality, list: listQuarterlyQuality, options: () => recentQuarters(8),
    ar: 'الجودة الفصلية', en: 'Quarterly quality', periodAr: 'الربع', periodEn: 'Quarter',
    emptyAr: 'لا سجلات جودة فصلية بعد.', emptyEn: 'No quarterly-quality records yet.',
  },
  annual: {
    sheet: V2_SHEET.ANNUAL, entityType: 'annualIndicators', periodField: 'year',
    save: saveAnnualIndicators, list: listAnnualIndicators, options: () => recentYears(6),
    ar: 'المؤشرات السنوية', en: 'Annual indicators', periodAr: 'السنة', periodEn: 'Year',
    emptyAr: 'لا مؤشرات سنوية بعد.', emptyEn: 'No annual indicator records yet.',
  },
};

function PeriodicScreen({ t, lang, facilities, kind }) {
  const K = KINDS[kind];
  const spec = useMemo(() => buildV2FormSpec(v2Schema, K.sheet), [K.sheet]);
  const [rows, setRows] = useState(null);
  const [editing, setEditing] = useState(null);
  const [correcting, setCorrecting] = useState(null);
  const [error, setError] = useState(null);

  const refresh = async () => { try { setRows(await K.list()); } catch (e) { setError(e.message); } };
  useEffect(() => { setRows(null); setEditing(null); refresh(); }, [kind]);

  if (!spec) return <div className="card mon-err">⚠ {t('لم يُحمَّل مخطط المصنف.', 'The workbook schema is not loaded.')}</div>;
  if (editing) {
    return <PeriodicForm t={t} lang={lang} facilities={facilities} K={K} spec={spec} record={editing}
      onClose={() => setEditing(null)} onSaved={async () => { await refresh(); setEditing(null); }} />;
  }

  return (
    <>
      {error && <div className="mon-err">⚠ {error}</div>}
      <div className="card">
        <div className="mon-form-head">
          <div>
            <h3 style={{ margin: 0 }}>{t(K.ar, K.en)}</h3>
            <div className="muted">{t(
              `${spec.columnCount} عموداً من ورقة ${spec.sheet} — الأنواع والمدى مأخوذة من قاموس بيانات المصنف.`,
              `${spec.columnCount} columns from sheet ${spec.sheet} — types and ranges come from the workbook data dictionary.`)}
            </div>
          </div>
          {actorCan(PERMISSION.MONITORING_ENTER) && (
            <button className="btn" onClick={() => setEditing({ facilityId: '', [K.periodField]: '', values: {}, status: RECORD_STATUS.DRAFT })}>
              + {t('سجل جديد', 'New record')}
            </button>
          )}
        </div>
      </div>

      <div className="card">
        {rows === null ? <div className="muted">{t('… جارٍ التحميل', 'Loading…')}</div>
          : rows.length === 0 ? <EmptyState icon="📋" title={t(K.emptyAr, K.emptyEn)}
            body={t('أنشئ سجلاً لتسجيل بيانات هذه الفترة. تبقى المسودة قابلة للتعديل حتى الاعتماد.',
              'Create a record to enter this period’s data. A draft stays editable until it is verified.')} />
            : (
              <div style={{ overflowX: 'auto' }}>
                <table className="list">
                  <thead><tr>
                    <th>{t('المرفق', 'Facility')}</th><th>{t(K.periodAr, K.periodEn)}</th>
                    <th>{t('الاكتمال', 'Complete')}</th><th>{t('الحالة', 'Status')}</th>
                    <th>{t('المراجع', 'Reviewer')}</th><th />
                  </tr></thead>
                  <tbody>
                    {rows.slice().sort((a, b) => String(b[K.periodField]).localeCompare(String(a[K.periodField]))).map(r => {
                      const done = v2Completeness(spec, r.values);
                      return (
                        <tr key={r.id}>
                          <td>{facilityName(facilities, r.facilityId)}</td>
                          <td className="num"><bdi>{r[K.periodField]}</bdi></td>
                          <td className="num">{done.answered}/{done.total}</td>
                          <td><StatusTagV2 t={t} lang={lang} status={r.status} />
                            {r.lastCorrectedAt && <span className="tag amber">{t('صُحح', 'corrected')}</span>}</td>
                          <td className="muted">{r.reviewedBy || '—'}</td>
                          <td>
                            <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12.5 }} onClick={() => setEditing(r)}>
                              {requiresCorrection(r) ? t('عرض', 'View') : t('تحرير', 'Edit')}
                            </button>
                            {requiresCorrection(r) && actorCan(PERMISSION.CORRECTION_APPROVE) && (
                              <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12.5 }} onClick={() => setCorrecting(r)}>
                                {t('تصحيح', 'Correct')}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
      </div>

      {correcting && (
        <CorrectionModal t={t} lang={lang} spec={spec} entityType={K.entityType} record={correcting}
          onClose={() => setCorrecting(null)} onDone={async () => { await refresh(); setCorrecting(null); }} />
      )}
    </>
  );
}

export function PeriodicForm({ t, lang, facilities, K, spec, record, onClose, onSaved }) {
  const [facilityId, setFacilityId] = useState(record.facilityId || '');
  const [period, setPeriod] = useState(record[K.periodField] || '');
  const [values, setValues] = useState(record.values || {});
  const [reviewer, setReviewer] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const frozen = requiresCorrection(record);

  const check = useMemo(() => validateV2Values(spec, values, {
    periodRequired: true, period, periodField: K.periodField,
    periodMessage: t('الفترة المرجعية مطلوبة.', 'A reporting period is required.'),
  }), [spec, values, period]);
  const errorsByField = useMemo(() => Object.fromEntries(check.errors.map(e => [e.field, e.message])), [check]);
  const done = v2Completeness(spec, values);

  const set = (col, v) => setValues(prev => ({ ...prev, [col]: v }));
  const persist = async status => {
    setBusy(true); setError(null);
    try {
      await K.save({ ...record, facilityId, [K.periodField]: period, values, status });
      await onSaved();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const review = async decision => {
    setBusy(true); setError(null);
    try {
      await reviewRecord({ entityType: K.entityType, entityId: record.id, decision, reviewer, note: reviewNote });
      await onSaved();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const canSave = Boolean(facilityId) && Boolean(period) && !frozen;
  return (
    <>
      <div className="card">
        <div className="mon-form-head">
          <div>
            <h3 style={{ margin: 0 }}>{t(K.ar, K.en)}</h3>
            <div className="muted">{record.id ? t('تحرير سجل قائم', 'Editing an existing record') : t('سجل جديد', 'New record')}
              {record.status && <> · <StatusTagV2 t={t} lang={lang} status={record.status} /></>}</div>
          </div>
          <div className="mon-progress">
            <div className="num">{done.percent}%</div>
            <div className="muted" style={{ fontSize: 11.5 }}>{done.answered}/{done.total} {t('حقل', 'fields')}</div>
          </div>
        </div>

        {frozen && (
          <div className="mon-demo-note" style={{ marginTop: 10 }}>
            🔒 {t('هذا السجل معتمد، لذا قيمه مجمّدة. أي تغيير يمر عبر «تصحيح» مع السبب والمسؤول والمعتمِد.',
              'This record is verified, so its values are frozen. Any change goes through “Correct”, with a reason, an officer and an approver.')}
          </div>
        )}

        <div className="grid2" style={{ marginTop: 12 }}>
          <div>
            <label>{t('المرفق', 'Facility')}<span className="asm-req"> *</span></label>
            <select value={facilityId} disabled={frozen || Boolean(record.id)} onChange={e => setFacilityId(e.target.value)}>
              <option value="">{t('— اختر —', '— select —')}</option>
              {facilities.map(f => <option key={f.id} value={f.id}>{f.nameAr || f.nameEn}</option>)}
            </select>
          </div>
          <div>
            <label>{t(K.periodAr, K.periodEn)}<span className="asm-req"> *</span></label>
            <select value={period} disabled={frozen || Boolean(record.id)} onChange={e => setPeriod(e.target.value)}>
              <option value="">{t('— اختر —', '— select —')}</option>
              {K.options().map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>
        </div>
      </div>

      {spec.sections.map(sec => (
        <div className="card" key={sec.id}>
          <div className="asm-group" style={{ marginTop: 0 }}>{lang === 'ar' ? sec.ar : sec.en}</div>
          <div className="grid2">
            {sec.fields.map(f => (
              <V2Field key={f.column} t={t} lang={lang} field={f} value={values[f.column]}
                error={frozen ? null : errorsByField[f.column]} onChange={set} disabled={frozen} />
            ))}
          </div>
        </div>
      ))}

      {check.warnings.length > 0 && (
        <div className="card mon-warn" style={{ color: '#92400e' }}>
          {check.warnings.map((w, i) => <div key={i}>⚠ {w.message}</div>)}
        </div>
      )}
      {error && <div className="mon-err">⚠ {error}</div>}

      {record.status === RECORD_STATUS.SUBMITTED && (
        <div className="card">
          <div className="asm-group" style={{ marginTop: 0 }}>{t('قرار مراجعة المديرية', 'District review decision')}</div>
          <RequireReview record={record} t={t} lang={lang}>
          <div className="grid2">
            <div><label>{t('اسم المراجع', 'Reviewer name')}<span className="asm-req"> *</span></label>
              <input value={reviewer} onChange={e => setReviewer(e.target.value)} /></div>
            <div><label>{t('ملاحظة المراجعة', 'Review note')}</label>
              <input value={reviewNote} onChange={e => setReviewNote(e.target.value)}
                placeholder={t('مطلوبة عند الإعادة للتصحيح', 'Required when returning for correction')} /></div>
          </div>
          <div className="mon-actions" style={{ marginTop: 10 }}>
            <button className="btn" disabled={busy || !reviewer.trim()} onClick={() => review('verify')}>
              ✔ {t('اعتماد', 'Verify')}</button>
            <button className="btn secondary" disabled={busy || !reviewer.trim() || !reviewNote.trim()} onClick={() => review('return')}>
              ↩ {t('إعادة للتصحيح', 'Return for correction')}</button>
          </div>
          </RequireReview>
        </div>
      )}

      <div className="card mon-actions">
        {!frozen && !actorCan(PERMISSION.MONITORING_ENTER) && (
          <span className="asm-blocked">🔒 {t('دورك للاطلاع فقط؛ لا يمكنك حفظ أو إرسال هذا السجل.',
            'Your role is read-only; you cannot save or submit this record.')}</span>
        )}
        {!frozen && actorCan(PERMISSION.MONITORING_ENTER) && (
          <>
            <button className="btn secondary" disabled={busy || !canSave} onClick={() => persist(RECORD_STATUS.DRAFT)}>
              {t('حفظ مسودة', 'Save draft')}</button>
            <button className="btn" disabled={busy || !canSave || !check.valid} onClick={() => persist(RECORD_STATUS.SUBMITTED)}>
              {t('إرسال للمراجعة', 'Submit for review')}</button>
          </>
        )}
        <button className="btn ghost" disabled={busy} onClick={onClose}>{t('رجوع', 'Back')}</button>
        {!frozen && actorCan(PERMISSION.MONITORING_ENTER) && !check.valid && <span className="muted">{t(`${check.errors.length} حقل يحتاج تصحيحاً قبل الإرسال`, `${check.errors.length} field(s) need fixing before submission`)}</span>}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// PDSA: the workbook's 28_Quality_Improvement sheet, laid out as the four
// stages of the cycle rather than one flat list of columns.
function PdsaScreen({ t, lang, facilities }) {
  const spec = useMemo(() => buildV2FormSpec(v2Schema, V2_SHEET.PDSA), []);
  const [rows, setRows] = useState(null);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);
  const refresh = async () => { try { setRows(await listPdsaCycles()); } catch (e) { setError(e.message); } };
  useEffect(() => { refresh(); }, []);

  if (!spec) return <div className="card mon-err">⚠ {t('لم يُحمَّل مخطط المصنف.', 'The workbook schema is not loaded.')}</div>;
  if (editing) return <PdsaForm t={t} lang={lang} facilities={facilities} spec={spec} record={editing}
    onClose={() => setEditing(null)} onSaved={async () => { await refresh(); setEditing(null); }} />;

  return (
    <>
      {error && <div className="mon-err">⚠ {error}</div>}
      <div className="card">
        <div className="mon-form-head">
          <div>
            <h3 style={{ margin: 0 }}>{t('دورات التحسين PDSA', 'PDSA improvement cycles')}</h3>
            <div className="muted">{t('خطّط · نفّذ · ادرس · اعمل — دورة اختبار صغيرة قبل تعميم أي تغيير.',
              'Plan · Do · Study · Act — a small test of change before anything is made standard.')}</div>
          </div>
          {actorCan(PERMISSION.MONITORING_ENTER) && (
            <button className="btn" onClick={() => setEditing({ facilityId: '', values: {}, status: 'planned' })}>
              + {t('دورة جديدة', 'New cycle')}</button>
          )}
        </div>
      </div>
      <div className="card">
        {rows === null ? <div className="muted">{t('… جارٍ التحميل', 'Loading…')}</div>
          : rows.length === 0 ? <EmptyState icon="🔁" title={t('لا دورات تحسين بعد.', 'No improvement cycles yet.')}
            body={t('ابدأ بمشكلة واحدة قابلة للقياس وفكرة تغيير واحدة.', 'Start with one measurable problem and one change idea.')} />
            : (
              <div style={{ overflowX: 'auto' }}>
                <table className="list">
                  <thead><tr>
                    <th>{t('المرفق', 'Facility')}</th><th>{t('المشكلة', 'Problem')}</th>
                    <th>{t('فكرة التغيير', 'Change idea')}</th><th>{t('القرار', 'Decision')}</th>
                    <th>{t('الحالة', 'Status')}</th><th />
                  </tr></thead>
                  <tbody>
                    {rows.map(r => {
                      const v = r.values || {};
                      const dec = PDSA_DECISIONS.find(d => d.value === v.Decision);
                      const st = PDSA_STATUSES.find(s => s.value === (v.Status || r.status));
                      return (
                        <tr key={r.id}>
                          <td>{facilityName(facilities, r.facilityId)}</td>
                          <td>{v.Problem_Statement || r.problemStatement || '—'}</td>
                          <td>{v.Change_Idea || r.changeIdea || '—'}</td>
                          <td>{dec ? <span className={`tag ${dec.value === 'Adopt' ? 'green' : dec.value === 'Adapt' ? 'blue' : 'grey'}`}>{lang === 'ar' ? dec.ar : dec.en}</span> : '—'}</td>
                          <td className="muted">{st ? (lang === 'ar' ? st.ar : st.en) : (v.Status || r.status || '—')}</td>
                          <td><button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12.5 }}
                            onClick={() => setEditing(r)}>{t('تحرير', 'Edit')}</button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
      </div>
    </>
  );
}

const STAGE_HINT = {
  plan: { ar: 'ما المشكلة؟ ما التغيير الذي ستجربه؟ ماذا تتوقع؟ كيف ستقيسه؟', en: 'What is the problem, what change will you test, what do you predict, and how will you measure it?' },
  do: { ar: 'نفّذ التغيير على نطاق صغير وسجّل ما حدث فعلاً.', en: 'Run the change on a small scale and record what actually happened.' },
  study: { ar: 'قارن النتيجة بالتوقع. الفارق نفسه هو ما تتعلمه.', en: 'Compare the result with your prediction — the gap is the learning.' },
  act: { ar: 'اعتمد أو عدّل أو أوقف، بناءً على ما أظهرته البيانات.', en: 'Adopt, adapt or abandon, based on what the data showed.' },
};

export function PdsaForm({ t, lang, facilities, spec, record, onClose, onSaved }) {
  const [facilityId, setFacilityId] = useState(record.facilityId || '');
  const [values, setValues] = useState(record.values || {});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const check = useMemo(() => validateV2Values(spec, values), [spec, values]);
  const errorsByField = useMemo(() => Object.fromEntries(check.errors.map(e => [e.field, e.message])), [check]);
  const set = (col, v) => setValues(prev => ({ ...prev, [col]: v }));

  const save = async () => {
    setBusy(true); setError(null);
    try {
      await savePdsaCycle({
        ...record, facilityId, values,
        problemStatement: values.Problem_Statement || '', changeIdea: values.Change_Idea || '',
        linkedIndicatorId: values.Linked_Indicator_ID || null, status: values.Status || record.status || 'planned',
      });
      await onSaved();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const indicators = v2Schema.dictionary || [];
  const linked = indicators.find(d => d.Indicator_ID === values.Linked_Indicator_ID);
  return (
    <>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{record.id ? t('تحرير دورة PDSA', 'Edit PDSA cycle') : t('دورة PDSA جديدة', 'New PDSA cycle')}</h3>
        <div>
          <label>{t('المرفق', 'Facility')}<span className="asm-req"> *</span></label>
          <select value={facilityId} onChange={e => setFacilityId(e.target.value)}>
            <option value="">{t('— اختر —', '— select —')}</option>
            {facilities.map(f => <option key={f.id} value={f.id}>{f.nameAr || f.nameEn}</option>)}
          </select>
        </div>
      </div>

      {spec.sections.map(sec => (
        <div className="card" key={sec.id}>
          <div className="asm-group" style={{ marginTop: 0 }}>
            {lang === 'ar' ? sec.ar : sec.en}
            <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}> · {lang === 'ar' ? STAGE_HINT[sec.id]?.ar : STAGE_HINT[sec.id]?.en}</span>
          </div>
          <div className="grid2">
            {sec.fields.map(f => (f.column === 'Linked_Indicator_ID' && indicators.length ? (
              <div key={f.column}>
                <label>{lang === 'ar' ? f.labels.ar : f.labels.en}</label>
                <select value={values.Linked_Indicator_ID ?? ''} onChange={e => set('Linked_Indicator_ID', e.target.value)}>
                  <option value="">{t('— بلا ربط —', '— not linked —')}</option>
                  {indicators.map((d, i) => (
                    <option key={d.Indicator_ID || i} value={d.Indicator_ID || String(i)}>
                      {d.Indicator_ID} · {d.Indicator_Name}{d.Unit ? ` (${d.Unit})` : ''}
                    </option>
                  ))}
                </select>
                <div className="asm-hint" style={{ marginTop: 3 }}>
                  {linked
                    ? `${linked.Definition || ''}${linked.Target ? ` · ${t('المستهدف', 'target')} ${linked.Target}` : ''}`
                    : t('من قاموس مؤشرات المصنف — يربط الدورة بمقياس محدد', 'From the workbook indicator dictionary — ties the cycle to a defined measure')}
                </div>
              </div>
            ) : (
              <V2Field key={f.column} t={t} lang={lang} field={f} value={values[f.column]}
                error={errorsByField[f.column]} onChange={set} />
            )))}
          </div>
        </div>
      ))}

      {check.warnings.length > 0 && (
        <div className="card mon-warn" style={{ color: '#92400e' }}>
          {check.warnings.map((w, i) => <div key={i}>⚠ {w.message}</div>)}
        </div>
      )}
      {error && <div className="mon-err">⚠ {error}</div>}

      <div className="card mon-actions">
        {actorCan(PERMISSION.MONITORING_ENTER)
          ? <button className="btn" disabled={busy || !facilityId || !values.Problem_Statement || !values.Change_Idea || !check.valid} onClick={save}>
              {t('حفظ الدورة', 'Save cycle')}</button>
          : <span className="asm-blocked">🔒 {t('دورك للاطلاع فقط.', 'Your role is read-only.')}</span>}
        <button className="btn ghost" disabled={busy} onClick={onClose}>{t('رجوع', 'Back')}</button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
export function CorrectionModal({ t, lang, spec, entityType, record, onClose, onDone }) {
  const fields = allFields(spec);
  const [field, setField] = useState('');
  const [nextValue, setNextValue] = useState('');
  const [reason, setReason] = useState('');
  const [correctedBy, setCorrectedBy] = useState('');
  const [approvedBy, setApprovedBy] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const chosen = fields.find(f => f.column === field);
  const previous = record.values?.[field];
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      await applyCorrection({ entityType, entityId: record.id, nextValues: { [field]: nextValue }, reason, correctedBy, approvedBy });
      await onDone();
    } catch (e) { setError(e.message); setBusy(false); }
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal dir-detail-modal" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()}>
        <h3 style={{ color: 'inherit' }}>{t('تصحيح قيمة معتمدة', 'Correct a verified value')}</h3>
        <p className="muted">{t('لا تُحذف القيمة السابقة. يُحفظ الأثر كاملاً: الحقل، القيمة القديمة والجديدة، السبب، من صحّح ومن اعتمد.',
          'The previous value is never deleted. The full trail is kept: field, old and new value, reason, who corrected it and who approved it.')}</p>

        <div>
          <label>{t('الحقل', 'Field')}<span className="asm-req"> *</span></label>
          <select value={field} onChange={e => { setField(e.target.value); setNextValue(''); }}>
            <option value="">{t('— اختر —', '— select —')}</option>
            {fields.map(f => <option key={f.column} value={f.column}>{lang === 'ar' ? f.labels.ar : f.labels.en}</option>)}
          </select>
        </div>
        {field && (
          <div className="grid2" style={{ marginTop: 10 }}>
            <div><label>{t('القيمة الحالية', 'Current value')}</label>
              <input value={previous ?? ''} disabled /></div>
            <div><label>{t('القيمة المصححة', 'Corrected value')}<span className="asm-req"> *</span></label>
              <input type={chosen?.kind === 'integer' || chosen?.kind === 'percent' ? 'number' : 'text'}
                value={nextValue} onChange={e => setNextValue(e.target.value)} /></div>
          </div>
        )}
        <div style={{ marginTop: 10 }}>
          <label>{t('سبب التصحيح', 'Reason for the correction')}<span className="asm-req"> *</span></label>
          <textarea rows={2} value={reason} onChange={e => setReason(e.target.value)}
            placeholder={t('مثال: خطأ نسخ من سجل المراجعة الورقي', 'e.g. transcription error from the paper audit sheet')} />
        </div>
        <div className="grid2" style={{ marginTop: 10 }}>
          <div><label>{t('الموظف المصحح', 'Correcting officer')}<span className="asm-req"> *</span></label>
            <input value={correctedBy} onChange={e => setCorrectedBy(e.target.value)} /></div>
          <div><label>{t('المعتمِد', 'Approved by')}<span className="asm-req"> *</span></label>
            <input value={approvedBy} onChange={e => setApprovedBy(e.target.value)} /></div>
        </div>
        {error && <div className="mon-err" style={{ marginTop: 10 }}>⚠ {error}</div>}
        <div className="mon-actions" style={{ marginTop: 14 }}>
          <button className="btn" disabled={busy || !field || nextValue === '' || !reason.trim() || !correctedBy.trim() || !approvedBy.trim()}
            onClick={submit}>{t('تسجيل التصحيح', 'Record correction')}</button>
          <button className="btn ghost" disabled={busy} onClick={onClose}>{t('إلغاء', 'Cancel')}</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function CorrectionLog({ t, facilities }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => { listCorrections().then(setRows).catch(e => setError(e.message)); }, []);

  const shown = useMemo(() => {
    if (!rows) return [];
    const needle = q.trim().toLowerCase();
    const sorted = rows.slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
    if (!needle) return sorted;
    return sorted.filter(r => [r.field, r.reason, r.correctedBy, r.approvedBy, facilityName(facilities, r.facilityId)]
      .some(v => String(v ?? '').toLowerCase().includes(needle)));
  }, [rows, q, facilities]);

  const label = col => V2_LABELS[col] ? V2_LABELS[col].en : String(col || '').replace(/_/g, ' ');
  return (
    <>
      {error && <div className="mon-err">⚠ {error}</div>}
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{t('سجل التصحيحات', 'Correction log')}</h3>
        <div className="muted">{t('أثر غير قابل للتعديل لكل قيمة تغيّرت بعد الاعتماد.',
          'An immutable trail of every value changed after verification.')}</div>
        {rows?.length > 0 && (
          <input style={{ marginTop: 10 }} value={q} onChange={e => setQ(e.target.value)}
            placeholder={t('ابحث بالحقل أو السبب أو الموظف…', 'Search by field, reason or officer…')} />
        )}
      </div>
      <div className="card">
        {rows === null ? <div className="muted">{t('… جارٍ التحميل', 'Loading…')}</div>
          : rows.length === 0 ? <EmptyState icon="🧾" title={t('لا تصحيحات مسجلة.', 'No corrections recorded.')}
            body={t('يظهر هنا كل تغيير على سجل معتمد، مع السبب والمسؤول والمعتمِد.',
              'Every change to a verified record appears here with its reason, officer and approver.')} />
            : shown.length === 0 ? <div className="muted">{t('لا نتائج مطابقة.', 'No matching entries.')}</div>
              : (
                <div style={{ overflowX: 'auto' }}>
                  <table className="list">
                    <thead><tr>
                      <th>{t('التاريخ', 'Date')}</th><th>{t('المرفق', 'Facility')}</th><th>{t('الحقل', 'Field')}</th>
                      <th>{t('من', 'From')}</th><th>{t('إلى', 'To')}</th><th>{t('السبب', 'Reason')}</th>
                      <th>{t('صحّحه', 'Corrected by')}</th><th>{t('اعتمده', 'Approved by')}</th>
                    </tr></thead>
                    <tbody>
                      {shown.map(r => (
                        <tr key={r.id}>
                          <td className="num"><bdi>{String(r.at).slice(0, 10)}</bdi></td>
                          <td>{facilityName(facilities, r.facilityId)}</td>
                          <td>{label(r.field)}</td>
                          <td className="num"><bdi>{r.previousValue ?? '—'}</bdi></td>
                          <td className="num"><bdi>{r.nextValue ?? '—'}</bdi></td>
                          <td>{r.reason}</td>
                          <td className="muted">{r.correctedBy}</td>
                          <td className="muted">{r.approvedBy}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
      </div>
    </>
  );
}
