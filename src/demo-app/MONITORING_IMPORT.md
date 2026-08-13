# Monitoring & Improvement — import, data model and governance

The Monitoring module digitises the PHC Monitoring Workbook v1.1 workflow:
facility master data → monthly reporting and assessment → calculations → data
quality → dashboards → corrective actions → supervision follow-up.

> **No monitoring results exist in this repository.** The build compiles the
> *template* — schema, dictionaries, validation lists, targets, weights, DQ
> rules and the Arabic glossary. It compiles **no records**. Every figure in
> the app comes from data a user enters or explicitly imports.

## 1. Source artifacts and intended use

Staged in `EHR/source-data/monitoring/` — gitignored, because this repository
publishes verbatim through GitHub Pages. Originals are never modified.

| File | Role | Policy |
|---|---|---|
| `PHC_Monitoring_Workbook_v1.1_Production_CLEAN.xlsx` | **Authoritative schema.** 33 sheets, one `EXAMPLE-0001` placeholder row. | Compiled. The placeholder is detected and **never imported as a facility**. |
| `PHC_Monitoring_Workbook_v1.1_Demo.xlsx` | Training-only synthetic dataset (29 fictional facilities × 6 months, 6 seeded errors). | **Item vocabularies only** (tracer, equipment, cadre and service names — controlled lists, not observations). **No records are ever imported**, and none are auto-loaded. |
| `PHC_Monitoring_Workbook_v1.0.xlsx` | Legacy reference. | **Not the active schema.** Retained for a future documented migration/crosswalk only. |
| `PHC_Monitoring_Workbook_Technical_Guide.docx` | Specification and deployment guide. | Context; hashed and cited, not parsed. |
| `PHC_Monthly_Paper_Form_EN_AR.docx` | Bilingual paper form. | Transcribed into `tools/monitoring-spec.mjs` as the digital form's field list, order and printout. |
| `PHC_Workbook_QuickStart_AR.docx` | Arabic quick-start. | Source of the RAG terminology, monthly workflow calendar and Arabic UX vocabulary. |

## 2. Import / build commands

```bash
cd EHR/src/demo-app
npm run import:monitoring    # → src/monitoring/data/*.json
npm test                     # 66 unit tests (directory + assessment + monitoring)
npm run build
```

Generated (committed): `monitoring-schema.json`, `monitoring-config.json`,
`monitoring-dictionary.json`, `monitoring-manifest.json`.

The manifest records source filename, **SHA-256**, workbook version, import
timestamp, importer version, every sheet name, which sheets were compiled vs
excluded and why, counts, the placeholder status, and any warnings.

**Drift protection.** `tools/monitoring-spec.mjs` holds each of the seven gate
formulas verbatim, and the importer compares them against
`Calculations!Y5…AE5` on every run. It also checks the fourteen DQ rule strings
against `Data_Validation` and each domain's weight label against
`Targets_Benchmarks`. A change in the workbook produces a warning rather than a
silently different calculation. The current import reports **no warnings**.

## 3. Data model and entity grains (Dexie v4)

All earlier tables (clinical, directory, v3 assessment) are carried forward
untouched.

| Table | Grain |
|---|---|
| `monthlyServiceReports` | one facility × one reporting month |
| `monitoringAssessmentRounds` | one facility × assessment round |
| `monitoringDomainResponses` | one round × one domain sheet |
| `workforceRecords` | one facility × one cadre |
| `medicineCommodityRecords` | one facility × one tracer item |
| `equipmentDiagnosticRecords` | one facility × one equipment item |
| `serviceReadinessRecords` | one facility × one service |
| `qualityImprovementRecords` | one facility × quarter |
| `correctiveActions` | one corrective action |
| `supervisionVisits` | one supervision visit |
| `monitoringFacilityMappings` | one workbook Facility_ID |
| `monitoringBenchmarks` | one configuration version |
| `monitoringDataQualityResults`, `monitoringImportBatches`, `monitoringAuditEvents`, `monitoringDefinitions`, `monitoringMetadata` | supporting |

Every record carries a stable internal `id`, the directory `facilityId`, a
`sourceFacilityCodeSnapshot`, its reporting month or assessment date, a status
of `draft | submitted | verified | rejected | superseded`, `dataSource`,
`verificationStatus`, `createdAt`/`updatedAt`, and immutable `provenance`
(workbook version, schema file, SHA-256, importer version).

### Separation from the Assessments module

| | Assessments (I-01/I-07) | Monitoring & Improvement |
|---|---|---|
| Data | one-time assessment-round snapshots | operational monthly/quarterly/QI data |
| Gates | **six** (I-01 form) | **seven** (monitoring workbook) |
| Tables | `facilityAssessments`, `exitInterviews` | `monthlyServiceReports`, `monitoring*` |
| Shared | the directory facility record and provenance — nothing else |

Neither module writes to the other's tables, neither converts into the other,
and **the two gate sets are never merged**. A test asserts that monitoring
field names cannot satisfy an I-01 gate and vice versa. No crosswalk exists
today; any future one must be documented and semantically justified per field.

## 4. Facility identity and duplicate policy

The directory holds duplicated, incomplete and quality-flagged codes, so:

- **The directory record id is the identity.** `sourceFacilityCode` is a
  snapshot, never a key.
- Codes compare as exact strings — `0480105` ≠ `480105`.
- A workbook `Facility_ID` yields a *proposal*: `suggested` (one unambiguous
  match), `ambiguous` (several records share the code), `unmatched`,
  `conflict` (that facility is already mapped to another workbook ID),
  `confirmed`, `rejected`.
- Only `suggested` can be confirmed, and confirming **requires a reviewer
  name**. Ambiguous and unmatched rows are refused at import.
- Nothing is auto-merged, no mapping is invented, and directory data is never
  modified. Existing provenance and quality flags travel through to exports.

## 5. Scoring, gates, benchmarks and calculation versioning

Thresholds, weights and targets are **configuration, not code constants**. The
imported workbook baseline is seeded as the *active* configuration with its
source hash and effective date. A local edit is saved as a **draft**; promoting
it to active requires `approveConfig` with an approver name and a documented
reason of at least ten characters, and supersedes the previous version with an
audit event. Every stored calculation records the `configVersion` used, so a
historic result stays reproducible.

**Overall score** = weighted mean of the 14 domain scores, renormalised over
scored domains only. An `N/A` domain leaves both numerator and denominator and
therefore cannot lower the score. No scored domain → `N/A`, never 0.

**RAG:** Green ≥80 · Yellow ≥60 · Orange ≥40 · Red below, plus a **CRITICAL**
override. Colour is never the only signal — every badge carries a symbol and a
word. The pre-override band is retained so the override is auditable.

**The seven monitoring gates**, with the sheet and column each reads:

| Gate | Fails when |
|---|---|
| Safe water | `Infrastructure_Utilities.Improved_Water_On_Premises = No` |
| IPC basics | `IPC_Patient_Safety.Hand_Hygiene_Stations_Care_Points = No` |
| Emergency medicines | `Medicines_Commodities.Available_Today = No` for Adrenaline or Oxytocin |
| Referral/communication | `Referral_Continuity.Transport_Arrangement_24h = No` |
| Waste disposal | `Infrastructure_Utilities.Safe_Waste_Segregation_Disposal = No` |
| Documentation | `Health_Information_Systems.Registers_Complete = No` |
| Minimum staffing | `Workforce.Present_On_Assessment_Day` sums to 0 across Physician, Nurse, Midwife |

**One deliberate divergence.** The workbook treats an absent input as "not
equal to No", i.e. a silent pass, and returns 0 for a facility with no
Workforce rows at all. This engine reports those as **`unknown`**, counted and
displayed separately from failures, so missing data is never shown as a pass.
`gatesFailed` still mirrors the workbook exactly.

**A workbook quirk reproduced, not corrected.** `Calculations!P5` is `=O5`, so
*Quality & safety* and *Infection prevention* are the **same IPC score counted
twice**, each carrying its own weight. The app reproduces this faithfully and
labels the second domain "duplicate" on the scorecard. Whether that
double-weighting is intended is a Ministry decision.

## 6. Data quality (R01–R14)

Rule text is taken verbatim from `Data_Validation` rows 35–48 and verified on
every import. All fourteen are implemented, each with a severity, a bilingual
label and a remediation line. The drill-down shows the failed rule, the
affected record, the message and the remediation.

`DQ score = share of checks passed`; bands **Green ≥95 · Yellow 85–94 ·
Orange 70–84 · Red <70**. R05 (zero denominator → N/A) is a convention and
always passes. **No source data is ever silently corrected** — a test asserts
the dataset is byte-identical after a DQ run. Correction, submission,
verification and rejection all emit audit events.

## 7. Monthly workflow

From the Arabic quick-start and Instructions §9: days 1–5 collect and enter;
day 6 run data quality and clear every red cell before the monthly meeting;
day 7 review the district dashboard and update the action plan; day 8 print
facility scorecards and send them as feedback. **Any CRITICAL facility requires
action within 48 hours.**

The digital monthly report reproduces the paper form exactly — 7 sections, 28
indicators, paper ordering (which differs from workbook column order in three
places), bilingual labels, per-indicator notes — plus a print view with the
declaration and signature block. One active report per facility per month;
submitting supersedes any earlier active one. **No patient-level data or
identifiers appear anywhere on the form.**

Four digital-only fields have no paper counterpart and are declared as such:
`Row_Key`, `Reports_Submitted_On_Time`, `Reports_Expected`, `Data_Verified`.

## 8. Action plan and supervision

`Action_Plan` is implemented with problem, indicator, baseline, target, root
cause, intervention, responsible person and level, resources, budget
confirmation, dates, status, completion %, verification method and date,
supervisor comments, evidence link and escalation — plus the workbook's
automatic flags: **overdue** (with day count), **no owner**, **no target**,
**no budget**, **repeat problem** (case-insensitive match against prior
problems at that facility) and **open**.

A failed safety gate can raise an action directly, pre-filled and showing the
48-hour expectation. **The app sends no external alert** and says so on screen.

`Supervision_Log` records visit date, supervisor and level, checklist score,
findings, agreed actions, a link to a corrective action, follow-up due/done
dates and comments.

## 9. Import / export

Build-time compilation imports the **template only**. User data import is a
separate, explicit workflow: paste CSV → **dry run** (preview, per-row
validation, mapping results, duplicate/conflict report) → confirm. The dry run
**writes nothing**, is recorded as an import batch with audit metadata, and
confirmation stays disabled until every error is resolved and each facility
mapping is confirmed.

Exports: workbook-compatible `Monthly_Service_Data` (production column names
and order, `Row_Key` regenerated), `Action_Plan` with computed flags,
`Supervision_Log`, and facility scorecards. Exports emit `N/A` where the engine
produced N/A — **never 0**.

Demo workbook data is never imported automatically. Training mode is explicit,
opt-in and resettable; every synthetic record is stamped `synthetic: true` and
labelled **"Synthetic training data"** wherever it appears, and
`resetSyntheticData()` removes only those records.

## 10. Privacy

- No monitoring form exposes or requires a patient identifier.
- `stripPatientIdentifiers()` runs on every write path and removes any key
  matching patient / health number / national ID / name / DOB / phone / email /
  address / diagnosis / clinical note.
- Anonymous I-07 exit interviews remain in the assessment module, anonymous and
  unlinked to clinical records; the monitoring module never reads them.
- Browser-local demo only. **Not production hosting, not national reporting,
  not an alerting system, not DHIS2** — stated in the UI, not just here.

## 11. Interoperability path

The tidy grain maps to a star schema: `Facility_Master_List` is the dimension;
monthly, workforce, medicines, equipment, readiness and actions are facts keyed
by facility (+ month). Suggested progression:

- **Power Query** — folder merge of district workbooks, appending each `T_*`
  table, as in technical guide §4.
- **Power BI** — import the same tables, relate on facility, reproduce the
  indicators as DAX measures returning `BLANK()` (not 0) on an empty
  denominator, mirroring the N/A rule.
- **PostgreSQL** — one table per entity with the grain as the primary key
  (`facility_id + reporting_month`, `facility_id + cadre`, …); keep the English
  column names, which is why the glossary translates rather than renames.
- **DHIS2** — `Facility_Master_List` → organisation units (`Facility_ID` = code,
  GPS to coordinates); `Monthly_Service_Data` → a monthly aggregate data set,
  one data element per column, via ADX/CSV; assessment sheets → an event
  program; `Action_Plan` → a tracker program; `Targets_Benchmarks` → indicator
  targets and legends. The workbook must stay the field tool until DHIS2 forms
  are configured and tested, and parallel duplicate reporting should not run
  for more than one transition quarter.

**Never rename a column or a stored answer value.** Formulas, Power Query,
DHIS2 mappings and this app all depend on them; the Arabic glossary exists to
translate for display only.

## Verified-data boundary (dashboards)

Every published figure — dashboard tile, RAG band, gate result, data-quality score, printed scorecard and scorecard CSV — is computed from district-verified records only. `buildFacilityDataset` filters through `clean-layer.js` before the engine sees anything, so no screen can compute on a draft by accident.

- A monthly report qualifies only if its status is `verified` and its canonical verification state is `verified` with a named reviewer. This is the same predicate the MIS v2 clean layer uses, so the two cannot diverge.
- An assessment round qualifies under the same rule. Round selection no longer falls back to a submitted or draft round; `setRoundStatus` now refuses to mark a round verified without a named reviewer.
- A facility with data but nothing verified is **withheld**: it is counted in the denominator and listed as awaiting verification, and it gets no score — not a zero, not an average of an empty set.
- What was excluded is always stated. Each scorecard carries a `basis` (verified vs entered counts, round label, date and reviewer) that travels into the CSV export as `basis_*` columns, and the dashboards show a banner breaking exclusions down by reason.

Synthetic training data carries a named reviewer (`Training district reviewer`) so it models a real audit trail. Its reported-only and still-submitted records stay excluded on purpose, so training demonstrates the boundary rather than sailing through it.

## Roles and separation of duties

Sign-in asks for a **name and a role**. The name is written into every record the person creates, submits, verifies or corrects.

| Role | May do |
| --- | --- |
| Facility data entry | Create, edit and submit drafts. Export. **Cannot verify.** |
| District M&E reviewer | Verify or return submitted records; approve coordinates and corrections. **Does not enter data.** |
| Regional / national read-only | View dashboards and export. Changes nothing. |
| Administrator | All of the above, plus governed config approval, import commit and training data. |
| Clerk / nurse / physician | Clinical work only — no M&E authority of any kind. |

**Separation of duties.** A record may not be verified by the person who entered or submitted it. This is enforced in `roles.js` by comparing the reviewer name against the `createdBy` and `submittedBy` written on the record, case- and whitespace-insensitively — so it holds even though the demo has no real authentication. Refusals are explained in place ("you entered this record, so you cannot also verify it") rather than by hiding the control.

**This is not access control.** sijil is browser-local with no server, no login and no session; anyone can switch roles or edit IndexedDB directly. The matrix models the real approval chain and prevents honest mistakes. A production deployment must enforce the same matrix server-side against an authenticated identity.
