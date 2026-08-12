# PHC Facility Assessment — import, data model and limits

The Assessments module compiles the Ministry's PHC facility-assessment
artifacts into versioned JSON at build time and runs them as a bilingual,
offline, schema-driven workspace inside the sijil demo. **The browser never
parses Excel.**

> **No real assessment results exist in this repository.** The importer reads
> *form definitions* and a *planning model* only. No submitted survey data, no
> patient data, and no national figures are generated, committed or displayed.

## 1. Source files

Staged under `EHR/source-data/phc-assessment/` — gitignored, because this repo
publishes verbatim through GitHub Pages. Originals are never modified.

| File | Role | Parsed? |
|---|---|---|
| `PHC_I01_Facility_Manager_Core_EN_AR.xlsx` | Facility Manager Core XLSForm (116 questions, 20 choice lists) | Yes → `form-i01.json` |
| `PHC_I07_Patient_Exit_Interview_EN_AR.xlsx` | Patient Exit Interview XLSForm (23 questions) | Yes → `form-i07.json` |
| `PHC_Assessment_Budget_Model.xlsx` | Planning/budget model (Assumptions, Model, Budget_Summary, Sensitivity) | Yes → `budget-model.json` |
| `PHC_Assessment_Executive_Summary_AR.docx` | Arabic executive summary | **No** — hashed and cited as context only |
| `phc_assessment_analysis_starter.R` | Analysis starter template with TODO mappings | **No** — hashed and cited; informs the domain structure, never executed |

## 2. Running the import

```bash
cd EHR/src/demo-app
npm run import:assessment    # → src/assessment/data/*.json
npm test                     # 27 unit tests
npm run build
```

The importer reuses the existing `xlsx` devDependency — no new packages.
`tools/inspect-assessment.mjs` dumps any sheet for inspection.

Generated (committed): `form-i01.json`, `form-i07.json`, `budget-model.json`,
`assessment-manifest.json`. Every file carries source filename, SHA-256, byte
length, `form_id`, version, import timestamp, importer version, and a
`sourceRow` on every question and choice.

## 3. Data model (Dexie schema v3)

Existing clinical and directory tables are untouched.

| Table | Key | Holds |
|---|---|---|
| `assessmentDefinitions` | `formId` | Compiled XLSForm schemas |
| `facilityAssessments` | `id` | I-01 submissions, indexed by facility/status/date |
| `exitInterviews` | `id` | Anonymous I-07 responses, indexed by facility |
| `assessmentAuditEvents` | `++seq` | create / update / complete / supersede / delete |
| `assessmentBudgetScenarios` | `id` | Local planning scenarios |
| `assessmentMetadata` | `key` | Import manifest + seed stamp |

A facility assessment stores `facilityId` (the **directory record id** — the
durable link), a `facilitySnapshot` including `sourceFacilityCode` and the
directory's data-quality flags, `formId`/`formVersion`, `assessmentDate`,
`assessorRef` (the enumerator *code* the XLSForm asks for — never a name),
`inDepthFlag`, `status` (`draft` | `completed` | `superseded`), raw `responses`
with source question names preserved verbatim, `derivedMetrics` (gates,
scoring, completeness), `rag`, `validationWarnings`, immutable `provenance`,
and `createdAt`/`updatedAt`.

**Facility codes are never identity.** The source directory contains 11 groups
of duplicated codes; assessments key on the directory id and carry the code as
a snapshot. The duplicate flag travels through to the CSV export.

## 4. Privacy constraints

- **No assessment field is ever written to the patient record.** The two data
  sets share no table and no key.
- **I-07 is anonymous by construction.** It collects no name, phone, health
  number or patient link. `stripIdentifiers()` in `assessment-data.js` is the
  single write path and removes any identifier-shaped key defensively, so a
  future form edit cannot introduce one silently. A unit test asserts this
  against a hostile payload and against the compiled form itself.
- **Consent policy.** Questions appear only after consent is given. When
  consent is refused, the record retains **only** the consent outcome, the
  facility and the enumerator code, so refusals can be counted for response-rate
  accounting; every other answer is discarded. This is recorded on the row as
  `retentionPolicy: 'consent_outcome_only'`.
- **Small-number suppression.** Facility-level experience means appear only at
  10+ consented interviews.
- Free-text fields (`comments`, `improve_one`) may contain names a respondent
  volunteers. They are stored locally and exported; **redact before sharing.**

## 5. Scoring — read this before trusting any number

`src/assessment/scoring-config.js` is versioned (`0.3.0-provisional`) and ships
with **`approved: false`**. Every score in the UI therefore carries
*"Provisional — pending Ministry-approved indicator mapping"*.

The R starter's domain item vectors do not all exist in the supplied I-01 form.
Rather than substitute similar-sounding fields, each item records its mapping
(`exact` / `renamed` / `derived` / `unmapped`) and a written rationale:

| Domain | Coverage | Mapped | Not asked by I-01 |
|---|---|---|---|
| D5 Infrastructure | **complete** | 5/5 | — |
| D6 Medicines | **partial** | 7/8 | `stockcard_uptodate` |
| D7 Equipment | **partial** | 4/6 | `thermometer`, `stethoscope` |
| D9 Readiness | **not measured** | 0/4 usable | `guidelines_available`, `trained_staff_ncd`, and privacy (one combined question cannot supply two independent items) |
| D10 IPC | **not measured** | 1/5 | `handwash_station`, `soap_water_now`, `gloves_available`, `safe_waste_disposal` |

Renames applied: `med_amoxicillin`→`med_amoxdt`, `bp_apparatus`→`eq_bp`,
`adult_scale`→`eq_scale_a`, `glucometer`→`eq_gluco`,
`sterilizer_functional`→`eq_steril`, `power_functional`→`power_today`,
`sanitation_ok`→`sanitation`, `comm_equipment`→`comms`. `water_improved` is
derived from `water_source ∈ {piped, tank, well}`.

Deliberately **not** added: `med_insulin`, `med_mgso4`, `med_ferrous`,
`eq_oxi`, `eq_scale_i`, `eq_resus` exist in the form but are outside the source
domain definitions — adding them would silently change what a score means.

Rules the code enforces:

- A `not measured` domain is **withheld** (`null`, exported blank, never `0`)
  and excluded from the composite.
- `unknown` / `na` leave the denominator; they never count as a failure.
- Composite = geometric mean of available domain scores, floored at 5.
- RAG: Good ≥80, Acceptable 60–79, Weak 40–59, Critical <40.
- **Any failed critical gate forces RAG to Critical**, and the pre-override band
  is retained so the override is auditable.

### Critical safety gates

Transcribed verbatim from the XLSForm `calculate` rows and unit-tested against
them, so drift is caught:

| Gate | Fails when |
|---|---|
| `gate_water` | `water_today='no'` or `water_source` ∈ {`none`,`unprotected`} |
| `gate_ipc` | `sharps_box='no'` or `waste_segregation='no'` |
| `gate_meds` | `med_adrenaline='no'` or `med_oxytocin='no'` |
| `gate_ref` | `comms='no'` or `transport24='no'` |
| `gate_docs` | `register_use='no'` |
| `gate_staff` | `phys_present + nurse_present + midwife_present = 0` |

**Unknown is never a pass.** The XLSForm treats a blank as "not equal to no" —
a silent pass. This implementation deliberately diverges: missing, `unknown` or
`na` inputs yield **`unknown`**, reported separately from failures. A gate still
fails if a triggering answer is present even when a sibling input is missing.
`gate_staff` passes only when at least one cadre is confirmed present.

## 6. What the dashboard refuses to show

Until a validated sampling frame is imported, these render as explicitly
disabled with their required inputs listed: **weighted national estimates**,
**confidence intervals**, **equity gaps**, **national RAG distribution**. There
is no map of assessment results.

All shown counts are unweighted, computed from locally submitted records, with
visible denominators. Census-layer and in-depth-sample records are counted
**separately and never pooled**.

## 7. Importing future ODK/Kobo exports and a sampling frame

**Submissions.** ODK Central / Kobo export one CSV row per submission with
column names equal to XLSForm field names — the same names stored here. Add
`tools/import-submissions.mjs` that reads the CSV, validates each row against
the compiled schema for the matching `form_id`/`version`, resolves
`facility_id` to a directory record (rejecting unmatched rows to an issues file
rather than guessing), and writes them as `facilityAssessments` with
`provenance.source = 'odk_export'`. Do not commit the output.

**Sampling frame.** Expected columns: `facility_id`, `stratum_id`, `region`,
`level`, `urban_rural`, `frame_count` (facilities in the stratum),
`sampled_count`, `selection_probability`, `nonresponse_adjustment`, and `fpc`.
Once present, the blocked analyses above can be enabled; the design object
should mirror the analysis starter's `svydesign(ids=~psu, strata=~stratum,
weights=~w_base, fpc=~fpc)`.

**Before either is switched on**, the scoring configuration must be replaced
with a Ministry-approved indicator mapping and `approved` set to `true`.

## 8. Known limitations

- Scoring is provisional; 2 of 5 domains are not measurable by the current I-01.
- No weighting, variance estimation or national inference.
- The source form contains a contradiction the importer surfaces rather than
  fixes: all ten `so_*` stock-out fields hint "enter 98 if no card" while their
  constraint permits only 0–90. Entering 98 will fail validation. This needs a
  Ministry decision — widen the constraint or change the hint.
- I-01's `region`/`district` choice lists carry 7 illustrative districts, which
  do not match the 100-municipality national directory. The assessment's
  facility link uses the directory record, so this affects only the in-form
  dropdowns.
- Browser-local storage only. No server, no backup, no authentication. This is
  a demo, not a system of record.
