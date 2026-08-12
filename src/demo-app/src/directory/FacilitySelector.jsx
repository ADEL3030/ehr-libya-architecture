import React, { useEffect, useMemo, useState } from 'react';
import { FACILITY_TYPES, searchFacilities } from './directory-utils.js';
import { loadIndexedFacilities, setSelectedFacility, SYNTHETIC_FACILITY } from './directory-store.js';

/**
 * Small dialog to change the facility context shown in the top bar.
 * The choice persists locally (Dexie directoryMetadata) — demo only, it does
 * not touch patients or encounters.
 */
export default function FacilitySelector({ t, onClose, onSelected }) {
  const [facilities, setFacilities] = useState([]);
  const [q, setQ] = useState('');
  useEffect(() => { loadIndexedFacilities().then(setFacilities); }, []);

  const results = useMemo(() => searchFacilities(facilities, q, {}, 12), [facilities, q]);

  async function choose(id) {
    await setSelectedFacility(id);
    onSelected && (await onSelected());
    onClose();
  }

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" style={{ borderTopColor: 'var(--green-700)', maxWidth: 560 }} onClick={e => e.stopPropagation()}>
        <h3 style={{ color: 'var(--green-900)' }}>📍 {t('اختيار المرفق الحالي', 'Choose current facility')}</h3>
        <input autoFocus value={q} onChange={e => setQ(e.target.value)}
          placeholder={t('ابحث بالاسم أو الرمز أو البلدية…', 'Search by name, code, or municipality…')} />
        <div style={{ maxHeight: 300, overflowY: 'auto', margin: '10px 0' }}>
          {results.items.map(f => (
            <div key={f.id} className="result" tabIndex={0}
              onClick={() => choose(f.id)}
              onKeyDown={e => { if (e.key === 'Enter') choose(f.id); }}>
              <div>
                <div style={{ fontWeight: 700 }}>{f.nameAr || f.nameEn || f.id}</div>
                <div className="muted">
                  {t(FACILITY_TYPES[f.facilityType]?.ar, FACILITY_TYPES[f.facilityType]?.en)}
                  {f.municipalityAr ? ` · ${f.municipalityAr}` : ''} · <bdi>{f.sourceFacilityCode || '—'}</bdi>
                </div>
              </div>
            </div>
          ))}
          {q && !results.items.length && <div className="muted">{t('لا نتائج.', 'No results.')}</div>}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn ghost" onClick={() => choose(SYNTHETIC_FACILITY.id)}>
            🧪 {t('المرفق التجريبي الافتراضي', 'Default demo facility')}
          </button>
          <span className="spacer" style={{ flex: 1 }} />
          <button className="btn secondary" onClick={onClose}>{t('إلغاء', 'Cancel')}</button>
        </div>
      </div>
    </div>
  );
}
