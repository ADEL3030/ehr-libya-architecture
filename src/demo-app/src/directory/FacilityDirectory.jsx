import React, { useEffect, useMemo, useState } from 'react';
import { db } from '../db.js';
import {
  FACILITY_TYPES, CATEGORY_LABELS, searchFacilities,
} from './directory-utils.js';
import { loadIndexedFacilities, getDirectoryOverview, directoryManifest, setSelectedFacility } from './directory-store.js';
import FacilityMap from './FacilityMap.jsx';
import { FacilityLocationPanel, LocationCoveragePanel, LocationFilterSelect, LocationBadge } from './LocationCapture.jsx';
import { listObservations } from './location-store.js';
import { matchesLocationFilter, resolveFacilityLocation } from './facility-location.js';

// "verified" here means the row imported cleanly — the workbook itself is a
// working document, so the label deliberately says "imported", not "verified".
const QUALITY_LABELS = {
  verified:       { ar: 'مستورد من المصدر', en: 'Imported from source', tag: 'green' },
  needs_review:   { ar: 'يحتاج مراجعة',    en: 'Needs review',    tag: 'amber' },
  incomplete:     { ar: 'ناقص البيانات',   en: 'Incomplete',      tag: 'grey' },
  duplicate_code: { ar: 'رمز مكرر',        en: 'Duplicate code',  tag: 'red' },
};

function QualityTag({ f, t }) {
  const q = QUALITY_LABELS[f.dataQuality?.status] || QUALITY_LABELS.needs_review;
  return <span className={`tag ${q.tag}`}>{t(q.ar, q.en)}</span>;
}

export default function FacilityDirectory({ t, onFacilityContextChanged }) {
  const [facilities, setFacilities] = useState([]);
  const [municipalities, setMunicipalities] = useState([]);
  const [zones, setZones] = useState([]);
  const [overview, setOverview] = useState(null);
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState({ healthZoneId: '', region: '', municipalityId: '', facilityType: '', category: '', dataQuality: '' });
  const [detailId, setDetailId] = useState(null);
  const [mode, setMode] = useState('list'); // list | map
  const [observations, setObservations] = useState([]);
  const [locFilter, setLocFilter] = useState('');
  const [showCoverage, setShowCoverage] = useState(false);
  const refreshObservations = () => listObservations().then(setObservations);

  useEffect(() => {
    (async () => {
      setFacilities(await loadIndexedFacilities());
      setMunicipalities(await db.municipalities.orderBy('id').toArray());
      setZones(await db.healthZones.toArray());
      setOverview(await getDirectoryOverview());
      setObservations(await listObservations());
    })();
  }, []);

  const regions = useMemo(
    () => [...new Set(facilities.map(f => f.region).filter(Boolean))].sort(),
    [facilities]);

  // One full pass over the filtered set: the map plots everything, the list
  // renders the first 150.
  const munById = useMemo(() => new Map(municipalities.map(m => [m.id, m])), [municipalities]);
  const results = useMemo(() => {
    const active = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    const base = searchFacilities(facilities, q, active, 100000);
    if (!locFilter) return base;
    const items = base.items.filter(f =>
      matchesLocationFilter(locFilter, f, observations, munById.get(f.municipalityId)));
    return { total: items.length, items };
  }, [facilities, q, filters, locFilter, observations, munById]);
  const listItems = results.items.slice(0, 150);

  const detail = detailId ? facilities.find(f => f.id === detailId) : null;
  const setFilter = k => e => setFilters({ ...filters, [k]: e.target.value });
  const zoneName = id => { const z = zones.find(x => x.id === id); return z ? t(z.nameAr, z.nameEn) : null; };
  const munName = id => { const m = municipalities.find(x => x.id === id); return m ? t(m.nameAr, m.nameEn) : null; };

  return (
    <>
      {overview && (
        <div className="card">
          <h2>🏥 {t('دليل المرافق الصحية — نظرة عامة', 'Facility directory — overview')}</h2>
          <div className="grid4" style={{ marginBottom: 10 }}>
            <div className="tile"><div className="num">{overview.total}</div><div className="lbl">{t('إجمالي المرافق', 'Total facilities')}</div></div>
            <div className="tile"><div className="num">{overview.municipalitiesRepresented}</div><div className="lbl">{t('بلديات ممثّلة (من', 'Municipalities represented (of')} {overview.municipalities})</div></div>
            <div className="tile"><div className="num" style={{ color: overview.needingReview ? 'var(--amber-600)' : undefined }}>{overview.needingReview}</div><div className="lbl">{t('سجلات تحتاج مراجعة', 'Records needing review')}</div></div>
            <div className="tile"><div className="num" style={{ color: overview.duplicateCodeGroups ? 'var(--red-600)' : undefined }}>{overview.duplicateCodeGroups}</div><div className="lbl">{t('مجموعات رموز مكررة', 'Duplicate-code groups')}</div></div>
          </div>
          <div className="chips" style={{ marginBottom: 6 }}>
            {Object.entries(overview.byCategory).map(([c, n]) => (
              <button key={c} className={filters.category === c ? 'on' : ''}
                onClick={() => setFilters({ ...filters, category: filters.category === c ? '' : c })}>
                {t(CATEGORY_LABELS[c]?.ar, CATEGORY_LABELS[c]?.en) || c} · {n}
              </button>
            ))}
          </div>
          <div className="mon-actions" style={{ marginBottom: 8 }}>
            <button className="btn ghost" style={{ padding: '5px 12px', fontSize: 12.5 }}
              onClick={() => setShowCoverage(v => !v)}>
              📍 {showCoverage ? t('إخفاء تغطية الإحداثيات', 'Hide location coverage') : t('تغطية الإحداثيات والمراجعة', 'Location coverage & review')}
            </button>
          </div>
          <div className="muted">
            📄 {t('بيانات مرجعية مستوردة من المصدر:', 'Source-imported reference data:')} <bdi>{directoryManifest.sourceFile}</bdi>
            {' · '}{t('نسخة الاستيراد', 'import version')} <bdi>{directoryManifest.directoryVersion}</bdi>
            {' · '}{t('بتاريخ', 'on')} <bdi>{directoryManifest.importedAt.slice(0, 10)}</bdi>
            {' — '}{t('إجمالي السكان كما ورد في المصدر:', 'source-reported population total:')} <b><bdi>{overview.sourceReportedPopulation.toLocaleString()}</bdi></b>
            {' '}({t('ورقة', 'sheet')} TOTAL POPULATION)
          </div>
        </div>
      )}

      {showCoverage && (
        <LocationCoveragePanel t={t} facilities={facilities} municipalities={municipalities}
          regionBounds={[]} onChanged={refreshObservations} />
      )}

      <div className="card">
        <h2>🔍 {t('البحث في الدليل', 'Search the directory')}</h2>
        <input
          placeholder={t('اسم المرفق (عربي/إنجليزي، يتسامح مع الاختلافات)، الرمز، أو البلدية…', 'Facility name (Ar/En, variant-tolerant), code, or municipality…')}
          value={q} onChange={e => setQ(e.target.value)} autoFocus
        />
        <div className="grid4" style={{ margin: '10px 0' }}>
          <div><label>{t('المنطقة الصحية', 'Health zone')}</label>
            <select value={filters.healthZoneId} onChange={setFilter('healthZoneId')}>
              <option value="">{t('الكل', 'All')}</option>
              {zones.map(z => <option key={z.id} value={z.id}>{t(z.nameAr, z.nameEn)}</option>)}
            </select></div>
          <div><label>{t('الإقليم', 'Region')}</label>
            <select value={filters.region} onChange={setFilter('region')}>
              <option value="">{t('الكل', 'All')}</option>
              {regions.map(r => <option key={r} value={r}>{r}</option>)}
            </select></div>
          <div><label>{t('البلدية', 'Municipality')}</label>
            <select value={filters.municipalityId} onChange={setFilter('municipalityId')}>
              <option value="">{t('الكل', 'All')}</option>
              {municipalities.map(m => <option key={m.id} value={m.id}>{t(m.nameAr, m.nameEn)}</option>)}
            </select></div>
          <div><label>{t('نوع المرفق', 'Facility type')}</label>
            <select value={filters.facilityType} onChange={setFilter('facilityType')}>
              <option value="">{t('الكل', 'All')}</option>
              {Object.entries(FACILITY_TYPES).map(([k, v]) => <option key={k} value={k}>{t(v.ar, v.en)}</option>)}
            </select></div>
        </div>
        <div className="grid4" style={{ marginBottom: 10 }}>
          <div><label>{t('الفئة', 'Category')}</label>
            <select value={filters.category} onChange={setFilter('category')}>
              <option value="">{t('الكل', 'All')}</option>
              {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{t(v.ar, v.en)}</option>)}
            </select></div>
          <div><label>{t('حالة الموقع', 'Location state')}</label>
            <LocationFilterSelect t={t} value={locFilter} onChange={setLocFilter} />
          </div>
          <div><label>{t('جودة البيانات', 'Data quality')}</label>
            <select value={filters.dataQuality} onChange={setFilter('dataQuality')}>
              <option value="">{t('الكل', 'All')}</option>
              {Object.entries(QUALITY_LABELS).map(([k, v]) => <option key={k} value={k}>{t(v.ar, v.en)}</option>)}
            </select></div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
          <div className="chips" style={{ margin: 0 }}>
            <button className={mode === 'list' ? 'on' : ''} onClick={() => setMode('list')}>☰ {t('قائمة', 'List')}</button>
            <button className={mode === 'map' ? 'on' : ''} onClick={() => setMode('map')}>🗺️ {t('خريطة', 'Map')}</button>
          </div>
          <span className="muted">
            {results.total
              ? `${t('النتائج:', 'Results:')} ${results.total}${mode === 'list' && results.total > listItems.length ? ` — ${t('يعرض أول', 'showing first')} ${listItems.length}` : ''}`
              : t('لا نتائج مطابقة — جرّب تعديل البحث أو المرشحات.', 'No matching facilities — adjust the search or filters.')}
          </span>
        </div>

        {mode === 'map' && (
          <FacilityMap t={t} facilities={results.items} municipalities={municipalities}
            onOpenFacility={id => setDetailId(id)}
            onPickMunicipality={id => setFilters({ ...filters, municipalityId: id })} />
        )}

        {mode === 'list' && (
        <table className="list dir-table">
          <thead><tr>
            <th>{t('المرفق', 'Facility')}</th><th>{t('الرمز', 'Code')}</th>
            <th>{t('النوع', 'Type')}</th><th>{t('البلدية', 'Municipality')}</th>
            <th>{t('المنطقة الصحية', 'Zone')}</th><th>{t('الجودة', 'Quality')}</th>
          </tr></thead>
          <tbody>
            {listItems.map(f => (
              <tr key={f.id} tabIndex={0} className={`dir-row${detailId === f.id ? ' sel' : ''}`}
                onClick={() => setDetailId(f.id)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetailId(f.id); } }}>
                <td data-label={t('المرفق', 'Facility')}><b>{f.nameAr || <span className="muted">{t('— بلا اسم في المصدر —', '— unnamed in source —')}</span>}</b>
                  {f.nameEn && <div className="muted" style={{ direction: 'ltr', textAlign: 'start' }}>{f.nameEn}</div>}</td>
                <td data-label={t('الرمز', 'Code')}><bdi>{f.sourceFacilityCode || '—'}</bdi></td>
                <td data-label={t('النوع', 'Type')}>{t(FACILITY_TYPES[f.facilityType]?.ar, FACILITY_TYPES[f.facilityType]?.en)}</td>
                <td data-label={t('البلدية', 'Municipality')}>{f.municipalityAr || munName(f.municipalityId) || '—'}</td>
                <td data-label={t('المنطقة الصحية', 'Zone')}>{zoneName(f.healthZoneId) || '—'}</td>
                <td data-label={t('الجودة', 'Quality')}><QualityTag f={f} t={t} />
                  <LocationBadge t={t} resolved={resolveFacilityLocation(f, observations, munById.get(f.municipalityId))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </div>

      {detail && (
        <FacilityDetail key={detail.id} f={detail} t={t} facilities={facilities}
          municipalities={municipalities} observations={observations} onLocationChanged={refreshObservations}
          munName={munName} zoneName={zoneName}
          onClose={() => setDetailId(null)}
          onUseAsContext={async () => {
            await setSelectedFacility(detail.id);
            onFacilityContextChanged && onFacilityContextChanged();
            setDetailId(null);
          }} />
      )}
    </>
  );
}

function FacilityDetail({ f, t, facilities, munName, zoneName, onClose, onUseAsContext, municipalities = [], observations = [], onLocationChanged }) {
  const [pop, setPop] = useState(null);
  useEffect(() => {
    (async () => {
      setPop(f.municipalityId ? await db.populationProfiles.get(`pop-${f.municipalityId}`) : null);
    })();
  }, [f]);
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  // Lock the page scroll while the dialog is up — the list stays where it was
  // and the dialog floats over the viewport centre. Mount-only, so re-renders
  // can never accidentally release the lock early.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prevOverflow; };
  }, []);

  const dupes = f.sourceFacilityCode
    ? facilities.filter(x => x.sourceFacilityCode === f.sourceFacilityCode && x.id !== f.id)
    : [];
  const Row = ({ l, children }) => (
    <tr><td style={{ whiteSpace: 'nowrap', color: 'var(--ink-soft)' }}>{l}</td><td>{children ?? '—'}</td></tr>
  );

  return (
    <div className="modal-back" onClick={onClose}>
    <div className="modal dir-detail-modal" role="dialog" aria-modal="true"
      aria-label={f.nameAr || f.nameEn || f.id} onClick={e => e.stopPropagation()}>
      <div style={{ display: 'flex', alignItems: 'start', gap: 10, flexWrap: 'wrap' }}>
        <h2 style={{ flex: 1 }}>🏥 {f.nameAr || t('مرفق بلا اسم في المصدر', 'Unnamed facility (source gap)')}</h2>
        <button className="btn secondary" style={{ padding: '6px 14px' }} onClick={onUseAsContext}>
          📍 {t('اجعله المرفق الحالي', 'Use as current facility')}
        </button>
        <button className="btn ghost" style={{ padding: '6px 14px' }} onClick={onClose}>✕ {t('إغلاق', 'Close')}</button>
      </div>

      <FacilityLocationPanel t={t} facility={f} facilities={facilities} regionBounds={[]}
        municipality={municipalities.find(m => m.id === f.municipalityId) || null}
        onChanged={onLocationChanged} />

      {dupes.length > 0 && (
        <div style={{ background: 'var(--red-100)', border: '1px solid var(--red-600)', borderRadius: 10, padding: '9px 13px', margin: '8px 0', fontSize: 13 }}>
          ⚠️ {t('الرمز', 'Code')} <bdi>{f.sourceFacilityCode}</bdi> {t('مستخدم أيضاً في سجلات أخرى — لم يتم الدمج، السجلات محفوظة كما وردت في المصدر:', 'is also used by other records — kept separate, exactly as in the source:')}
          <ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>
            {dupes.map(d => <li key={d.id}>{d.nameAr || d.id} <span className="muted">({t('صف', 'row')} {d.sourceRow.row}، {d.sourceRow.sheet.trim()})</span></li>)}
          </ul>
        </div>
      )}

      <div className="grid2">
        <table className="list"><tbody>
          <Row l={t('الاسم بالإنجليزية', 'English name')}>{f.nameEn && <bdi>{f.nameEn}</bdi>}</Row>
          <Row l={t('رمز المرفق (كما في المصدر)', 'Facility code (as in source)')}>{f.sourceFacilityCode && <bdi>{f.sourceFacilityCode}</bdi>}</Row>
          <Row l={t('النوع (موحّد)', 'Type (canonical)')}>{t(FACILITY_TYPES[f.facilityType]?.ar, FACILITY_TYPES[f.facilityType]?.en)}</Row>
          <Row l={t('النوع (نص المصدر)', 'Type (source text)')}>{f.facilityTypeRawAr}</Row>
          <Row l={t('الفئة', 'Category')}>{t(CATEGORY_LABELS[f.category]?.ar, CATEGORY_LABELS[f.category]?.en)}</Row>
          <Row l={t('البلدية (نص المصدر)', 'Municipality (source text)')}>{f.municipalityAr}</Row>
          <Row l={t('البلدية (موحّدة)', 'Municipality (canonical)')}>{munName(f.municipalityId)}</Row>
          <Row l={t('الإقليم', 'Region')}>{f.region}</Row>
          <Row l={t('المنطقة الصحية', 'Health zone')}>{zoneName(f.healthZoneId)}</Row>
          <Row l={t('الحالة التشغيلية', 'Operational status')}>{t('غير محددة في المصدر', 'Not stated in source')}</Row>
          {f.aliases?.length > 0 && <Row l={t('أسماء أخرى', 'Aliases')}>{f.aliases.join(' · ')}</Row>}
          {(f.latitude != null) && <Row l={t('الإحداثيات', 'Coordinates')}>
            <bdi>{f.latitude.toFixed(5)}, {f.longitude.toFixed(5)}</bdi>
            {f.coordinateSource && (
              <div className="muted" style={{ fontSize: 11.5 }}>
                {t('كما وردت في ملف المصدر (غير مدققة ميدانياً)', 'Workbook-supplied (not field-verified)')} — {t('ورقة', 'sheet')} <bdi>{f.coordinateSource.sheet.trim()}</bdi>, {t('صف', 'row')} {f.coordinateSource.row}
              </div>
            )}
          </Row>}
          {f.mapUrl && <Row l={t('رابط الخريطة (من المصدر)', 'Map link (from source)')}>
            <a href={f.mapUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--blue-600)' }}>{t('فتح الخريطة ↗', 'Open map ↗')}</a>
          </Row>}
        </tbody></table>

        <div>
          <h3>{t('المصدر والإسناد', 'Provenance')}</h3>
          <div className="muted" style={{ lineHeight: 2 }}>
            {t('الورقة:', 'Sheet:')} <bdi>{f.sourceRow.sheet.trim()}</bdi> · {t('الصف:', 'Row:')} <bdi>{f.sourceRow.row}</bdi><br />
            {t('الملف:', 'File:')} <bdi>{directoryManifest.sourceFile}</bdi><br />
            {t('بصمة الملف:', 'Workbook SHA-256:')} <bdi style={{ fontSize: 11 }}>{f.source.workbookHash.slice(0, 16)}…</bdi><br />
            {t('تاريخ الاستيراد:', 'Imported:')} <bdi>{f.source.importedAt.slice(0, 10)}</bdi>
          </div>
          <h3>{t('جودة البيانات', 'Data quality')}</h3>
          <QualityTag f={f} t={t} />
          {f.dataQuality.issues.length > 0 && (
            <ul className="muted" style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>
              {f.dataQuality.issues.map(i => <li key={i}><bdi>{i}</bdi></li>)}
            </ul>
          )}
          {pop && (
            <>
              <h3>{t('سكان البلدية (كما ورد في المصدر)', 'Municipality population (source-reported)')}</h3>
              <div className="muted" style={{ lineHeight: 2 }}>
                {t('الإجمالي:', 'Total:')} <b><bdi>{pop.totalPopulation?.toLocaleString() ?? '—'}</bdi></b><br />
                {t('فتيات <١٨:', 'Girls <18:')} <bdi>{pop.girlsUnder18?.toLocaleString() ?? '—'}</bdi> · {t('فتيان <١٨:', 'Boys <18:')} <bdi>{pop.boysUnder18?.toLocaleString() ?? '—'}</bdi><br />
                {t('نساء ١٨+:', 'Women 18+:')} <bdi>{pop.womenOver18?.toLocaleString() ?? '—'}</bdi> · {t('رجال ١٨+:', 'Men 18+:')} <bdi>{pop.menOver18?.toLocaleString() ?? '—'}</bdi><br />
                {t('نازحون:', 'IDPs:')} <bdi>{pop.idps?.toLocaleString() ?? '—'}</bdi> · {t('عائدون:', 'Returnees:')} <bdi>{pop.returnees?.toLocaleString() ?? '—'}</bdi> · {t('غير نازحين:', 'Non-displaced:')} <bdi>{pop.nonDisplaced?.toLocaleString() ?? '—'}</bdi><br />
                {t('مهاجرون:', 'Migrants:')} <bdi>{pop.migrants?.toLocaleString() ?? '—'}</bdi> · {t('لاجئون:', 'Refugees:')} <bdi>{pop.refugees?.toLocaleString() ?? '—'}</bdi><br />
                <span style={{ fontSize: 11.5 }}>({t('ورقة', 'sheet')} <bdi>{pop.source.sheet}</bdi>, {t('صف', 'row')} {pop.source.row})</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
    </div>
  );
}
