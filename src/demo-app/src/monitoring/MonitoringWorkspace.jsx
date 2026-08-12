import React, { useEffect, useMemo, useState } from 'react';
import { db } from '../db.js';
import { searchFacilities } from '../directory/directory-utils.js';
import { loadIndexedFacilities } from '../directory/directory-store.js';
import { actionFlags, isNumeric } from './monitoring-engine.js';
import { proposeFacilityMapping, MAPPING_STATUS, dryRunImport, toCsv, monthlyReportsToWorkbookRows,
  actionsToCsvRows, workbookColumns, entityToCsvRows } from './monitoring-data.js';
import { DemoBanner, EmptyState, StatusTag, RagBadge, SyntheticBadge, CriticalBanner } from './MonitoringShared.jsx';
import MonthlyReportForm from './MonthlyReportForm.jsx';
import { DomainAssessment, EntryGrid, RoundManager } from './MonitoringEntry.jsx';
import { ActionPlan, SupervisionLog } from './MonitoringQI.jsx';
import MonitoringDashboards from './MonitoringDashboards.jsx';
import {
  monitoringSchema, monitoringManifest, getActiveConfig, listConfigs, saveDraftConfig, approveConfig,
  listMonthlyReports, listMonthlyReportsForFacility, setReportStatus, deleteMonthlyReport,
  listRoundsForFacility, listActions, listMappings, upsertMapping, confirmMapping, rejectMapping,
  hasAnyMonitoringData, countSynthetic, resetSyntheticData, getTrainingMode, setTrainingMode,
  recordImportBatch, listImportBatches, downloadCsv, today, computeAndStoreScorecard,
  commitImport, DUPLICATE_POLICY,
} from './monitoring-store.js';
import { loadTrainingData, SEEDED_ERRORS, TRAINING_LABEL } from './monitoring-training.js';
import { v2Manifest, v2Schema, getCleanMonthlyReports, logCorrection, savePdsaCycle, saveQuarterlyQuality, verifyMonthlyReport } from './mis-v2-store.js';

const TABS = [
  ['overview', '📊', 'نظرة عامة', 'Overview'],
  ['monthly', '🗓️', 'التقرير الشهري', 'Monthly report'],
  ['assessment', '📋', 'تقييم المرفق', 'Facility assessment'],
  ['qi', '🛠️', 'الإجراءات والإشراف', 'Actions & supervision'],
  ['dashboards', '📈', 'اللوحات', 'Dashboards'],
  ['data', '🔁', 'الاستيراد والتصدير', 'Import & export'],
  ['config', '⚙️', 'الإعدادات المعتمدة', 'Governed settings'],
  ['mis2', '🧭', 'نظام MIS 2.0', 'MIS v2.0'],
];

export default function MonitoringWorkspace({ t, lang, currentFacility }) {
  const [tab, setTab] = useState('overview');
  const [facilities, setFacilities] = useState([]);
  const [facility, setFacility] = useState(null);
  const [config, setConfig] = useState(null);
  const [ready, setReady] = useState(false);
  const [dashLevel, setDashLevel] = useState('national');
  const [prefillAction, setPrefillAction] = useState(null);

  useEffect(() => {
    (async () => {
      const idx = await loadIndexedFacilities();
      setFacilities(idx);
      setConfig(await getActiveConfig());
      if (currentFacility && !currentFacility.synthetic) {
        setFacility(idx.find(f => f.id === currentFacility.id) || null);
      }
      setReady(true);
    })();
  }, [currentFacility]);

  if (!ready) return <div className="card muted">{t('… جارٍ التحميل', 'Loading…')}</div>;

  const nav = (
    <div className="chips mon-nav no-print">
      {TABS.map(([k, ic, ar, en]) => (
        <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{ic} {t(ar, en)}</button>
      ))}
    </div>
  );

  const needsFacility = ['monthly', 'assessment', 'qi'].includes(tab);

  return (
    <>
      {nav}
      <DemoBanner t={t} />
      {needsFacility && <FacilityPicker t={t} facilities={facilities} value={facility} onPick={setFacility} />}

      {tab === 'overview' && <Overview t={t} lang={lang} facilities={facilities} config={config} onGoto={setTab} />}
      {tab === 'dashboards' && <MonitoringDashboards t={t} lang={lang} facilities={facilities} config={config}
        level={dashLevel} onLevelChange={setDashLevel} />}
      {tab === 'data' && <ImportExport t={t} lang={lang} facilities={facilities} config={config} />}
      {tab === 'config' && <GovernedConfig t={t} config={config} onChanged={async () => setConfig(await getActiveConfig())} />}
      {tab === 'mis2' && <MisV2Workspace t={t} facilities={facilities} />}

      {needsFacility && !facility && (
        <div className="card"><EmptyState icon="🏥"
          title={t('اختر مرفقاً للمتابعة.', 'Select a facility to continue.')}
          body={t('تُربط سجلات المتابعة بسجل الدليل، لا برمز المرفق وحده — الرموز مكررة في المصدر.',
            'Monitoring records link to the directory record, not to the facility code alone — codes are duplicated in the source.')} /></div>
      )}
      {tab === 'monthly' && facility && <MonthlyTab t={t} lang={lang} facility={facility} config={config} />}
      {tab === 'assessment' && facility && <AssessmentTab t={t} lang={lang} facility={facility} config={config}
        onRaiseAction={a => { setPrefillAction(a); setTab('qi'); }} />}
      {tab === 'qi' && facility && (
        <>
          <ActionPlan t={t} lang={lang} facility={facility} config={config}
            prefill={prefillAction} onPrefillUsed={() => setPrefillAction(null)} />
          <SupervisionLog t={t} facility={facility} config={config} />
        </>
      )}
    </>
  );
}

// MIS v2 implementation surface: retains the v1.1 entry system while adding
// the design document's verified clean layer, quarterly quality, PDSA and an
// immutable correction log. The v2 workbook is schema-only: no demo row is
// presented as operational data.
function MisV2Workspace({ t, facilities }) {
  const [state, setState] = useState({ clean: [], pdsa: [], qtr: [], error: null });
  const [facilityId, setFacilityId] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [reportId, setReportId] = useState('');
  const [pdsa, setPdsa] = useState({ problemStatement: '', changeIdea: '', decision: 'Adapt', status: 'In progress' });
  const [quarter, setQuarter] = useState('');
  const refresh = async () => {
    const [clean, pdsaRows, qtr] = await Promise.all([getCleanMonthlyReports(), db.misV2PdsaCycles.toArray(), db.misV2QuarterlyQuality.toArray()]);
    setState({ clean, pdsa: pdsaRows, qtr, error: null });
  };
  useEffect(() => { refresh(); }, []);
  const monthlyReports = useMemo(() => [], []); // selection is loaded on demand below
  const [reports, setReports] = useState([]);
  useEffect(() => { db.monthlyServiceReports.toArray().then(setReports); }, [state.clean.length]);
  const selected = facilities.find(f => f.id === facilityId);
  return <>
    <div className="card mon-demo-note">
      <b>🧭 {t('تكامل MIS 2.0', 'MIS v2.0 integration')}</b><br />
      {t('صُمم من مصنف وزارة الصحة v2.0 كمخطط وبيانات وصفية فقط. بيانات المصنف التجريبية الخيالية غير محمّلة. طبقة النظافة تقبل حصراً التقارير التي تحققت منها المديرية.',
        'Built from the MoH v2.0 workbook as schema and metadata only. Its fictitious demo records are not loaded. The clean layer admits only district-verified reports.')}
      <div className="muted mono" style={{ marginTop: 6 }}>{v2Manifest.fileName} · SHA-256 {v2Manifest.sha256?.slice(0, 16)}… · {v2Schema.counts?.tables} {t('جداول إدخال', 'entry tables')}</div>
    </div>
    <div className="grid4" style={{ marginBottom: 12 }}>
      <div className="tile"><div className="num">{state.clean.length}</div><div className="lbl">{t('صفوف الطبقة النظيفة', 'Clean-layer rows')}</div></div>
      <div className="tile"><div className="num">{state.qtr.length}</div><div className="lbl">{t('سجلات الجودة الفصلية', 'Quarterly quality records')}</div></div>
      <div className="tile"><div className="num">{state.pdsa.length}</div><div className="lbl">{t('دورات PDSA', 'PDSA cycles')}</div></div>
      <div className="tile"><div className="num">{v2Schema.dictionary?.length || 0}</div><div className="lbl">{t('مؤشرات موثقة', 'Documented indicators')}</div></div>
    </div>
    <div className="card">
      <h3>{t('اعتماد التقرير الشهري → طبقة النظافة', 'Verify monthly report → clean layer')}</h3>
      <div className="muted">{t('لا تظهر التقارير في تحليلات MIS v2 إلا إذا كانت الحالة «متحقق منه» و Data_Verified = Yes. لا يحرر هذا الإجراء السجل الخام.', 'Reports enter MIS v2 analysis only when status is verified and Data_Verified is Yes. This action never edits the raw record.')}</div>
      <div className="grid4" style={{ marginTop: 10 }}>
        <div><label>{t('التقرير', 'Report')}</label><select value={reportId} onChange={e => setReportId(e.target.value)}><option value="">{t('اختر', 'Select')}</option>{reports.filter(r => r.status !== 'verified').map(r => <option value={r.id} key={r.id}>{r.reportingMonth} · {facilities.find(f => f.id === r.facilityId)?.nameAr || r.facilityId}</option>)}</select></div>
        <div><label>{t('مراجع المديرية', 'District reviewer')}</label><input value={reviewer} onChange={e => setReviewer(e.target.value)} /></div>
        <div style={{ alignSelf: 'end' }}><button className="btn" disabled={!reportId || !reviewer.trim()} onClick={async () => { try { await verifyMonthlyReport(reportId, reviewer); await refresh(); setReportId(''); } catch (e) { setState(s => ({ ...s, error: e.message })); } }}>{t('تحقق وأدخل الطبقة النظيفة', 'Verify & admit to clean layer')}</button></div>
      </div>
    </div>
    <div className="card">
      <h3>{t('الجودة الفصلية', 'Quarterly quality')}</h3>
      <div className="grid4"><div><label>{t('المرفق', 'Facility')}</label><select value={facilityId} onChange={e => setFacilityId(e.target.value)}><option value="">{t('اختر', 'Select')}</option>{facilities.map(f => <option key={f.id} value={f.id}>{f.nameAr || f.nameEn}</option>)}</select></div><div><label>{t('الربع', 'Quarter')}</label><input placeholder="2026-Q1" value={quarter} onChange={e => setQuarter(e.target.value)} /></div><div style={{ alignSelf: 'end' }}><button className="btn secondary" disabled={!facilityId || !quarter} onClick={async () => { try { await saveQuarterlyQuality({ facilityId, reportingQuarter: quarter, values: {}, status: 'draft' }); await refresh(); setQuarter(''); } catch (e) { setState(s => ({ ...s, error: e.message })); } }}>{t('حفظ مسودة', 'Save draft')}</button></div></div>
    </div>
    <div className="card">
      <h3>{t('دورة التحسين PDSA', 'PDSA improvement cycle')}</h3>
      <div className="grid4"><div><label>{t('المرفق', 'Facility')}</label><select value={facilityId} onChange={e => setFacilityId(e.target.value)}><option value="">{t('اختر', 'Select')}</option>{facilities.map(f => <option key={f.id} value={f.id}>{f.nameAr || f.nameEn}</option>)}</select></div><div><label>{t('المشكلة', 'Problem')}</label><input value={pdsa.problemStatement} onChange={e => setPdsa({ ...pdsa, problemStatement: e.target.value })} /></div><div><label>{t('فكرة التغيير', 'Change idea')}</label><input value={pdsa.changeIdea} onChange={e => setPdsa({ ...pdsa, changeIdea: e.target.value })} /></div><div style={{ alignSelf: 'end' }}><button className="btn secondary" disabled={!facilityId || !pdsa.problemStatement || !pdsa.changeIdea} onClick={async () => { try { await savePdsaCycle({ facilityId, ...pdsa }); await refresh(); setPdsa({ problemStatement: '', changeIdea: '', decision: 'Adapt', status: 'In progress' }); } catch (e) { setState(s => ({ ...s, error: e.message })); } }}>{t('حفظ دورة', 'Save cycle')}</button></div></div>
    </div>
    {state.error && <div className="mon-err">⚠ {state.error}</div>}
  </>;
}

// ---------------------------------------------------------------------------
function FacilityPicker({ t, facilities, value, onPick }) {
  const [q, setQ] = useState('');
  const results = useMemo(() => searchFacilities(facilities, q, {}, 8), [facilities, q]);
  return (
    <div className="card no-print">
      {value ? (
        <div className="mon-selected">
          <div><b>{value.nameAr || value.nameEn}</b>
            <div className="muted"><bdi>{value.sourceFacilityCode || t('بلا رمز', 'no code')}</bdi>
              {value.municipalityAr ? ` · ${value.municipalityAr}` : ''}
              {value.dataQuality?.status === 'duplicate_code' &&
                <span className="tag red" style={{ marginInlineStart: 6 }}>{t('رمز مكرر', 'duplicate code')}</span>}
            </div></div>
          <button className="btn ghost" style={{ padding: '5px 12px', fontSize: 12.5 }} onClick={() => onPick(null)}>
            {t('تغيير', 'Change')}</button>
        </div>
      ) : (
        <>
          <label>{t('اختر المرفق', 'Select a facility')}</label>
          <input autoFocus value={q} onChange={e => setQ(e.target.value)}
            placeholder={t('ابحث بالاسم أو الرمز أو البلدية…', 'Search by name, code or municipality…')} />
          <div style={{ marginTop: 8 }}>
            {results.items.map(f => (
              <div key={f.id} className="result" tabIndex={0} onClick={() => onPick(f)}
                onKeyDown={e => { if (e.key === 'Enter') onPick(f); }}>
                <div><b>{f.nameAr || f.nameEn}</b>
                  <div className="muted"><bdi>{f.sourceFacilityCode || '—'}</bdi>{f.municipalityAr ? ` · ${f.municipalityAr}` : ''}</div></div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
function Overview({ t, lang, facilities, config, onGoto }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    (async () => {
      const [any, reports, actions, synthetic, training, mappings] = await Promise.all([
        hasAnyMonitoringData(), listMonthlyReports(), listActions(), countSynthetic(), getTrainingMode(), listMappings(),
      ]);
      const month = config?.currentReportingMonth || new Date().toISOString().slice(0, 7);
      const active = reports.filter(r => r.status !== 'superseded');
      const thisMonth = active.filter(r => r.reportingMonth === month);
      const withData = new Set(active.map(r => r.facilityId));
      let critical = 0; let dqRed = 0;
      for (const fid of withData) {
        const f = facilities.find(x => x.id === fid);
        if (!f) continue;
        const { scorecard } = await computeAndStoreScorecard(f, { allFacilities: facilities });
        if (scorecard.rag.override) critical++;
        if (scorecard.dataQuality.band === 'red' || scorecard.dataQuality.band === 'orange') dqRed++;
      }
      setState({
        any, month, reports: active, thisMonth, actions, synthetic, training, mappings,
        facilitiesReporting: withData.size, critical, dqRed,
      });
    })();
  }, [facilities, config]);

  if (!state) return <div className="card muted">{t('… جارٍ الحساب', 'Calculating…')}</div>;

  if (!state.any) {
    return (
      <>
        <div className="card">
          <h2>📊 {t('المتابعة والتحسين', 'Monitoring & Improvement')}</h2>
          <EmptyState
            title={t('لم تُدخل أي بيانات متابعة تشغيلية بعد.', 'No operational monitoring data has been entered yet.')}
            body={t(
              'ابدأ بتقرير شهري أو جولة تقييم لمرفق. لا يعرض هذا القسم أي رقم قبل وجود سجلات فعلية، ولا يُستورد المصنف التجريبي تلقائياً.',
              'Start with a monthly report or an assessment round for a facility. Nothing is shown until real records exist, and the demo workbook is never imported automatically.',
            )} />
          <div className="mon-actions">
            <button className="btn" onClick={() => onGoto('monthly')}>🗓️ {t('تقرير شهري جديد', 'New monthly report')}</button>
            <button className="btn secondary" onClick={() => onGoto('assessment')}>📋 {t('جولة تقييم', 'Assessment round')}</button>
            <button className="btn ghost" onClick={() => onGoto('data')}>🔁 {t('استيراد بيانات', 'Import data')}</button>
          </div>
        </div>
        <TrainingModeCard t={t} facilities={facilities} />
        <WorkflowCard t={t} config={config} />
        <ModuleSeparationCard t={t} />
      </>
    );
  }

  const openActions = state.actions.filter(a => actionFlags(a, { today: today() }).open);
  const overdue = state.actions.filter(a => actionFlags(a, { today: today() }).overdue);
  const completeness = state.facilitiesReporting
    ? Math.round((state.thisMonth.length / state.facilitiesReporting) * 1000) / 10 : null;

  return (
    <>
      {state.synthetic > 0 && (
        <div className="mon-synthetic-banner">
          🧪 <b>{t('وضع التدريب مفعّل', 'Training mode is on')}</b> — {state.synthetic}{' '}
          {t('سجل مُعلَّم «بيانات تدريب اصطناعية». لا تُخلط بالبيانات التشغيلية وتُميَّز في كل عرض.',
            'records labelled “Synthetic training data”. They are never mixed with operational data and are marked everywhere.')}
          <button className="btn ghost" style={{ padding: '4px 12px', fontSize: 12, marginInlineStart: 10 }}
            onClick={async () => { await resetSyntheticData(); location.reload(); }}>
            {t('إزالة بيانات التدريب', 'Remove training data')}
          </button>
        </div>
      )}
      <div className="card">
        <div className="mon-form-head">
          <h2 style={{ margin: 0 }}>📊 {t('نظرة عامة على المتابعة', 'Monitoring overview')}</h2>
          <div className="muted">{t('شهر الإبلاغ الحالي', 'Current reporting month')}: <b><bdi>{state.month}</bdi></b></div>
        </div>
        <div className="grid4" style={{ marginTop: 10 }}>
          <div className="tile"><div className="num">{state.thisMonth.length}</div>
            <div className="lbl">{t('تقارير هذا الشهر', 'Reports this month')}<br />
              <span className="muted">{completeness !== null ? `${completeness}% ${t('اكتمال', 'completeness')}` : ''}</span></div></div>
          <div className="tile"><div className="num">{state.facilitiesReporting}</div>
            <div className="lbl">{t('مرافق تبلّغ', 'Facilities reporting')}<br />
              <span className="muted">{t('من', 'of')} {facilities.length} {t('في الدليل', 'in directory')}</span></div></div>
          <div className="tile"><div className="num" style={{ color: state.critical ? 'var(--red-600)' : undefined }}>{state.critical}</div>
            <div className="lbl">{t('مرافق حرِجة', 'CRITICAL facilities')}<br />
              <span className="muted">{t('إجراء خلال ٤٨ ساعة', 'act within 48 h')}</span></div></div>
          <div className="tile"><div className="num" style={{ color: state.dqRed ? 'var(--amber-600)' : undefined }}>{state.dqRed}</div>
            <div className="lbl">{t('جودة بيانات ضعيفة', 'Weak data quality')}<br />
              <span className="muted">{t('برتقالي أو أحمر', 'orange or red')}</span></div></div>
        </div>
        <div className="grid4" style={{ marginTop: 10 }}>
          <div className="tile"><div className="num">{openActions.length}</div><div className="lbl">{t('إجراءات مفتوحة', 'Open actions')}</div></div>
          <div className="tile"><div className="num" style={{ color: overdue.length ? 'var(--red-600)' : undefined }}>{overdue.length}</div>
            <div className="lbl">{t('إجراءات متأخرة', 'Overdue actions')}</div></div>
          <div className="tile"><div className="num">{state.reports.length}</div><div className="lbl">{t('إجمالي التقارير', 'Total reports')}</div></div>
          <div className="tile"><div className="num">{state.synthetic}</div><div className="lbl">{t('سجلات تدريب', 'Training records')}</div></div>
        </div>
        <div className="muted" style={{ marginTop: 8 }}>
          {t('«الاكتمال» محسوب على المرافق التي أبلغت من قبل، لا على كل مرافق الدليل — لا يوجد إطار إبلاغ معتمد بعد.',
            '“Completeness” is against facilities that have reported before, not the whole directory — no approved reporting frame exists yet.')}
        </div>
      </div>
      <WorkflowCard t={t} config={config} />
      <ModuleSeparationCard t={t} />
    </>
  );
}

/** Opt-in, clearly-labelled, resettable training data. Never auto-loaded. */
function TrainingModeCard({ t, facilities }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState(null);
  return (
    <div className="card mon-training-card">
      <h3>🧪 {t('وضع التدريب (اختياري)', 'Training mode (optional)')}</h3>
      <div className="muted" style={{ marginBottom: 8, lineHeight: 1.9 }}>
        {t(
          'لرؤية اللوحات والبوابات وتقرير جودة البيانات وهي تعمل، يمكنك تحميل مجموعة تدريب اصطناعية. البيانات خيالية بالكامل ومولَّدة داخل التطبيق — ليست من المصنف التجريبي ولا تُخلط ببياناتك التشغيلية. كل سجل موسوم «بيانات تدريب اصطناعية» ويمكن إزالته بالكامل بضغطة واحدة.',
          'To see the dashboards, gates and data-quality report working, you can load a synthetic training set. It is entirely fictional and generated in-app — it is not the Demo workbook’s data and it is never mixed with your operational records. Every row is stamped “Synthetic training data” and can be removed completely in one click.',
        )}
      </div>
      <div className="muted" style={{ marginBottom: 8 }}>
        {t('تُزرَع فيها ستة أخطاء متعمدة للتدريب على اكتشافها في تقرير جودة البيانات:',
          'Six data-quality errors are deliberately seeded so you can practise finding them in the DQ report:')}
      </div>
      <div className="tw">
        <table className="list">
          <thead><tr><th>{t('القاعدة', 'Rule')}</th><th>{t('أين', 'Where')}</th><th>{t('الخطأ', 'Error')}</th></tr></thead>
          <tbody>
            {SEEDED_ERRORS.map(e => (
              <tr key={e.rule}>
                <td className="mono">{e.rule}</td>
                <td className="muted">{e.where}</td>
                <td>{t(e.what.ar, e.what.en)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {err && <div className="mon-err" style={{ marginTop: 8 }}>⚠ {err}</div>}
      {result && (
        <div className="mon-synthetic-banner" style={{ marginTop: 10 }}>
          ✓ {t(`حُمِّلت ${result.total} سجل تدريب عبر ${result.facilities} مرافق و${result.months} أشهر.`,
            `Loaded ${result.total} training records across ${result.facilities} facilities and ${result.months} months.`)}
          {' '}{t('افتح اللوحات لرؤيتها.', 'Open the dashboards to see them.')}
        </div>
      )}
      <div className="mon-actions" style={{ paddingTop: 12 }}>
        <button className="btn secondary" disabled={busy}
          onClick={async () => {
            setBusy(true); setErr(null);
            try { setResult(await loadTrainingData(facilities, { by: 'demo user' })); }
            catch (e) { setErr(e.message); }
            setBusy(false);
          }}>
          🧪 {busy ? t('… جارٍ التحميل', 'Loading…') : t('حمّل بيانات التدريب', 'Load training data')}
        </button>
        {result && <button className="btn" onClick={() => location.reload()}>{t('تحديث الصفحة', 'Refresh to view')}</button>}
        <span className="muted">{t('لا يحدث هذا تلقائياً أبداً.', 'This never happens automatically.')}</span>
      </div>
    </div>
  );
}

function WorkflowCard({ t, config }) {
  const wf = config?.monthlyWorkflow || [];
  return (
    <div className="card">
      <h3>🗓️ {t('دورة العمل الشهرية', 'Monthly workflow')}</h3>
      <div className="tw">
        <table className="list">
          <tbody>
            {wf.map((s, i) => (
              <tr key={i} className={s.critical ? 'mon-row-critical' : ''}>
                <td style={{ whiteSpace: 'nowrap' }}><b>{t(`اليوم ${s.days}`, `Day ${s.days}`)}</b></td>
                <td>{t(s.ar, s.en)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ModuleSeparationCard({ t }) {
  return (
    <div className="card mon-separation">
      <h3>🔀 {t('علاقة هذا القسم بقسم التقييم', 'How this relates to the Assessments module')}</h3>
      <div className="tw">
        <table className="list">
          <thead><tr><th></th><th>{t('التقييمات (I-01/I-07)', 'Assessments (I-01/I-07)')}</th><th>{t('المتابعة والتحسين', 'Monitoring & Improvement')}</th></tr></thead>
          <tbody>
            <tr><td>{t('نوع البيانات', 'Data type')}</td><td>{t('لقطة جولة تقييم لمرة واحدة', 'One-time assessment-round snapshot')}</td><td>{t('بيانات تشغيلية شهرية وربعية', 'Operational monthly and quarterly data')}</td></tr>
            <tr><td>{t('بوابات السلامة', 'Safety gates')}</td><td>{t('ست بوابات (نموذج I-01)', 'Six gates (I-01 form)')}</td><td>{t('سبع بوابات (مصنف المتابعة)', 'Seven gates (monitoring workbook)')}</td></tr>
            <tr><td>{t('الجداول', 'Tables')}</td><td className="mono">facilityAssessments, exitInterviews</td><td className="mono">monthlyServiceReports, monitoring*</td></tr>
            <tr><td>{t('المشترك', 'Shared')}</td><td colSpan="2">{t('سجل المرفق في الدليل والإسناد فقط. لا يُحوَّل أحدهما إلى الآخر ولا تُدمج البوابتان.',
              'Only the directory facility record and provenance. Neither is converted into the other, and the two gate sets are never merged.')}</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
function MonthlyTab({ t, lang, facility, config }) {
  const [reports, setReports] = useState([]);
  const [editing, setEditing] = useState(null);
  const [mode, setMode] = useState('list');
  const refresh = () => listMonthlyReportsForFacility(facility.id).then(setReports);
  useEffect(() => { refresh(); }, [facility.id]);

  if (mode === 'form') {
    return <MonthlyReportForm t={t} lang={lang} facility={facility} config={config}
      existing={editing} allReports={reports}
      onDone={() => { setMode('list'); setEditing(null); refresh(); }}
      onCancel={() => { setMode('list'); setEditing(null); }} />;
  }

  return (
    <div className="card">
      <div className="mon-form-head">
        <h3 style={{ margin: 0 }}>🗓️ {t('التقارير الشهرية', 'Monthly reports')}</h3>
        <button className="btn" style={{ padding: '6px 14px' }} onClick={() => { setEditing(null); setMode('form'); }}>
          ＋ {t('تقرير جديد', 'New report')}</button>
      </div>
      <div className="muted" style={{ marginBottom: 8 }}>
        {t('حبيبة البيانات: مرفق واحد × شهر إبلاغ واحد. لا يُسمح بتقريرين نشطين للشهر نفسه.',
          'Grain: one facility × one reporting month. Two active reports for the same month are not allowed.')}
      </div>
      {!reports.length ? (
        <EmptyState title={t('لا تقارير لهذا المرفق.', 'No reports for this facility.')} />
      ) : (
        <div className="tw">
          <table className="list">
            <thead><tr>
              <th>{t('الشهر', 'Month')}</th><th>{t('الحالة', 'Status')}</th>
              <th>{t('زيارات', 'OPD visits')}</th><th>{t('التحقق', 'Verified')}</th><th></th>
            </tr></thead>
            <tbody>
              {reports.sort((a, b) => String(b.reportingMonth).localeCompare(String(a.reportingMonth))).map(r => (
                <tr key={r.id}>
                  <td><bdi>{r.reportingMonth}</bdi>{r.synthetic && <SyntheticBadge t={t} />}</td>
                  <td><StatusTag t={t} status={r.status} /></td>
                  <td className="num">{r.values?.Total_Outpatient_Visits ?? '—'}</td>
                  <td>{r.values?.Data_Verified || <span className="muted">—</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }}
                      onClick={() => { setEditing(r); setMode('form'); }}>
                      {r.status === 'draft' ? t('متابعة', 'Resume') : t('عرض', 'View')}</button>
                    {r.status === 'submitted' && (
                      <>
                        <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }}
                          onClick={async () => { await setReportStatus(r.id, 'verified', 'district reviewer'); refresh(); }}>
                          ✓ {t('تحقق', 'Verify')}</button>
                        <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--red-600)' }}
                          onClick={async () => { await setReportStatus(r.id, 'rejected', 'district reviewer', 'returned for correction'); refresh(); }}>
                          {t('رفض', 'Reject')}</button>
                      </>
                    )}
                    {r.status === 'draft' && (
                      <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--red-600)' }}
                        onClick={async () => { await deleteMonthlyReport(r.id); refresh(); }}>{t('حذف', 'Delete')}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
function AssessmentTab({ t, lang, facility, config, onRaiseAction }) {
  const [rounds, setRounds] = useState([]);
  const [round, setRound] = useState(null);
  const [sub, setSub] = useState('domains');
  const refresh = async () => {
    const rs = await listRoundsForFacility(facility.id);
    const ordered = rs.sort((a, b) => String(b.assessmentDate).localeCompare(String(a.assessmentDate)));
    setRounds(ordered);
    setRound(r => (r ? ordered.find(x => x.id === r.id) || ordered[0] : ordered[0]) || null);
  };
  useEffect(() => { refresh(); }, [facility.id]);

  return (
    <>
      <RoundManager t={t} facility={facility} rounds={rounds} selected={round}
        onCreated={async r => { await refresh(); setRound(r); }} onSelect={setRound} />
      <div className="chips no-print">
        {[['domains', 'المجالات', 'Domains'], ['workforce', 'الكوادر', 'Workforce'],
          ['medicines', 'الأدوية', 'Medicines'], ['equipment', 'التجهيزات', 'Equipment'],
          ['readiness', 'الجاهزية', 'Readiness']].map(([k, ar, en]) => (
          <button key={k} className={sub === k ? 'on' : ''} onClick={() => setSub(k)}>{t(ar, en)}</button>
        ))}
      </div>
      {sub === 'domains'
        ? <DomainAssessment t={t} lang={lang} facility={facility} round={round} onRoundChange={async () => refresh()} />
        : <EntryGrid t={t} lang={lang} facility={facility} kind={sub} roundId={round?.id ?? null} />}
    </>
  );
}

// ---------------------------------------------------------------------------
function ImportExport({ t, lang, facilities, config }) {
  const [csv, setCsv] = useState('');
  const [entity, setEntity] = useState('Monthly_Service_Data');
  const [dry, setDry] = useState(null);
  const [parsedRows, setParsedRows] = useState([]);
  const [batches, setBatches] = useState([]);
  const [mappings, setMappings] = useState([]);
  const [busy, setBusy] = useState(false);
  const [officer, setOfficer] = useState('');
  const [policy, setPolicy] = useState(DUPLICATE_POLICY.SKIP);
  const [commitResult, setCommitResult] = useState(null);
  const [commitErr, setCommitErr] = useState(null);

  const refresh = () => { listImportBatches().then(setBatches); listMappings().then(setMappings); };
  useEffect(() => { refresh(); }, []);

  // The commit gate: a clean dry run, a named officer, and every touched
  // facility mapping CONFIRMED by a reviewer. A suggestion is not enough.
  const neededCodes = dry ? [...new Set(dry.results.filter(r => r.accepted).map(r => r.workbookFacilityId))] : [];
  const unconfirmed = neededCodes.filter(code => !mappings.some(m =>
    m.workbookFacilityId === code && m.status === MAPPING_STATUS.CONFIRMED && m.facilityId));
  const blockers = [];
  if (!dry) blockers.push(t('شغّل التحقق الجاف أولاً.', 'Run the dry run first.'));
  else {
    if (dry.rejected > 0) blockers.push(t(`${dry.rejected} صف به أخطاء يجب حلها.`, `${dry.rejected} row(s) still have errors.`));
    if (dry.accepted === 0) blockers.push(t('لا صفوف مقبولة للاستيراد.', 'No rows are accepted for import.'));
    if (unconfirmed.length) blockers.push(t(`أكّد ربط المرفق: ${unconfirmed.join('، ')}`, `Confirm the facility mapping for: ${unconfirmed.join(', ')}`));
  }
  if (!officer.trim()) blockers.push(t('أدخل اسم الموظف المنفِّذ.', 'Enter the name of the officer performing the import.'));
  const canCommit = blockers.length === 0;

  function parseCsv(text) {
    const lines = text.trim().split(/\r?\n/);
    if (lines.length < 2) return [];
    const split = l => {
      const out = []; let cur = ''; let q = false;
      for (let i = 0; i < l.length; i++) {
        const c = l[i];
        if (q) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
        else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
      }
      out.push(cur); return out;
    };
    const head = split(lines[0]).map(h => h.trim());
    return lines.slice(1).map(l => {
      const cells = split(l);
      return Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? '').trim()]));
    });
  }

  async function runDry() {
    setBusy(true);
    const rows = parseCsv(csv);
    setParsedRows(rows); setCommitResult(null); setCommitErr(null);
    const reports = await listMonthlyReports();
    const result = dryRunImport({
      entity, rows, directoryFacilities: facilities, existingMappings: mappings,
      existingReports: reports, paperForm: monitoringSchema.paperForm, today: today(),
    });
    setDry(result);
    await recordImportBatch({ entity, dryRun: result, committed: false });
    refresh();
    setBusy(false);
  }

  return (
    <>
      <div className="card">
        <h3>🔁 {t('استيراد بيانات تشغيلية', 'Import operational data')}</h3>
        <div className="muted" style={{ marginBottom: 8 }}>
          {t('الاستيراد عملية صريحة بخطوتين: معاينة وتحقق جاف أولاً، ثم تأكيد. لا يُكتب أي سجل قبل التأكيد، ولا يُستورد المصنف التجريبي تلقائياً.',
            'Import is an explicit two-step process: preview and dry-run validation first, then confirmation. Nothing is written before you confirm, and the demo workbook is never imported automatically.')}
        </div>
        <div className="grid2">
          <div>
            <label>{t('الكيان', 'Entity')}</label>
            <select value={entity} onChange={e => { setEntity(e.target.value); setDry(null); }}>
              {['Monthly_Service_Data', 'Workforce', 'Medicines_Commodities', 'Equipment_Diagnostics', 'Service_Readiness']
                .map(e2 => <option key={e2} value={e2}>{e2}</option>)}
            </select>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
              {t('حبيبة البيانات:', 'Grain:')} {monitoringSchema.grains[entity]}
            </div>
          </div>
          <div>
            <label>{t('الأعمدة المتوقعة', 'Expected columns')}</label>
            <div className="mon-cols mono">{workbookColumns(monitoringSchema, entity).join(', ')}</div>
          </div>
        </div>
        <label style={{ marginTop: 10 }}>{t('الصق محتوى CSV', 'Paste CSV content')}</label>
        <textarea rows="6" value={csv} onChange={e => { setCsv(e.target.value); setDry(null); }}
          placeholder="Reporting_Month,Facility_ID,Total_Outpatient_Visits,…" />
        <div className="mon-actions" style={{ paddingTop: 10 }}>
          <button className="btn secondary" disabled={!csv.trim() || busy} onClick={runDry}>
            🔍 {t('تحقق جاف (لا يكتب شيئاً)', 'Dry run (writes nothing)')}
          </button>
          <button className="btn" disabled={!canCommit || busy}
            title={blockers.length ? blockers.join(' · ') : t('جاهز للتأكيد', 'Ready to commit')}
            onClick={async () => {
              setBusy(true); setCommitErr(null);
              try {
                const res = await commitImport({
                  entity, rows: parsedRows, dryRun: dry, facilities,
                  duplicatePolicy: policy, by: officer,
                });
                setCommitResult(res); setDry(null); setCsv(''); refresh();
              } catch (e) { setCommitErr(e.message); }
              setBusy(false);
            }}>
            ✓ {t('تأكيد الاستيراد', 'Confirm import')}{dry ? ` (${dry.accepted})` : ''}
          </button>
          <div style={{ minWidth: 180 }}>
            <input placeholder={t('اسم الموظف المنفِّذ', 'Officer performing the import')}
              value={officer} onChange={e => setOfficer(e.target.value)} />
          </div>
          <div style={{ minWidth: 210 }}>
            <select value={policy} onChange={e => setPolicy(e.target.value)}>
              <option value={DUPLICATE_POLICY.SKIP}>{t('التكرار: تخطٍّ', 'Duplicates: skip')}</option>
              <option value={DUPLICATE_POLICY.SUPERSEDE}>{t('التكرار: استبدال القديم', 'Duplicates: supersede existing')}</option>
            </select>
          </div>
        </div>
        {blockers.length > 0 && (
          <ul className="mon-blockers">
            {blockers.map((b, i) => <li key={i}>{b}</li>)}
          </ul>
        )}
        {commitErr && <div className="mon-err" style={{ marginTop: 8 }}>⚠ {commitErr}</div>}
        {commitResult && (
          <div className="mon-commit-ok">
            ✓ {t(`تم الاستيراد: ${commitResult.written} سجل مكتوب.`, `Import committed: ${commitResult.written} record(s) written.`)}
            {' '}{t('دفعة', 'Batch')} <span className="mono">{commitResult.batchId.slice(0, 8)}</span>
            <ul>
              {commitResult.outcomes.filter(o => o.outcome !== 'inserted' && o.outcome !== 'upserted').map((o, i) => (
                <li key={i}>{t('صف', 'Row')} {o.rowNumber}: <b>{o.outcome}</b>{o.reason ? ` — ${o.reason}` : ''}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {dry && (
        <div className="card">
          <h3>{t('نتيجة التحقق الجاف', 'Dry-run result')} — <span className="mono">{dry.entity}</span></h3>
          <div className="grid4" style={{ marginBottom: 10 }}>
            <div className="tile"><div className="num">{dry.rowsRead}</div><div className="lbl">{t('صفوف مقروءة', 'Rows read')}</div></div>
            <div className="tile"><div className="num" style={{ color: 'var(--green-700)' }}>{dry.accepted}</div><div className="lbl">{t('مقبولة', 'Accepted')}</div></div>
            <div className="tile"><div className="num" style={{ color: 'var(--red-600)' }}>{dry.rejected}</div><div className="lbl">{t('مرفوضة', 'Rejected')}</div></div>
            <div className="tile"><div className="num">{dry.skipped}</div><div className="lbl">{t('متخطّاة (صف المثال)', 'Skipped (placeholder)')}</div></div>
          </div>
          <div className="muted" style={{ marginBottom: 8 }}>
            <b>{t('لم يُكتب أي سجل.', 'No record was written.')}</b>{' '}
            {dry.needsMappingConfirmation > 0 && t(`${dry.needsMappingConfirmation} صف يحتاج تأكيد ربط المرفق.`,
              `${dry.needsMappingConfirmation} row(s) need facility-mapping confirmation.`)}
          </div>
          <div className="tw">
            <table className="list">
              <thead><tr>
                <th>{t('الصف', 'Row')}</th><th>{t('رمز المصنف', 'Workbook ID')}</th>
                <th>{t('الربط', 'Mapping')}</th><th>{t('الإجراء', 'Action')}</th><th>{t('الملاحظات', 'Issues')}</th>
              </tr></thead>
              <tbody>
                {dry.results.map(r => (
                  <tr key={r.rowNumber} className={r.action === 'reject' ? 'mon-row-dq-fail' : ''}>
                    <td className="num">{r.rowNumber}</td>
                    <td className="mono">{r.workbookFacilityId || '—'}</td>
                    <td>
                      {r.mapping ? <span className={`tag ${
                        r.mapping.status === MAPPING_STATUS.SUGGESTED ? 'blue'
                        : r.mapping.status === MAPPING_STATUS.CONFIRMED ? 'green' : 'red'}`}>
                        {r.mapping.status}</span> : '—'}
                      {r.mapping?.candidates?.length > 1 &&
                        <div className="muted">{r.mapping.candidates.length} {t('مرشح', 'candidates')}</div>}
                    </td>
                    <td><span className={`tag ${r.action === 'reject' ? 'red' : r.action === 'skip' ? 'grey' : r.action === 'conflict' ? 'amber' : 'green'}`}>{r.action}</span></td>
                    <td>{r.issues.map((i, k) => (
                      <div key={k} className={i.severity === 'error' ? 'mon-err' : 'muted'} style={{ fontSize: 11.5 }}>
                        <span className="mono">{i.code}</span> {i.message}</div>
                    ))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <MappingReview t={t} facilities={facilities} mappings={mappings} onChanged={refresh} />

      <div className="card">
        <h3>⬇ {t('التصدير', 'Export')}</h3>
        <div className="muted" style={{ marginBottom: 8 }}>
          {t('يحافظ التصدير المتوافق مع المصنف على أسماء الأعمدة وترتيبها كما في نسخة الإنتاج.',
            'The workbook-compatible export preserves the production template’s column names and order.')}
        </div>
        <div className="mon-actions">
          <button className="btn secondary" onClick={async () => {
            const reports = (await listMonthlyReports()).filter(r => r.status !== 'superseded');
            const codeFor = fid => facilities.find(f => f.id === fid)?.sourceFacilityCode || '';
            downloadCsv(`Monthly_Service_Data_${today()}.csv`,
              toCsv(monthlyReportsToWorkbookRows(reports, monitoringSchema, codeFor),
                workbookColumns(monitoringSchema, 'Monthly_Service_Data')));
          }}>{t('التقارير الشهرية (متوافق مع المصنف)', 'Monthly reports (workbook-compatible)')}</button>
          <button className="btn secondary" onClick={async () => {
            const acts = await listActions();
            downloadCsv(`Action_Plan_${today()}.csv`, toCsv(actionsToCsvRows(acts, { today: today() })));
          }}>{t('خطة الإجراءات', 'Action plan')}</button>
          <button className="btn secondary" onClick={async () => {
            const rows = await db.supervisionVisits.toArray();
            downloadCsv(`Supervision_Log_${today()}.csv`, toCsv(rows.map(v => ({
              Visit_Date: v.visitDate, facility_directory_id: v.facilityId,
              Supervisor_Name: v.supervisorName, Supervision_Level: v.supervisionLevel,
              Checklist_Score_Percent: v.checklistScorePercent, Key_Findings: v.keyFindings,
              Actions_Agreed: v.actionsAgreed, Linked_Action_ID: v.linkedActionId,
              Follow_Up_Due: v.followUpDue, Follow_Up_Done: v.followUpDone, Comments: v.comments,
            }))));
          }}>{t('سجل الإشراف', 'Supervision log')}</button>
        </div>
      </div>

      {batches.length > 0 && (
        <div className="card">
          <h3>{t('سجل دفعات الاستيراد', 'Import batch log')}</h3>
          <div className="tw">
            <table className="list">
              <thead><tr><th>{t('التاريخ', 'When')}</th><th>{t('الكيان', 'Entity')}</th><th>{t('الحالة', 'Status')}</th>
                <th>{t('مقروء/مقبول/مرفوض', 'Read / accepted / rejected')}</th></tr></thead>
              <tbody>
                {batches.slice(0, 10).map(b => (
                  <tr key={b.id}>
                    <td className="mono" style={{ fontSize: 11.5 }}>{b.createdAt.slice(0, 19).replace('T', ' ')}</td>
                    <td className="mono">{b.entity}</td>
                    <td><span className={`tag ${b.status === 'committed' ? 'green' : 'grey'}`}>{b.status}</span></td>
                    <td className="num">{b.rowsRead} / {b.accepted} / {b.rejected}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

function MappingReview({ t, facilities, mappings, onChanged }) {
  const [code, setCode] = useState('');
  const [proposal, setProposal] = useState(null);
  const [reviewer, setReviewer] = useState('');
  return (
    <div className="card">
      <h3>🔗 {t('مراجعة ربط المرافق', 'Facility mapping review')}</h3>
      <div className="muted" style={{ marginBottom: 8 }}>
        {t('رمز المصنف ليس هوية. الهوية هي سجل الدليل. لا يُدمج أي مرفق تلقائياً ولا تُخترع أي مطابقة ولا تُعدَّل بيانات الدليل.',
          'A workbook code is not an identity — the directory record is. No facility is ever auto-merged, no mapping is invented, and directory data is never modified.')}
      </div>
      <div className="grid4">
        <div style={{ gridColumn: 'span 2' }}>
          <label>{t('رمز المرفق في المصنف', 'Workbook Facility_ID')}</label>
          <input value={code} onChange={e => { setCode(e.target.value); setProposal(null); }} />
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end' }}>
          <button className="btn secondary" disabled={!code.trim()}
            onClick={() => setProposal(proposeFacilityMapping(code.trim(), facilities, mappings))}>
            {t('اقترح', 'Propose')}
          </button>
        </div>
        <div>
          <label>{t('اسم المراجع', 'Reviewer name')}</label>
          <input value={reviewer} onChange={e => setReviewer(e.target.value)} />
        </div>
      </div>
      {proposal && (
        <div className="mon-proposal">
          <div><b>{t('الحالة', 'Status')}:</b> <span className={`tag ${
            proposal.status === MAPPING_STATUS.SUGGESTED ? 'blue' : proposal.status === MAPPING_STATUS.CONFIRMED ? 'green' : 'red'}`}>
            {proposal.status}</span></div>
          <div className="muted">{proposal.reasons.join(' · ')}</div>
          {proposal.candidates.length > 0 && (
            <div className="tw" style={{ marginTop: 8 }}>
              <table className="list">
                <thead><tr><th>{t('مرشح من الدليل', 'Directory candidate')}</th><th>{t('جودة', 'Quality')}</th><th></th></tr></thead>
                <tbody>
                  {proposal.candidates.map(c => (
                    <tr key={c.facilityId}>
                      <td><b>{c.nameAr || c.nameEn}</b><div className="muted mono">{c.facilityId}</div></td>
                      <td>{c.dataQuality ? <span className="tag amber">{c.dataQuality}</span> : '—'}</td>
                      <td><button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }}
                        disabled={!reviewer.trim()}
                        onClick={async () => {
                          const rec = await upsertMapping(proposal);
                          await confirmMapping(rec.id, c.facilityId, reviewer.trim());
                          setProposal(null); setCode(''); onChanged();
                        }}>{t('تأكيد هذا', 'Confirm this')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!reviewer.trim() && <div className="mon-warn">{t('أدخل اسم المراجع لتأكيد الربط.', 'Enter a reviewer name to confirm a mapping.')}</div>}
        </div>
      )}
      {mappings.length > 0 && (
        <div className="tw" style={{ marginTop: 10 }}>
          <table className="list">
            <thead><tr><th>{t('رمز المصنف', 'Workbook ID')}</th><th>{t('مرفق الدليل', 'Directory facility')}</th>
              <th>{t('الحالة', 'Status')}</th><th>{t('أكّده', 'Confirmed by')}</th><th></th></tr></thead>
            <tbody>
              {mappings.map(m => (
                <tr key={m.id}>
                  <td className="mono">{m.workbookFacilityId}</td>
                  <td>{facilities.find(f => f.id === m.facilityId)?.nameAr || m.facilityId || '—'}</td>
                  <td><span className={`tag ${m.status === MAPPING_STATUS.CONFIRMED ? 'green' : m.status === MAPPING_STATUS.REJECTED ? 'grey' : 'amber'}`}>{m.status}</span></td>
                  <td className="muted">{m.confirmedBy || '—'}</td>
                  <td><button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={async () => { await rejectMapping(m.id, 'reviewer rejected'); onChanged(); }}>{t('رفض', 'Reject')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
function GovernedConfig({ t, config, onChanged }) {
  const [all, setAll] = useState([]);
  const [edit, setEdit] = useState(null);
  const [approver, setApprover] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState(null);
  const refresh = () => listConfigs().then(setAll);
  useEffect(() => { refresh(); }, []);
  if (!config) return null;

  return (
    <>
      <div className="card">
        <h3>⚙️ {t('الإعدادات المعتمدة', 'Governed configuration')}</h3>
        <div className="muted" style={{ marginBottom: 8 }}>
          {t('العتبات والأوزان والمستهدفات سياسة، لا ثوابت برمجية. أي تعديل يُحفظ مسودة ولا يُفعَّل إلا باعتماد موثّق. تحتفظ الحسابات السابقة بنسخة الإعداد المستخدمة وقتها.',
            'Thresholds, weights and targets are policy, not code constants. Any edit is saved as a draft and can only become active through a documented approval. Historic calculations keep the configuration version used at the time.')}
        </div>
        <div className="tw">
          <table className="list"><tbody>
            <tr><td>{t('النسخة النشطة', 'Active version')}</td><td className="mono">{config.configVersion}</td></tr>
            <tr><td>{t('الحالة', 'Status')}</td><td><span className="tag green">{config.approvalStatus}</span></td></tr>
            <tr><td>{t('تاريخ السريان', 'Effective date')}</td><td><bdi>{config.effectiveDate || '—'}</bdi></td></tr>
            <tr><td>{t('بصمة المصدر', 'Source hash')}</td><td className="mono" style={{ fontSize: 11 }}>{config.sourceHash}</td></tr>
            <tr><td>{t('عتبات التصنيف', 'RAG thresholds')}</td>
              <td>{t('أخضر', 'Green')} ≥{config.ragThresholds.green} · {t('أصفر', 'Yellow')} ≥{config.ragThresholds.yellow} · {t('برتقالي', 'Orange')} ≥{config.ragThresholds.orange}</td></tr>
          </tbody></table>
        </div>
      </div>

      <div className="card">
        <h3>{t('أوزان المجالات', 'Domain weights')}</h3>
        <div className="tw">
          <table className="list">
            <thead><tr><th>{t('المجال', 'Domain')}</th><th>{t('الوزن', 'Weight')}</th><th>{t('صف المصنف', 'Workbook row')}</th><th>{t('ملاحظة', 'Note')}</th></tr></thead>
            <tbody>
              {config.domains.map(d => (
                <tr key={d.id}>
                  <td><b>{t(d.labels.ar, d.labels.en)}</b></td>
                  <td>{edit ? <input style={{ width: 70 }} value={edit.weights[d.id] ?? d.weight}
                    onChange={e => setEdit({ ...edit, weights: { ...edit.weights, [d.id]: e.target.value } })} />
                    : <b className="num">{d.weight}</b>}</td>
                  <td className="muted num">{d.weightRow}</td>
                  <td className="muted" style={{ fontSize: 11.5 }}>{d.note ? t(d.note.ar, d.note.en) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mon-actions" style={{ paddingTop: 12 }}>
          {!edit && <button className="btn secondary" onClick={() => setEdit({ weights: {}, thresholds: {} })}>
            ✎ {t('أنشئ مسودة إعداد', 'Create a draft configuration')}</button>}
          {edit && (
            <>
              <button className="btn" onClick={async () => {
                const domains = config.domains.map(d => ({ ...d, weight: Number(edit.weights[d.id] ?? d.weight) }));
                await saveDraftConfig(config, { domains }, 'local weight scenario');
                setEdit(null); refresh();
              }}>💾 {t('حفظ كمسودة', 'Save as draft')}</button>
              <button className="btn ghost" onClick={() => setEdit(null)}>{t('إلغاء', 'Cancel')}</button>
            </>
          )}
        </div>
      </div>

      <div className="card">
        <h3>{t('نسخ الإعداد', 'Configuration versions')}</h3>
        {err && <div className="mon-err">⚠ {err}</div>}
        <div className="tw">
          <table className="list">
            <thead><tr><th>{t('النسخة', 'Version')}</th><th>{t('الحالة', 'Status')}</th>
              <th>{t('مشتقة من', 'Derived from')}</th><th>{t('الاعتماد', 'Approval')}</th><th></th></tr></thead>
            <tbody>
              {all.map(c => (
                <tr key={c.configVersion}>
                  <td className="mono" style={{ fontSize: 11.5 }}>{c.configVersion}</td>
                  <td><span className={`tag ${c.approvalStatus === 'active' ? 'green' : c.approvalStatus === 'draft' ? 'amber' : 'grey'}`}>{c.approvalStatus}</span></td>
                  <td className="mono muted" style={{ fontSize: 11 }}>{c.derivedFrom || '—'}</td>
                  <td className="muted">{c.approvedBy ? `${c.approvedBy} · ${String(c.approvedAt).slice(0, 10)}` : '—'}</td>
                  <td>
                    {c.approvalStatus === 'draft' && (
                      <div className="mon-approve">
                        <input placeholder={t('المعتمِد', 'Approver')} value={approver} onChange={e => setApprover(e.target.value)} />
                        <input placeholder={t('سبب موثّق (١٠ أحرف على الأقل)', 'Documented reason (10+ chars)')} value={reason} onChange={e => setReason(e.target.value)} />
                        <button className="btn" style={{ padding: '5px 12px', fontSize: 12 }}
                          onClick={async () => {
                            setErr(null);
                            try { await approveConfig(c.configVersion, { approvedBy: approver, reason }); setApprover(''); setReason(''); refresh(); onChanged(); }
                            catch (e) { setErr(e.message); }
                          }}>{t('اعتماد وتفعيل', 'Approve & activate')}</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
