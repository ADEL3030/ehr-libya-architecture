import React, { useEffect, useMemo, useState } from 'react';
import { db } from '../db.js';
import { searchFacilities } from '../directory/directory-utils.js';
import { loadIndexedFacilities } from '../directory/directory-store.js';
import FormRenderer from './FormRenderer.jsx';
import GatePanel, { RagBadge } from './GatePanel.jsx';
import AssessmentDashboard from './AssessmentDashboard.jsx';
import BudgetPage from './BudgetPage.jsx';
import { validateForm, completeness } from './xlsform.js';
import { SCORING_CONFIG } from './scoring-config.js';
import {
  seedAssessmentDefinitionsIfNeeded,
  assessmentManifest, getForm, saveAssessment, completeAssessment, deleteAssessment,
  listAssessmentsForFacility, saveExitInterview, listExitInterviewsForFacility,
  deriveAssessment,
} from './assessment-store.js';

const todayIso = () => new Date().toISOString().slice(0, 10);

function DemoNotice({ t }) {
  return (
    <div className="asm-demo-note">
      🖥️ {t(
        'بيئة عرض: تُحفظ الردود في متصفحك فقط (IndexedDB). لا يوجد خادم ولا إرسال ولا نسخ احتياطي — امسح بيانات المتصفح وستفقد العمل.',
        'Demo environment: responses are saved in your browser only (IndexedDB). No server, no transmission, no backup — clearing browser data loses the work.',
      )}
    </div>
  );
}

function ProvisionalBanner({ t }) {
  if (SCORING_CONFIG.approved) return null;
  return (
    <div className="asm-provisional">
      <b>{t(SCORING_CONFIG.provisionalLabel.ar, SCORING_CONFIG.provisionalLabel.en)}</b>
      <div>{t(
        `خريطة المؤشرات الحالية (${SCORING_CONFIG.version}) مستمدة من قالب التحليل الأولي ولم تعتمدها الوزارة. مجالان غير مقيسين بهذا النموذج.`,
        `The current indicator map (${SCORING_CONFIG.version}) is derived from the analysis starter template and is not Ministry-approved. Two domains are not measured by this form.`,
      )}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
function FacilityPicker({ t, lang, facilities, value, onPick }) {
  const [q, setQ] = useState('');
  const results = useMemo(() => searchFacilities(facilities, q, {}, 8), [facilities, q]);
  return (
    <div className="card">
      <h2>🏥 {t('اختر المرفق', 'Select a facility')}</h2>
      {value && (
        <div className="asm-selected">
          <div>
            <b>{value.nameAr || value.nameEn || value.id}</b>
            <div className="muted">
              <bdi>{value.sourceFacilityCode || t('بلا رمز', 'no code')}</bdi>
              {value.municipalityAr ? ` · ${value.municipalityAr}` : ''}
              {value.dataQuality?.status && value.dataQuality.status !== 'verified'
                ? <span className="tag amber" style={{ marginInlineStart: 6 }}>{value.dataQuality.status}</span> : null}
            </div>
          </div>
          <button className="btn ghost" style={{ padding: '5px 12px', fontSize: 12.5 }} onClick={() => onPick(null)}>
            {t('تغيير', 'Change')}
          </button>
        </div>
      )}
      {!value && (
        <>
          <input autoFocus value={q} onChange={e => setQ(e.target.value)}
            placeholder={t('ابحث بالاسم أو الرمز أو البلدية…', 'Search by name, code or municipality…')} />
          <div style={{ marginTop: 10 }}>
            {results.items.map(f => (
              <div key={f.id} className="result" tabIndex={0}
                onClick={() => onPick(f)} onKeyDown={e => { if (e.key === 'Enter') onPick(f); }}>
                <div>
                  <b>{f.nameAr || f.nameEn || f.id}</b>
                  <div className="muted">
                    <bdi>{f.sourceFacilityCode || '—'}</bdi>{f.municipalityAr ? ` · ${f.municipalityAr}` : ''}
                    {f.dataQuality?.status === 'duplicate_code' &&
                      <span className="tag red" style={{ marginInlineStart: 6 }}>{t('رمز مكرر', 'duplicate code')}</span>}
                  </div>
                </div>
              </div>
            ))}
            {q && !results.items.length && <div className="muted">{t('لا نتائج.', 'No results.')}</div>}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
function AssessmentForm({ t, lang, form, facility, initial, onDone, onCancel }) {
  const [responses, setResponses] = useState(() => initial?.responses || {
    today: todayIso(),
    facility_id: facility.sourceFacilityCode || '',
    facility_name: facility.nameAr || facility.nameEn || '',
  });
  const [inDepth, setInDepth] = useState(Boolean(initial?.inDepthFlag));
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const derived = useMemo(() => deriveAssessment(form, responses), [form, responses]);
  const errors = useMemo(() => validateForm(form, responses, lang), [form, responses, lang]);
  const comp = derived.completeness;

  async function persist(status) {
    setErr(null);
    if (status === 'completed' && errors.length) {
      setShowErrors(true);
      setErr(t(`لا يمكن الإنهاء: ${errors.length} حقل يحتاج تصحيحاً.`, `Cannot complete: ${errors.length} field(s) need attention.`));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setBusy(true);
    try {
      const rec = await saveAssessment({
        id: initial?.id, facility, form, responses, status, inDepthFlag: inDepth,
      });
      if (status === 'completed') await completeAssessment(rec.id);
      onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }

  return (
    <>
      <div className="card">
        <div className="asm-form-head">
          <div>
            <h2 style={{ margin: 0 }}>📋 {form.title}</h2>
            <div className="muted">
              {facility.nameAr || facility.nameEn} · <bdi>{facility.sourceFacilityCode || '—'}</bdi>
              {' · '}<span className="mono">{form.formId} v{form.formVersion}</span>
            </div>
          </div>
          <div className="asm-progress">
            <div className="num">{comp.percent ?? 0}%</div>
            <div className="muted">{comp.answered}/{comp.total} {t('مُجاب', 'answered')}</div>
          </div>
        </div>
        <div className="asm-src-note">
          {t('المصدر:', 'Source:')} <span className="mono">{assessmentManifest.artifacts.i01.fileName}</span>
          {' · '}SHA-256 <span className="mono">{assessmentManifest.artifacts.i01.sha256.slice(0, 12)}…</span>
          {' · '}{t('مُستورد', 'imported')} {assessmentManifest.importedAt.slice(0, 10)}
        </div>
        <label className="asm-inline-check">
          <input type="checkbox" checked={inDepth} onChange={e => setInDepth(e.target.checked)} />
          <span>{t('سجل عيّنة معمّقة (خارج طبقة الحصر الشامل)', 'In-depth sample record (not part of the census layer)')}</span>
        </label>
        {err && <div className="asm-err" style={{ marginTop: 8 }}>⚠ {err}</div>}
      </div>

      {derived.gateResult.gates.some(g => g.status === 'fail') && (
        <GatePanel t={t} lang={lang} gateResult={derived.gateResult} compact />
      )}

      <div className="card">
        <FormRenderer form={form} responses={responses} onChange={setResponses}
          lang={lang} t={t} showErrors={showErrors} />
      </div>

      <div className="card asm-actions">
        <button className="btn secondary" disabled={busy} onClick={() => persist('draft')}>
          💾 {t('حفظ مسودة', 'Save draft')}
        </button>
        <button className="btn" disabled={busy} onClick={() => persist('completed')}>
          ✓ {t('إنهاء التقييم', 'Complete assessment')}
        </button>
        <button className="btn ghost" disabled={busy} onClick={onCancel}>{t('إلغاء', 'Cancel')}</button>
        {showErrors && errors.length > 0 && (
          <span className="muted" style={{ color: 'var(--red-600)' }}>
            {errors.length} {t('حقل يحتاج تصحيحاً', 'field(s) need attention')}
          </span>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
function ExitInterviewForm({ t, lang, form, facility, assessmentId, onDone, onCancel }) {
  const [responses, setResponses] = useState({ today: todayIso(), facility_id: facility.sourceFacilityCode || '' });
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const consent = responses.consent;
  const errors = useMemo(() => validateForm(form, responses, lang), [form, responses, lang]);
  const comp = completeness(form, responses);

  async function persist() {
    if (consent === 'yes' && errors.length) {
      setShowErrors(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setBusy(true);
    await saveExitInterview({ facilityId: facility.id, facilityAssessmentId: assessmentId || null, form, responses });
    setBusy(false);
    onDone();
  }

  return (
    <>
      <div className="card">
        <h2>🗣️ {form.title}</h2>
        <div className="muted">
          {facility.nameAr || facility.nameEn} · <span className="mono">{form.formId} v{form.formVersion}</span>
          {' · '}{comp.answered}/{comp.total} {t('مُجاب', 'answered')}
        </div>
        <div className="asm-anon">
          🔒 <b>{t('مجهول الهوية بالتصميم', 'Anonymous by design')}</b> — {t(
            'لا يُسجَّل اسم ولا رقم هاتف ولا رقم صحي، ولا يُربط هذا الاستبيان بأي ملف مريض. النتائج معلومات استقصائية وليست بيانات رعاية سريرية.',
            'No name, phone number or health number is recorded, and this interview is never linked to a patient record. Results are survey information, not clinical care data.',
          )}
        </div>
      </div>

      <div className="card">
        <FormRenderer form={form} responses={responses} onChange={setResponses}
          lang={lang} t={t} showErrors={showErrors} />
        {consent === 'no' && (
          <div className="asm-note" style={{ marginTop: 10 }}>
            {t(
              'لم تُمنح الموافقة. سيُحفظ فقط أن مقابلة عُرضت ورُفضت (لأغراض حساب معدل الاستجابة) دون أي إجابة أخرى.',
              'Consent was not given. Only the fact that an interview was offered and declined will be stored, for response-rate accounting — no other answer is kept.',
            )}
          </div>
        )}
      </div>

      <div className="card asm-actions">
        <button className="btn" disabled={busy || !consent} onClick={persist}>
          ✓ {consent === 'no' ? t('تسجيل الرفض', 'Record refusal') : t('حفظ المقابلة', 'Save interview')}
        </button>
        <button className="btn ghost" disabled={busy} onClick={onCancel}>{t('إلغاء', 'Cancel')}</button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
function History({ t, lang, assessments, interviews, onResume, onView, onDelete }) {
  if (!assessments.length && !interviews.length) {
    return (
      <div className="card">
        <h2>📄 {t('سجل التقييمات', 'Assessment history')}</h2>
        <div className="asm-empty">
          <div className="asm-empty-ic">📭</div>
          <b>{t('لا توجد بيانات تقييم بعد لهذا المرفق.', 'No assessment data yet for this facility.')}</b>
          <div className="muted">{t(
            'ابدأ تقييم مدير المرفق (I-01) أو أضف مقابلة خروج مجهولة (I-07). لا تُعرض أي نتائج قبل وجود سجلات فعلية.',
            'Start a Facility Manager assessment (I-01) or add an anonymous exit interview (I-07). No results are shown until real records exist.',
          )}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="card">
      <h2>📄 {t('سجل التقييمات', 'Assessment history')}</h2>
      {assessments.length > 0 && (
        <div className="tw">
          <table className="list">
            <thead><tr>
              <th>{t('التاريخ', 'Date')}</th><th>{t('الحالة', 'Status')}</th>
              <th>{t('الاكتمال', 'Complete')}</th><th>{t('البوابات', 'Gates')}</th>
              <th>{t('التصنيف', 'RAG')}</th><th></th>
            </tr></thead>
            <tbody>
              {assessments.sort((a, b) => (b.assessmentDate || '').localeCompare(a.assessmentDate || '')).map(a => {
                const g = a.derivedMetrics?.gates;
                return (
                  <tr key={a.id}>
                    <td><bdi>{a.assessmentDate}</bdi>{a.inDepthFlag && <span className="tag blue" style={{ marginInlineStart: 6 }}>{t('معمّق', 'in-depth')}</span>}</td>
                    <td><span className={`tag ${a.status === 'completed' ? 'green' : a.status === 'draft' ? 'amber' : 'grey'}`}>
                      {a.status === 'completed' ? t('مكتمل', 'completed') : a.status === 'draft' ? t('مسودة', 'draft') : t('مُستبدل', 'superseded')}
                    </span></td>
                    <td className="num">{a.derivedMetrics?.completeness?.percent ?? '—'}%</td>
                    <td>
                      {g ? <>
                        <span className={`tag ${g.gatesTotal ? 'red' : 'green'}`}>{g.gatesTotal} {t('مخفق', 'failed')}</span>
                        {g.gatesUnknown > 0 && <span className="tag grey">{g.gatesUnknown} {t('غير معروف', 'unknown')}</span>}
                      </> : '—'}
                    </td>
                    <td><RagBadge t={t} lang={lang} rag={a.rag} provisional /></td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }}
                        onClick={() => (a.status === 'draft' ? onResume(a) : onView(a))}>
                        {a.status === 'draft' ? t('متابعة', 'Resume') : t('عرض', 'View')}
                      </button>
                      {a.status === 'draft' && (
                        <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--red-600)' }}
                          onClick={() => onDelete(a)}>{t('حذف', 'Delete')}</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="muted" style={{ marginTop: 10 }}>
        🗣️ {t('مقابلات الخروج المجهولة:', 'Anonymous exit interviews:')} <b>{interviews.length}</b>
        {interviews.length > 0 && <> · {t('بموافقة', 'consented')}: {interviews.filter(i => i.consentGiven).length}</>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export default function AssessmentWorkspace({ t, lang, currentFacility }) {
  const [tab, setTab] = useState('workspace'); // workspace | dashboard | budget
  const [facilities, setFacilities] = useState([]);
  const [facility, setFacility] = useState(null);
  const [forms, setForms] = useState({});
  const [assessments, setAssessments] = useState([]);
  const [interviews, setInterviews] = useState([]);
  const [mode, setMode] = useState(null); // null | i01 | i07 | view
  const [editing, setEditing] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      await seedAssessmentDefinitionsIfNeeded();
      const idx = await loadIndexedFacilities();
      setFacilities(idx);
      const [i01, i07] = await Promise.all([getForm('phc_i01_manager_core'), getForm('phc_i07_exit_interview')]);
      setForms({ i01, i07 });
      // Default to the facility already selected in the top bar, when it is a
      // real directory record (the synthetic demo facility is not assessable).
      if (currentFacility && !currentFacility.synthetic) {
        setFacility(idx.find(f => f.id === currentFacility.id) || null);
      }
      setReady(true);
    })();
  }, [currentFacility]);

  async function refresh(fid) {
    if (!fid) { setAssessments([]); setInterviews([]); return; }
    setAssessments(await listAssessmentsForFacility(fid));
    setInterviews(await listExitInterviewsForFacility(fid));
  }
  useEffect(() => { refresh(facility?.id); }, [facility]);

  if (!ready) return <div className="card muted">{t('… جارٍ التحميل', 'Loading…')}</div>;

  const nav = (
    <div className="chips" style={{ marginBottom: 12 }}>
      <button className={tab === 'workspace' ? 'on' : ''} onClick={() => { setTab('workspace'); setMode(null); }}>
        📋 {t('مساحة العمل', 'Workspace')}
      </button>
      <button className={tab === 'dashboard' ? 'on' : ''} onClick={() => { setTab('dashboard'); setMode(null); }}>
        📊 {t('لوحة التقييم', 'Dashboard')}
      </button>
      <button className={tab === 'budget' ? 'on' : ''} onClick={() => { setTab('budget'); setMode(null); }}>
        💵 {t('ميزانية التقييم', 'Assessment budget')}
      </button>
    </div>
  );

  if (tab === 'dashboard') return <>{nav}<AssessmentDashboard t={t} lang={lang} facilities={facilities} /></>;
  if (tab === 'budget') return <>{nav}<BudgetPage t={t} lang={lang} /></>;

  if (mode === 'i01' && facility && forms.i01) {
    return (<>{nav}<DemoNotice t={t} /><ProvisionalBanner t={t} />
      <AssessmentForm t={t} lang={lang} form={forms.i01} facility={facility} initial={editing}
        onDone={() => { setMode(null); setEditing(null); refresh(facility.id); }}
        onCancel={() => { setMode(null); setEditing(null); }} /></>);
  }
  if (mode === 'i07' && facility && forms.i07) {
    return (<>{nav}<DemoNotice t={t} />
      <ExitInterviewForm t={t} lang={lang} form={forms.i07} facility={facility}
        assessmentId={assessments.find(a => a.status === 'completed')?.id}
        onDone={() => { setMode(null); refresh(facility.id); }}
        onCancel={() => setMode(null)} /></>);
  }
  if (mode === 'view' && editing && forms.i01) {
    const g = editing.derivedMetrics?.gates;
    return (<>{nav}
      <div className="card asm-actions">
        <button className="btn ghost" onClick={() => { setMode(null); setEditing(null); }}>← {t('رجوع', 'Back')}</button>
        <b>{editing.assessmentDate}</b>
        <RagBadge t={t} lang={lang} rag={editing.rag} provisional />
      </div>
      {g && <GatePanel t={t} lang={lang} gateResult={g} scoring={editing.derivedMetrics?.scoring} />}
      <div className="card">
        <FormRenderer form={forms.i01} responses={editing.responses} onChange={() => {}}
          lang={lang} t={t} readOnly />
      </div></>);
  }

  return (
    <>
      {nav}
      <DemoNotice t={t} />
      <ProvisionalBanner t={t} />
      <FacilityPicker t={t} lang={lang} facilities={facilities} value={facility} onPick={setFacility} />
      {!facility && (
        <div className="card">
          <div className="asm-empty">
            <div className="asm-empty-ic">🏥</div>
            <b>{t('اختر مرفقاً للبدء.', 'Select a facility to begin.')}</b>
            <div className="muted">{t(
              'تُربط التقييمات بسجل المرفق في الدليل المستورد، لا برمز المرفق وحده — لأن الرموز مكررة في المصدر.',
              'Assessments link to the imported directory record, not to the facility code alone — codes are duplicated in the source.',
            )}</div>
          </div>
        </div>
      )}
      {facility && (
        <>
          <div className="card asm-actions">
            <button className="btn" onClick={() => { setEditing(null); setMode('i01'); }}>
              ＋ {t('ابدأ تقييم المرفق (I-01)', 'Start Facility Assessment (I-01)')}
            </button>
            <button className="btn secondary" onClick={() => setMode('i07')}>
              ＋ {t('أضف مقابلة خروج (I-07)', 'Add Exit Interview (I-07)')}
            </button>
          </div>
          <History t={t} lang={lang} assessments={assessments} interviews={interviews}
            onResume={a => { setEditing(a); setMode('i01'); }}
            onView={a => { setEditing(a); setMode('view'); }}
            onDelete={async a => { await deleteAssessment(a.id); refresh(facility.id); }} />
        </>
      )}
    </>
  );
}
