import React, { useEffect, useMemo, useState } from 'react';
import budgetModel from './data/budget-model.json';
import { assessmentManifest, saveBudgetScenario, listBudgetScenarios, deleteBudgetScenario } from './assessment-store.js';

const OPTION_KEYS = { Hybrid: 'hybrid', Census: 'census', 'Sample-only': 'sampleOnly' };
const usd = n => (n === null || n === undefined || Number.isNaN(n)) ? '—'
  : '$' + Math.round(n).toLocaleString('en-US');
const pct = n => (n === null || n === undefined) ? '—' : `${Math.round(n * 1000) / 10}%`;

const PHASE_LINE = /^\d+\.\s/;

/**
 * Recompute the eight phase lines for an option with local multipliers applied.
 * The imported baseline is never mutated — a scenario is a set of multipliers
 * over it, exactly like the workbook's own Sensitivity sheet.
 */
export function computeScenario(model, optionLabel, multipliers = {}) {
  const key = OPTION_KEYS[optionLabel] || 'hybrid';
  const phases = model.modelLines.filter(l => PHASE_LINE.test(l.label));
  const contingencyLine = model.modelLines.find(l => /^8\.\s*Contingency/i.test(l.label));
  const contingencyRate = (() => {
    const d = model.drivers.find(x => /Contingency/i.test(x.label));
    return d?.isPercent ? d.value : 0.1;
  })();
  const adjusted = phases.map(l => {
    const base = l[key];
    const m = multipliers[l.label] ?? 1;
    return { label: l.label, base, multiplier: m, amount: base === null ? null : base * m, formula: l.formula };
  });
  const subtotal = adjusted.reduce((a, l) => a + (l.amount ?? 0), 0);
  const contingency = subtotal * contingencyRate;
  const total = subtotal + contingency;
  const facilities = model.modelLines.find(l => /^Facilities visited/i.test(l.label))?.[key] ?? null;
  return {
    option: optionLabel, phases: adjusted, subtotal, contingencyRate, contingency, total,
    facilities, costPerFacility: facilities ? total / facilities : null,
    baselineTotal: contingencyLine ? null : null,
  };
}

export default function BudgetPage({ t, lang }) {
  const model = budgetModel;
  const [option, setOption] = useState(model.selectedOptionInWorkbook || 'Hybrid');
  const [editing, setEditing] = useState(false);
  const [multipliers, setMultipliers] = useState({});
  const [name, setName] = useState('');
  const [scenarios, setScenarios] = useState([]);

  useEffect(() => { listBudgetScenarios().then(setScenarios); }, []);

  const baseline = useMemo(() => computeScenario(model, option, {}), [model, option]);
  const current = useMemo(() => computeScenario(model, option, multipliers), [model, option, multipliers]);
  const dirty = Object.values(multipliers).some(m => m !== 1);

  const totalRow = model.modelLines.find(l => /^TOTAL$/i.test(l.label));
  const key = OPTION_KEYS[option];

  return (
    <>
      <div className="card">
        <h2>💵 {t('ميزانية التقييم — نموذج تخطيطي', 'Assessment budget — planning model')}</h2>
        <div className="asm-indicative">
          ⚠️ <b>{t('تقدير تخطيطي استرشادي', 'Indicative planning estimate')}</b> — {t(
            'كل مبلغ هنا يتطلب التحقق من خلال المشتريات وموافقة اللجنة التوجيهية. هذه الصفحة ليست نظام اعتماد مالي.',
            'Every amount requires procurement verification and steering-committee approval. This page is not a financial approval system.',
          )}
        </div>
        <div className="muted">
          {t('العملة: دولار أمريكي.', 'Currency: US dollars.')}{' '}
          {t('المصدر:', 'Source:')} <span className="mono">{assessmentManifest.artifacts.budget.fileName}</span>
          {' · '}SHA-256 <span className="mono">{assessmentManifest.artifacts.budget.sha256.slice(0, 12)}…</span>
        </div>
      </div>

      <div className="card">
        <h3>{t('خيارات التصميم الثلاثة (من المصنف، دون تعديل)', 'The three design options (from the workbook, unmodified)')}</h3>
        <div className="grid2">
          {model.options.map(o => {
            const k = OPTION_KEYS[o];
            const tot = totalRow?.[k];
            const fac = model.modelLines.find(l => /^Facilities visited/i.test(l.label))?.[k];
            const cpf = model.modelLines.find(l => /^Cost per facility/i.test(l.label))?.[k];
            const months = model.modelLines.find(l => /^Field duration \(months\)/i.test(l.label))?.[k];
            return (
              <button key={o} type="button" className={`asm-option${option === o ? ' on' : ''}`}
                onClick={() => { setOption(o); setMultipliers({}); }}>
                <div className="asm-option-head">
                  <b>{o}</b>
                  {option === o && <span className="tag green">{t('محدد', 'selected')}</span>}
                </div>
                <div className="num big">{usd(tot)}</div>
                <div className="muted">
                  {fac?.toLocaleString()} {t('مرفق', 'facilities')} · {usd(cpf)}/{t('مرفق', 'facility')} · {months} {t('شهر ميداني', 'field months')}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="card">
        <h3>{t('الافتراضات ومحركات التكلفة', 'Assumptions & cost drivers')}</h3>
        <div className="muted" style={{ marginBottom: 8 }}>
          {t('كما وردت في ورقة الافتراضات. تُستبدل بقيم متحقَّقة من المشتريات قبل أي تقديم.',
            'As they appear in the Assumptions sheet. Replace with procurement-verified values before any submission.')}
        </div>
        <div className="tw">
          <table className="list">
            <thead><tr><th>{t('المحرك', 'Driver')}</th><th>{t('القيمة', 'Value')}</th><th>{t('صف المصدر', 'Source row')}</th></tr></thead>
            <tbody>
              {model.drivers.map(d => (
                <tr key={d.sourceRow}>
                  <td>{d.label}</td>
                  <td className="num"><b>{d.raw}</b></td>
                  <td className="muted num">{d.sourceRow}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3>{t('زيارات المرافق حسب المستوى', 'Facility visits by level')}</h3>
        <div className="tw">
          <table className="list">
            <thead><tr>
              <th>{t('المستوى', 'Level')}</th><th>Hybrid</th><th>Census</th><th>Sample-only</th>
              <th>{t('أيام الزيارة', 'Visit days')}</th>
            </tr></thead>
            <tbody>
              {model.levelVisits.map(l => (
                <tr key={l.sourceRow}>
                  <td>{l.level}</td>
                  <td className="num">{l.hybrid?.toLocaleString() ?? '—'}</td>
                  <td className="num">{l.census?.toLocaleString() ?? '—'}</td>
                  <td className="num">{l.sampleOnly?.toLocaleString() ?? '—'}</td>
                  <td className="num">{l.visitDays ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0 }}>{t('ملخص الميزانية —', 'Budget summary —')} {option}</h3>
          <span className="spacer" style={{ flex: 1 }} />
          {!editing && (
            <button className="btn secondary" style={{ padding: '6px 14px' }} onClick={() => setEditing(true)}>
              ✎ {t('أنشئ سيناريو تخطيطي محلي', 'Create a local planning scenario')}
            </button>
          )}
          {editing && (
            <button className="btn ghost" style={{ padding: '6px 14px' }}
              onClick={() => { setEditing(false); setMultipliers({}); setName(''); }}>
              {t('إلغاء', 'Cancel')}
            </button>
          )}
        </div>
        {editing && (
          <div className="muted" style={{ marginTop: 6 }}>
            {t('يُطبَّق السيناريو كمُعاملات على خط الأساس المستورد ولا يعدّله إطلاقاً.',
              'A scenario applies multipliers over the imported baseline and never modifies it.')}
          </div>
        )}
        <div className="tw" style={{ marginTop: 10 }}>
          <table className="list">
            <thead><tr>
              <th>{t('المرحلة', 'Phase')}</th>
              <th>{t('خط الأساس', 'Baseline')}</th>
              {editing && <th>{t('مُعامل', 'Multiplier')}</th>}
              {dirty && <th>{t('السيناريو', 'Scenario')}</th>}
              <th>{t('% من الإجمالي', '% of total')}</th>
            </tr></thead>
            <tbody>
              {current.phases.map((p, i) => (
                <tr key={p.label}>
                  <td><b>{p.label}</b><div className="muted" style={{ fontSize: 11.5 }}>{p.formula}</div></td>
                  <td className="num">{usd(baseline.phases[i].amount)}</td>
                  {editing && (
                    <td>
                      <input inputMode="decimal" style={{ width: 80 }} value={multipliers[p.label] ?? 1}
                        onChange={e => {
                          const v = Number(e.target.value);
                          setMultipliers({ ...multipliers, [p.label]: Number.isFinite(v) && v >= 0 ? v : 1 });
                        }} />
                    </td>
                  )}
                  {dirty && <td className="num"><b>{usd(p.amount)}</b></td>}
                  <td className="num">{current.total ? pct(p.amount / current.total) : '—'}</td>
                </tr>
              ))}
              <tr>
                <td><b>{t('المجموع الفرعي', 'Subtotal')}</b></td>
                <td className="num">{usd(baseline.subtotal)}</td>
                {editing && <td />}
                {dirty && <td className="num"><b>{usd(current.subtotal)}</b></td>}
                <td />
              </tr>
              <tr>
                <td><b>{t('الاحتياطي', 'Contingency')}</b> <span className="muted">({pct(current.contingencyRate)})</span></td>
                <td className="num">{usd(baseline.contingency)}</td>
                {editing && <td />}
                {dirty && <td className="num"><b>{usd(current.contingency)}</b></td>}
                <td />
              </tr>
              <tr className="asm-total">
                <td><b>{t('الإجمالي', 'TOTAL')}</b></td>
                <td className="num"><b>{usd(baseline.total)}</b></td>
                {editing && <td />}
                {dirty && <td className="num"><b>{usd(current.total)}</b></td>}
                <td className="num">
                  {dirty && baseline.total ? (
                    <span className={current.total >= baseline.total ? 'asm-down' : 'asm-up'}>
                      {current.total >= baseline.total ? '▲' : '▼'} {usd(Math.abs(current.total - baseline.total))}
                    </span>
                  ) : '100%'}
                </td>
              </tr>
              <tr>
                <td>{t('التكلفة لكل مرفق', 'Cost per facility visited')}</td>
                <td className="num">{usd(baseline.costPerFacility)}</td>
                {editing && <td />}
                {dirty && <td className="num"><b>{usd(current.costPerFacility)}</b></td>}
                <td />
              </tr>
            </tbody>
          </table>
        </div>
        {editing && (
          <div className="asm-actions" style={{ paddingTop: 12 }}>
            <input placeholder={t('اسم السيناريو', 'Scenario name')} value={name}
              onChange={e => setName(e.target.value)} style={{ maxWidth: 280 }} />
            <button className="btn" disabled={!name.trim()}
              onClick={async () => {
                await saveBudgetScenario({ name: name.trim(), option, overrides: multipliers, computed: {
                  subtotal: current.subtotal, contingency: current.contingency, total: current.total,
                  costPerFacility: current.costPerFacility,
                } });
                setScenarios(await listBudgetScenarios());
                setEditing(false); setMultipliers({}); setName('');
              }}>
              💾 {t('احفظ السيناريو محلياً', 'Save scenario locally')}
            </button>
          </div>
        )}
      </div>

      <div className="card">
        <h3>{t('توزيع مصادر التمويل (من المصنف)', 'Funding-source allocation (from the workbook)')}</h3>
        <div className="tw">
          <table className="list">
            <thead><tr><th>{t('المصدر', 'Source')}</th><th>{t('الحصة', 'Share')}</th><th>{t('المبلغ', 'Amount')}</th></tr></thead>
            <tbody>
              {model.funding.map(f => (
                <tr key={f.sourceRow}>
                  <td>{f.source}</td>
                  <td className="num">{pct(f.share)}</td>
                  <td className="num">{usd(f.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3>{t('تحليل الحساسية (من المصنف)', 'Sensitivity analysis (from the workbook)')}</h3>
        <div className="tw">
          <table className="list">
            <thead><tr>
              <th>{t('المحرك', 'Driver scaled')}</th>
              {model.sensitivity.columns.map(c => <th key={c} className="num">{c}</th>)}
            </tr></thead>
            <tbody>
              {model.sensitivity.rows.map(r => (
                <tr key={r.sourceRow}>
                  <td>{r.driver}</td>
                  {r.values.map((v, i) => <td key={i} className="num">{usd(v)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="muted" style={{ marginTop: 8 }}>
          {t('قراءة المصنف: العمل الميداني هو المهيمن — خفضه ٢٠٪ يحرّك الإجمالي أكثر من أي بند آخر.',
            'The workbook’s own reading: fieldwork dominates — a 20% saving there moves the total more than any other line.')}
        </div>
      </div>

      {scenarios.length > 0 && (
        <div className="card">
          <h3>{t('السيناريوهات المحفوظة محلياً', 'Locally saved scenarios')}</h3>
          <div className="tw">
            <table className="list">
              <thead><tr>
                <th>{t('الاسم', 'Name')}</th><th>{t('الخيار', 'Option')}</th><th>{t('الإجمالي', 'Total')}</th>
                <th>{t('أُنشئ', 'Created')}</th><th></th>
              </tr></thead>
              <tbody>
                {scenarios.map(s => (
                  <tr key={s.id}>
                    <td><b>{s.name}</b></td>
                    <td>{s.option}</td>
                    <td className="num">{usd(s.computed?.total)} <span className="tag amber">{t('استرشادي', 'indicative')}</span></td>
                    <td className="muted"><bdi>{s.createdAt?.slice(0, 10)}</bdi></td>
                    <td>
                      <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--red-600)' }}
                        onClick={async () => { await deleteBudgetScenario(s.id); setScenarios(await listBudgetScenarios()); }}>
                        {t('حذف', 'Delete')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card">
        <h3>{t('ملاحظات المصنف', 'Workbook notes')}</h3>
        <ul className="asm-warnlist">{model.readMe.slice(1).map((r, i) => <li key={i}>{r}</li>)}</ul>
      </div>
    </>
  );
}
