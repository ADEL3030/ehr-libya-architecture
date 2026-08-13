# PHC MIS v2.0 integration

The MIS v2 workbook is integrated as an **additive schema and workflow layer** over the existing monitoring module. It does not import the workbook's fictitious demo observations.

## Source and compile

Place the supplied file at `EHR/source-data/mis-v2/PHC_MIS_Workbook_v2.0_DEMO.xlsx`, then run:

```bash
cd EHR/src/demo-app
npm run import:mis-v2
```

This generates `src/monitoring/data/mis-v2-schema.json` and `mis-v2-manifest.json`, including a SHA-256 source hash. The workbook remains gitignored.

The compiler also reads sheet `33_Data_Dictionary` and attaches a `constraint` to every column it documents (554 of 583): declared type, permitted range, required flag and PII flag. The entry forms are generated from those constraints, so a range that changes in the workbook reaches the UI through a re-import rather than through hand-edited markup. Column names are never renamed — they are the contract the export layer depends on.

## Entry screens

`MIS v2.0 → Quarterly quality / Annual indicators / PDSA cycles / Correction log`.

| Screen | Workbook sheet | Notes |
| --- | --- | --- |
| Quarterly quality | `26_Quarterly_Quality_Data` | One record per facility per `YYYY-Qn` |
| Annual indicators | `27_Annual_Indicators` | One record per facility per year |
| PDSA cycles | `28_Quality_Improvement` | Grouped as Plan / Do / Study / Act |
| Correction log | — | Read-only audit of every post-verification change |

Bilingual labels and the section grouping are hand-authored: the workbook's data dictionary carries English column names only, no Arabic and no human-readable descriptions. Any column the grouping misses still renders under "Other workbook fields", so a workbook change can never silently drop a field from a screen.

## Implemented v2 controls

- **Clean-layer boundary**: a monthly report is admitted only when its status is `verified` *and* its canonical verification state is `verified` with a named reviewer. The boundary reads one canonical state (`src/monitoring/verification.js`), never a display string, so the v1.1 form vocabulary and the v2 workbook vocabulary cannot drift into a silent mismatch.
- **Record lifecycle**: `draft → submitted → verified | returned`, with `superseded` as the only exit from `verified`. A draft cannot skip review; returning a record requires a reason the facility can act on.
- **Verified records are frozen**: their inputs are disabled and they offer no save path. A value changes only through *Log a correction*, which writes the field, old and new value, reason, correcting officer and approver in the same transaction as the update.
- Validation enforces the dictionary's own ranges (percentages 0–100, counts as whole numbers ≥ 0) plus cross-field checks the dictionary cannot express — complaints resolved cannot exceed complaints received, adverse events reviewed cannot exceed those reported, and a PDSA test cannot end before it starts. A sample under 10 records is a warning, not a block: the data is real, the percentages are just unstable.
- Quarterly quality, annual indicators and PDSA cycles are stored separately from clinical and baseline-assessment data.
- No MIS entity accepts patient identifiers, clinical notes or diagnoses; `stripUnsafeFields` drops any such key before write.

## Remaining Ministry configuration

Before operational use, the MoH must provide a certified facility master list, official administrative codes, approved targets/weights/gates, tracer lists, staffing norms, reporting calendar, governance/retention rules, and any DHIS2 mappings.

The browser-only demo is not a production backend, identity system, alerting service or DHIS2 integration.
