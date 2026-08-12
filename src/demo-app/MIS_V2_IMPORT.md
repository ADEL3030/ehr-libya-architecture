# PHC MIS v2.0 integration

The MIS v2 workbook is integrated as an **additive schema and workflow layer** over the existing monitoring module. It does not import the workbook's fictitious demo observations.

## Source and compile

Place the supplied file at `EHR/source-data/mis-v2/PHC_MIS_Workbook_v2.0_DEMO.xlsx`, then run:

```bash
cd EHR/src/demo-app
npm run import:mis-v2
```

This generates `src/monitoring/data/mis-v2-schema.json` and `mis-v2-manifest.json`, including a SHA-256 source hash. The workbook remains gitignored.

## Implemented v2 controls

- Clean-layer boundary: only monthly reports that are both district-verified and have `Data_Verified = Yes` are admitted to MIS v2 clean data.
- Quarterly quality records and PDSA cycles are stored separately from clinical and baseline-assessment data.
- Every correction requires the original/new value, reason, correcting officer and approver.
- No MIS entity accepts patient identifiers, clinical notes or diagnoses.

## Remaining Ministry configuration

Before operational use, the MoH must provide a certified facility master list, official administrative codes, approved targets/weights/gates, tracer lists, staffing norms, reporting calendar, governance/retention rules, and any DHIS2 mappings.

The browser-only demo is not a production backend, identity system, alerting service or DHIS2 integration.
