import React, { Suspense, lazy, useEffect, useState } from 'react';
import { db, seedIfEmpty } from './db.js';
import Registration from './Registration.jsx';
import PatientView from './PatientView.jsx';
import Dashboard from './Dashboard.jsx';
import FacilitySelector from './directory/FacilitySelector.jsx';
import { seedDirectoryIfNeeded, getSelectedFacility } from './directory/directory-store.js';
import { ROLES, ROLE_BY_ID, ROLES_ARE_NOT_SECURITY } from './roles.js';
import { setCurrentActor } from './actor.js';

// The three workspaces are loaded on first use. Each carries its own compiled
// workbook schema — the MIS v2 one alone is 372 kB — which has no business
// being downloaded before a clinic user has opened anything but the patient
// list. Each module also seeds itself, so its definitions stay out of the
// startup path too.
const FacilityDirectory = lazy(() => import('./directory/FacilityDirectory.jsx'));
const AssessmentWorkspace = lazy(() => import('./assessment/AssessmentWorkspace.jsx'));
const MonitoringWorkspace = lazy(() => import('./monitoring/MonitoringWorkspace.jsx'));


export default function App() {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState(null);
  const [view, setView] = useState('dashboard'); // dashboard | registration | patient | directory
  const [patientId, setPatientId] = useState(null);
  const [lang, setLang] = useState('ar');
  const [facility, setFacility] = useState(null); // current facility context (directory or synthetic default)
  const [showFacilityPicker, setShowFacilityPicker] = useState(false);
  const [signIn, setSignIn] = useState({ roleId: '', name: '' });

  const refreshFacility = () => getSelectedFacility().then(setFacility);
  useEffect(() => {
    (async () => {
      await seedIfEmpty();
      await seedDirectoryIfNeeded();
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

  const selectedRole = ROLE_BY_ID[signIn.roleId];

  if (!user) {
    return (
      <div className="login">
        <div className="box">
          <h1>سِجِلّ — الملف الصحي الإلكتروني</h1>
          <div className="sub">
            National PHC EHR — Libya · تطبيق تجريبي<br />
            {facility ? t(facility.nameAr, facility.nameEn || facility.nameAr) : '…'} ({t('بيئة عرض', 'demo environment')})
          </div>
          <label>{t('اختر دورك', 'Choose your role')}</label>
          <div className="chips" style={{ marginBottom: 10 }}>
            {ROLES.map(r => (
              <button key={r.id} className={signIn.roleId === r.id ? 'on' : ''}
                title={t(r.ar_desc, r.en_desc)}
                onClick={() => setSignIn(s2 => ({ ...s2, roleId: r.id }))}>
                {t(r.ar, r.en)}
              </button>
            ))}
          </div>
          {selectedRole && <div className="asm-hint" style={{ marginBottom: 12 }}>{t(selectedRole.ar_desc, selectedRole.en_desc)}</div>}

          <label>{t('اسمك', 'Your name')}</label>
          <input value={signIn.name} onChange={e => setSignIn(s2 => ({ ...s2, name: e.target.value }))}
            placeholder={t('يُسجَّل على ما تُدخله وتعتمده', 'Recorded on what you enter and verify')} />
          <div className="asm-hint" style={{ marginTop: 4 }}>
            {t('يُكتب الاسم في أثر التدقيق، ويمنع اعتماد الشخص لبياناته بنفسه.',
              'Your name is written into the audit trail, and stops anyone verifying their own data.')}
          </div>

          <button className="btn" style={{ marginTop: 14, width: '100%' }}
            disabled={!signIn.roleId || !signIn.name.trim()}
            onClick={() => {
              const who = { ...ROLE_BY_ID[signIn.roleId], roleId: signIn.roleId, name: signIn.name.trim() };
              setCurrentActor(who); setUser(who);
            }}>
            {t('دخول', 'Enter')}
          </button>

          <div className="asm-hint" style={{ marginTop: 12 }}>🔓 {t(ROLES_ARE_NOT_SECURITY.ar, ROLES_ARE_NOT_SECURITY.en)}</div>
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
          {facility?.synthetic && <span className="fac-syn"> · {t('تجريبي', 'demo')}</span>} · {user.name} · {t(user.ar, user.en)}
        </button>
        <span className="spacer" />
        <span className="chip online" title="facility node reachable">● {t('متصل بعقدة المرفق', 'Facility node OK')}</span>
        <button className="lang" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'EN' : 'عربي'}</button>
        <a href="../">⌂ {t('الموقع', 'Site')}</a>
        <a href="#" onClick={e => { e.preventDefault(); setCurrentActor(null); setUser(null); }}>{t('خروج', 'Logout')}</a>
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
        <Suspense fallback={<div className="card muted">{t('… جارٍ تحميل الوحدة', 'Loading module…')}</div>}>
          {view === 'directory' && <FacilityDirectory t={t} actor={user} onFacilityContextChanged={refreshFacility} />}
          {view === 'assessments' && <AssessmentWorkspace t={t} lang={lang} actor={user} currentFacility={facility} />}
          {view === 'monitoring' && <MonitoringWorkspace t={t} lang={lang} actor={user} currentFacility={facility} />}
        </Suspense>
        {view === 'patient' && patientId && <PatientView t={t} patientId={patientId} user={user} />}
      </div>
      {showFacilityPicker && (
        <FacilitySelector t={t} onClose={() => setShowFacilityPicker(false)} onSelected={refreshFacility} />
      )}
    </>
  );
}
