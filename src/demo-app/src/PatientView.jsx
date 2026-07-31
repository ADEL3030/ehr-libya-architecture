import React, { useEffect, useState } from 'react';
import { db, queueOutbox } from './db.js';
import {
  formatAge, epiStatus, vitalFlag, EML, FREQ, arabicSig, DIAGNOSES, REASONS,
} from './clinical.js';

export default function PatientView({ t, patientId, user }) {
  const [p, setP] = useState(null);
  const [tab, setTab] = useState('encounter');
  const [encs, setEncs] = useState([]);
  const [imms, setImms] = useState([]);
  const [outbox, setOutbox] = useState([]);

  async function reload() {
    setP(await db.patients.get(patientId));
    setEncs((await db.encounters.where('patientId').equals(patientId).toArray()).sort((a, b) => b.date.localeCompare(a.date)));
    setImms(await db.immunizations.where('patientId').equals(patientId).toArray());
    setOutbox(await db.outbox.toArray());
  }
  useEffect(() => { reload(); const iv = setInterval(reload, 900); return () => clearInterval(iv); }, [patientId]);

  if (!p) return null;
  const isChild = (Date.now() - new Date(p.birthDate)) / 86400000 < 730 * 2.5;

  return (
    <>
      <div className="banner">
        <div className="avatar">{p.given[0]}</div>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div className="name">{p.fullName}</div>
          <div className="sub">
            {p.sex === 'F' ? t('أنثى', 'Female') : t('ذكر', 'Male')} · {formatAge(p.birthDate)} · {p.municipality || '—'} ·
            <bdi> {p.healthNumber}</bdi> {p.pendingIdentity && <span className="tag amber">{t('هوية قيد التسوية', 'identity pending')}</span>}
            · {t('ملف العائلة', 'Family file')}: <bdi>{p.familyFile}</bdi>
          </div>
        </div>
        <div>
          {p.allergies?.length > 0 && <span className="tag red">⚠ {t('حساسية', 'Allergy')}: {p.allergies.map(a => a.ar).join('، ')}</span>}
          {p.chronic?.includes('T90') && <span className="tag amber">{t('سكري', 'DM')}</span>}
          {p.chronic?.includes('K86') && <span className="tag amber">{t('ضغط', 'HTN')}</span>}
          {p.bloodGroup && <span className="tag blue">{p.bloodGroup}</span>}
        </div>
      </div>

      <div className="chips">
        <button className={tab === 'encounter' ? 'on' : ''} onClick={() => setTab('encounter')}>🩺 {t('لقاء سريري جديد', 'New encounter (SOAP)')}</button>
        <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>📜 {t('السجل', 'History')} ({encs.length})</button>
        {isChild && <button className={tab === 'epi' ? 'on' : ''} onClick={() => setTab('epi')}>💉 {t('بطاقة التطعيم', 'EPI card')}</button>}
      </div>

      {tab === 'encounter' && <Encounter t={t} p={p} user={user} onSaved={() => { reload(); setTab('history'); }} />}
      {tab === 'history' && <History t={t} encs={encs} outbox={outbox} />}
      {tab === 'epi' && isChild && <EpiCard t={t} p={p} imms={imms} onGive={reload} />}
    </>
  );
}

function Encounter({ t, p, user, onSaved }) {
  const [reason, setReason] = useState('');
  const [s, setS] = useState('');
  const [vitals, setVitals] = useState({ temp: '', pulse: '', sbp: '', dbp: '', spo2: '', weight: '' });
  const [dx, setDx] = useState('');
  const [plan, setPlan] = useState('');
  const [rx, setRx] = useState([]);
  const [rxDraft, setRxDraft] = useState({ drug: '', dose: '', freq: 'bid', days: '5' });
  const [allergyBlock, setAllergyBlock] = useState(null); // {drug}
  const [overrideReason, setOverrideReason] = useState('');

  const setV = k => e => setVitals({ ...vitals, [k]: e.target.value });

  function addRx() {
    const drug = EML.find(d => d.id === rxDraft.drug);
    if (!drug) return;
    // drug–allergy hard stop (demo: penicillin class)
    const allergic = p.allergies?.some(a => a.substance === 'penicillin') && (drug.cls === 'penicillin' || drug.cls === 'cephalosporin');
    if (allergic && !allergyBlock) { setAllergyBlock({ drug }); return; }
    commitRx(drug, null);
  }
  function commitRx(drug, override) {
    setRx([...rx, { ...rxDraft, id: crypto.randomUUID(), drugAr: drug.ar, drugEn: drug.en, sig: arabicSig(drug, rxDraft.dose || '—', rxDraft.freq, rxDraft.days), override }]);
    setRxDraft({ drug: '', dose: '', freq: 'bid', days: '5' });
    setAllergyBlock(null); setOverrideReason('');
  }

  async function save() {
    const encId = crypto.randomUUID();
    const date = new Date().toISOString().slice(0, 10);
    await db.encounters.add({
      id: encId, patientId: p.id, date, reason, dx,
      soap: { s, o: JSON.stringify(vitals), a: dx, p: plan },
      provider: user.ar, status: 'local',
    });
    for (const [k, v] of Object.entries(vitals)) {
      if (v) await db.observations.add({ id: crypto.randomUUID(), patientId: p.id, encounterId: encId, kind: k, value: v, date });
    }
    for (const r of rx) await db.prescriptions.add({ id: r.id, patientId: p.id, encounterId: encId, ...r, date });
    await queueOutbox('Encounter', encId);
    setTimeout(() => db.encounters.update(encId, { status: 'synced' }), 1600);
    onSaved();
  }

  return (
    <div className="card">
      <h2>🩺 {t('لقاء سريري — SOAP في شاشة واحدة', 'Clinical encounter — one-screen SOAP')}</h2>

      <h3>S — {t('سبب الزيارة (ICPC-2)', 'Reason for encounter (ICPC-2)')}</h3>
      <div className="chips">
        {REASONS.map(r => <button key={r} className={reason === r ? 'on' : ''} onClick={() => setReason(r)}>{r}</button>)}
      </div>
      <textarea rows="2" placeholder={t('الشكوى والقصة المرضية…', 'Complaint & history…')} value={s} onChange={e => setS(e.target.value)} />

      <h3>O — {t('العلامات الحيوية (تلوين فوري خارج المدى)', 'Vitals (instant out-of-range flags)')}</h3>
      <div className="vitals">
        {[['temp', 'حرارة °C'], ['pulse', 'نبض /د'], ['sbp', 'انقباضي'], ['dbp', 'انبساطي'], ['spo2', 'أكسجة %'], ['weight', 'وزن كغ']].map(([k, lbl]) => {
          const fl = vitalFlag(k, vitals[k], p);
          return (
            <div className="vital" key={k}>
              <input className={fl ? `flag-${fl}` : ''} value={vitals[k]} onChange={setV(k)} inputMode="decimal" placeholder="—" />
              <small>{lbl}{fl === 'danger' ? ' ⛔' : fl === 'warn' ? ' ⚠️' : ''}</small>
            </div>
          );
        })}
      </div>

      <h3>A — {t('التشخيص (مرمّز ثنائي اللغة)', 'Assessment (coded, bilingual)')}</h3>
      <select value={dx} onChange={e => setDx(e.target.value)}>
        <option value="">{t('اختر تشخيصاً…', 'Pick a diagnosis…')}</option>
        {DIAGNOSES.map(d => <option key={d.code} value={d.code}>{d.ar} — {d.en} ({d.code})</option>)}
      </select>

      <h3>P — {t('الخطة والوصفة', 'Plan & prescription')}</h3>
      <div className="grid4">
        <div style={{ gridColumn: 'span 2' }}>
          <label>{t('الدواء (قائمة الأدوية الأساسية)', 'Drug (EML)')}</label>
          <select value={rxDraft.drug} onChange={e => setRxDraft({ ...rxDraft, drug: e.target.value })}>
            <option value="">—</option>
            {EML.map(d => <option key={d.id} value={d.id}>{d.ar} — {d.en}</option>)}
          </select>
        </div>
        <div><label>{t('الجرعة', 'Dose')}</label><input value={rxDraft.dose} onChange={e => setRxDraft({ ...rxDraft, dose: e.target.value })} placeholder="قرص واحد" /></div>
        <div><label>{t('التكرار', 'Frequency')}</label>
          <select value={rxDraft.freq} onChange={e => setRxDraft({ ...rxDraft, freq: e.target.value })}>
            {FREQ.map(f => <option key={f.id} value={f.id}>{f.ar}</option>)}
          </select></div>
      </div>
      <div style={{ display: 'flex', gap: 10, marginTop: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div style={{ width: 110 }}><label>{t('الأيام', 'Days')}</label><input value={rxDraft.days} onChange={e => setRxDraft({ ...rxDraft, days: e.target.value })} inputMode="numeric" /></div>
        <button className="btn secondary" onClick={addRx} disabled={!rxDraft.drug}>＋ {t('أضف للوصفة', 'Add to Rx')}</button>
      </div>
      {rx.map(r => (
        <div className="rx-line" key={r.id}>
          💊 <b>{r.drugAr}</b> <bdi className="muted">{r.drugEn}</bdi> — {r.sig}
          {r.override && <span className="tag red">{t('تجاوز حساسية مسجَّل', 'allergy override recorded')}</span>}
        </div>
      ))}
      <textarea rows="2" style={{ marginTop: 8 }} placeholder={t('نصائح ومتابعة…', 'Advice & follow-up…')} value={plan} onChange={e => setPlan(e.target.value)} />

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 14, flexWrap: 'wrap' }}>
        <button className="btn" onClick={save} disabled={!reason && !dx}>💾 {t('إنهاء اللقاء (حفظ محلي فوري)', 'Complete encounter (instant local save)')}</button>
        <span className="muted">{t('يُحفظ في صندوق صادر دائم ثم يُزامَن — الشبكة ليست شرطاً أبداً.', 'Durable outbox first, then sync — the network is never a precondition.')}</span>
      </div>

      {allergyBlock && (
        <div className="modal-back">
          <div className="modal">
            <h3>⛔ {t('إيقاف صارم: حساسية موثقة', 'Hard stop: documented allergy')}</h3>
            <p>
              {t('المريض لديه حساسية مسجَّلة تجاه', 'Patient has a recorded allergy to')} <b>{t('البنسلين', 'penicillin')}</b>.
              {' '}{t('الدواء المطلوب', 'Requested drug')}: <b>{allergyBlock.drug.ar}</b>.
              {' '}{t('هذا التنبيه غير قابل للتجاهل دون سبب مكتوب يُحفظ في السجل ويُدقَّق.', 'This alert cannot be dismissed without a typed reason, which is stored and audited.')}
            </p>
            <label>{t('سبب التجاوز (إلزامي)', 'Override reason (mandatory)')}</label>
            <textarea rows="2" value={overrideReason} onChange={e => setOverrideReason(e.target.value)} />
            <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
              <button className="btn" style={{ background: 'var(--red-600)' }} disabled={overrideReason.trim().length < 10}
                onClick={() => commitRx(allergyBlock.drug, overrideReason)}>
                {t('تجاوز مع تسجيل السبب', 'Override & record reason')}
              </button>
              <button className="btn secondary" onClick={() => { setAllergyBlock(null); setRxDraft({ ...rxDraft, drug: '' }); }}>
                {t('إلغاء الدواء', 'Cancel drug')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function History({ t, encs, outbox }) {
  const syncOf = id => outbox.find(o => o.entityId === id)?.status;
  return (
    <div className="card">
      <h2>📜 {t('اللقاءات السابقة', 'Previous encounters')}</h2>
      {!encs.length && <div className="muted">{t('لا لقاءات بعد.', 'No encounters yet.')}</div>}
      <table className="list">
        <tbody>
          {encs.map(e => (
            <tr key={e.id}>
              <td style={{ whiteSpace: 'nowrap' }}><bdi>{e.date}</bdi></td>
              <td><b>{e.reason || '—'}</b>{e.dx ? ` · ${e.dx}` : ''}</td>
              <td className="muted">{e.provider}</td>
              <td>
                {(syncOf(e.id) === 'local' || e.status === 'local')
                  ? <span className="sync local">💾 {t('حفظ محلياً', 'saved locally')}</span>
                  : <span className="sync synced">✓ {t('مُزامَن', 'synced')}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EpiCard({ t, p, imms, onGive }) {
  const rows = epiStatus(p, imms);
  async function give(v) {
    await db.immunizations.add({ id: crypto.randomUUID(), patientId: p.id, vaccineKey: v.key, date: new Date().toISOString().slice(0, 10), lot: 'LOT-DEMO-26', origin: 'point_of_care' });
    await queueOutbox('Immunization', v.key);
    onGive();
  }
  const labels = { given: t('أُعطي ✓', 'given ✓'), due: t('مستحق الآن', 'due now'), overdue: t('متأخر!', 'overdue!'), future: t('لاحقاً', 'later') };
  return (
    <div className="card">
      <h2>💉 {t('بطاقة التطعيم — تُقيَّم آلياً من محرك المواعيد', 'EPI card — evaluated by the due-date engine')}</h2>
      <div className="epi-grid">
        {rows.map(v => (
          <div key={v.key} className={`epi-cell ${v.status}`}>
            <div><b>{v.ar}</b></div>
            <div className="muted" style={{ fontSize: 11 }}><bdi>{v.en}</bdi></div>
            <div className="st">{labels[v.status]}</div>
            {(v.status === 'due' || v.status === 'overdue') && (
              <button className="btn" style={{ padding: '4px 12px', fontSize: 12, marginTop: 5 }} onClick={() => give(v)}>
                {t('إعطاء الجرعة', 'Give dose')}
              </button>
            )}
          </div>
        ))}
      </div>
      <p className="muted" style={{ marginTop: 10 }}>
        {t('الجدول هنا نسخة تجريبية مبسطة معلَّمة PLACEHOLDER — الجدول الوطني إعدادٌ مُرقَّم الإصدارات تملكه المجموعة الاستشارية السريرية.',
          'Simplified demo schedule (PLACEHOLDER) — the national schedule is versioned configuration owned by the Clinical Advisory Group.')}
      </p>
    </div>
  );
}
