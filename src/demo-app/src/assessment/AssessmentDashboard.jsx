import React, { useEffect, useMemo, useState } from 'react';
import { db } from '../db.js';
import { RagBadge } from './GatePanel.jsx';
import { SCORING_CONFIG, coverageSummary } from './scoring-config.js';
import { GATE_DEFINITIONS } from './xlsform.js';
import {
  assessmentManifest, listAssessments, listExitInterviews,
  assessmentsToCsvRows, exitInterviewsToCsvRows, toCsv, downloadCsv,
} from './assessment-store.js';

const AGREE_SCORE = { yes_always: 1, mostly: 0.75, partly: 0.35, no: 0 };

export default function AssessmentDashboard({ t, lang, facilities }) {
  const [assessments, setAssessments] = useState([]);
  const [interviews, setInterviews] = useState([]);
  const [zones, setZones] = useState([]);
  const [munis, setMunis] = useState([]);
  const [f, setF] = useState({ healthZoneId: '', region: '', municipalityId: '', urbanRural: '', level: '', status: '', rag: '', from: '', to: '', layer: '' });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    (async () => {
      setAssessments(await listAssessments());
      setInterviews(await listExitInterviews());
      setZones(await db.healthZones.toArray());
      setMunis(await db.municipalities.orderBy('id').toArray());
      setLoaded(true);
    })();
  }, []);

  const facById = useMemo(() => new Map(facilities.map(x => [x.id, x])), [facilities]);

  const rows = useMemo(() => assessments.filter(a => {
    const snap = a.facilitySnapshot || {};
    if (f.healthZoneId && snap.healthZoneId !== f.healthZoneId) return false;
    if (f.region && snap.region !== f.region) return false;
    if (f.municipalityId && snap.municipalityId !== f.municipalityId) return false;
    if (f.urbanRural && a.responses?.urban_rural !== f.urbanRural) return false;
    if (f.level && a.responses?.level !== f.level) return false;
    if (f.status && a.status !== f.status) return false;
    if (f.rag && a.rag !== f.rag) return false;
    if (f.layer === 'census' && a.inDepthFlag) return false;
    if (f.layer === 'indepth' && !a.inDepthFlag) return false;
    if (f.from && (a.assessmentDate || '') < f.from) return false;
    if (f.to && (a.assessmentDate || '') > f.to) return false;
    return true;
  }), [assessments, f]);

  const completed = rows.filter(a => a.status === 'completed');
  const cov = coverageSummary();
  const set = k => e => setF({ ...f, [k]: e.target.value });

  if (!loaded) return <div className="card muted">{t('… جارٍ التحميل', 'Loading…')}</div>;

  // --- No-data state --------------------------------------------------------
  if (!assessments.length) {
    return (
      <>
        <div className="card">
          <h2>📊 {t('لوحة التقييم', 'Assessment dashboard')}</h2>
          <div className="asm-empty">
            <div className="asm-empty-ic">📭</div>
            <b>{t('لا توجد سجلات تقييم مقدَّمة.', 'No submitted assessment records.')}</b>
            <div className="muted">{t(
              'لا تعرض هذه اللوحة أي رقم قبل وجود تقييمات فعلية. لا تُولَّد بيانات تجريبية للتقييم، ولا يُستخدم المرضى الاصطناعيون كبيانات تقييم.',
              'This dashboard shows no figure until real assessments exist. No demo assessment data is generated, and the synthetic patients are never used as assessment data.',
            )}</div>
          </div>
        </div>
        <BlockedAnalyses t={t} />
        <ProvenancePanel t={t} cov={cov} assessments={[]} />
      </>
    );
  }

  // --- Aggregates (unweighted, explicit denominators) -----------------------
  const gateCounts = GATE_DEFINITIONS.map(def => {
    const c = { id: def.id, labels: def.labels, fail: 0, pass: 0, unknown: 0 };
    for (const a of completed) {
      const g = a.derivedMetrics?.gates?.gates?.find(x => x.id === def.id);
      if (g) c[g.status]++;
    }
    return c;
  });
  const anyFail = completed.filter(a => a.derivedMetrics?.gates?.anyFailed).length;
  const ragCounts = ['good', 'acceptable', 'weak', 'critical']
    .map(r => ({ r, n: completed.filter(a => a.rag === r).length }));

  const consented = interviews.filter(i => i.consentGiven);
  const EXPERIENCE_MIN = 10; // below this, facility-level experience is not shown
  const expByFacility = new Map();
  for (const i of consented) {
    const arr = expByFacility.get(i.facilityId) || [];
    arr.push(i); expByFacility.set(i.facilityId, arr);
  }

  return (
    <>
      <div className="card">
        <h2>📊 {t('لوحة التقييم', 'Assessment dashboard')}</h2>
        <div className="grid4" style={{ marginBottom: 10 }}>
          <div className="tile"><div className="num">{completed.length}</div>
            <div className="lbl">{t('تقييمات مكتملة', 'Completed assessments')}<br /><span className="muted">{t('من', 'of')} {rows.length} {t('سجل', 'records')}</span></div></div>
          <div className="tile"><div className="num">{new Set(completed.map(a => a.facilityId)).size}</div>
            <div className="lbl">{t('مرافق مقيَّمة', 'Facilities assessed')}<br /><span className="muted">{t('من', 'of')} {facilities.length} {t('في الدليل', 'in directory')}</span></div></div>
          <div className="tile"><div className="num" style={{ color: anyFail ? 'var(--red-600)' : undefined }}>{anyFail}</div>
            <div className="lbl">{t('مرافق بإخفاق بوابة واحدة على الأقل', 'Facilities failing ≥1 gate')}</div></div>
          <div className="tile"><div className="num">{consented.length}</div>
            <div className="lbl">{t('مقابلات خروج بموافقة', 'Consented exit interviews')}<br /><span className="muted">{interviews.length - consented.length} {t('رفض مسجَّل', 'refusals logged')}</span></div></div>
        </div>
        <div className="muted">
          {t('كل الأعداد غير مرجّحة ومحسوبة من السجلات المقدَّمة محلياً فقط، بمقام ظاهر. ليست تقديرات وطنية.',
            'All counts are unweighted, computed only from locally submitted records, with visible denominators. They are not national estimates.')}
        </div>
      </div>

      <div className="card">
        <h3>{t('المرشحات', 'Filters')}</h3>
        <div className="grid4">
          <div><label>{t('المنطقة الصحية', 'Health zone')}</label>
            <select value={f.healthZoneId} onChange={set('healthZoneId')}>
              <option value="">{t('الكل', 'All')}</option>
              {zones.map(z => <option key={z.id} value={z.id}>{t(z.nameAr, z.nameEn)}</option>)}
            </select></div>
          <div><label>{t('الإقليم', 'Region')}</label>
            <select value={f.region} onChange={set('region')}>
              <option value="">{t('الكل', 'All')}</option>
              {[...new Set(assessments.map(a => a.facilitySnapshot?.region).filter(Boolean))].map(r => <option key={r} value={r}>{r}</option>)}
            </select></div>
          <div><label>{t('البلدية', 'Municipality')}</label>
            <select value={f.municipalityId} onChange={set('municipalityId')}>
              <option value="">{t('الكل', 'All')}</option>
              {munis.map(m => <option key={m.id} value={m.id}>{t(m.nameAr, m.nameEn)}</option>)}
            </select></div>
          <div><label>{t('حضري/ريفي', 'Urban / rural')}</label>
            <select value={f.urbanRural} onChange={set('urbanRural')}>
              <option value="">{t('الكل', 'All')}</option>
              <option value="urban">{t('حضري', 'Urban')}</option>
              <option value="rural">{t('ريفي', 'Rural')}</option>
            </select></div>
        </div>
        <div className="grid4" style={{ marginTop: 8 }}>
          <div><label>{t('مستوى المرفق', 'Facility level')}</label>
            <select value={f.level} onChange={set('level')}>
              <option value="">{t('الكل', 'All')}</option>
              {['hp', 'hc', 'chc', 'poly', 'hosp'].map(l => <option key={l} value={l}>{l}</option>)}
            </select></div>
          <div><label>{t('الحالة', 'Status')}</label>
            <select value={f.status} onChange={set('status')}>
              <option value="">{t('الكل', 'All')}</option>
              <option value="draft">{t('مسودة', 'Draft')}</option>
              <option value="completed">{t('مكتمل', 'Completed')}</option>
              <option value="superseded">{t('مُستبدل', 'Superseded')}</option>
            </select></div>
          <div><label>{t('التصنيف', 'RAG')}</label>
            <select value={f.rag} onChange={set('rag')}>
              <option value="">{t('الكل', 'All')}</option>
              {['good', 'acceptable', 'weak', 'critical'].map(r => <option key={r} value={r}>{r}</option>)}
            </select></div>
          <div><label>{t('الطبقة', 'Layer')}</label>
            <select value={f.layer} onChange={set('layer')}>
              <option value="">{t('الكل', 'All')}</option>
              <option value="census">{t('حصر شامل', 'Census layer')}</option>
              <option value="indepth">{t('عيّنة معمّقة', 'In-depth sample')}</option>
            </select></div>
        </div>
        <div className="grid2" style={{ marginTop: 8 }}>
          <div><label>{t('من تاريخ', 'From date')}</label><input type="date" value={f.from} onChange={set('from')} /></div>
          <div><label>{t('إلى تاريخ', 'To date')}</label><input type="date" value={f.to} onChange={set('to')} /></div>
        </div>
      </div>

      <div className="card">
        <h3>{t('طبقات المعاينة — تُحسب منفصلة', 'Sampling layers — reported separately')}</h3>
        <div className="grid2">
          <div className="tile"><div className="num">{completed.filter(a => !a.inDepthFlag).length}</div>
            <div className="lbl">{t('سجلات طبقة الحصر الشامل', 'Census-layer records')}</div></div>
          <div className="tile"><div className="num">{completed.filter(a => a.inDepthFlag).length}</div>
            <div className="lbl">{t('سجلات العيّنة المعمّقة', 'In-depth sample records')}</div></div>
        </div>
        <div className="muted" style={{ marginTop: 8 }}>
          {t('لا تُدمج الطبقتان في رقم واحد: العيّنة المعمّقة تحتاج أوزاناً قبل أي تجميع.',
            'The two layers are never combined into one figure: the in-depth sample requires weights before any pooling.')}
        </div>
      </div>

      <div className="card">
        <h3>{t('بوابات السلامة عبر السجلات المكتملة', 'Safety gates across completed records')}</h3>
        <div className="muted" style={{ marginBottom: 8 }}>
          {t('المقام:', 'Denominator:')} <b>{completed.length}</b> {t('تقييم مكتمل', 'completed assessment(s)')}
        </div>
        <div className="tw">
          <table className="list">
            <thead><tr><th>{t('البوابة', 'Gate')}</th><th>{t('مخفق', 'Failed')}</th><th>{t('مستوفٍ', 'Pass')}</th><th>{t('غير معروف', 'Unknown')}</th></tr></thead>
            <tbody>
              {gateCounts.map(g => (
                <tr key={g.id}>
                  <td><b>{t(g.labels.ar, g.labels.en)}</b></td>
                  <td className="num">{g.fail ? <span className="tag red">{g.fail}</span> : 0}</td>
                  <td className="num">{g.pass}</td>
                  <td className="num">{g.unknown ? <span className="tag grey">{g.unknown}</span> : 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3>{t('تصنيف المرافق المقيَّمة (مبدئي، غير مرجّح)', 'Classification of assessed facilities (provisional, unweighted)')}</h3>
        <div className="muted" style={{ marginBottom: 8 }}>
          {t(SCORING_CONFIG.provisionalLabel.ar, SCORING_CONFIG.provisionalLabel.en)} · {t('المقام:', 'Denominator:')} <b>{completed.length}</b>
        </div>
        <div className="chips">
          {ragCounts.map(({ r, n }) => (
            <span key={r} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginInlineEnd: 10 }}>
              <RagBadge t={t} rag={r} provisional /> <b className="num">{n}</b>
            </span>
          ))}
        </div>
      </div>

      <div className="card">
        <h3>{t('ملخص المرافق', 'Facility summary')}</h3>
        <div className="tw">
          <table className="list">
            <thead><tr>
              <th>{t('المرفق', 'Facility')}</th><th>{t('التاريخ', 'Date')}</th><th>{t('الاكتمال', 'Complete')}</th>
              <th>{t('بوابات مخفقة', 'Gates failed')}</th><th>{t('مركّب', 'Composite')}</th><th>{t('التصنيف', 'RAG')}</th>
              <th>{t('سابق', 'Previous')}</th>
            </tr></thead>
            <tbody>
              {rows.sort((a, b) => (b.assessmentDate || '').localeCompare(a.assessmentDate || '')).map(a => {
                const prior = assessments
                  .filter(x => x.facilityId === a.facilityId && x.status !== 'draft' && x.id !== a.id
                    && (x.assessmentDate || '') < (a.assessmentDate || ''))
                  .sort((x, y) => (y.assessmentDate || '').localeCompare(x.assessmentDate || ''))[0];
                const cur = a.derivedMetrics?.scoring?.composite;
                const prev = prior?.derivedMetrics?.scoring?.composite;
                const delta = (cur != null && prev != null) ? Math.round((cur - prev) * 10) / 10 : null;
                const fac = facById.get(a.facilityId);
                return (
                  <tr key={a.id}>
                    <td>
                      <b>{a.facilitySnapshot?.nameAr || fac?.nameAr || a.facilityId}</b>
                      <div className="muted"><bdi>{a.facilitySnapshot?.sourceFacilityCode || '—'}</bdi>
                        {a.inDepthFlag && <span className="tag blue" style={{ marginInlineStart: 6 }}>{t('معمّق', 'in-depth')}</span>}
                        {a.facilitySnapshot?.dataQuality?.status === 'duplicate_code' &&
                          <span className="tag red" style={{ marginInlineStart: 6 }}>{t('رمز مكرر', 'dup code')}</span>}
                      </div>
                    </td>
                    <td><bdi>{a.assessmentDate}</bdi></td>
                    <td className="num">{a.derivedMetrics?.completeness?.percent ?? '—'}%</td>
                    <td className="num">{a.derivedMetrics?.gates?.gatesTotal ?? '—'}</td>
                    <td className="num">{cur ?? '—'}</td>
                    <td><RagBadge t={t} rag={a.rag} provisional /></td>
                    <td className="num">
                      {prev == null ? <span className="muted">—</span>
                        : <>{prev}{delta != null && <span className={delta >= 0 ? 'asm-up' : 'asm-down'}> {delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}</span>}</>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3>🗣️ {t('تجربة المرضى (مجهولة)', 'Patient experience (anonymous)')}</h3>
        {consented.length === 0 ? (
          <div className="muted">{t('لا مقابلات بموافقة بعد.', 'No consented interviews yet.')}</div>
        ) : (
          <>
            <div className="muted" style={{ marginBottom: 8 }}>
              {t(`تُعرض المتوسطات على مستوى المرفق فقط عند وجود ${EXPERIENCE_MIN} مقابلات أو أكثر، لتفادي الاستدلال من أعداد صغيرة.`,
                `Facility-level means appear only at ${EXPERIENCE_MIN}+ interviews, to avoid inference from small numbers.`)}
            </div>
            <div className="tw">
              <table className="list">
                <thead><tr><th>{t('المرفق', 'Facility')}</th><th>n</th><th>{t('الرضا (٥)', 'Satisfaction (5)')}</th><th>{t('عومل باحترام', 'Treated with respect')}</th></tr></thead>
                <tbody>
                  {[...expByFacility.entries()].map(([fid, list]) => {
                    const fac = facById.get(fid);
                    const enough = list.length >= EXPERIENCE_MIN;
                    const sat = list.map(i => Number(i.responses?.satisfaction)).filter(Number.isFinite);
                    const resp = list.map(i => AGREE_SCORE[i.responses?.respect]).filter(v => v !== undefined);
                    return (
                      <tr key={fid}>
                        <td><b>{fac?.nameAr || fid}</b></td>
                        <td className="num">{list.length}</td>
                        <td className="num">{enough && sat.length ? (sat.reduce((a, b) => a + b, 0) / sat.length).toFixed(1)
                          : <span className="muted">{t('عدد غير كافٍ', 'too few')}</span>}</td>
                        <td className="num">{enough && resp.length ? `${Math.round((resp.reduce((a, b) => a + b, 0) / resp.length) * 100)}%`
                          : <span className="muted">{t('عدد غير كافٍ', 'too few')}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <BlockedAnalyses t={t} />

      <div className="card asm-actions">
        <button className="btn secondary" disabled={!rows.length}
          onClick={() => downloadCsv(`phc_facility_assessments_${new Date().toISOString().slice(0, 10)}.csv`,
            toCsv(assessmentsToCsvRows(rows)))}>
          ⬇ {t('تصدير التقييمات CSV', 'Export assessments CSV')} ({rows.length})
        </button>
        <button className="btn secondary" disabled={!interviews.length}
          onClick={() => downloadCsv(`phc_exit_interviews_anonymous_${new Date().toISOString().slice(0, 10)}.csv`,
            toCsv(exitInterviewsToCsvRows(interviews)))}>
          ⬇ {t('تصدير مقابلات الخروج CSV', 'Export exit interviews CSV')} ({interviews.length})
        </button>
        <span className="muted">{t('أسماء الأسئلة محفوظة كما في النموذج المصدر، جاهزة لـ R/ODK.',
          'Question names are preserved exactly as in the source form, ready for R/ODK.')}</span>
      </div>

      <ProvenancePanel t={t} cov={cov} assessments={rows} />
    </>
  );
}

function BlockedAnalyses({ t }) {
  return (
    <div className="card asm-blocked">
      <h3>🔒 {t('تحليلات تتطلب إطار معاينة', 'Analyses requiring a sampling frame')}</h3>
      <div className="muted" style={{ marginBottom: 8 }}>
        {t('هذه المخرجات معطّلة عمداً. لن تُفعَّل إلا بعد استيراد إطار معاينة مُصادق عليه.',
          'These outputs are deliberately disabled. They unlock only after a validated sampling frame is imported.')}
      </div>
      <div className="tw">
        <table className="list">
          <thead><tr><th>{t('التحليل', 'Analysis')}</th><th>{t('المدخلات المطلوبة', 'Required inputs')}</th></tr></thead>
          <tbody>
            {SCORING_CONFIG.blockedAnalyses.map(b => (
              <tr key={b.id}>
                <td><b>{t(b.labels.ar, b.labels.en)}</b> <span className="tag grey">{t('معطّل', 'disabled')}</span>
                  <div className="muted" style={{ fontSize: 11.5 }}>{t(b.reason.ar, b.reason.en)}</div></td>
                <td className="muted">{b.requires.map(r => <div key={r}>• {r}</div>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ProvenancePanel({ t, cov, assessments }) {
  const warn = assessmentManifest.warnings || [];
  return (
    <div className="card">
      <h3>🧾 {t('المصدر وجودة البيانات', 'Provenance & data quality')}</h3>
      <div className="tw">
        <table className="list">
          <tbody>
            <tr><td>{t('إصدار المستورد', 'Importer version')}</td><td className="mono">{assessmentManifest.importerVersion}</td></tr>
            <tr><td>{t('تاريخ الاستيراد', 'Imported at')}</td><td className="mono">{assessmentManifest.importedAt}</td></tr>
            {assessmentManifest.forms.map(f => (
              <tr key={f.formId}>
                <td>{f.title}</td>
                <td><span className="mono">{f.formId} v{f.formVersion}</span> · {f.counts.questions} {t('سؤال', 'questions')} · {f.counts.surveyRows} {t('صف مصدر', 'source rows')}</td>
              </tr>
            ))}
            <tr><td>{t('بصمة I-01', 'I-01 SHA-256')}</td><td className="mono" style={{ fontSize: 11 }}>{assessmentManifest.artifacts.i01.sha256}</td></tr>
            <tr><td>{t('بصمة I-07', 'I-07 SHA-256')}</td><td className="mono" style={{ fontSize: 11 }}>{assessmentManifest.artifacts.i07.sha256}</td></tr>
            <tr><td>{t('خريطة الدرجات', 'Scoring config')}</td>
              <td><span className="mono">{cov.version}</span>{' '}
                <span className={`tag ${cov.approved ? 'green' : 'amber'}`}>{cov.approved ? t('معتمدة', 'approved') : t('غير معتمدة', 'not approved')}</span>
                {' '}· {cov.scorable} {t('مجال قابل للاحتساب', 'scorable domain(s)')}, {cov.notMeasured} {t('غير مقيس', 'not measured')}</td></tr>
            <tr><td>{t('سجلات مكتملة/الكل', 'Completed / all records')}</td>
              <td className="num">{assessments.filter(a => a.status === 'completed').length} / {assessments.length}</td></tr>
          </tbody>
        </table>
      </div>
      {warn.length > 0 && (
        <>
          <h3>{t('تحذيرات الاستيراد من النموذج المصدر', 'Import warnings from the source form')}</h3>
          <div className="muted">
            {t(`${warn.length} تحذير — تُعرض كما هي ولا تُصحَّح تلقائياً:`, `${warn.length} warning(s) — surfaced as-is, never silently corrected:`)}
          </div>
          <ul className="asm-warnlist">
            {warn.slice(0, 12).map((w, i) => (
              <li key={i}><span className="mono">{w.kind}</span> — {w.detail}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
