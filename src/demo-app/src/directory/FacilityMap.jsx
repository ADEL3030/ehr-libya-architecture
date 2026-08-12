import React, { useMemo } from 'react';
import { projectLngLat, MAP_SIZE } from './directory-utils.js';

// Offline schematic map of Libya. No tiles, no external requests, ever.
// - Green pins: facilities whose coordinates were supplied BY THE WORKBOOK
//   (labeled workbook-supplied; never invented or geocoded).
// - Dashed hollow circles: municipality centres (TOTAL POPULATION lat/long)
//   aggregating facilities that have NO coordinates of their own — an
//   approximate grouping marker, deliberately not a facility pin.
// The country outline is a simplified illustration for orientation only.

// Simplified Libya outline, [lng, lat] — schematic, not an official boundary.
const LIBYA_OUTLINE = [
  [11.56, 33.17], [12.35, 32.85], [13.19, 32.90], [14.26, 32.68], [15.09, 32.40],
  [15.60, 31.70], [16.60, 31.22], [17.85, 30.85], [19.20, 30.27], [19.90, 31.00],
  [20.07, 32.12], [20.95, 32.72], [21.75, 32.80], [22.64, 32.78], [23.96, 32.08],
  [25.15, 31.66], [24.88, 31.35], [24.90, 29.10], [25.00, 29.00], [25.00, 22.00],
  [24.20, 20.55], [23.50, 19.90], [22.00, 20.55], [20.50, 21.40], [19.00, 21.95],
  [17.50, 22.70], [15.95, 23.10], [14.60, 22.70], [14.00, 22.72], [13.40, 23.20],
  [12.00, 23.50], [11.55, 24.30], [10.20, 24.60], [10.00, 25.40], [9.80, 26.50],
  [9.40, 28.00], [9.60, 30.00], [9.90, 30.35], [10.60, 30.95], [11.00, 31.95],
  [10.70, 32.70],
];

const project = projectLngLat;
const { w: W, h: H } = MAP_SIZE;

export default function FacilityMap({ t, facilities, municipalities, onOpenFacility, onPickMunicipality }) {
  const { pinned, munGroups, offMap } = useMemo(() => {
    const pinned = facilities.filter(f => f.latitude != null && f.longitude != null);
    const groups = new Map();
    let offMap = 0;
    for (const f of facilities) {
      if (f.latitude != null) continue;
      if (!f.municipalityId) { offMap++; continue; }
      groups.set(f.municipalityId, (groups.get(f.municipalityId) || 0) + 1);
    }
    const munGroups = [...groups.entries()]
      .map(([id, count]) => ({ m: municipalities.find(x => x.id === id), count }))
      .filter(g => g.m && g.m.latitude != null);
    return { pinned, munGroups, offMap };
  }, [facilities, municipalities]);

  const outlinePath = LIBYA_OUTLINE.map(([lng, lat], i) => {
    const [x, y] = project(lng, lat);
    return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ') + ' Z';

  return (
    <div>
      <div className="map-legend">
        <span><span className="map-key-pin" /> {t('مرافق بإحداثيات من المصدر', 'Facilities with workbook-supplied coordinates')} ({pinned.length})</span>
        <span><span className="map-key-mun" /> {t('مركز البلدية — تجميع تقريبي للمرافق بلا إحداثيات', 'Municipality centre — approximate grouping of facilities without coordinates')}</span>
      </div>
      {/* Geographic content is inherently LTR; keep the SVG out of the RTL flow */}
      <div dir="ltr" style={{ background: 'var(--sand-100)', border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden' }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ display: 'block', width: '100%', height: 'auto' }}
          role="img" aria-label={t('خريطة تخطيطية للمرافق الصحية في ليبيا', 'Schematic map of health facilities in Libya')}>
          <path d={outlinePath} fill="#fdfcf9" stroke="var(--line)" strokeWidth="1.5" />
          {munGroups.map(({ m, count }) => {
            const [x, y] = project(m.longitude, m.latitude);
            const r = Math.min(14, 4 + Math.sqrt(count) * 1.8);
            return (
              <g key={m.id} tabIndex={0} role="button" style={{ cursor: 'pointer' }}
                onClick={() => onPickMunicipality && onPickMunicipality(m.id)}
                onKeyDown={e => { if (e.key === 'Enter') onPickMunicipality && onPickMunicipality(m.id); }}>
                <title>{`${m.nameAr} · ${m.nameEn || ''} — ${count} ${t('مرفق بلا إحداثيات (موقع مركز البلدية تقريبي)', 'facilities without coordinates (municipality centre, approximate)')}`}</title>
                <circle cx={x} cy={y} r={r} fill="rgba(255,255,255,.72)" stroke="var(--ink-soft)"
                  strokeWidth="1.2" strokeDasharray="3 2.4" />
                {r >= 8 && (
                  <text x={x} y={y + 3} textAnchor="middle" fontSize="8.5" fill="var(--ink-soft)" fontWeight="700"
                    style={{ pointerEvents: 'none' }}>{count}</text>
                )}
              </g>
            );
          })}
          {pinned.map(f => {
            const [x, y] = project(f.longitude, f.latitude);
            return (
              <g key={f.id} tabIndex={0} role="button" style={{ cursor: 'pointer' }}
                onClick={() => onOpenFacility(f.id)}
                onKeyDown={e => { if (e.key === 'Enter') onOpenFacility(f.id); }}>
                <title>{`${f.nameAr || f.nameEn || f.id} — ${t('إحداثيات من ملف المصدر', 'workbook-supplied coordinates')}`}</title>
                <circle cx={x} cy={y} r="7" fill="#fff" />
                <circle cx={x} cy={y} r="5" fill="var(--green-700)" />
              </g>
            );
          })}
        </svg>
      </div>
      <div className="muted" style={{ marginTop: 6 }}>
        {t('الحدود تخطيطية تقريبية للعرض فقط. لا تُخترع مواقع للمرافق:', 'Borders are schematic, for orientation only. Facility positions are never invented:')}{' '}
        {t('المرافق بلا إحداثيات تُعرض عند مركز بلديتها فقط.', 'facilities without coordinates appear only at their municipality centre.')}
        {offMap > 0 && <> {' '}⚠️ {offMap} {t('مرفق بلا إحداثيات وبلا بلدية مرتبطة لا يظهر على الخريطة (المستشفيات غالباً — ورقة المصدر بلا عمود بلدية).', 'facilities have neither coordinates nor a linked municipality and are not on the map (mostly hospitals — their source sheet has no municipality column).')}</>}
      </div>
    </div>
  );
}
