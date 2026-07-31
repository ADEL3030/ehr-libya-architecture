# الملف الصحي الإلكتروني الوطني — ليبيا · National PHC EHR — Libya

**System architecture showcase + interactive demo** for the Libyan national Primary Health Care Electronic Health Record («سِجِلّ» / *sijil*), MERN edition (React · Node.js · Express · MongoDB).

| Page | Content |
|---|---|
| `index.html` | Bilingual landing page |
| `diagrams.html` | Interactive architecture diagram pack (6 bilingual SVG boards) |
| `blueprint.html` | Full architecture blueprint, English + Arabic with language toggle |
| `demo/` | Live demo app (React + IndexedDB) — registration, Arabic fuzzy search, SOAP encounter, vitals flags, e-prescribing with allergy hard-stop, EPI card & defaulter list |
| `downloads/` | The bilingual Word document |
| `src/` | Demo app source (Vite + React) and blueprint markdown sources |

⚠️ **Demo data is 100 % synthetic** and lives only in the visitor's browser (IndexedDB). No backend, no data collection. The production architecture is self-hosted inside Libya (data-residency constraint C4) — see the blueprint.

Derived from the Ministry of Health Programme Proposal (July 2026, Dr. Balck) and the 20-phase build-prompt series. Architecture v1.0 — July 2026.
