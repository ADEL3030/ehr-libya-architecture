import React, { useEffect, useState } from 'react';
import { db, seedIfEmpty } from './db.js';
import Registration from './Registration.jsx';
import PatientView from './PatientView.jsx';
import Dashboard from './Dashboard.jsx';
import FacilityDirectory from './directory/FacilityDirectory.jsx';
import FacilitySelector from './directory/FacilitySelector.jsx';
import { seedDirectoryIfNeeded, getSelectedFacility } from './directory/directory-store.js';
import AssessmentWorkspace from './assessment/AssessmentWorkspace.jsx';
import { seedAssessmentDefinitionsIfNeeded } from './assessment/assessment-store.js';
import MonitoringWorkspace from './monitoring/MonitoringWorkspace.jsx';
import { seedMonitoringIfNeeded } from './monitoring/monitoring-store.js';
import { seedMisV2IfNeeded } from './monitoring/mis-v2-store.js';

const ROLES = [
  { id: 'clerk', ar: 'موظف تسجيل', en: 'Registration clerk' },
  { id: 'nurse', ar: 'ممرض/ممرضة', en: 'Nurse' },
  { id: 'gp', ar: 'طبيب عائلة', en: 'Family physician' },
];

export default function App() {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState(null);
  const [view, setView] = useState('dashboard'); // dashboard | registration | patient | directory
  const [patientId, setPatientId] = useState(null);
  const [lang, setLang] = useState('ar');
  const [facility, setFacility] = useState(null); // current facility context (directory or synthetic default)
  const [showFacilityPicker, setShowFacilityPicker] = useState(false);

  const refreshFacility = () => getSelectedFacility().then(setFacility);
  useEffect(() => {
    (async () => {
      await seedIfEmpty();
      await seedDirectoryIfNeeded();
      await seedAssessmentDefinitionsIfNeeded();
      await seedMonitoringIfNeeded();
      await seedMisV2IfNeeded();
      await refreshFacility();
      setReady(true);
    })();
  }, []);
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
            {facility ? t(facility.nameAr, facility.nameEn || facility.nameAr) : '…'} ({t('بيئة عرض', 'demo environment')})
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
            ⚠️ البيانات السريرية وبيانات المرضى هنا <b>تخيلية بالكامل</b>. بيانات دليل المرافق
            <b> مرجعية مستوردة من ملف المصدر</b> (وزارة الصحة). كل شيء يبقى داخل متصفحك فقط — لا خادم ولا إرسال.
            النظام الفعلي يعمل على عقدة المرفق المحلية وفق البنية المعتمدة.
            <span style={{ direction: 'ltr', display: 'block', textAlign: 'end' }}>
              Clinical/patient data is synthetic. Facility directory reference data is source-imported.
              Everything stays in your browser (IndexedDB).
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
        <button className="fac fac-btn" title={t('تغيير المرفق الحالي', 'Change current facility')}
          onClick={() => setShowFacilityPicker(true)}>
          📍 {facility ? t(facility.nameAr, facility.nameEn || facility.nameAr) : '…'}
          {facility?.synthetic && <span className="fac-syn"> · {t('تجريبي', 'demo')}</span>} · {user.ar}
        </button>
        <span className="spacer" />
        <span className="chip online" title="facility node reachable">● {t('متصل بعقدة المرفق', 'Facility node OK')}</span>
        <button className="lang" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'EN' : 'عربي'}</button>
        <a href="../">⌂ {t('الموقع', 'Site')}</a>
        <a href="#" onClick={e => { e.preventDefault(); setUser(null); }}>{t('خروج', 'Logout')}</a>
      </div>
      <nav className="mainnav">
        <button className={view === 'dashboard' ? 'active' : ''} onClick={() => setView('dashboard')}>📊 {t('اللوحة', 'Dashboard')}</button>
        <button className={view === 'registration' ? 'active' : ''} onClick={() => setView('registration')}>🔍 {t('بحث / تسجيل', 'Search / Register')}</button>
        <button className={view === 'directory' ? 'active' : ''} onClick={() => setView('directory')}>🏥 {t('دليل المرافق', 'Facility directory')}</button>
        <button className={view === 'assessments' ? 'active' : ''} onClick={() => setView('assessments')}>📋 {t('التقييمات', 'Assessments')}</button>
        <button className={view === 'monitoring' ? 'active' : ''} onClick={() => setView('monitoring')}>📈 {t('المتابعة والتحسين', 'Monitoring & Improvement')}</button>
        {patientId && <button className={view === 'patient' ? 'active' : ''} onClick={() => setView('patient')}>🩺 {t('ملف المريض', 'Patient file')}</button>}
      </nav>
      <div className="page">
        {view === 'dashboard' && <Dashboard t={t} openPatient={openPatient} />}
        {view === 'registration' && <Registration t={t} openPatient={openPatient} />}
        {view === 'directory' && <FacilityDirectory t={t} onFacilityContextChanged={refreshFacility} />}
        {view === 'assessments' && <AssessmentWorkspace t={t} lang={lang} currentFacility={facility} />}
        {view === 'monitoring' && <MonitoringWorkspace t={t} lang={lang} currentFacility={facility} />}
        {view === 'patient' && patientId && <PatientView t={t} patientId={patientId} user={user} />}
      </div>
      {showFacilityPicker && (
        <FacilitySelector t={t} onClose={() => setShowFacilityPicker(false)} onSelected={refreshFacility} />
      )}
    </>
  );
}
