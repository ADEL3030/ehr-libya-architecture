# الملف الصحي الإلكتروني الوطني — ليبيا · National PHC EHR — Libya

**System architecture showcase + interactive demo** for the Libyan national Primary Health Care Electronic Health Record («سِجِلّ» / *sijil*), MERN edition (React · Node.js · Express · MongoDB).

| Page | Content |
|---|---|
| `index.html` | Bilingual landing page |
| `diagrams.html` | Interactive architecture diagram pack (6 bilingual SVG boards) |
| `blueprint.html` | Full architecture blueprint, English + Arabic with language toggle |
| `demo/` | Live demo app (React + IndexedDB) — registration, Arabic fuzzy search, SOAP encounter, vitals flags, e-prescribing with allergy hard-stop, EPI card & defaulter list, facility directory, PHC facility assessment |
| `downloads/` | The bilingual Word document |
| `src/` | Demo app source (Vite + React) and blueprint markdown sources |
| `source-data/` | Source workbooks the importers read (gitignored — see below) |

## Demo modules

| Module | What it does | Docs |
|---|---|---|
| Clinical | Registration, search, SOAP encounter, vitals, e-prescribing, EPI card | — |
| Facility directory | 1,748 MoH facilities with zones, municipalities, population profiles, data-quality flags and an offline map | [`DIRECTORY_IMPORT.md`](src/demo-app/DIRECTORY_IMPORT.md) |
| PHC assessment | Bilingual I-01 facility assessment and anonymous I-07 exit interview, critical safety gates, provisional scoring, dashboard and indicative budget model | [`PHC_ASSESSMENT_IMPORT.md`](src/demo-app/PHC_ASSESSMENT_IMPORT.md) |
| Monitoring & Improvement | Operational monthly reporting (bilingual, print-equivalent to the paper form), monitoring assessment rounds, workforce/commodities/equipment/readiness entry, seven safety gates, R01–R14 data quality, corrective actions, supervision log, and four dashboards | [`MONITORING_IMPORT.md`](src/demo-app/MONITORING_IMPORT.md) |
| MIS v2.0 extension | Verified clean-data boundary, v2 workbook schema/dictionary provenance, quarterly quality, PDSA cycles and auditable correction workflow | [`MIS_V2_IMPORT.md`](src/demo-app/MIS_V2_IMPORT.md) |

The two PHC modules are deliberately **separate data streams**: Assessments holds one-time I-01/I-07 round snapshots with six gates; Monitoring holds operational monthly and quarterly data with the workbook's seven gates. They share the facility directory record and nothing else.

```bash
cd src/demo-app
npm install
npm run import:directory     # workbook  -> src/directory/data/*.json
npm run import:assessment    # XLSForms  -> src/assessment/data/*.json
npm run import:monitoring    # workbook  -> src/monitoring/data/*.json
npm run import:mis-v2        # MIS v2 schema -> src/monitoring/data/*.json
npm test                     # 66 unit tests
npm run build                # builds into ../../demo/
npx vite                     # dev server on :5173
```

Or serve the built site from the repository root: `python -m http.server 8000`.

⚠️ **Clinical and patient data in the demo is 100 % synthetic** and lives only in the visitor's browser (IndexedDB). The facility directory, assessment forms and monitoring schema are **source-imported reference data** from Ministry workbooks, labelled as such in the app with their import version and source hash. No backend, no data collection, and **no assessment or monitoring results** — those modules ship template and form definitions only, and show no figure until real data is entered locally. This is not production hosting, national reporting, an alerting system, or DHIS2. The production architecture is self-hosted inside Libya (data-residency constraint C4) — see the blueprint.

**Source workbooks are deliberately not committed.** `source-data/` is gitignored because this repository is published verbatim through GitHub Pages and the source files contain personal contact details. Only reviewed, de-identified JSON is committed.

Derived from the Ministry of Health Programme Proposal (July 2026, Dr. Balck) and the 20-phase build-prompt series. Architecture v1.0 — July 2026.
