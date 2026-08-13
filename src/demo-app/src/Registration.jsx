import React, { useEffect, useState } from 'react';
import { db, queueOutbox } from './db.js';
import { searchScore, normalizeArabicName, formatAge } from './clinical.js';
import MunicipalityPicker from './directory/MunicipalityPicker.jsx';

export default function Registration({ t, openPatient }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState({ given: '', father: '', grand: '', family: '', sex: 'M', birthDate: '', phone: '', municipality: '', municipalityId: null });
  const [dupWarn, setDupWarn] = useState(null);
  const [savedId, setSavedId] = useState(null);

  useEffect(() => {
    let live = true;
    (async () => {
      if (!q.trim()) { setResults([]); return; }
      const all = await db.patients.toArray();
      const scored = all.map(p => ({ p, s: searchScore(p, q) })).filter(x => x.s > 0)
        .sort((a, b) => b.s - a.s).slice(0, 8);
      if (live) setResults(scored);
    })();
    return () => { live = false; };
  }, [q]);

  // live duplicate warning while typing the new-patient name
  useEffect(() => {
    let live = true;
    (async () => {
      const full = `${form.given} ${form.father} ${form.grand} ${form.family}`.trim();
      if (full.length < 6) { setDupWarn(null); return; }
      const all = await db.patients.toArray();
      const hit = all.map(p => ({ p, s: searchScore(p, full) })).filter(x => x.s >= 55).sort((a, b) => b.s - a.s)[0];
      if (live) setDupWarn(hit ? hit.p : null);
    })();
    return () => { live = false; };
  }, [form.given, form.father, form.grand, form.family]);

  async function save() {
    const fullName = `${form.given} ${form.father} ${form.grand} ${form.family}`.trim();
    const id = crypto.randomUUID();
    const patient = {
      id,
      healthNumber: `TMP-${Date.now().toString().slice(-6)}`, // temporary identifier pathway (reconciled later)
      ...form, fullName,
      normalizedName: normalizeArabicName(fullName),
      familyFile: `FF-${form.family || 'جديد'}-1`,
      bloodGroup: '', allergies: [], chronic: [],
      pendingIdentity: true,
    };
    await db.patients.add(patient);
    await queueOutbox('Patient', id);
    setSavedId(id);
  }

  const set = k => e => setForm({ ...form, [k]: e.target.value });

  return (
    <>
      <div className="card">
        <h2>🔍 {t('ابحث قبل أن تسجّل — دائماً', 'Search before create — always')}</h2>
        <input
          placeholder={t('الرقم الصحي، الاسم (يتسامح مع الأخطاء)، الهاتف، أو رقم ملف العائلة…', 'Health Number, name (typo-tolerant), phone, or family file…')}
          value={q} onChange={e => setQ(e.target.value)} autoFocus
        />
        <div style={{ marginTop: 12 }}>
          {results.map(({ p, s }) => (
            <div className="result" key={p.id} onClick={() => openPatient(p.id)}>
              <div className="avatar" style={{ width: 38, height: 38, borderRadius: '50%', background: 'var(--green-700)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800 }}>{p.given[0]}</div>
              <div>
                <div style={{ fontWeight: 700 }}>{p.fullName}</div>
                <div className="muted">{p.sex === 'F' ? t('أنثى', 'Female') : t('ذكر', 'Male')} · {formatAge(p.birthDate)} · {p.municipality} · <bdi>{p.healthNumber}</bdi></div>
              </div>
              <span className="score">{t('تطابق', 'match')} {s}%</span>
            </div>
          ))}
          {q && !results.length && <div className="muted">{t('لا نتائج — سجّل مريضاً جديداً أدناه.', 'No results — register a new patient below.')}</div>}
        </div>
        <button className="btn secondary" style={{ marginTop: 10 }} onClick={() => setShowNew(!showNew)}>
          ＋ {t('تسجيل مريض جديد', 'Register new patient')}
        </button>
      </div>

      {showNew && (
        <div className="card">
          <h2>📝 {t('تسجيل جديد — الاسم الرباعي', 'New registration — quadripartite name')}</h2>
          <div className="grid4">
            <div><label>{t('الاسم', 'Given')}</label><input value={form.given} onChange={set('given')} /></div>
            <div><label>{t('اسم الأب', 'Father')}</label><input value={form.father} onChange={set('father')} /></div>
            <div><label>{t('اسم الجد', 'Grandfather')}</label><input value={form.grand} onChange={set('grand')} /></div>
            <div><label>{t('اللقب', 'Family')}</label><input value={form.family} onChange={set('family')} /></div>
          </div>
          {dupWarn && (
            <div style={{ background: 'var(--amber-100)', border: '1px solid #f0d9a0', borderRadius: 10, padding: '9px 13px', margin: '10px 0', fontSize: 13 }}>
              ⚠️ {t('تنبيه ازدواج محتمل:', 'Possible duplicate:')} <b>{dupWarn.fullName}</b> — {formatAge(dupWarn.birthDate)} · {dupWarn.municipality}
              <button className="btn ghost" style={{ marginInlineStart: 8, padding: '3px 10px' }} onClick={() => openPatient(dupWarn.id)}>{t('افتح الملف', 'Open file')}</button>
            </div>
          )}
          <div className="grid4" style={{ marginTop: 10 }}>
            <div><label>{t('الجنس', 'Sex')}</label>
              <select value={form.sex} onChange={set('sex')}>
                <option value="M">{t('ذكر', 'Male')}</option><option value="F">{t('أنثى', 'Female')}</option>
              </select></div>
            <div><label>{t('تاريخ الميلاد', 'Birth date')}</label><input type="date" value={form.birthDate} onChange={set('birthDate')} /></div>
            <div><label>{t('الهاتف', 'Phone')}</label><input value={form.phone} onChange={set('phone')} inputMode="tel" /></div>
            {/* Municipality comes from the imported directory; manual entry stays
                possible so registration is never blocked. Choosing a municipality
                does NOT assign the patient to any facility. */}
            <MunicipalityPicker t={t} value={form.municipality} municipalityId={form.municipalityId}
              onChange={({ text, municipalityId }) => setForm(f => ({ ...f, municipality: text, municipalityId }))} />
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 14, flexWrap: 'wrap' }}>
            <button className="btn" disabled={!form.given || !form.family || !form.birthDate} onClick={save}>
              💾 {t('حفظ (يعمل دون اتصال)', 'Save (works offline)')}
            </button>
            <span className="muted">{t('بلا وثائق؟ يُنشأ معرّف مؤقت ولا تُمنع الرعاية أبداً.', 'No documents? A temporary ID is issued — care is never blocked.')}</span>
          </div>
          {savedId && (
            <div style={{ marginTop: 12, background: 'var(--green-50)', border: '1px solid var(--green-600)', borderRadius: 10, padding: '10px 14px', fontSize: 13.5 }}>
              ✅ {t('تم الحفظ محلياً وأُدرج في صندوق المزامنة.', 'Saved locally and queued in the sync outbox.')}
              <button className="btn" style={{ marginInlineStart: 10, padding: '5px 14px' }} onClick={() => openPatient(savedId)}>{t('افتح الملف', 'Open file')}</button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
