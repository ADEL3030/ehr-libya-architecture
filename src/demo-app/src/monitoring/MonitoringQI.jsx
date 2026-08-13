import React, { useEffect, useMemo, useState } from 'react';
import { actionFlags } from './monitoring-engine.js';
import { StatusTag } from './MonitoringShared.jsx';
import {
  saveAction, deleteAction, listActionsForFacility, listActions,
  saveVisit, listVisitsForFacility, today, getActiveConfig,
} from './monitoring-store.js';

// Corrective action plan and supervision log — the workbook's Action_Plan and
// Supervision_Log sheets as an actionable QI workflow.

const BLANK = {
  problem: '', indicator: '', baseline: '', target: '', rootCause: '', intervention: '',
  responsiblePerson: '', responsibleLevel: '', requiredResources: '', budgetConfirmed: '',
  startDate: today(), dueDate: '', completionPercentage: '', verificationMethod: '',
  verificationDate: '', supervisorComments: '', evidenceLink: '', escalationRequired: '',
  criticalGate: null,
};

function FlagChips({ t, flags }) {
  const items = [
    flags.overdue && { cls: 'red', ar: `متأخر ${flags.daysOverdue} يوم`, en: `OVERDUE ${flags.daysOverdue}d` },
    flags.noOwner && { cls: 'amber', ar: 'بلا مسؤول', en: 'NO OWNER' },
    flags.noTarget && { cls: 'amber', ar: 'بلا مستهدف', en: 'NO TARGET' },
    flags.noBudget && { cls: 'amber', ar: 'بلا ميزانية', en: 'NO BUDGET' },
    flags.repeatProblem && { cls: 'orange', ar: 'مشكلة متكررة', en: 'REPEAT' },
    flags.open && { cls: 'blue', ar: 'مفتوح', en: 'OPEN' },
  ].filter(Boolean);
  if (!items.length) return <span className="muted">—</span>;
  return <>{items.map((i, k) => <span key={k} className={`tag ${i.cls}`}>{t(i.ar, i.en)}</span>)}</>;
}

export function ActionPlan({ t, lang, facility, config, prefill, onPrefillUsed }) {
  const [actions, setActions] = useState([]);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = () => listActionsForFacility(facility.id).then(setActions);
  useEffect(() => { refresh(); }, [facility.id]);
  useEffect(() => {
    if (prefill) { setForm({ ...BLANK, ...prefill }); onPrefillUsed?.(); }
  }, [prefill]);

  const statuses = config?.lists?.L_ActStatus || ['Not started', 'In progress', 'Completed', 'Verified', 'Cancelled'];
  const levels = config?.lists?.L_RespLevel || ['Facility', 'District', 'Region', 'National'];
  const priorProblems = actions.map(a => a.problem);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  async function save() {
    setBusy(true);
    await saveAction({ id: form.id, facility, action: form, status: form.status || 'Not started' });
    setForm(null); setBusy(false); refresh();
  }

  return (
    <>
      <div className="card">
        <div className="mon-form-head">
          <h3 style={{ margin: 0 }}>🛠️ {t('خطة الإجراءات التصحيحية', 'Corrective action plan')}</h3>
          {!form && <button className="btn" style={{ padding: '6px 14px' }} onClick={() => setForm({ ...BLANK })}>
            ＋ {t('إجراء جديد', 'New action')}
          </button>}
        </div>
        {!actions.length && !form && (
          <div className="muted">{t('لا إجراءات مسجّلة لهذا المرفق.', 'No actions recorded for this facility.')}</div>
        )}
        {actions.length > 0 && (
          <div className="tw">
            <table className="list">
              <thead><tr>
                <th>{t('الرمز', 'ID')}</th><th>{t('المشكلة', 'Problem')}</th>
                <th>{t('المسؤول', 'Owner')}</th><th>{t('الاستحقاق', 'Due')}</th>
                <th>{t('الحالة', 'Status')}</th><th>{t('الإنجاز', 'Done')}</th>
                <th>{t('الإشارات', 'Flags')}</th><th></th>
              </tr></thead>
              <tbody>
                {actions.map(a => {
                  const f = actionFlags(a, { today: today(), priorProblems: priorProblems.filter(p => p !== a.problem).concat(actions.filter(x => x.id !== a.id).map(x => x.problem)) });
                  return (
                    <tr key={a.id} className={f.overdue ? 'mon-row-overdue' : ''}>
                      <td className="mono">{a.actionId}{a.criticalGate && <div><span className="tag critical">⛔ {t('حرِج', 'CRITICAL')}</span></div>}</td>
                      <td><b>{a.problem || '—'}</b>{a.indicator && <div className="muted">{a.indicator}</div>}</td>
                      <td>{a.responsiblePerson || <span className="muted">—</span>}<div className="muted">{a.responsibleLevel}</div></td>
                      <td><bdi>{a.dueDate || '—'}</bdi></td>
                      <td>{a.status}</td>
                      <td className="num">{a.completionPercentage ? `${a.completionPercentage}%` : '—'}</td>
                      <td><FlagChips t={t} flags={f} /></td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setForm({ ...a })}>{t('تحرير', 'Edit')}</button>
                        <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--red-600)' }}
                          onClick={async () => { await deleteAction(a.id); refresh(); }}>{t('حذف', 'Delete')}</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {form && (
        <div className="card">
          <h3>{form.id ? t('تحرير الإجراء', 'Edit action') : t('إجراء تصحيحي جديد', 'New corrective action')}</h3>
          {form.criticalGate && (
            <div className="mon-critical" style={{ marginBottom: 10 }}>
              ⛔ <b>{t('ناتج عن إخفاق بوابة سلامة', 'Raised from a failed safety gate')}: {form.criticalGate}</b>
              <div>{t('الإطار الزمني المتوقع: ٤٨ ساعة.', 'Expected response window: 48 hours.')}{' '}
                {t('لا يُرسل التطبيق أي تنبيه خارجي.', 'The app sends no external alert.')}</div>
            </div>
          )}
          <div className="grid2">
            <div><label>{t('المشكلة', 'Problem')} *</label><input value={form.problem} onChange={e => set('problem', e.target.value)} /></div>
            <div><label>{t('المؤشر', 'Indicator')}</label><input value={form.indicator} onChange={e => set('indicator', e.target.value)} /></div>
          </div>
          <div className="grid4" style={{ marginTop: 8 }}>
            <div><label>{t('خط الأساس', 'Baseline')}</label><input value={form.baseline} onChange={e => set('baseline', e.target.value)} /></div>
            <div><label>{t('المستهدف', 'Target')}</label><input value={form.target} onChange={e => set('target', e.target.value)} /></div>
            <div><label>{t('تاريخ البدء', 'Start date')}</label><input type="date" value={form.startDate} onChange={e => set('startDate', e.target.value)} /></div>
            <div><label>{t('تاريخ الاستحقاق', 'Due date')}</label><input type="date" value={form.dueDate} onChange={e => set('dueDate', e.target.value)} /></div>
          </div>
          <div className="grid2" style={{ marginTop: 8 }}>
            <div><label>{t('السبب الجذري', 'Root cause')}</label><textarea rows="2" value={form.rootCause} onChange={e => set('rootCause', e.target.value)} /></div>
            <div><label>{t('التدخل', 'Intervention')}</label><textarea rows="2" value={form.intervention} onChange={e => set('intervention', e.target.value)} /></div>
          </div>
          <div className="grid4" style={{ marginTop: 8 }}>
            <div><label>{t('المسؤول', 'Responsible person')}</label><input value={form.responsiblePerson} onChange={e => set('responsiblePerson', e.target.value)} /></div>
            <div><label>{t('مستوى المسؤولية', 'Responsible level')}</label>
              <select value={form.responsibleLevel} onChange={e => set('responsibleLevel', e.target.value)}>
                <option value="">—</option>{levels.map(l => <option key={l} value={l}>{l}</option>)}
              </select></div>
            <div><label>{t('الموارد المطلوبة', 'Required resources')}</label><input value={form.requiredResources} onChange={e => set('requiredResources', e.target.value)} /></div>
            <div><label>{t('تأكيد الميزانية', 'Budget confirmed')}</label>
              <select value={form.budgetConfirmed} onChange={e => set('budgetConfirmed', e.target.value)}>
                <option value="">—</option><option value="Yes">{t('نعم', 'Yes')}</option><option value="No">{t('لا', 'No')}</option>
              </select></div>
          </div>
          <div className="grid4" style={{ marginTop: 8 }}>
            <div><label>{t('الحالة', 'Status')}</label>
              <select value={form.status || 'Not started'} onChange={e => set('status', e.target.value)}>
                {statuses.map(s => <option key={s} value={s}>{s}</option>)}
              </select></div>
            <div><label>{t('نسبة الإنجاز', 'Completion %')}</label>
              <input inputMode="numeric" value={form.completionPercentage} onChange={e => set('completionPercentage', e.target.value.replace(/[^\d]/g, ''))} /></div>
            <div><label>{t('طريقة التحقق', 'Verification method')}</label><input value={form.verificationMethod} onChange={e => set('verificationMethod', e.target.value)} /></div>
            <div><label>{t('تاريخ التحقق', 'Verification date')}</label><input type="date" value={form.verificationDate} onChange={e => set('verificationDate', e.target.value)} /></div>
          </div>
          <div className="grid4" style={{ marginTop: 8 }}>
            <div style={{ gridColumn: 'span 2' }}><label>{t('ملاحظات المشرف', 'Supervisor comments')}</label>
              <input value={form.supervisorComments} onChange={e => set('supervisorComments', e.target.value)} /></div>
            <div><label>{t('رابط الدليل', 'Evidence link')}</label><input value={form.evidenceLink} onChange={e => set('evidenceLink', e.target.value)} /></div>
            <div><label>{t('يتطلب تصعيداً', 'Escalation required')}</label>
              <select value={form.escalationRequired} onChange={e => set('escalationRequired', e.target.value)}>
                <option value="">—</option><option value="Yes">{t('نعم', 'Yes')}</option><option value="No">{t('لا', 'No')}</option>
              </select></div>
          </div>
          <div className="mon-flags-preview">
            {t('الإشارات التلقائية:', 'Automatic flags:')} <FlagChips t={t} flags={actionFlags({ ...form, status: form.status || 'Not started' }, { today: today(), priorProblems })} />
          </div>
          <div className="mon-actions" style={{ paddingTop: 12 }}>
            <button className="btn" disabled={busy || !form.problem.trim()} onClick={save}>💾 {t('حفظ', 'Save')}</button>
            <button className="btn ghost" onClick={() => setForm(null)}>{t('إلغاء', 'Cancel')}</button>
          </div>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
const BLANK_VISIT = {
  visitDate: today(), supervisorName: '', supervisionLevel: '', checklistScorePercent: '',
  keyFindings: '', actionsAgreed: '', linkedActionId: '', followUpDue: '', followUpDone: '', comments: '',
};

export function SupervisionLog({ t, facility, config }) {
  const [visits, setVisits] = useState([]);
  const [actions, setActions] = useState([]);
  const [form, setForm] = useState(null);
  const refresh = () => {
    listVisitsForFacility(facility.id).then(setVisits);
    listActionsForFacility(facility.id).then(setActions);
  };
  useEffect(() => { refresh(); }, [facility.id]);
  const levels = config?.lists?.L_RespLevel || ['Facility', 'District', 'Region', 'National'];
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  return (
    <>
      <div className="card">
        <div className="mon-form-head">
          <h3 style={{ margin: 0 }}>👥 {t('سجل الإشراف الداعم', 'Supportive supervision log')}</h3>
          {!form && <button className="btn" style={{ padding: '6px 14px' }} onClick={() => setForm({ ...BLANK_VISIT })}>
            ＋ {t('زيارة جديدة', 'New visit')}</button>}
        </div>
        {!visits.length && !form && <div className="muted">{t('لا زيارات مسجّلة.', 'No visits recorded.')}</div>}
        {visits.length > 0 && (
          <div className="tw">
            <table className="list">
              <thead><tr>
                <th>{t('التاريخ', 'Date')}</th><th>{t('المشرف', 'Supervisor')}</th><th>{t('المستوى', 'Level')}</th>
                <th>{t('درجة القائمة', 'Checklist')}</th><th>{t('إجراء مرتبط', 'Linked action')}</th>
                <th>{t('المتابعة', 'Follow-up')}</th><th></th>
              </tr></thead>
              <tbody>
                {visits.sort((a, b) => String(b.visitDate).localeCompare(String(a.visitDate))).map(v => (
                  <tr key={v.id}>
                    <td><bdi>{v.visitDate}</bdi></td>
                    <td>{v.supervisorName || '—'}</td>
                    <td>{v.supervisionLevel || '—'}</td>
                    <td className="num">{v.checklistScorePercent ? `${v.checklistScorePercent}%` : '—'}</td>
                    <td className="mono">{v.linkedActionId || '—'}</td>
                    <td>
                      {v.followUpDue ? <bdi>{v.followUpDue}</bdi> : '—'}
                      {v.followUpDone && <span className="tag green" style={{ marginInlineStart: 6 }}>✓</span>}
                      {v.followUpDue && !v.followUpDone && v.followUpDue < today() &&
                        <span className="tag red" style={{ marginInlineStart: 6 }}>{t('متأخر', 'overdue')}</span>}
                    </td>
                    <td><button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setForm({ ...v })}>{t('تحرير', 'Edit')}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {form && (
        <div className="card">
          <h3>{form.id ? t('تحرير الزيارة', 'Edit visit') : t('زيارة إشراف جديدة', 'New supervision visit')}</h3>
          <div className="grid4">
            <div><label>{t('تاريخ الزيارة', 'Visit date')}</label><input type="date" value={form.visitDate} onChange={e => set('visitDate', e.target.value)} /></div>
            <div><label>{t('اسم المشرف', 'Supervisor name')}</label><input value={form.supervisorName} onChange={e => set('supervisorName', e.target.value)} /></div>
            <div><label>{t('مستوى الإشراف', 'Supervision level')}</label>
              <select value={form.supervisionLevel} onChange={e => set('supervisionLevel', e.target.value)}>
                <option value="">—</option>{levels.map(l => <option key={l} value={l}>{l}</option>)}
              </select></div>
            <div><label>{t('درجة قائمة التحقق %', 'Checklist score %')}</label>
              <input inputMode="numeric" value={form.checklistScorePercent} onChange={e => set('checklistScorePercent', e.target.value.replace(/[^\d]/g, ''))} /></div>
          </div>
          <div className="grid2" style={{ marginTop: 8 }}>
            <div><label>{t('أبرز الملاحظات', 'Key findings')}</label><textarea rows="2" value={form.keyFindings} onChange={e => set('keyFindings', e.target.value)} /></div>
            <div><label>{t('الإجراءات المتفق عليها', 'Actions agreed')}</label><textarea rows="2" value={form.actionsAgreed} onChange={e => set('actionsAgreed', e.target.value)} /></div>
          </div>
          <div className="grid4" style={{ marginTop: 8 }}>
            <div><label>{t('إجراء تصحيحي مرتبط', 'Linked corrective action')}</label>
              <select value={form.linkedActionId} onChange={e => set('linkedActionId', e.target.value)}>
                <option value="">—</option>
                {actions.map(a => <option key={a.id} value={a.actionId}>{a.actionId} — {a.problem?.slice(0, 40)}</option>)}
              </select></div>
            <div><label>{t('المتابعة مستحقة', 'Follow-up due')}</label><input type="date" value={form.followUpDue} onChange={e => set('followUpDue', e.target.value)} /></div>
            <div><label>{t('المتابعة تمت', 'Follow-up done')}</label><input type="date" value={form.followUpDone} onChange={e => set('followUpDone', e.target.value)} /></div>
            <div><label>{t('ملاحظات', 'Comments')}</label><input value={form.comments} onChange={e => set('comments', e.target.value)} /></div>
          </div>
          <div className="mon-actions" style={{ paddingTop: 12 }}>
            <button className="btn" disabled={!form.visitDate}
              onClick={async () => { await saveVisit({ id: form.id, facility, visit: form }); setForm(null); refresh(); }}>
              💾 {t('حفظ', 'Save')}
            </button>
            <button className="btn ghost" onClick={() => setForm(null)}>{t('إلغاء', 'Cancel')}</button>
          </div>
        </div>
      )}
    </>
  );
}
