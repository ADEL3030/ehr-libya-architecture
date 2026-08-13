import { ROLE_BY_ID, REVIEW_REFUSAL } from '../roles.js';
import { getCurrentActor, actorCan, actorCanReview } from '../actor.js';
import React from 'react';
import { NA, isNumeric } from './monitoring-engine.js';

// Shared presentation pieces for the Monitoring module.
// RAG is never colour-only: every badge carries a symbol and a word.

const BAND_STYLE = {
  green: { cls: 'green', sym: '●' },
  yellow: { cls: 'amber', sym: '◐' },
  orange: { cls: 'orange', sym: '◔' },
  red: { cls: 'red', sym: '○' },
  critical: { cls: 'critical', sym: '⛔' },
};

export function RagBadge({ t, band, config, override = false, title }) {
  if (!band) return <span className="tag grey">— {t('غير مصنّف', 'unclassified')}</span>;
  const def = config?.ragBands?.find(b => b.id === band);
  const s = BAND_STYLE[band] || BAND_STYLE.red;
  const label = def ? t(def.labels.ar, def.labels.en) : band;
  return (
    <span className={`tag ${s.cls}`} title={title || (def ? t(def.gloss.ar, def.gloss.en) : undefined)}>
      <span aria-hidden="true">{s.sym}</span> {label}{override ? ' ⚑' : ''}
    </span>
  );
}

/** Renders N/A explicitly — never a zero standing in for missing data. */
export function Score({ value, suffix = '', t }) {
  if (isNumeric(value)) return <b className="num">{value}{suffix}</b>;
  if (value === NA) return <span className="muted" title={t ? t('لا يوجد مقام صالح', 'No valid denominator') : undefined}>N/A</span>;
  return <span className="muted">—</span>;
}

const GATE_STATUS = {
  fail: { cls: 'red', ar: 'مخفق', en: 'Failed', sym: '✕' },
  pass: { cls: 'green', ar: 'مستوفٍ', en: 'OK', sym: '✓' },
  unknown: { cls: 'grey', ar: 'غير معروف', en: 'Unknown', sym: '?' },
};

export function GateChips({ t, gateResult }) {
  return (
    <div className="mon-gate-chips">
      {gateResult.gates.map(g => {
        const s = GATE_STATUS[g.status];
        return <span key={g.id} className={`tag ${s.cls}`}>{s.sym} {t(g.labels.ar, g.labels.en)}</span>;
      })}
    </div>
  );
}

export function GateTable({ t, gateResult }) {
  return (
    <div className="tw">
      <table className="list">
        <thead><tr>
          <th>{t('البوابة', 'Gate')}</th><th>{t('الحالة', 'Status')}</th>
          <th>{t('المصدر', 'Source')}</th><th>{t('الدليل', 'Evidence')}</th>
        </tr></thead>
        <tbody>
          {gateResult.gates.map(g => {
            const s = GATE_STATUS[g.status];
            return (
              <tr key={g.id}>
                <td>
                  <b>{t(g.labels.ar, g.labels.en)}</b>
                  <div className="muted" style={{ fontSize: 11.5 }}>{t(g.failWhen.ar, g.failWhen.en)}</div>
                  {g.note && <div className="muted" style={{ fontSize: 11 }}>ⓘ {t(g.note.ar, g.note.en)}</div>}
                </td>
                <td><span className={`tag ${s.cls}`}>{s.sym} {t(s.ar, s.en)}</span></td>
                <td className="mono" style={{ fontSize: 11.5 }}>{g.sheet}{g.column ? `.${g.column}` : ''}</td>
                <td>
                  {Object.entries(g.evidence).map(([k, v]) => (
                    <div key={k} className="mon-evidence">
                      <span className="mono">{k}</span>
                      <b>{v === null || v === undefined || v === '' ? t('— لم يُسجَّل —', '— not recorded —') : String(v)}</b>
                    </div>
                  ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function CriticalBanner({ t, gateResult }) {
  if (!gateResult?.anyFailed) return null;
  return (
    <div className="mon-critical">
      ⛔ <b>{t('حرِج — إخفاق بوابة سلامة', 'CRITICAL — safety gate failed')}</b>
      <div>
        {gateResult.gatesFailed} {t('من ٧ بوابات مخفقة. يتجاوز هذا الدرجة الكلية أياً كانت.',
          'of 7 gates failed. This overrides the overall score regardless of its value.')}
        {' '}<b>{t('يستوجب إجراءً خلال ٤٨ ساعة.', 'Action required within 48 hours.')}</b>
      </div>
      <div className="muted" style={{ fontSize: 11.5 }}>
        {t('هذه بيئة عرض محلية: لا يُرسل أي تنبيه خارجي.', 'This is a local demo: no external alert is sent.')}
      </div>
    </div>
  );
}

export function DqBadge({ t, dq, config }) {
  if (!dq || !dq.band) return <span className="tag grey">—</span>;
  const s = BAND_STYLE[dq.band] || BAND_STYLE.red;
  const band = config?.dqBands?.find(b => b.id === dq.band);
  return (
    <span className={`tag ${s.cls}`}>
      <span aria-hidden="true">{s.sym}</span> {band ? t(band.labels.ar, band.labels.en) : dq.band}
      {' '}<span className="num">{isNumeric(dq.scorePercent) ? `${dq.scorePercent}%` : ''}</span>
    </span>
  );
}

export function StatusTag({ t, status }) {
  const map = {
    draft: { cls: 'amber', ar: 'مسودة', en: 'Draft' },
    submitted: { cls: 'blue', ar: 'مُرسَل', en: 'Submitted' },
    verified: { cls: 'green', ar: 'مُتحقَّق منه', en: 'Verified' },
    rejected: { cls: 'red', ar: 'مرفوض', en: 'Rejected' },
    superseded: { cls: 'grey', ar: 'مُستبدل', en: 'Superseded' },
  };
  const s = map[status] || { cls: 'grey', ar: status, en: status };
  return <span className={`tag ${s.cls}`}>{t(s.ar, s.en)}</span>;
}

export function DemoBanner({ t }) {
  return (
    <div className="mon-demo-note">
      🖥️ {t(
        'بيئة عرض محلية: تُحفظ البيانات في متصفحك فقط. ليست نظام استضافة إنتاجي ولا إبلاغاً وطنياً ولا نظام تنبيه ولا DHIS2.',
        'Local demo: data is stored in your browser only. This is not production hosting, national reporting, an alerting system, or DHIS2.',
      )}
    </div>
  );
}

export function SyntheticBadge({ t }) {
  return <span className="tag synthetic">🧪 {t('بيانات تدريب اصطناعية', 'Synthetic training data')}</span>;
}

export function EmptyState({ icon = '📭', title, body }) {
  return (
    <div className="mon-empty">
      <div className="mon-empty-ic">{icon}</div>
      <b>{title}</b>
      {body && <div className="muted">{body}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Permission-aware wrappers. These explain a refusal rather than silently
// hiding a control: a user who cannot verify should learn that a second
// person must, not wonder where the button went.
export function RequirePermission({ permission, what, t, lang, children }) {
  if (actorCan(permission)) return children;
  const role = ROLE_BY_ID[getCurrentActor()?.roleId];
  return (
    <div className="asm-blocked">
      🔒 {t(
        `دورك الحالي (${role ? role.ar : '—'}) لا يسمح بـ${what?.ar ? what.ar : 'هذا الإجراء'}.`,
        `Your current role (${role ? role.en : 'none'}) cannot ${what?.en || 'perform this action'}.`)}
    </div>
  );
}

/**
 * The review gate, which also enforces separation of duties — so the reason
 * shown is specific: not a reviewer, unnamed, or "you entered this yourself".
 */
export function RequireReview({ record, t, lang, children }) {
  const verdict = actorCanReview(record);
  if (verdict.allowed) return children;
  const why = REVIEW_REFUSAL[verdict.code];
  return <div className="asm-blocked">🔒 {why ? (lang === 'ar' ? why.ar : why.en) : ''}</div>;
}

/** A quiet reminder of who is acting and what that role may do. */
export function ActorChip({ t, lang }) {
  const actor = getCurrentActor();
  if (!actor) return null;
  const role = ROLE_BY_ID[actor.roleId];
  return (
    <span className="tag grey" title={role ? (lang === 'ar' ? role.ar_desc : role.en_desc) : ''}>
      {actor.name} · {role ? (lang === 'ar' ? role.ar : role.en) : t('بلا دور', 'no role')}
    </span>
  );
}
