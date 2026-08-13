import React from 'react';
import { SCORING_CONFIG } from './scoring-config.js';

const RAG_STYLE = {
  good: { cls: 'green', ar: 'جيد', en: 'Good', sym: '●' },
  acceptable: { cls: 'blue', ar: 'مقبول', en: 'Acceptable', sym: '◐' },
  weak: { cls: 'amber', ar: 'ضعيف', en: 'Weak', sym: '◔' },
  critical: { cls: 'red', ar: 'حرج', en: 'Critical', sym: '○' },
};

/** Colour is never the only signal: every badge carries a symbol and a word. */
export function RagBadge({ t, rag, provisional = false }) {
  if (!rag) return <span className="tag grey">— {t('غير مصنّف', 'unclassified')}</span>;
  const s = RAG_STYLE[rag];
  return (
    <span className={`tag ${s.cls}`} title={provisional ? t(SCORING_CONFIG.provisionalLabel.ar, SCORING_CONFIG.provisionalLabel.en) : undefined}>
      <span aria-hidden="true">{s.sym}</span> {t(s.ar, s.en)}{provisional ? '*' : ''}
    </span>
  );
}

const GATE_STATUS = {
  fail: { cls: 'red', ar: 'مخفق', en: 'Failed', sym: '✕' },
  pass: { cls: 'green', ar: 'مستوفٍ', en: 'Pass', sym: '✓' },
  unknown: { cls: 'grey', ar: 'غير معروف', en: 'Unknown', sym: '?' },
};

export default function GatePanel({ t, lang, gateResult, scoring = null, compact = false }) {
  const { gates, gatesTotal, gatesUnknown } = gateResult;
  return (
    <div className={`card asm-gates${gatesTotal ? ' has-fail' : ''}`}>
      <h2>🚨 {t('بوابات السلامة الحرجة', 'Critical safety gates')}</h2>
      <div className="asm-gate-summary">
        <span className={`tag ${gatesTotal ? 'red' : 'green'}`}>
          {gatesTotal} {t('من ٦ مخفقة', 'of 6 failed')}
        </span>
        {gatesUnknown > 0 && (
          <span className="tag grey">{gatesUnknown} {t('غير محددة', 'undetermined')}</span>
        )}
        {gatesTotal > 0 && (
          <span className="asm-48h">⏱ {t('أبلغ مكتب البلدية الصحي خلال ٤٨ ساعة.', 'Notify the district health office within 48 hours.')}</span>
        )}
      </div>
      {gatesUnknown > 0 && (
        <div className="muted" style={{ marginBottom: 8 }}>
          {t(
            'البوابات غير المحددة ليست ناجحة: الحقول المطلوبة لم تُجب أو أُجيبت بـ«غير معروف»/«لا ينطبق».',
            'Undetermined gates are not passes: the required fields were left blank or answered “unknown”/“not applicable”.',
          )}
        </div>
      )}
      {!compact && (
        <div className="tw">
          <table className="list">
            <thead><tr>
              <th>{t('البوابة', 'Gate')}</th><th>{t('الحالة', 'Status')}</th>
              <th>{t('الدليل (حقول المصدر)', 'Evidence (source fields)')}</th>
            </tr></thead>
            <tbody>
              {gates.map(g => {
                const s = GATE_STATUS[g.status];
                return (
                  <tr key={g.id}>
                    <td>
                      <b>{t(g.labels.ar, g.labels.en)}</b>
                      <div className="muted" style={{ fontSize: 11.5 }}>{t(g.failWhen.ar, g.failWhen.en)}</div>
                    </td>
                    <td><span className={`tag ${s.cls}`}><span aria-hidden="true">{s.sym}</span> {t(s.ar, s.en)}</span></td>
                    <td>
                      {Object.entries(g.evidence).map(([f, v]) => (
                        <div key={f} className="asm-evidence">
                          <span className="mono">{f}</span>
                          <b>{v === null ? t('— لم يُجب —', '— not answered —') : String(v)}</b>
                        </div>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {compact && (
        <div className="asm-gate-chips">
          {gates.map(g => {
            const s = GATE_STATUS[g.status];
            return <span key={g.id} className={`tag ${s.cls}`}>{s.sym} {t(g.labels.ar, g.labels.en)}</span>;
          })}
        </div>
      )}

      {scoring && (
        <>
          <h3>{t('المجالات والتغطية', 'Domains and coverage')}</h3>
          {!scoring.approved && (
            <div className="asm-provisional inline">
              <b>{t(scoring.provisionalLabel.ar, scoring.provisionalLabel.en)}</b>
            </div>
          )}
          <div className="tw">
            <table className="list">
              <thead><tr>
                <th>{t('المجال', 'Domain')}</th><th>{t('التغطية', 'Coverage')}</th>
                <th>{t('بنود مقيسة', 'Items scored')}</th><th>{t('الدرجة', 'Score')}</th>
              </tr></thead>
              <tbody>
                {scoring.domains.map(d => (
                  <tr key={d.id}>
                    <td>
                      <b>{t(d.labels.ar, d.labels.en)}</b>
                      {d.note && <div className="muted" style={{ fontSize: 11.5 }}>{t(d.note.ar, d.note.en)}</div>}
                      {d.unmappedSourceItems?.length > 0 && (
                        <div className="muted" style={{ fontSize: 11.5 }}>
                          {t('بنود غير متوفرة في النموذج:', 'Not asked by this form:')}{' '}
                          <span className="mono">{d.unmappedSourceItems.join(', ')}</span>
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`tag ${d.coverage === 'complete' ? 'green' : d.coverage === 'partial' ? 'amber' : 'grey'}`}>
                        {d.coverage === 'complete' ? t('كاملة', 'Complete')
                          : d.coverage === 'partial' ? t('جزئية', 'Partial')
                          : t('غير مقيس', 'Not measured')}
                      </span>
                    </td>
                    <td className="num">{d.itemsScored}/{d.itemsRequestedBySource}</td>
                    <td className="num">
                      {d.score === null
                        ? <span className="muted">{t('لا تُحتسب', 'withheld')}</span>
                        : <b>{d.score}</b>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="asm-composite">
            <div>
              <div className="muted">{t('الدرجة المركّبة (المتوسط الهندسي للمجالات المتاحة)', 'Composite (geometric mean of available domains)')}</div>
              <div className="num big">{scoring.composite ?? '—'}</div>
            </div>
            <div>
              <div className="muted">{t('التصنيف', 'Classification')}</div>
              <RagBadge t={t} rag={scoring.rag} provisional={!scoring.approved} />
              {scoring.gateOverrideApplied && (
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {t('فُرض «حرج» بسبب إخفاق بوابة سلامة.', 'Forced to Critical by a failed safety gate.')}
                  {scoring.ragBeforeGateOverride && <> {t('قبل الفرض:', 'Before override:')} {scoring.ragBeforeGateOverride}</>}
                </div>
              )}
            </div>
            <div>
              <div className="muted">{t('مجالات غير مقيسة', 'Domains not measured')}</div>
              <div className="num big">{scoring.domainsNotMeasured}</div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
