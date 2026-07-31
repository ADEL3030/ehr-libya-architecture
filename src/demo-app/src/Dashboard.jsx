import React, { useEffect, useState } from 'react';
import { db } from './db.js';
import { overdueDoses, formatAge } from './clinical.js';

export default function Dashboard({ t, openPatient }) {
  const [stats, setStats] = useState({ patients: 0, encsToday: 0, rx: 0 });
  const [defaulters, setDefaulters] = useState([]);
  const [recent, setRecent] = useState([]);

  useEffect(() => {
    (async () => {
      const patients = await db.patients.toArray();
      const encs = await db.encounters.toArray();
      const rx = await db.prescriptions.count();
      const today = new Date().toISOString().slice(0, 10);
      const encsToday = encs.filter(e => e.date === today).length;

      const defs = [];
      for (const p of patients) {
        const aDays = (Date.now() - new Date(p.birthDate)) / 86400000;
        if (aDays > 2000) continue;
        const imms = await db.immunizations.where('patientId').equals(p.id).toArray();
        const od = overdueDoses(p, imms);
        if (od.length) defs.push({ p, od });
      }
      defs.sort((a, b) => b.od.length - a.od.length);

      setStats({ patients: patients.length, encsToday, rx });
      setDefaulters(defs.slice(0, 8));
      setRecent(encs.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6));
    })();
  }, []);

  const [names, setNames] = useState({});
  useEffect(() => {
    (async () => {
      const map = {};
      for (const e of recent) { const p = await db.patients.get(e.patientId); if (p) map[e.id] = p.fullName; }
      setNames(map);
    })();
  }, [recent]);

  return (
    <>
      <div className="grid4" style={{ marginBottom: 14 }}>
        <div className="tile"><div className="num">{stats.patients}</div><div className="lbl">{t('المرضى المسجلون', 'Registered patients')}</div></div>
        <div className="tile"><div className="num">{stats.encsToday}</div><div className="lbl">{t('لقاءات اليوم', "Today's encounters")}</div></div>
        <div className="tile"><div className="num" style={{ color: defaulters.length ? 'var(--red-600)' : undefined }}>{defaulters.length}</div><div className="lbl">{t('أطفال متأخرون عن التطعيم', 'EPI defaulters')}</div></div>
        <div className="tile"><div className="num">{stats.rx}</div><div className="lbl">{t('وصفات إلكترونية', 'e-Prescriptions')}</div></div>
      </div>

      <div className="card">
        <h2>💉 {t('قائمة المتأخرين عن التطعيم — تُولَّد آلياً وقابلة للتنفيذ', 'EPI defaulter list — auto-generated, actionable')}</h2>
        {!defaulters.length && <div className="muted">{t('لا متأخرين — ممتاز!', 'No defaulters — excellent!')}</div>}
        <table className="list">
          <thead><tr><th>{t('الطفل', 'Child')}</th><th>{t('العمر', 'Age')}</th><th>{t('الجرعات المتأخرة', 'Overdue doses')}</th><th></th></tr></thead>
          <tbody>
            {defaulters.map(({ p, od }) => (
              <tr key={p.id}>
                <td><b>{p.fullName}</b></td>
                <td>{formatAge(p.birthDate)}</td>
                <td>{od.map(v => <span key={v.key} className="tag red">{v.ar}</span>)}</td>
                <td><button className="btn secondary" style={{ padding: '5px 14px', fontSize: 12.5 }} onClick={() => openPatient(p.id)}>{t('افتح البطاقة', 'Open card')}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>🕐 {t('أحدث اللقاءات', 'Recent encounters')}</h2>
        <table className="list">
          <tbody>
            {recent.map(e => (
              <tr key={e.id}>
                <td style={{ whiteSpace: 'nowrap' }}><bdi>{e.date}</bdi></td>
                <td><b>{names[e.id] || '…'}</b></td>
                <td>{e.reason || '—'}</td>
                <td><button className="btn ghost" style={{ padding: '4px 12px', fontSize: 12 }} onClick={() => openPatient(e.patientId)}>{t('فتح', 'open')}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
