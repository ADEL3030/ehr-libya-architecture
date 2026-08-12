import React, { useMemo, useState } from 'react';
import { buildGroupStack, isRelevant, validateQuestion, evaluateExpression, computeCalculations } from './xlsform.js';

// Schema-driven XLSForm renderer. Question names are preserved verbatim in the
// response object so exports match the source form exactly. Irrelevant
// questions are neither rendered nor validated.

const META_TYPES = new Set(['start', 'end', 'today', 'deviceid']);

function label(q, lang) {
  return q.labels?.[lang] || q.labels?.en || q.labels?.ar || q.name;
}
function hint(q, lang) {
  return q.hints?.[lang] || q.hints?.en || q.hints?.ar || null;
}

/** Interpolate ${field} references inside a note label. */
function interpolate(text, responses) {
  if (!text) return text;
  return text.replace(/\$\{([A-Za-z0-9_-]+)\}/g, (_, n) => {
    const v = responses[n];
    return v === undefined || v === null ? '—' : String(v);
  });
}

function GeoPoint({ q, value, onChange, t }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const parts = (value || '').split(/\s+/);
  const lat = parts[0] || '', lng = parts[1] || '';
  const set = (la, ln) => onChange(`${la} ${ln}`.trim());
  return (
    <div>
      <div className="grid2" style={{ gap: 8 }}>
        <input inputMode="decimal" placeholder={t('خط العرض', 'Latitude')} value={lat}
          onChange={e => set(e.target.value, lng)} />
        <input inputMode="decimal" placeholder={t('خط الطول', 'Longitude')} value={lng}
          onChange={e => set(lat, e.target.value)} />
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
        <button type="button" className="btn ghost" style={{ padding: '5px 12px', fontSize: 12.5 }}
          disabled={busy}
          onClick={() => {
            if (!navigator.geolocation) { setErr(t('تحديد الموقع غير متاح في هذا المتصفح.', 'Geolocation is not available in this browser.')); return; }
            setBusy(true); setErr(null);
            navigator.geolocation.getCurrentPosition(
              p => { set(p.coords.latitude.toFixed(6), p.coords.longitude.toFixed(6)); setBusy(false); },
              e => { setErr(e.message); setBusy(false); },
              { enableHighAccuracy: true, timeout: 15000 },
            );
          }}>
          📍 {busy ? t('جارٍ التحديد…', 'Locating…') : t('استخدم موقعي الحالي', 'Use my current location')}
        </button>
        {value && <button type="button" className="btn ghost" style={{ padding: '5px 12px', fontSize: 12.5 }}
          onClick={() => onChange('')}>{t('مسح', 'Clear')}</button>}
      </div>
      {err && <div className="muted" style={{ color: 'var(--red-600)' }}>{err}</div>}
    </div>
  );
}

export default function FormRenderer({ form, responses, onChange, lang, t, showErrors = false, readOnly = false }) {
  const groupStack = useMemo(() => buildGroupStack(form.questions), [form]);
  // `calculate` rows must be evaluated before relevance, because expressions
  // such as the critical-alert note read ${gates_total}.
  const ctx = useMemo(() => computeCalculations(form, responses), [form, responses]);

  const rows = useMemo(() => {
    const out = [];
    const openGroups = [];
    for (const q of form.questions) {
      if (q.type === 'begin_group') {
        const vis = isRelevant(q, ctx, groupStack);
        openGroups.push({ q, vis });
        if (vis) out.push({ kind: 'group', q });
        continue;
      }
      if (q.type === 'end_group') { openGroups.pop(); continue; }
      if (META_TYPES.has(q.type)) continue;
      if (openGroups.some(g => !g.vis)) continue;
      if (!isRelevant(q, ctx, groupStack)) continue;
      out.push({ kind: 'q', q });
    }
    return out;
  }, [form, ctx, groupStack]);

  const errorsFor = q => (showErrors ? validateQuestion(q, ctx, groupStack, lang) : []);

  function choicesFor(q) {
    const list = form.choices?.[q.listName] || [];
    if (!q.choiceFilter) return list;
    // e.g. choice_filter "region=${region}" — compare a choice extra column
    const m = /^([A-Za-z0-9_]+)\s*=\s*\$\{([A-Za-z0-9_]+)\}$/.exec(q.choiceFilter.trim());
    if (!m) return list;
    const [, col, field] = m;
    const want = responses[field];
    if (want === undefined || want === null || want === '') return [];
    return list.filter(c => (c.extra?.[col] ?? null) === want);
  }

  const set = (name, v) => { if (!readOnly) onChange({ ...responses, [name]: v }); };

  return (
    <div className="asm-form">
      {rows.map(({ kind, q }) => {
        if (kind === 'group') {
          return (
            <h3 key={`g-${q.name}`} className="asm-group">{label(q, lang)}</h3>
          );
        }
        if (q.type === 'note') {
          const isAlert = /CRITICAL|إنذار/.test(label(q, lang));
          return (
            <div key={q.name} className={`asm-note${isAlert ? ' alert' : ''}`}>
              {interpolate(label(q, lang), ctx)}
            </div>
          );
        }
        if (q.type === 'calculate') {
          let v = null;
          try { v = q.calculation ? evaluateExpression(q.calculation, ctx) : null; } catch { v = null; }
          return (
            <div key={q.name} className="asm-calc">
              <span className="mono">{q.name}</span>
              <b>{v === null || v === undefined ? '—' : String(v)}</b>
            </div>
          );
        }

        const errs = errorsFor(q);
        const v = responses[q.name];
        const h = hint(q, lang);
        return (
          <div key={q.name} className={`asm-q${errs.length ? ' has-err' : ''}`}>
            <label htmlFor={`f-${q.name}`}>
              {label(q, lang)}
              {q.required && <span className="asm-req" aria-hidden="true"> *</span>}
              <span className="asm-name mono">{q.name}</span>
            </label>
            {h && <div className="asm-hint">{h}</div>}

            {q.type === 'select_one' && (
              <select id={`f-${q.name}`} value={v ?? ''} disabled={readOnly}
                onChange={e => set(q.name, e.target.value || undefined)}>
                <option value="">{t('— اختر —', '— select —')}</option>
                {choicesFor(q).map(c => (
                  <option key={c.name} value={c.name}>{c.labels?.[lang] || c.labels?.en || c.name}</option>
                ))}
              </select>
            )}

            {q.type === 'select_multiple' && (
              <div className="asm-multi">
                {choicesFor(q).map(c => {
                  const arr = Array.isArray(v) ? v : [];
                  const on = arr.includes(c.name);
                  return (
                    <label key={c.name} className={`asm-check${on ? ' on' : ''}`}>
                      <input type="checkbox" checked={on} disabled={readOnly}
                        onChange={() => set(q.name, on ? arr.filter(x => x !== c.name) : [...arr, c.name])} />
                      <span>{c.labels?.[lang] || c.labels?.en || c.name}</span>
                    </label>
                  );
                })}
              </div>
            )}

            {(q.type === 'integer' || q.type === 'decimal') && (
              <input id={`f-${q.name}`} inputMode={q.type === 'integer' ? 'numeric' : 'decimal'}
                value={v ?? ''} disabled={readOnly}
                onChange={e => {
                  const raw = e.target.value;
                  set(q.name, raw === '' ? undefined : (q.type === 'integer' ? raw.replace(/[^\d-]/g, '') : raw));
                }} />
            )}

            {q.type === 'text' && (
              q.name === 'comments' || q.name === 'improve_one' || q.name === 'reopen_needs'
                ? <textarea id={`f-${q.name}`} rows="2" value={v ?? ''} disabled={readOnly}
                    onChange={e => set(q.name, e.target.value || undefined)} />
                : <input id={`f-${q.name}`} value={v ?? ''} disabled={readOnly}
                    onChange={e => set(q.name, e.target.value || undefined)} />
            )}

            {q.type === 'geopoint' && (
              <GeoPoint q={q} value={v} onChange={val => set(q.name, val || undefined)} t={t} />
            )}

            {errs.map(e => <div key={e.kind} className="asm-err">⚠ {e.message}</div>)}
          </div>
        );
      })}
    </div>
  );
}
