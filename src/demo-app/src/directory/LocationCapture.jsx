import React, { useEffect, useMemo, useState } from 'react';
import {
  LOCATION_STATUS, CAPTURE_METHOD, METHOD_LABELS, LOCATION_SOURCE, SOURCE_LABELS,
  ACCURACY, resolveFacilityLocation, locationCoverage,
  LOCATION_FILTERS, LOCATION_FILTER_LABELS,
} from './facility-location.js';
import {
  proposeLocation, verifyLocation, rejectLocation, listObservations,
  listObservationsFor, importLocationCsv,
} from './location-store.js';

// Governed GPS capture. Capturing a coordinate NEVER updates the facility
// master: it creates a proposed observation that a named reviewer must accept.

export function LocationBadge({ t, resolved }) {
  const s = SOURCE_LABELS[resolved.source];
  const cls = resolved.source === LOCATION_SOURCE.VERIFIED_OBSERVATION ? 'green'
    : resolved.source === LOCATION_SOURCE.SOURCE_WORKBOOK ? 'blue'
    : resolved.source === LOCATION_SOURCE.MUNICIPALITY_CENTRE ? 'amber' : 'grey';
  const sym = resolved.source === LOCATION_SOURCE.VERIFIED_OBSERVATION ? '✓'
    : resolved.source === LOCATION_SOURCE.SOURCE_WORKBOOK ? '📄'
    : resolved.source === LOCATION_SOURCE.MUNICIPALITY_CENTRE ? '≈' : '—';
  return <span className={`tag ${cls}`}>{sym} {t(s.ar, s.en)}</span>;
}

export function LocationFilterSelect({ t, value, onChange }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{t('الموقع: الكل', 'Location: all')}</option>
      {Object.entries(LOCATION_FILTER_LABELS).map(([k, l]) => (
        <option key={k} value={k}>{t(l.ar, l.en)}</option>
      ))}
    </select>
  );
}

/** Capture panel for one facility, plus its observation history. */
export function FacilityLocationPanel({ t, facility, facilities, regionBounds, municipality, onChanged }) {
  const [observations, setObservations] = useState([]);
  const [all, setAll] = useState([]);
  const [form, setForm] = useState({ latitude: '', longitude: '', accuracyMetres: '', collector: '', evidence: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [warnings, setWarnings] = useState([]);
  const [ok, setOk] = useState(null);
  const [reviewer, setReviewer] = useState('');

  const refresh = async () => {
    setObservations(await listObservationsFor(facility.id));
    setAll(await listObservations());
  };
  useEffect(() => { refresh(); }, [facility.id]);

  const resolved = useMemo(() => resolveFacilityLocation(facility, all, municipality), [facility, all, municipality]);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  async function capture(method) {
    setErr(null); setOk(null); setWarnings([]);
    setBusy(true);
    try {
      const rec = await proposeLocation({
        facility, ...form, method, facilities, regionBounds,
        collector: form.collector,
      });
      setWarnings(rec.validationWarnings || []);
      setOk(t('سُجِّل الموقع كمقترح — يحتاج مراجعة قبل أن يصبح موقع المرفق.',
        'Location recorded as PROPOSED — it needs review before it becomes the facility location.'));
      setForm({ latitude: '', longitude: '', accuracyMetres: '', collector: form.collector, evidence: '', notes: '' });
      await refresh(); onChanged?.();
    } catch (e) {
      setErr(e.message);
      setWarnings(e.validation?.warnings || []);
    }
    setBusy(false);
  }

  function useDevice() {
    if (!navigator.geolocation) { setErr(t('تحديد الموقع غير متاح في هذا المتصفح.', 'Geolocation is not available in this browser.')); return; }
    setBusy(true); setErr(null);
    navigator.geolocation.getCurrentPosition(
      p => {
        setForm(f => ({
          ...f,
          latitude: p.coords.latitude.toFixed(6),
          longitude: p.coords.longitude.toFixed(6),
          accuracyMetres: p.coords.accuracy ? String(Math.round(p.coords.accuracy)) : '',
        }));
        setBusy(false);
      },
      e => { setErr(e.message); setBusy(false); },
      { enableHighAccuracy: true, timeout: 20000 },
    );
  }

  const pending = observations.filter(o => o.status === LOCATION_STATUS.PROPOSED);

  return (
    <div className="card">
      <h3>📍 {t('موقع المرفق', 'Facility location')}</h3>
      <div className="loc-current">
        <LocationBadge t={t} resolved={resolved} />
        {resolved.latitude !== null ? (
          <span className="mono"><bdi>{resolved.latitude.toFixed(5)}, {resolved.longitude.toFixed(5)}</bdi></span>
        ) : <span className="muted">{t('لا إحداثيات', 'no coordinates')}</span>}
        {resolved.accuracyMetres != null && <span className="muted">±{resolved.accuracyMetres} m</span>}
        {resolved.approximate && (
          <span className="muted">{t('تقريب — ليس موقع المرفق الفعلي.', 'Approximation — not the facility’s actual position.')}</span>
        )}
        {resolved.reviewer && (
          <span className="muted">{t('راجعه', 'reviewed by')} {resolved.reviewer} · <bdi>{String(resolved.reviewedAt).slice(0, 10)}</bdi></span>
        )}
      </div>
      <div className="muted" style={{ marginTop: 6 }}>
        {t('لا يُحدَّث سجل المرفق أبداً بالتقاط مباشر: كل إحداثي يُسجَّل كملاحظة مقترحة ولا يصبح موقعاً فعلياً إلا بمراجعة شخص مُسمّى.',
          'A capture never updates the facility record: every coordinate is stored as a proposed observation and becomes the active location only after a named person reviews it.')}
      </div>

      <h3>{t('التقاط إحداثيات جديدة', 'Capture a new coordinate')}</h3>
      <div className="grid4">
        <div><label>{t('خط العرض', 'Latitude')}</label>
          <input inputMode="decimal" value={form.latitude} onChange={e => set('latitude', e.target.value)} /></div>
        <div><label>{t('خط الطول', 'Longitude')}</label>
          <input inputMode="decimal" value={form.longitude} onChange={e => set('longitude', e.target.value)} /></div>
        <div><label>{t('الدقة (متر)', 'Accuracy (m)')}</label>
          <input inputMode="numeric" value={form.accuracyMetres} onChange={e => set('accuracyMetres', e.target.value)} />
          <div className="muted" style={{ fontSize: 11 }}>{t(`الهدف ≤ ${ACCURACY.acceptable} م`, `target ≤ ${ACCURACY.acceptable} m`)}</div></div>
        <div><label>{t('اسم من التقط', 'Captured by')} *</label>
          <input value={form.collector} onChange={e => set('collector', e.target.value)} /></div>
      </div>
      <div className="grid2" style={{ marginTop: 8 }}>
        <div><label>{t('الدليل / المصدر', 'Evidence / source')}</label>
          <input value={form.evidence} onChange={e => set('evidence', e.target.value)}
            placeholder={t('مثال: التقاط عند المدخل الرئيسي أثناء زيارة التقييم', 'e.g. captured at the main entrance during the assessment visit')} /></div>
        <div><label>{t('ملاحظات', 'Notes')}</label>
          <input value={form.notes} onChange={e => set('notes', e.target.value)} /></div>
      </div>
      <div className="mon-actions" style={{ paddingTop: 10 }}>
        <button className="btn ghost" disabled={busy} onClick={useDevice}>
          📡 {t('اقرأ من الجهاز', 'Read from device')}
        </button>
        <button className="btn secondary" disabled={busy || !form.collector.trim() || !form.latitude || !form.longitude}
          onClick={() => capture(CAPTURE_METHOD.DEVICE)}>
          {t('اقترح (التقاط بالجهاز)', 'Propose (device GPS)')}
        </button>
        <button className="btn secondary" disabled={busy || !form.collector.trim() || !form.latitude || !form.longitude}
          onClick={() => capture(CAPTURE_METHOD.MANUAL)}>
          {t('اقترح (إدخال يدوي)', 'Propose (manual entry)')}
        </button>
      </div>
      {err && <div className="mon-err" style={{ marginTop: 8 }}>⚠ {err}</div>}
      {warnings.length > 0 && (
        <ul className="loc-warnings">
          {warnings.map((w, i) => <li key={i}>⚠ {w.message}</li>)}
        </ul>
      )}
      {ok && <div className="mon-commit-ok">{ok}</div>}

      {observations.length > 0 && (
        <>
          <h3>{t('سجل الملاحظات', 'Observation history')}</h3>
          {pending.length > 0 && (
            <div className="grid2" style={{ marginBottom: 8 }}>
              <div><label>{t('اسم المراجع', 'Reviewer name')}</label>
                <input value={reviewer} onChange={e => setReviewer(e.target.value)} /></div>
            </div>
          )}
          <div className="tw">
            <table className="list">
              <thead><tr>
                <th>{t('الإحداثيات', 'Coordinates')}</th><th>{t('الطريقة', 'Method')}</th>
                <th>{t('الدقة', 'Accuracy')}</th><th>{t('التقطها', 'Captured by')}</th>
                <th>{t('الحالة', 'Status')}</th><th></th>
              </tr></thead>
              <tbody>
                {observations.sort((a, b) => String(b.capturedAt).localeCompare(String(a.capturedAt))).map(o => (
                  <tr key={o.id}>
                    <td className="mono"><bdi>{o.latitude?.toFixed(5)}, {o.longitude?.toFixed(5)}</bdi>
                      {o.validationWarnings?.length > 0 && (
                        <div className="muted" style={{ fontSize: 11 }}>⚠ {o.validationWarnings.length} {t('تنبيه', 'warning(s)')}</div>
                      )}</td>
                    <td>{t(METHOD_LABELS[o.method]?.ar, METHOD_LABELS[o.method]?.en)}</td>
                    <td className="num">{o.accuracyMetres != null ? `±${o.accuracyMetres} m` : '—'}</td>
                    <td>{o.collector}<div className="muted"><bdi>{String(o.capturedAt).slice(0, 10)}</bdi></div></td>
                    <td>
                      <span className={`tag ${o.status === LOCATION_STATUS.VERIFIED ? 'green'
                        : o.status === LOCATION_STATUS.REJECTED ? 'red'
                        : o.status === LOCATION_STATUS.SUPERSEDED ? 'grey' : 'amber'}`}>{o.status}</span>
                      {o.reviewer && <div className="muted" style={{ fontSize: 11 }}>{o.reviewer}</div>}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {o.status === LOCATION_STATUS.PROPOSED && (
                        <>
                          <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }}
                            disabled={!reviewer.trim()}
                            onClick={async () => { await verifyLocation(o.id, { reviewer }); await refresh(); onChanged?.(); }}>
                            ✓ {t('اعتماد', 'Verify')}
                          </button>
                          <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--red-600)' }}
                            disabled={!reviewer.trim()}
                            onClick={async () => { await rejectLocation(o.id, { reviewer, reason: 'rejected on review' }); await refresh(); onChanged?.(); }}>
                            {t('رفض', 'Reject')}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pending.length > 0 && !reviewer.trim() && (
            <div className="mon-warn">{t('أدخل اسم المراجع لاعتماد أو رفض ملاحظة.', 'Enter a reviewer name to verify or reject an observation.')}</div>
          )}
        </>
      )}
    </div>
  );
}

/** Coverage roll-up + pending-review queue + CSV batch, for the directory. */
export function LocationCoveragePanel({ t, facilities, municipalities, regionBounds, onChanged }) {
  const [obs, setObs] = useState([]);
  const [csv, setCsv] = useState('');
  const [dry, setDry] = useState(null);
  const [collector, setCollector] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const refresh = async () => setObs(await listObservations());
  useEffect(() => { refresh(); }, []);

  const munById = useMemo(() => new Map((municipalities || []).map(m => [m.id, m])), [municipalities]);
  const cov = useMemo(() => locationCoverage(facilities, obs, munById), [facilities, obs, munById]);
  const pending = obs.filter(o => o.status === LOCATION_STATUS.PROPOSED);

  function parseCsv(text) {
    const lines = text.trim().split(/\r?\n/);
    if (lines.length < 2) return [];
    const head = lines[0].split(',').map(h => h.trim());
    return lines.slice(1).map(l => {
      const cells = l.split(',');
      return Object.fromEntries(head.map((h, i) => [h, (cells[i] ?? '').trim()]));
    });
  }

  return (
    <div className="card">
      <h2>📍 {t('تغطية الإحداثيات', 'Location coverage')}</h2>
      <div className="grid4">
        <div className="tile"><div className="num" style={{ color: 'var(--green-700)' }}>{cov.verified}</div>
          <div className="lbl">{t('مُتحقَّقة ميدانياً', 'Field-verified')}</div></div>
        <div className="tile"><div className="num">{cov.sourceOnly}</div>
          <div className="lbl">{t('من ملف المصدر فقط', 'Workbook-supplied only')}</div></div>
        <div className="tile"><div className="num" style={{ color: 'var(--amber-600)' }}>{cov.approximate}</div>
          <div className="lbl">{t('تقريب البلدية فقط', 'Municipality approximation only')}</div></div>
        <div className="tile"><div className="num" style={{ color: pending.length ? 'var(--blue-600)' : undefined }}>{pending.length}</div>
          <div className="lbl">{t('بانتظار المراجعة', 'Awaiting review')}</div></div>
      </div>
      <div className="muted" style={{ marginTop: 8 }}>
        {t(`${cov.verified + cov.sourceOnly} من ${cov.total} مرفق لديه إحداثيات فعلية؛ الباقي يُعرض عند مركز البلدية ويُعلَّم تقريبياً.`,
          `${cov.verified + cov.sourceOnly} of ${cov.total} facilities have an actual coordinate; the rest are shown at their municipality centre and labelled approximate.`)}
      </div>

      <h3>{t('استيراد دفعة إحداثيات (CSV)', 'Batch location import (CSV)')}</h3>
      <div className="muted" style={{ marginBottom: 6 }}>
        {t('الأعمدة: Facility_ID, Latitude, Longitude, Accuracy_Metres, Evidence, Notes — كل صف يدخل كمقترح ويحتاج مراجعة.',
          'Columns: Facility_ID, Latitude, Longitude, Accuracy_Metres, Evidence, Notes — every row lands as PROPOSED and still needs review.')}
      </div>
      <textarea rows="4" value={csv} onChange={e => { setCsv(e.target.value); setDry(null); }}
        placeholder="Facility_ID,Latitude,Longitude,Accuracy_Metres,Evidence,Notes" />
      <div className="mon-actions" style={{ paddingTop: 8 }}>
        <input style={{ maxWidth: 220 }} placeholder={t('اسم من التقط', 'Collector name')}
          value={collector} onChange={e => setCollector(e.target.value)} />
        <button className="btn secondary" disabled={!csv.trim() || busy}
          onClick={async () => {
            setBusy(true); setErr(null);
            try { setDry(await importLocationCsv({ rows: parseCsv(csv), facilities, regionBounds, commit: false })); }
            catch (e) { setErr(e.message); }
            setBusy(false);
          }}>🔍 {t('تحقق جاف', 'Dry run')}</button>
        <button className="btn" disabled={!dry || dry.accepted === 0 || !collector.trim() || busy}
          onClick={async () => {
            setBusy(true); setErr(null);
            try {
              const res = await importLocationCsv({ rows: parseCsv(csv), facilities, regionBounds, collector, commit: true });
              setDry(res); setCsv(''); await refresh(); onChanged?.();
            } catch (e) { setErr(e.message); }
            setBusy(false);
          }}>✓ {t('استيراد كمقترحات', 'Import as proposals')}{dry ? ` (${dry.accepted})` : ''}</button>
      </div>
      {err && <div className="mon-err">⚠ {err}</div>}
      {dry && (
        <div className="tw" style={{ marginTop: 10 }}>
          <div className="muted" style={{ marginBottom: 6 }}>
            {dry.committed
              ? t(`استُورد ${dry.written} مقترحاً. ${dry.note}`, `${dry.written} proposal(s) imported. ${dry.note}`)
              : t(`قراءة ${dry.rowsRead} صف · مقبول ${dry.accepted} · مرفوض ${dry.rejected} — لم يُكتب شيء.`,
                  `${dry.rowsRead} rows read · ${dry.accepted} accepted · ${dry.rejected} rejected — nothing written.`)}
          </div>
          <table className="list">
            <thead><tr><th>{t('الصف', 'Row')}</th><th>{t('المرفق', 'Facility')}</th><th>{t('الإجراء', 'Action')}</th><th>{t('الملاحظات', 'Issues')}</th></tr></thead>
            <tbody>
              {dry.results.map(r => (
                <tr key={r.rowNumber} className={r.action === 'reject' ? 'mon-row-dq-fail' : ''}>
                  <td className="num">{r.rowNumber}</td>
                  <td>{r.facilityName || <span className="mono">{r.code}</span>}</td>
                  <td><span className={`tag ${r.action === 'reject' ? 'red' : r.action === 'skip' ? 'grey' : 'green'}`}>{r.action}</span></td>
                  <td>{r.issues.map((i, k) => (
                    <div key={k} className={i.severity === 'error' ? 'mon-err' : 'muted'} style={{ fontSize: 11.5 }}>{i.message}</div>
                  ))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
