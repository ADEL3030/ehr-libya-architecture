import React, { useMemo, useState } from 'react';
import { validateMonthlyReport } from './monitoring-data.js';
import { toNum, ratio, NA } from './monitoring-engine.js';
import { StatusTag, Score } from './MonitoringShared.jsx';
import { VERIFICATION, VERIFICATION_STATES, verificationLabel, readVerification } from './verification.js';
import { monitoringSchema, saveMonthlyReport, setReportStatus, monitoringManifest } from './monitoring-store.js';

// Bilingual monthly facility report. Section order, labels and sequence follow
// the PAPER form (PHC_Monthly_Paper_Form_EN_AR.docx), which differs from the
// workbook's column order — the printout must match what facilities fill in.
// No patient-level data or identifiers are captured anywhere on this form.

const PAPER = monitoringSchema.paperForm;

function monthOptions(config, current) {
  const list = config?.lists?.L_Month ? [...config.lists.L_Month] : [];
  if (current && !list.includes(current)) list.unshift(current);
  const now = new Date();
  for (let i = 0; i < 18; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!list.includes(m)) list.push(m);
  }
  return [...new Set(list)].sort().reverse();
}

export default function MonthlyReportForm({
  t, lang, facility, config, existing, allReports, onDone, onCancel,
}) {
  const [reportingMonth, setReportingMonth] = useState(
    existing?.reportingMonth || config?.currentReportingMonth || new Date().toISOString().slice(0, 7));
  const [values, setValues] = useState(existing?.values || {});
  const [attestation, setAttestation] = useState(() => {
    const v = readVerification(existing);
    return { ...(existing?.attestation || {}), verificationState: v.state ?? '', verifiedBy: v.by ?? '' };
  });
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [err, setErr] = useState(null);

  const draft = {
    id: existing?.id, facilityId: facility.id, reportingMonth, values,
    status: existing?.status || 'draft',
  };
  const check = useMemo(() => validateMonthlyReport({
    report: { ...draft, status: 'submitted' },
    existing: allReports, paperForm: PAPER,
    monthList: config?.lists?.L_Month,
  }), [reportingMonth, values, allReports, config]);

  const verifierMissing = attestation.verificationState === VERIFICATION.VERIFIED
    && !String(attestation.verifiedBy || '').trim();
  const errFor = col => (showErrors ? check.errors.find(e => e.field === col) : null);
  const warnFor = col => (showErrors ? check.warnings.find(e => e.field === col) : null);
  const set = (col, raw) => setValues(v => ({ ...v, [col]: raw === '' ? undefined : raw }));

  const filled = PAPER.sections.reduce((a, s) =>
    a + s.fields.filter(f => toNum(values[f.column]) !== null).length, 0);
  const totalFields = PAPER.sections.reduce((a, s) => a + s.fields.length, 0);

  async function persist(status) {
    setErr(null);
    if (verifierMissing) {
      setShowErrors(true);
      setErr(t('أدخل اسم المُتحقِّق أو غيّر حالة التحقق.', 'Enter the reviewer name, or change the verification status.'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (status !== 'draft' && !check.valid) {
      setShowErrors(true);
      setErr(t(`لا يمكن الإرسال: ${check.errors.length} خطأ يحتاج تصحيحاً.`, `Cannot submit: ${check.errors.length} error(s) need correcting.`));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setBusy(true);
    try {
      const rec = await saveMonthlyReport({
        id: existing?.id, facility, reportingMonth, values, attestation, status,
      });
      if (status === 'submitted') await setReportStatus(rec.id, 'submitted');
      onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }

  // Derived ratios shown live, honouring the zero-denominator rule.
  const live = [
    { label: { ar: 'إتمام الإحالة', en: 'Referral completion' }, v: ratio(values.Referrals_Completed, values.Referrals_Made) },
    { label: { ar: 'حل الشكاوى', en: 'Complaint resolution' }, v: ratio(values.Complaints_Resolved, values.Patient_Complaints) },
    { label: { ar: 'انضباط الضغط', en: 'HTN control' }, v: ratio(values.Hypertension_Patients_Controlled, values.Hypertension_Patients_Seen) },
    { label: { ar: 'انضباط السكري', en: 'DM control' }, v: ratio(values.Diabetes_Patients_Controlled, values.Diabetes_Patients_Seen) },
    { label: { ar: 'الغياب', en: 'Absenteeism' }, v: ratio(values.Staff_Days_Absent, values.Total_Staff_Days_Expected) },
  ];

  if (printing) {
    return (
      <PrintableReport t={t} lang={lang} facility={facility} reportingMonth={reportingMonth}
        values={values} attestation={attestation} onBack={() => setPrinting(false)} />
    );
  }

  return (
    <>
      <div className="card">
        <div className="mon-form-head">
          <div>
            <h2 style={{ margin: 0 }}>🗓️ {t(PAPER.titles.ar, PAPER.titles.en)}</h2>
            <div className="muted">
              {facility.nameAr || facility.nameEn} · <bdi>{facility.sourceFacilityCode || '—'}</bdi>
              {existing && <> · <StatusTag t={t} status={existing.status} /></>}
            </div>
          </div>
          <div className="mon-progress">
            <div className="num">{filled}/{totalFields}</div>
            <div className="muted">{t('حقل مُعبَّأ', 'fields filled')}</div>
          </div>
        </div>
        <div className="muted" style={{ marginTop: 6 }}>{t(PAPER.subtitles.ar, PAPER.subtitles.en)}</div>
        {err && <div className="mon-err" style={{ marginTop: 8 }}>⚠ {err}</div>}
      </div>

      <div className="card">
        <h3>{t('بيانات التقرير', 'Report details')}</h3>
        <div className="grid4">
          <div>
            <label>{t('اسم المرفق', 'Facility name')}</label>
            <input value={facility.nameAr || facility.nameEn || ''} disabled />
          </div>
          <div>
            <label>{t('رمز المرفق', 'Facility ID')}</label>
            <input value={facility.sourceFacilityCode || ''} disabled />
          </div>
          <div>
            <label>{t('شهر الإبلاغ', 'Reporting month')} *</label>
            <select value={reportingMonth} onChange={e => setReportingMonth(e.target.value)}>
              {monthOptions(config, reportingMonth).map(m => <option key={m} value={m}>{m}</option>)}
            </select>
            {errFor('reportingMonth') && <div className="mon-err">⚠ {errFor('reportingMonth').message}</div>}
            {warnFor('reportingMonth') && <div className="mon-warn">⚠ {warnFor('reportingMonth').message}</div>}
          </div>
          <div>
            <label>{t('البلدية', 'District')}</label>
            <input value={facility.municipalityAr || facility.municipalityEn || ''} disabled />
          </div>
        </div>
        <div className="grid4" style={{ marginTop: 8 }}>
          <div style={{ gridColumn: 'span 2' }}>
            <label>{t('أعدّه (الاسم والصفة)', 'Completed by (name & role)')}</label>
            <input value={attestation.completed_by || ''} onChange={e => setAttestation({ ...attestation, completed_by: e.target.value })} />
          </div>
          <div>
            <label>{t('التاريخ', 'Date')}</label>
            <input type="date" value={attestation.completed_date || ''} onChange={e => setAttestation({ ...attestation, completed_date: e.target.value })} />
          </div>
          <div>
            <label>{t('حالة التحقق', 'Verification status')}</label>
            <select value={attestation.verificationState || ''}
              onChange={e => setAttestation({ ...attestation, verificationState: e.target.value })}>
              <option value="">{t('— اختر —', '— select —')}</option>
              {VERIFICATION_STATES.map(v => (
                <option key={v} value={v}>{verificationLabel(v, t)}</option>
              ))}
            </select>
            {warnFor('Data_Verified') && <div className="mon-warn">⚠ {warnFor('Data_Verified').message}</div>}
          </div>
        </div>
        {attestation.verificationState === VERIFICATION.VERIFIED && (
          <div className="grid2" style={{ marginTop: 8 }}>
            <div>
              <label>{t('اسم المُتحقِّق', 'Verified by (reviewer name)')} *</label>
              <input value={attestation.verifiedBy || ''}
                className={verifierMissing ? 'mon-input-err' : ''}
                onChange={e => setAttestation({ ...attestation, verifiedBy: e.target.value })} />
              {verifierMissing && (
                <div className="mon-err">⚠ {t('التحقق يتطلب اسم المُتحقِّق — بدونه لا يدخل التقرير طبقة البيانات النظيفة.',
                  'Verification requires a named reviewer — without one the report cannot enter the clean-data layer.')}</div>
              )}
            </div>
          </div>
        )}
        <div className="muted" style={{ marginTop: 8, fontSize: 11.5 }}>
          {t('الحقول المذكورة في النموذج الورقي فقط تُطبع؛ حالة التحقق حقل رقمي إضافي لا يوجد على الورق.',
            'Only the paper-form fields print; verification status is a digital-only field with no paper counterpart.')}
          {' '}{t('تُخزَّن الحالة كقيمة واحدة معيارية، وتُترجَم إلى مفردات المصنف عند التصدير فقط.',
            'The state is stored as one canonical value and translated to the workbook vocabulary only on export.')}
        </div>
      </div>

      {PAPER.sections.map(section => (
        <div className="card" key={section.id}>
          <h3>{section.id}. {t(section.ar, section.en)}</h3>
          <div className="tw">
            <table className="list mon-report-table">
              <thead><tr>
                <th style={{ width: '52%' }}>{t('المؤشر', 'Indicator')}</th>
                <th style={{ width: '20%' }}>{t('القيمة', 'Value')}</th>
                <th>{t('ملاحظات', 'Notes')}</th>
              </tr></thead>
              <tbody>
                {section.fields.map(f => {
                  const e = errFor(f.column);
                  return (
                    <tr key={f.column} className={f.sub ? 'mon-subrow' : ''}>
                      <td>
                        <span className={f.sub ? 'mon-sub-label' : ''}>{t(f.ar, f.en)}</span>
                        {f.optional && <span className="muted"> ({t('اختياري', 'optional')})</span>}
                        <div className="mono mon-col-name">{f.column}</div>
                      </td>
                      <td>
                        <input inputMode="numeric" className={e ? 'mon-input-err' : ''}
                          value={values[f.column] ?? ''} placeholder="—"
                          onChange={ev => set(f.column, ev.target.value.replace(/[^\d]/g, ''))} />
                        {e && <div className="mon-err">⚠ {e.message}</div>}
                      </td>
                      <td>
                        <input value={values[`${f.column}__note`] ?? ''}
                          onChange={ev => set(`${f.column}__note`, ev.target.value)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      <div className="card">
        <h3>{t('مؤشرات محسوبة (فورية)', 'Derived indicators (live)')}</h3>
        <div className="grid4">
          {live.map((l, i) => (
            <div className="tile" key={i}>
              <div className="num"><Score value={l.v} suffix="%" t={t} /></div>
              <div className="lbl">{t(l.label.ar, l.label.en)}</div>
            </div>
          ))}
        </div>
        <div className="muted" style={{ marginTop: 8 }}>
          {t('المقام صفر يعرض N/A — لا صفر ولا نسبة مُختلقة.', 'A zero denominator shows N/A — never zero, never an invented percentage.')}
        </div>
      </div>

      <div className="card mon-actions">
        <button className="btn secondary" disabled={busy} onClick={() => persist('draft')}>💾 {t('حفظ مسودة', 'Save draft')}</button>
        <button className="btn" disabled={busy} onClick={() => persist('submitted')}>✓ {t('إرسال التقرير', 'Submit report')}</button>
        <button className="btn ghost" onClick={() => setPrinting(true)}>🖨️ {t('معاينة للطباعة', 'Print preview')}</button>
        <button className="btn ghost" disabled={busy} onClick={onCancel}>{t('إلغاء', 'Cancel')}</button>
        {showErrors && check.errors.length > 0 && (
          <span className="muted" style={{ color: 'var(--red-600)' }}>
            {check.errors.length} {t('خطأ', 'error(s)')}
          </span>
        )}
        {check.warnings.length > 0 && (
          <span className="muted">{check.warnings.length} {t('تنبيه', 'warning(s)')}</span>
        )}
      </div>
    </>
  );
}

/** Print-friendly bilingual equivalent of the paper form. */
function PrintableReport({ t, lang, facility, reportingMonth, values, attestation, onBack }) {
  return (
    <>
      <div className="card mon-actions no-print">
        <button className="btn ghost" onClick={onBack}>← {t('رجوع', 'Back')}</button>
        <button className="btn" onClick={() => window.print()}>🖨️ {t('طباعة', 'Print')}</button>
        <span className="muted">{t('التخطيط يطابق النموذج الورقي: نفس الأقسام ونفس الترتيب.',
          'Layout matches the paper form: same sections, same order.')}</span>
      </div>
      <div className="mon-print">
        <div className="mon-print-head">
          <div className="mon-print-title">
            <div>{PAPER.titles.en}</div>
            <div dir="rtl">{PAPER.titles.ar}</div>
          </div>
          <table className="mon-print-meta">
            <tbody>
              <tr>
                <th>Facility name<br /><span dir="rtl">اسم المرفق</span></th>
                <td>{facility.nameAr || facility.nameEn || ''}</td>
                <th>Facility ID<br /><span dir="rtl">رمز المرفق</span></th>
                <td><bdi>{facility.sourceFacilityCode || ''}</bdi></td>
              </tr>
              <tr>
                <th>Reporting month<br /><span dir="rtl">شهر الإبلاغ</span></th>
                <td><bdi>{reportingMonth}</bdi></td>
                <th>District<br /><span dir="rtl">البلدية</span></th>
                <td>{facility.municipalityAr || facility.municipalityEn || ''}</td>
              </tr>
              <tr>
                <th>Completed by (name &amp; role)<br /><span dir="rtl">أعدّه (الاسم والصفة)</span></th>
                <td>{attestation.completed_by || ''}</td>
                <th>Date<br /><span dir="rtl">التاريخ</span></th>
                <td><bdi>{attestation.completed_date || ''}</bdi></td>
              </tr>
            </tbody>
          </table>
        </div>

        {PAPER.sections.map(s => (
          <div key={s.id} className="mon-print-section">
            <div className="mon-print-h">{s.id}. {s.en} &nbsp;·&nbsp; <span dir="rtl">{s.ar}</span></div>
            <table className="mon-print-table">
              <thead><tr>
                <th>Indicator · <span dir="rtl">المؤشر</span></th>
                <th>Value · <span dir="rtl">القيمة</span></th>
                <th>Notes · <span dir="rtl">ملاحظات</span></th>
              </tr></thead>
              <tbody>
                {s.fields.map(f => (
                  <tr key={f.column}>
                    <td>{f.en} &nbsp;·&nbsp; <span dir="rtl">{f.ar}</span></td>
                    <td className="num">{values[f.column] ?? ''}</td>
                    <td>{values[`${f.column}__note`] ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

        <div className="mon-print-declaration">
          {PAPER.declaration.en} &nbsp;·&nbsp; <span dir="rtl">{PAPER.declaration.ar}</span>
        </div>
        <table className="mon-print-sign">
          <tbody><tr>
            <th>Facility head — signature<br /><span dir="rtl">رئيس المرفق — التوقيع</span></th><td />
            <th>District officer — received on<br /><span dir="rtl">موظف البلدية — تاريخ الاستلام</span></th><td />
          </tr></tbody>
        </table>
        <div className="mon-print-foot">
          {PAPER.footerNote.en} &nbsp;·&nbsp; <span dir="rtl">{PAPER.footerNote.ar}</span>
          {' — '}<span className="mono">{monitoringManifest.workbookVersion}</span>
        </div>
      </div>
    </>
  );
}
