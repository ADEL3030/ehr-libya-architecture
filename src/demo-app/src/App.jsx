import React, { useEffect, useState } from 'react';
import { db, seedIfEmpty } from './db.js';
import Registration from './Registration.jsx';
import PatientView from './PatientView.jsx';
import Dashboard from './Dashboard.jsx';

const ROLES = [
  { id: 'clerk', ar: 'موظف تسجيل', en: 'Registration clerk' },
  { id: 'nurse', ar: 'ممرض/ممرضة', en: 'Nurse' },
  { id: 'gp', ar: 'طبيب عائلة', en: 'Family physician' },
];

export default function App() {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState(null);
  const [view, setView] = useState('dashboard'); // dashboard | registration | patient
  const [patientId, setPatientId] = useState(null);
  const [lang, setLang] = useState('ar');

  useEffect(() => { seedIfEmpty().then(() => setReady(true)); }, []);
  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
  }, [lang]);

  const t = (arS, enS) => (lang === 'ar' ? arS : enS);

  if (!ready) return <div style={{ padding: 40, textAlign: 'center' }}>… جارٍ التحميل</div>;

  if (!user) {
    return (
      <div className="login">
        <div className="box">
          <h1>سِجِلّ — الملف الصحي الإلكتروني</h1>
          <div className="sub">
            National PHC EHR — Libya · تطبيق تجريبي<br />
            مركز صحي النموذج — تاجوراء (بيئة عرض)
          </div>
          <label>{t('اختر دورك للدخول', 'Choose your role')}</label>
          <div className="chips" style={{ marginBottom: 16 }}>
            {ROLES.map(r => (
              <button key={r.id} className={user?.id === r.id ? 'on' : ''} onClick={() => setUser(r)}>
                {t(r.ar, r.en)}
              </button>
            ))}
          </div>
          <div className="demo-note">
            ⚠️ كل البيانات هنا <b>تخيلية بالكامل</b> وتبقى داخل متصفحك فقط — لا خادم ولا إرسال.
            النظام الفعلي يعمل على عقدة المرفق المحلية وفق البنية المعتمدة.
            <span style={{ direction: 'ltr', display: 'block', textAlign: 'end' }}>
              Synthetic demo data only — everything stays in your browser (IndexedDB).
            </span>
          </div>
        </div>
      </div>
    );
  }

  const openPatient = id => { setPatientId(id); setView('patient'); };

  return (
    <>
      <div className="topbar">
        <span className="brand">سِجِلّ</span>
        <span className="fac">مركز صحي النموذج — تاجوراء · {user.ar}</span>
        <span className="spacer" />
        <span className="chip online" title="facility node reachable">● {t('متصل بعقدة المرفق', 'Facility node OK')}</span>
        <button className="lang" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'EN' : 'عربي'}</button>
        <a href="../">⌂ {t('الموقع', 'Site')}</a>
        <a href="#" onClick={e => { e.preventDefault(); setUser(null); }}>{t('خروج', 'Logout')}</a>
      </div>
      <nav className="mainnav">
        <button className={view === 'dashboard' ? 'active' : ''} onClick={() => setView('dashboard')}>📊 {t('اللوحة', 'Dashboard')}</button>
        <button className={view === 'registration' ? 'active' : ''} onClick={() => setView('registration')}>🔍 {t('بحث / تسجيل', 'Search / Register')}</button>
        {patientId && <button className={view === 'patient' ? 'active' : ''} onClick={() => setView('patient')}>🩺 {t('ملف المريض', 'Patient file')}</button>}
      </nav>
      <div className="page">
        {view === 'dashboard' && <Dashboard t={t} openPatient={openPatient} />}
        {view === 'registration' && <Registration t={t} openPatient={openPatient} />}
        {view === 'patient' && patientId && <PatientView t={t} patientId={patientId} user={user} />}
      </div>
    </>
  );
}
