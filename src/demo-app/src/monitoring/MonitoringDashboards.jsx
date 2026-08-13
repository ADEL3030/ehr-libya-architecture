import React, { useEffect, useMemo, useState } from 'react';
import { db } from '../db.js';
import { NA, isNumeric, actionFlags, ratio } from './monitoring-engine.js';
import { RagBadge, Score, GateTable, DqBadge, CriticalBanner, EmptyState, SyntheticBadge } from './MonitoringShared.jsx';
import { scorecardToCsvRow, toCsv } from './monitoring-data.js';
import {
  computeAndStoreScorecard, listActions, listMonthlyReports, listVisits,
  monitoringManifest, monitoringDictionary, downloadCsv, today, getCleanDataCoverage,
} from './monitoring-store.js';

// Four dashboards mirroring the workbook's information architecture:
// National → Regional → District/municipality → Facility scorecard.
// Every aggregate shows its denominator, and nothing is shown for facilities
// with no submitted data.

const mean = arr => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : NA);

function KpiTile({ label, value, suffix = '', t, denom = null, danger = false }) {
  return (
    <div className="tile">
      <div className="num" style={danger && isNumeric(value) && value > 0 ? { color: 'var(--red-600)' } : undefined}>
        <Score value={value} suffix={suffix} t={t} />
      </div>
      <div className="lbl">{label}{denom !== null && <><br /><span className="muted">{t('من', 'of')} {denom}</span></>}</div>
    </div>
  );
}

export default function MonitoringDashboards({ t, lang, facilities, config, level, onLevelChange }) {
  const [cards, setCards] = useState([]);
  const [actions, setActions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [coverage, setCoverage] = useState(null);
  const [sel, setSel] = useState({ region: '', district: '', facilityId: '' });

  useEffect(() => {
    (async () => {
      setLoading(true);
      // Only facilities that actually carry monitoring data get a scorecard.
      const withData = new Set();
      for (const t2 of [db.monthlyServiceReports, db.monitoringAssessmentRounds, db.workforceRecords,
        db.medicineCommodityRecords, db.equipmentDiagnosticRecords, db.serviceReadinessRecords]) {
        for (const r of await t2.toArray()) withData.add(r.facilityId);
      }
      // A facility is scored only if some of its data survived the clean
      // layer. One whose records are all unverified is withheld, not zeroed.
      const out = [];
      for (const fid of withData) {
        const f = facilities.find(x => x.id === fid);
        if (!f) continue;
        const { scorecard, dataset, provenance } = await computeAndStoreScorecard(f, { allFacilities: facilities });
        if (!provenance?.scorable) continue;
        out.push({ facility: f, scorecard, dataset, provenance });
      }
      setCards(out);
      setCoverage(await getCleanDataCoverage(facilities));
      setActions(await listActions());
      setLoading(false);
    })();
  }, [facilities]);

  const regions = useMemo(() => [...new Set(cards.map(c => c.facility.region).filter(Boolean))].sort(), [cards]);
  const districts = useMemo(() => [...new Set(cards
    .filter(c => !sel.region || c.facility.region === sel.region)
    .map(c => c.facility.municipalityAr || c.facility.municipalityEn).filter(Boolean))].sort(), [cards, sel.region]);

  if (loading) return <div className="card muted">{t('… جارٍ الحساب', 'Calculating…')}</div>;

  if (!cards.length) {
    const awaiting = coverage?.facilitiesWithData > 0;
    return (
      <div className="card">
        <h2>📊 {t('لوحات المتابعة', 'Monitoring dashboards')}</h2>
        {awaiting ? (
          <>
            <EmptyState icon="🔎"
              title={t('البيانات مُدخلة لكن لم تُعتمد بعد.', 'Data has been entered, but none of it is verified yet.')}
              body={t(
                'تُحسب كل الدرجات من البيانات المعتمدة من المديرية فقط. لا تُعرض درجة مبنية على مسودة أو تقرير لم يُراجَع.',
                'Every score is computed from district-verified data only. No score is shown on the strength of a draft or an unreviewed report.',
              )} />
            <CleanLayerBanner t={t} lang={lang} coverage={coverage} />
          </>
        ) : (
          <EmptyState
            title={t('لا توجد بيانات متابعة تشغيلية مُدخلة.', 'No operational monitoring data has been entered.')}
            body={t(
              'لا تعرض هذه اللوحات أي رقم قبل إدخال تقرير شهري أو جولة تقييم فعلية. لا تُولَّد نتائج ولا تُستورد بيانات المصنف التجريبي تلقائياً.',
              'These dashboards show no figure until a real monthly report or assessment round is entered. No results are generated and the demo workbook is never auto-imported.',
            )} />
        )}
      </div>
    );
  }

  const scoped = cards.filter(c => {
    if (level === 'regional' && sel.region && c.facility.region !== sel.region) return false;
    if (level === 'district') {
      const d = c.facility.municipalityAr || c.facility.municipalityEn;
      if (sel.region && c.facility.region !== sel.region) return false;
      if (sel.district && d !== sel.district) return false;
    }
    return true;
  });

  const nav = (
    <div className="chips" style={{ marginBottom: 12 }}>
      {[['national', '🌍', 'وطنية', 'National'], ['regional', '🗺️', 'إقليمية', 'Regional'],
        ['district', '🏙️', 'البلدية', 'District'], ['facility', '🏥', 'بطاقة المرفق', 'Facility scorecard']].map(([k, ic, ar, en]) => (
        <button key={k} className={level === k ? 'on' : ''} onClick={() => onLevelChange(k)}>{ic} {t(ar, en)}</button>
      ))}
    </div>
  );

  return (
    <>
      {nav}
      {level === 'facility'
        ? <FacilityScorecard t={t} lang={lang} cards={cards} config={config} sel={sel} setSel={setSel} actions={actions} />
        : <Aggregate t={t} lang={lang} level={level} cards={scoped} allCards={cards} config={config}
            regions={regions} districts={districts} sel={sel} setSel={setSel} actions={actions}
            coverage={coverage} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// What the dashboard is NOT showing. Excluded data is never silently dropped:
// the volume and the reason are stated wherever a score is published.
export function CleanLayerBanner({ t, lang, coverage }) {
  if (!coverage || coverage.reportsTotal + coverage.roundsTotal === 0) return null;
  const withheld = coverage.reportsExcluded > 0 || coverage.facilitiesWithheld > 0;
  if (!withheld) {
    return (
      <div className="mon-commit-ok" style={{ marginTop: 10 }}>
        ✔ {t(`كل السجلات المُدخلة (${coverage.reportsTotal}) معتمدة ومحتسبة.`,
          `All ${coverage.reportsTotal} entered records are verified and included.`)}
      </div>
    );
  }
  return (
    <div className="mon-warn" style={{ marginTop: 10, padding: '10px 12px', background: 'var(--amber-100)', borderRadius: 10 }}>
      <b>{t('ما لا تعرضه هذه الأرقام', 'What these figures leave out')}</b>
      <div style={{ marginTop: 4, fontWeight: 400 }}>
        {t(
          `تُحسب الدرجات من البيانات المعتمدة فقط: ${coverage.reportsClean} من ${coverage.reportsTotal} تقرير (${coverage.percentClean}%).`,
          `Scores use verified data only: ${coverage.reportsClean} of ${coverage.reportsTotal} reports (${coverage.percentClean}%).`)}
        {coverage.facilitiesWithheld > 0 && ' ' + t(
          `${coverage.facilitiesWithheld} مرفقاً لديه بيانات لكن لا درجة له، لعدم اعتماد أي منها.`,
          `${coverage.facilitiesWithheld} facilit${coverage.facilitiesWithheld === 1 ? 'y has' : 'ies have'} data but no score, because none of it is verified.`)}
      </div>
      {coverage.byReason.length > 0 && (
        <div className="chips" style={{ marginTop: 8 }}>
          {coverage.byReason.map(r => (
            <span key={r.code} className="tag amber">
              {r.count} · {lang === 'ar' ? r.labels.ar : r.labels.en}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
export function Aggregate({ t, lang, level, cards, allCards, config, regions, districts, sel, setSel, actions, coverage }) {
  const scores = cards.map(c => c.scorecard.overall.score).filter(isNumeric);
  const critical = cards.filter(c => c.scorecard.rag.override);
  const bandCount = b => cards.filter(c => c.scorecard.rag.band === b).length;
  const dqScores = cards.map(c => c.scorecard.dataQuality.scorePercent).filter(isNumeric);
  const facilityIds = new Set(cards.map(c => c.facility.id));
  const scopedActions = actions.filter(a => facilityIds.has(a.facilityId));
  const openActions = scopedActions.filter(a => actionFlags(a, { today: today() }).open);
  const overdue = scopedActions.filter(a => actionFlags(a, { today: today() }).overdue);
  const domainMean = id => mean(cards.map(c => c.scorecard.domainScores.find(d => d.id === id)?.score).filter(isNumeric));

  const title = level === 'national' ? t('اللوحة الوطنية', 'National dashboard')
    : level === 'regional' ? t('اللوحة الإقليمية', 'Regional dashboard')
    : t('لوحة البلدية', 'District dashboard');

  return (
    <>
      <div className="card">
        <div className="mon-form-head">
          <h2 style={{ margin: 0 }}>{title}</h2>
          <div className="muted">{t('نسخة الإعداد', 'Config')} <span className="mono">{config?.configVersion}</span></div>
        </div>
        {level !== 'national' && (
          <div className="grid4" style={{ marginTop: 8 }}>
            <div><label>{t('الإقليم', 'Region')}</label>
              <select value={sel.region} onChange={e => setSel({ ...sel, region: e.target.value, district: '' })}>
                <option value="">{t('الكل', 'All')}</option>{regions.map(r => <option key={r} value={r}>{r}</option>)}
              </select></div>
            {level === 'district' && (
              <div><label>{t('البلدية', 'District / municipality')}</label>
                <select value={sel.district} onChange={e => setSel({ ...sel, district: e.target.value })}>
                  <option value="">{t('الكل', 'All')}</option>{districts.map(d => <option key={d} value={d}>{d}</option>)}
                </select></div>
            )}
          </div>
        )}
        <div className="grid4" style={{ marginTop: 10 }}>
          <KpiTile t={t} label={t('مرافق مُصنَّفة', 'Facilities scored')} value={cards.length}
            denom={coverage ? `${coverage.facilitiesWithData} ${t('بها بيانات', 'with data')}` : allCards.length} />
          <KpiTile t={t} label={t('متوسط الدرجة', 'Mean overall score')} value={mean(scores)} denom={`${scores.length} ${t('مُصنَّف', 'scored')}`} />
          <KpiTile t={t} label={t('مرافق حرِجة', 'CRITICAL facilities')} value={critical.length} denom={cards.length} danger />
          <KpiTile t={t} label={t('متوسط جودة البيانات', 'Mean data quality')} value={mean(dqScores)} suffix="%" denom={dqScores.length} />
        </div>
        <div className="grid4" style={{ marginTop: 10 }}>
          <KpiTile t={t} label={t('توافر الأدوية', 'Medicine availability')} value={domainMean('medicines')} suffix="%" />
          <KpiTile t={t} label={t('جاهزية الخدمات', 'Service readiness')} value={domainMean('service_readiness')} suffix="%" />
          <KpiTile t={t} label={t('إجراءات مفتوحة', 'Open actions')} value={openActions.length} />
          <KpiTile t={t} label={t('إجراءات متأخرة', 'Overdue actions')} value={overdue.length} danger />
        </div>
        <div className="muted" style={{ marginTop: 8 }}>
          {t('كل الأرقام محسوبة من السجلات المُدخلة محلياً والمعتمدة من المديرية فقط، بمقام ظاهر. ليست أرقاماً وطنية.',
            'All figures are computed from locally entered, district-verified records only, with visible denominators. They are not national statistics.')}
        </div>
        <CleanLayerBanner t={t} lang={lang} coverage={coverage} />
      </div>

      <div className="card">
        <h3>{t('توزيع التصنيف', 'RAG distribution')}</h3>
        <div className="muted" style={{ marginBottom: 8 }}>{t('المقام:', 'Denominator:')} <b>{cards.length}</b> {t('مرفق', 'facilities')}</div>
        <div className="chips">
          {['green', 'yellow', 'orange', 'red'].map(b => (
            <span key={b} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginInlineEnd: 12 }}>
              <RagBadge t={t} band={b} config={config} /> <b className="num">{bandCount(b)}</b>
            </span>
          ))}
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <RagBadge t={t} band="critical" config={config} /> <b className="num">{critical.length}</b>
          </span>
        </div>
      </div>

      {critical.length > 0 && (
        <div className="card mon-critical-card">
          <h3>⛔ {t('مرافق بإخفاق حرج — غير آمنة أياً كانت الدرجة، يجب التصرف خلال ٤٨ ساعة',
            'CRITICAL-failure facilities — unsafe regardless of score, act within 48 h')}</h3>
          <div className="tw">
            <table className="list">
              <thead><tr><th>{t('المرفق', 'Facility')}</th><th>{t('البوابات المخفقة', 'Failed gates')}</th><th>{t('الدرجة', 'Score')}</th></tr></thead>
              <tbody>
                {critical.map(c => (
                  <tr key={c.facility.id}>
                    <td><b>{c.facility.nameAr || c.facility.nameEn}</b>
                      <div className="muted"><bdi>{c.facility.sourceFacilityCode}</bdi></div></td>
                    <td>{c.scorecard.gateResult.gates.filter(g => g.status === 'fail')
                      .map(g => <span key={g.id} className="tag red">{t(g.labels.ar, g.labels.en)}</span>)}</td>
                    <td><Score value={c.scorecard.overall.score} t={t} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card">
        <h3>{t('ترتيب المرافق', 'Facility ranking')}</h3>
        <div className="tw">
          <table className="list">
            <thead><tr>
              <th>{t('المرفق', 'Facility')}</th><th>{t('الإقليم/البلدية', 'Region / district')}</th>
              <th>{t('الدرجة', 'Score')}</th><th>{t('التصنيف', 'RAG')}</th>
              <th>{t('بوابات', 'Gates')}</th><th>{t('جودة البيانات', 'DQ')}</th>
              <th>{t('مجالات مُصنَّفة', 'Domains scored')}</th>
            </tr></thead>
            <tbody>
              {[...cards].sort((a, b) => {
                const av = isNumeric(a.scorecard.overall.score) ? a.scorecard.overall.score : -1;
                const bv = isNumeric(b.scorecard.overall.score) ? b.scorecard.overall.score : -1;
                return bv - av;
              }).map(c => (
                <tr key={c.facility.id} className={c.scorecard.rag.override ? 'mon-row-critical' : ''}>
                  <td><b>{c.facility.nameAr || c.facility.nameEn}</b>
                    <div className="muted"><bdi>{c.facility.sourceFacilityCode || '—'}</bdi>
                      {c.facility.dataQuality?.status === 'duplicate_code' &&
                        <span className="tag red" style={{ marginInlineStart: 6 }}>{t('رمز مكرر', 'dup code')}</span>}
                      {c.dataset.monthlyReports.some(r => r.synthetic) && <SyntheticBadge t={t} />}
                    </div></td>
                  <td className="muted">{c.facility.region || '—'} / {c.facility.municipalityAr || '—'}</td>
                  <td><Score value={c.scorecard.overall.score} t={t} /></td>
                  <td><RagBadge t={t} band={c.scorecard.rag.band} config={config} override={c.scorecard.rag.override} /></td>
                  <td className="num">{c.scorecard.gateResult.gatesFailed}
                    {c.scorecard.gateResult.gatesUnknown > 0 && <span className="muted"> (+{c.scorecard.gateResult.gatesUnknown}?)</span>}</td>
                  <td><DqBadge t={t} dq={c.scorecard.dataQuality} config={config} /></td>
                  <td className="num">{c.scorecard.overall.domainsScored}/{c.scorecard.overall.domainsTotal}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card mon-actions">
        <button className="btn secondary" onClick={() => downloadCsv(
          `phc_monitoring_scorecards_${today()}.csv`,
          toCsv(cards.map(c => scorecardToCsvRow(c.scorecard, c.facility))))}>
          ⬇ {t('تصدير البطاقات CSV', 'Export scorecards CSV')} ({cards.length})
        </button>
        <span className="muted">{t('يحتوي التصدير على البطاقات المبنية على بيانات معتمدة فقط، مع عمودَي الأساس.',
          'The export contains only scorecards built on verified data, with their basis columns.')}</span>
      </div>
    </>
  );
}

// The one line every published score owes the reader: what it was built from.
export function ScoreBasis({ t, lang, basis }) {
  if (!basis) return null;
  const m = basis.monthly || { total: 0, clean: 0 };
  const withheld = Math.max(0, (m.total ?? 0) - (m.clean ?? 0));
  return (
    <div className="mon-src-note asm-hint" style={{ marginTop: 6 }}>
      📐 {t(
        `أساس الحساب: ${m.clean} تقرير معتمد من أصل ${m.total}.`,
        `Computed from ${m.clean} verified report${m.clean === 1 ? '' : 's'} of ${m.total} entered.`)}
      {basis.roundDate && ' ' + t(
        `جولة ${basis.roundLabel || ''} بتاريخ ${basis.roundDate}، اعتمدها ${basis.roundVerifiedBy || '—'}.`,
        `Round ${basis.roundLabel || ''} of ${basis.roundDate}, verified by ${basis.roundVerifiedBy || '—'}.`)}
      {withheld > 0 && (
        <span className="tag amber" style={{ marginInlineStart: 6 }}>
          {t(`${withheld} مستبعد`, `${withheld} withheld`)}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
export function FacilityScorecard({ t, lang, cards, config, sel, setSel, actions }) {
  const card = cards.find(c => c.facility.id === sel.facilityId) || cards[0];
  if (!card) return <div className="card muted">{t('لا مرافق بها بيانات.', 'No facilities with data.')}</div>;
  const { facility, scorecard, dataset } = card;
  const facActions = actions.filter(a => a.facilityId === facility.id);
  const open = facActions.filter(a => actionFlags(a, { today: today() }).open);
  const overdue = facActions.filter(a => actionFlags(a, { today: today() }).overdue);
  const reports = dataset.monthlyReports.filter(r => r.status !== 'superseded')
    .sort((a, b) => String(a.reportingMonth).localeCompare(String(b.reportingMonth)));

  return (
    <>
      <div className="card no-print">
        <div className="grid2">
          <div>
            <label>{t('المرفق', 'Facility')}</label>
            <select value={card.facility.id} onChange={e => setSel({ ...sel, facilityId: e.target.value })}>
              {cards.map(c => <option key={c.facility.id} value={c.facility.id}>{c.facility.nameAr || c.facility.nameEn}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button className="btn ghost" onClick={() => window.print()}>🖨️ {t('طباعة البطاقة', 'Print scorecard')}</button>
          </div>
        </div>
      </div>

      <CriticalBanner t={t} gateResult={scorecard.gateResult} />

      <div className="card">
        <h2>🏥 {facility.nameAr || facility.nameEn}</h2>
        <div className="muted">
          <bdi>{facility.sourceFacilityCode || '—'}</bdi> · {facility.municipalityAr || '—'} · {facility.region || '—'}
          {facility.dataQuality?.status && facility.dataQuality.status !== 'verified' &&
            <span className="tag amber" style={{ marginInlineStart: 6 }}>{facility.dataQuality.status}</span>}
        </div>
        <ScoreBasis t={t} lang={lang} basis={scorecard.basis} />
        <div className="grid4" style={{ marginTop: 12 }}>
          <div className="tile"><div className="num"><Score value={scorecard.overall.score} t={t} /></div>
            <div className="lbl">{t('الدرجة الكلية', 'Overall score')}<br />
              <span className="muted">{scorecard.overall.domainsScored}/{scorecard.overall.domainsTotal} {t('مجال', 'domains')}</span></div></div>
          <div className="tile"><div style={{ paddingTop: 8 }}>
            <RagBadge t={t} band={scorecard.rag.band} config={config} override={scorecard.rag.override} /></div>
            <div className="lbl">{t('الحالة', 'Classification')}
              {scorecard.rag.override && <><br /><span className="muted">{t('فُرض بسبب بوابة', 'forced by a gate')}</span></>}</div></div>
          <div className="tile"><div className="num" style={{ color: scorecard.gateResult.gatesFailed ? 'var(--red-600)' : undefined }}>
            {scorecard.gateResult.gatesFailed}</div>
            <div className="lbl">{t('إخفاقات حرجة', 'Critical failures')}<br />
              <span className="muted">{scorecard.gateResult.gatesUnknown} {t('غير معروف', 'unknown')}</span></div></div>
          <div className="tile"><div style={{ paddingTop: 8 }}><DqBadge t={t} dq={scorecard.dataQuality} config={config} /></div>
            <div className="lbl">{t('جودة البيانات', 'Data quality')}<br />
              <span className="muted">{scorecard.dataQuality.checksPassed}/{scorecard.dataQuality.checksRun} {t('فحص', 'checks')}</span></div></div>
        </div>
      </div>

      {reports.length > 0 && (
        <div className="card">
          <h3>{t('المؤشرات الشهرية والاتجاه', 'Monthly indicators and trend')}</h3>
          <div className="tw">
            <table className="list">
              <thead><tr>
                <th>{t('الشهر', 'Month')}</th><th>{t('زيارات', 'OPD visits')}</th>
                <th>{t('إتمام الإحالة', 'Referral completion')}</th><th>{t('انضباط الضغط', 'HTN control')}</th>
                <th>{t('حل الشكاوى', 'Complaint resolution')}</th><th>{t('الحالة', 'Status')}</th>
              </tr></thead>
              <tbody>
                {reports.map(r => (
                  <tr key={r.id}>
                    <td><bdi>{r.reportingMonth}</bdi></td>
                    <td className="num">{r.values?.Total_Outpatient_Visits ?? '—'}</td>
                    <td><Score value={ratio(r.values?.Referrals_Completed, r.values?.Referrals_Made)} suffix="%" t={t} /></td>
                    <td><Score value={ratio(r.values?.Hypertension_Patients_Controlled, r.values?.Hypertension_Patients_Seen)} suffix="%" t={t} /></td>
                    <td><Score value={ratio(r.values?.Complaints_Resolved, r.values?.Patient_Complaints)} suffix="%" t={t} /></td>
                    <td>{r.status}{r.synthetic && <SyntheticBadge t={t} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card">
        <h3>{t('درجات المجالات والتغطية', 'Domain scores and coverage')}</h3>
        <div className="tw">
          <table className="list">
            <thead><tr>
              <th>{t('المجال', 'Domain')}</th><th>{t('الوزن', 'Weight')}</th>
              <th>{t('الدرجة', 'Score')}</th><th>{t('ملاحظة', 'Note')}</th>
            </tr></thead>
            <tbody>
              {scorecard.domainScores.map(d => (
                <tr key={d.id}>
                  <td><b>{t(d.labels.ar, d.labels.en)}</b></td>
                  <td className="num">{d.weight ?? '—'}</td>
                  <td><Score value={d.score} t={t} /></td>
                  <td className="muted" style={{ fontSize: 11.5 }}>
                    {d.duplicateOf && <span className="tag amber">{t('مكرر', 'duplicate')}</span>}
                    {d.note ? ` ${t(d.note.ar, d.note.en)}` : (d.score === NA ? t('لا بيانات كافية — لا تُخفّض الدرجة الكلية', 'Not enough data — does not lower the overall score') : '')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="muted" style={{ marginTop: 8 }}>
          {t('الدرجة الكلية = متوسط مرجّح يُعاد تطبيعه على المجالات المُصنَّفة فقط؛ مجال N/A لا يخفّض الدرجة.',
            'Overall = weighted mean renormalised over scored domains only; an N/A domain never lowers the score.')}
        </div>
      </div>

      <div className="card">
        <h3>🚨 {t('بوابات السلامة السبع (المتابعة)', 'The seven monitoring safety gates')}</h3>
        <div className="muted" style={{ marginBottom: 8 }}>
          {t('مجموعة بوابات المتابعة، منفصلة عن بوابات تقييم I-01 الست ولا تُدمج معها.',
            'The monitoring gate set — separate from, and never merged with, the six I-01 assessment gates.')}
        </div>
        <GateTable t={t} gateResult={scorecard.gateResult} />
      </div>

      <div className="card">
        <h3>{t('الإجراءات المفتوحة والمتأخرة', 'Open and overdue actions')}</h3>
        <div className="grid2" style={{ marginBottom: 10 }}>
          <div className="tile"><div className="num">{open.length}</div><div className="lbl">{t('مفتوحة', 'Open')}</div></div>
          <div className="tile"><div className="num" style={{ color: overdue.length ? 'var(--red-600)' : undefined }}>{overdue.length}</div>
            <div className="lbl">{t('متأخرة', 'Overdue')}</div></div>
        </div>
        {open.length > 0 && (
          <div className="tw">
            <table className="list">
              <thead><tr><th>{t('الرمز', 'ID')}</th><th>{t('المشكلة', 'Problem')}</th><th>{t('المسؤول', 'Owner')}</th><th>{t('الاستحقاق', 'Due')}</th></tr></thead>
              <tbody>{open.map(a => (
                <tr key={a.id}><td className="mono">{a.actionId}</td><td>{a.problem}</td>
                  <td>{a.responsiblePerson || <span className="muted">{t('بلا مسؤول', 'no owner')}</span>}</td>
                  <td><bdi>{a.dueDate || '—'}</bdi></td></tr>))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <DataQualityPanel t={t} dq={scorecard.dataQuality} config={config} />

      <div className="card">
        <h3>🧾 {t('المصدر والإسناد', 'Provenance')}</h3>
        <div className="tw">
          <table className="list"><tbody>
            <tr><td>{t('مصنف المصدر', 'Source workbook')}</td><td className="mono">{monitoringManifest.activeSchemaSource} ({monitoringManifest.workbookVersion})</td></tr>
            <tr><td>{t('بصمة المصدر', 'Source SHA-256')}</td><td className="mono" style={{ fontSize: 11 }}>{monitoringManifest.artifacts.production.sha256}</td></tr>
            <tr><td>{t('إصدار المستورد', 'Importer version')}</td><td className="mono">{monitoringManifest.importerVersion}</td></tr>
            <tr><td>{t('نسخة الإعداد المستخدمة', 'Configuration used')}</td><td className="mono">{scorecard.configVersion}</td></tr>
            <tr><td>{t('وقت الحساب', 'Calculated at')}</td><td className="mono">{scorecard.calculatedAt}</td></tr>
            <tr><td>{t('آخر شهر إبلاغ', 'Latest reporting month')}</td><td><bdi>{scorecard.latestReportingMonth || '—'}</bdi></td></tr>
            <tr><td>{t('جولة التقييم', 'Assessment round')}</td>
              <td>{dataset.round ? `${dataset.round.roundLabel} (${dataset.round.assessmentDate}, ${dataset.round.status})` : '—'}</td></tr>
          </tbody></table>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
export function DataQualityPanel({ t, dq, config }) {
  const [open, setOpen] = useState(null);
  if (!dq) return null;
  return (
    <div className="card">
      <div className="mon-form-head">
        <h3 style={{ margin: 0 }}>🔎 {t('جودة البيانات — R01 إلى R14', 'Data quality — R01 to R14')}</h3>
        <DqBadge t={t} dq={dq} config={config} />
      </div>
      <div className="muted" style={{ marginBottom: 8 }}>
        {t(`درجة جودة البيانات = نسبة الفحوص الناجحة: ${dq.checksPassed} من ${dq.checksRun}. لا يُصحَّح أي بيان مصدر تلقائياً.`,
          `DQ score = share of checks passed: ${dq.checksPassed} of ${dq.checksRun}. No source data is ever corrected automatically.`)}
      </div>
      <div className="tw">
        <table className="list">
          <thead><tr>
            <th>{t('القاعدة', 'Rule')}</th><th>{t('الحالة', 'Status')}</th>
            <th>{t('المخالفات', 'Violations')}</th><th>{t('الإجراء العلاجي', 'Remediation')}</th>
          </tr></thead>
          <tbody>
            {dq.rules.map(r => (
              <React.Fragment key={r.id}>
                <tr className={r.passed ? '' : 'mon-row-dq-fail'}
                  onClick={() => setOpen(open === r.id ? null : r.id)}
                  style={{ cursor: r.violations ? 'pointer' : 'default' }}>
                  <td><span className="mono">{r.id}</span> {t(r.labels.ar, r.labels.en)}
                    {r.isConvention && <span className="tag grey" style={{ marginInlineStart: 6 }}>{t('اصطلاح', 'convention')}</span>}</td>
                  <td>{r.passed ? <span className="tag green">✓ {t('ناجح', 'Pass')}</span>
                    : <span className={`tag ${r.severity === 'critical' ? 'red' : r.severity === 'major' ? 'orange' : 'amber'}`}>
                        ✕ {t('مخفق', 'Fail')}</span>}</td>
                  <td className="num">{r.violations || '—'}</td>
                  <td className="muted">{r.violations ? t(r.remediation.ar, r.remediation.en) : ''}</td>
                </tr>
                {open === r.id && r.findings.length > 0 && (
                  <tr><td colSpan="4" className="mon-dq-detail">
                    <b>{t('السجلات المتأثرة', 'Affected records')}</b>
                    <ul>{r.findings.map((f, i) => (
                      <li key={i}><span className="mono">{f.entity}</span>
                        {f.recordRef ? <> · <bdi>{String(f.recordRef)}</bdi></> : null} — {f.message}</li>
                    ))}</ul>
                  </td></tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
