import React, { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../db.js';
import { normalizeArabic, normalizeLatin } from './directory-utils.js';

/**
 * Accessible searchable municipality selector fed by the imported directory.
 * Always offers a manual "not listed" pathway so registration is never
 * blocked. Reports { text, municipalityId } — selecting a municipality never
 * auto-assigns the patient to any facility.
 */
export default function MunicipalityPicker({ t, value, municipalityId, onChange }) {
  const [munis, setMunis] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef(null);
  useEffect(() => { db.municipalities.toArray().then(setMunis); }, []);
  useEffect(() => {
    const close = e => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const matches = useMemo(() => {
    const qa = normalizeArabic(value || '');
    const ql = normalizeLatin(value || '');
    if (!qa && !ql) return munis.slice(0, 8);
    return munis.filter(m =>
      (qa && normalizeArabic(m.nameAr).includes(qa)) ||
      (ql && normalizeLatin(m.nameEn || '').includes(ql))
    ).slice(0, 8);
  }, [munis, value]);

  const options = [...matches.map(m => ({ kind: 'mun', m })), { kind: 'manual' }];

  function pick(opt) {
    if (opt.kind === 'mun') onChange({ text: opt.m.nameAr, municipalityId: opt.m.id });
    else onChange({ text: value || '', municipalityId: null, manual: true });
    setOpen(false);
  }

  return (
    <div ref={boxRef} style={{ position: 'relative' }}>
      <label id="mun-label">{t('البلدية', 'Municipality')}</label>
      <input
        role="combobox" aria-expanded={open} aria-controls="mun-listbox" aria-labelledby="mun-label"
        aria-autocomplete="list"
        value={value}
        placeholder={t('اكتب للبحث في قائمة البلديات…', 'Type to search municipalities…')}
        onChange={e => { onChange({ text: e.target.value, municipalityId: null }); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onKeyDown={e => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { setOpen(true); return; }
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, options.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && open) { e.preventDefault(); pick(options[active]); }
          else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {municipalityId && <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>✓ {t('مرتبطة بدليل البلديات', 'Linked to municipality directory')}</div>}
      {open && (
        <div id="mun-listbox" role="listbox" aria-labelledby="mun-label"
          style={{ position: 'absolute', insetInlineStart: 0, insetInlineEnd: 0, top: '100%', zIndex: 30, background: '#fff', border: '1px solid var(--line)', borderRadius: 10, boxShadow: '0 8px 24px rgba(20,40,30,.12)', maxHeight: 240, overflowY: 'auto' }}>
          {options.map((opt, i) => opt.kind === 'mun' ? (
            <div key={opt.m.id} role="option" aria-selected={i === active}
              style={{ padding: '8px 12px', cursor: 'pointer', background: i === active ? 'var(--green-50)' : undefined }}
              onMouseEnter={() => setActive(i)} onMouseDown={e => { e.preventDefault(); pick(opt); }}>
              <b>{opt.m.nameAr}</b>
              <span className="muted"> · {opt.m.nameEn}{opt.m.region ? ` · ${opt.m.region}` : ''}</span>
            </div>
          ) : (
            <div key="manual" role="option" aria-selected={i === active}
              style={{ padding: '8px 12px', cursor: 'pointer', borderTop: '1px dashed var(--line)', background: i === active ? 'var(--amber-100)' : undefined }}
              onMouseEnter={() => setActive(i)} onMouseDown={e => { e.preventDefault(); pick(opt); }}>
              ✍️ {t('غير مدرجة — استخدم النص كما هو', 'Not listed — keep typed text as-is')}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
