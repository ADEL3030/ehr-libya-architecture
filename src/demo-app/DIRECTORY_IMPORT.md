# Facility Directory — workbook import

The Facility Directory ships as **source-imported reference data** converted at
build time from the Ministry workbook `Adel Laswed .xlsx`. The browser never
parses Excel: `tools/import-directory.mjs` (Node + SheetJS) reads the workbook
and writes reviewed JSON fixtures to `src/directory/data/`, which the app
bundles and seeds into IndexedDB (Dexie schema v2) — only when
`directoryVersion` changes. After first load the directory is fully offline.

## Source workbook location

The workbook lives in `<repo-root>/source-data/Adel Laswed .xlsx`, which is
**gitignored on purpose**: this repository is published verbatim through GitHub
Pages, and the workbook contains a sheet of personal contact details that must
never go online. Only the generated JSON (with personal data excluded) and the
manifest are committed.

## Sheets used

| Sheet | Role |
|---|---|
| `جميع المرافق الصحية ` | Facility master (1,530 records, rows 4+). Municipality subtotal separator rows (102) are detected and used as a count cross-check, never as facilities. |
| `Name of Hospitals ` | Hospital records (218). The master sheet contains no hospitals, so this sheet is the record source for them; a row whose code already exists in the master enriches that record instead (3 rows). |
| `Name of Polyclinic English and ` | Enrichment only — English name, region, Maps URL, lat/long. Joined by exact normalized Arabic name (7 rows) or by the human-reviewed link table `tools/polyclinic-links.mjs` (11 rows, each with written reasoning); the remaining 9 coordinate-bearing rows have no safe match and stay logged as issues. Never matched on similarity alone. |
| `Names and codes of Medical faci` | Facility-type reference (codes 0-1 … 0-17), stored in the manifest. |
| `integrated health zone` | Six integrated health zones and their municipality membership (English names). |
| `TOTAL POPULATION` | Canonical municipality list (100 ADM3 rows: Ar/En names, Baladiya PCode, region, district, lat/long) + population profiles. |
| `Fifth Zone )` / `Sixth Zone (GREAB Benghazi)` | Only the source-reported zone population figure is read. |

## Exclusions

- **`مدراء الخدمات الصحية `** — personal names and phone numbers. Never read,
  never imported, never displayed. The import tooling refuses to even sample it.
- `Sheet2` — duplicate/derived subset of TOTAL POPULATION.
- Warehouse / supply-branch / ambulance-branch sheets — their facilities already
  appear in the master sheet (44 warehouses, 45 ambulance records).
- All `Number Of Facility PAGE n`, bed-count, and page-scan sheets — aggregate
  reports; facilities are **never** manufactured from aggregate counts.

## Canonical field mapping

- `sourceFacilityCode` — the exact formatted cell text, always a string;
  leading zeros preserved (648 codes start with `0`). `"0480105" ≠ "480105"`.
- `nameAr` / `municipalityAr` / `facilityTypeRawAr` — original text with bidi
  control characters stripped and whitespace collapsed; Arabic normalization
  (hamza/taa-marbuta/yaa folding) is applied **only** for search and matching.
- `facilityType` — canonical enum (`phc_unit`, `phc_centre`, `polyclinic`,
  `rural_hospital`, `general_hospital`, `specialized`, `dialysis`,
  `laboratory`, `blood_bank`, `dental`, `supply_warehouse`,
  `ambulance_emergency`, `other_unknown`) mapped from documented spelling
  variants in `src/directory/directory-utils.js` (`TYPE_RULES`). Unrecognized
  text → `other_unknown` + `needs_review`; the raw text is always retained.
- Hospital-sheet records: the sheet asserts hospital-ness but not the subtype,
  so `category: "hospital"` with `facilityType` taken from the name only when
  the name states it; sheet-level gaps are recorded in `notes`.
- `municipalityId` — Baladiya PCode, linked **deterministically**: exact
  normalized name first, then explicitly curated aliases
  (`tools/municipality-aliases.mjs`, each entry human-reviewed with reasoning);
  anything else stays unlinked and is recorded in `facilityImportIssues`.
  No fuzzy auto-linking, ever.
- `mapUrl` / `latitude` / `longitude` — imported only when supplied by the
  workbook. No geocoding, no external API calls, no resolving of Google short
  links. Coordinates carry `coordinateSource` (sheet, row, `via`:
  `exact_name`/`curated_link`) and accuracy `workbook_supplied` — the UI labels
  them "as in the source file, not field-verified". 18 facilities currently
  have coordinates; 226 have a supplied map URL.
- The map view is a self-contained SVG (schematic outline, no tiles). Facilities
  without coordinates are shown only as counts at their municipality centre
  (TOTAL POPULATION lat/long), explicitly labeled approximate — never as fake
  facility pins. Facilities with neither coordinates nor a linked municipality
  (mostly hospitals) are counted in an on-map notice instead of being placed.
  Collecting real facility GPS is an operational-survey task, out of scope here.
- `status` — always `"unknown"`: the workbook does not state operational status
  and we do not invent it. English names are never invented either.

## Duplicate & unresolved-data policy

The workbook is a working document, not an authoritative national registry —
the import **flags problems instead of fixing them silently**:

- Duplicate codes (11 groups / 22 records, e.g. `110201`): every row is
  imported with its own ID, status `duplicate_code`, and a review issue listing
  the conflicting records. Never merged.
- Rows missing name/code/type (e.g. the 34 code-only rows of the البيضاء
  block): imported as `incomplete`, still visible and searchable.
- Unmatched municipalities (مزدة، زمزم، الداوون، تاورغاء، الجغبوب — absent from
  the ADM3 list, which has 100 rows vs the zone sheet's claimed 101): recorded
  in `facilityImportIssues`, facilities keep their raw text.
- Subtotal cross-check: declared per-municipality counts vs imported counts;
  mismatches (3) are stored in `manifest.validation`.

## Rerunning the import

```
cd src/demo-app
npm run import:directory   # regenerates src/directory/data/*.json + manifest
npm test                   # pure-function unit tests
npm run build
```

`directoryVersion` = workbook SHA-256 prefix + content hash + alias revision.
Any change to the workbook, the importer, or the curated aliases produces a new
version, which makes browsers re-seed automatically on next load.

## Known limitations

- Hospitals lack municipality linkage (their sheet has no municipality column),
  so they don't join health zones or population profiles; region (East/West/
  South) is available.
- 5 municipality names used by 19 facilities have no ADM3 match (see above).
- Of the 27 polyclinic rows carrying coordinates, 18 are linked (7 exact +
  11 curated); 9 have no safe master match (no candidate in the municipality,
  or a geographic conflict like الحرية) and remain logged for review.
- Population figures are the workbook's own (HNO-style) numbers, shown only as
  "source-reported" with sheet/row provenance.
- The production blueprint remains FHIR-aligned (`facilities`, `locations`,
  terminology bundles); this module is an offline demo prototype of that
  directory concept, not a production registry or backend.
