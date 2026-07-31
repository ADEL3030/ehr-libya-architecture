# National PHC Electronic Health Record — Libya
## Complete System Architecture Blueprint — MERN Edition (React · Node.js · Express · MongoDB)

**Prepared for:** Ministry of Health, State of Libya — National Primary Health Care EHR Programme («الملف الصحي الإلكتروني الوطني», codename *sijil*)
**Derived from:** Programme Proposal — Implementation of an EHR System in Primary Health Care (July 2026 v1.0, Dr. Balck) and the 20-phase AI Build-Prompt Series v1.0
**Document version:** 1.0 — 31 July 2026
**Stack:** React 18 + TypeScript (PWA) · Node.js 22 LTS + Express · MongoDB 7 · Redis · MinIO

---

## 1. Executive Summary

This blueprint specifies the complete technical architecture of a national, offline-first, Arabic-first Electronic Health Record for Libyan Primary Health Care, built on the MERN stack. One secure, lifelong Electronic Health File (EHF) per person, keyed on the national Health Number, grouped into Family Health Files, opened and maintained at the family's PHC centre, and available wherever care is sought.

The architecture has four layers. The **facility layer** — a self-contained edge node in every PHC centre running local MongoDB, a Node/Express API, and a React PWA — is the layer that must never fail: every clinical function works with the network cable unplugged. The **sync & integration layer** moves data store-and-forward between facilities and the centre. The **national layer** holds the longitudinal Shared Health Record, the Master Patient Index, terminology, and registries in a sharded MongoDB cluster with a DR replica in a second Libyan data centre. The **access layer** exposes the clinician PWA, management dashboards, the citizen portal, and an HL7 FHIR R4 API.

A deliberate design decision makes MERN a natural fit rather than a compromise: clinical data is persisted in **FHIR-aligned document collections**. FHIR R4 resources *are* JSON documents; storing them (with Libyan profile extensions and an operational envelope) in MongoDB removes the object-relational mapping layer entirely and makes the FHIR API a thin projection instead of a translation. Where MongoDB lacks a relational safeguard (row-level security, enterprise encryption-at-rest), this document names the gap and specifies the compensating control.

## 2. Scope, Goals, Non-Goals

**In scope (14 functional modules):** patient registration & MPI · family health file & catchment · clinical encounter (SOAP) · e-prescribing & dispensing · immunisation/EPI · maternal & child health · chronic disease & registries · laboratory & imaging orders/results · referral loop · appointments/queue/SMS · surveillance & notifiable disease · reporting & DHIS-2 export · patient portal/PHR · administration & security.

**Goals (from the programme proposal):** ≥80 % catchment registration; ≥90 % consultations documented electronically by Month 48; ≤1–2 minutes added per routine consultation; 99.5 % facility-level availability independent of central uptime; 100 % automated DHIS-2 monthly reporting in live facilities by Month 36; 7M+ patient files at national scale.

**Non-goals:** hospital inpatient care, billing/insurance claims, HR/payroll, full retrospective digitisation of paper archives, clinical decision support before the data foundation proves itself (CDS is the last module by design).

## 3. Non-Negotiable Operating Constraints

These ten constraints from Libyan field reality shape every decision below.

| # | Constraint | Architectural consequence |
|---|---|---|
| C1 | Offline-first; internet intermittent or absent | All clinical functions run against the facility node; the browser additionally runs against IndexedDB when the LAN itself is down. Sync is background, never a precondition for care. |
| C2 | Unreliable power (solar/UPS, ≥4 h autonomy) | Write-ahead durability: journaled MongoDB writes, autosaved drafts, outbox pattern. Survive abrupt process kill without loss. |
| C3 | Arabic-first, full RTL | `dir="rtl"` default; CSS logical properties only; Arabic-Indic numeral option; dual Hijri/Gregorian dates; quadripartite name model. |
| C4 | Data residency: Libya only | Self-hosted everything. No SaaS, no CDN, no external analytics or fonts. Terminology imported at build time, never fetched at runtime. |
| C5 | National Health Number is the sole primary identifier | Every clinical document carries `patientId`; the patient document carries the Health Number and all secondary identifiers. |
| C6 | No vendor lock-in | Open standards (FHIR R4, ADX, PDF/A), documented schema, FHIR Bulk `$export` of the entire dataset, open-source stack. |
| C7 | Facility autonomy — 99.5 % availability locally | The facility node is fully functional standalone; the national platform going down stops nothing. |
| C8 | Scale: 7M+ patient files, thousands of concurrent users | Sharded national cluster, bucketed observations, indexed and capacity-planned from day one; no unbounded queries. |
| C9 | Equity of registration — never block care on identity | Temporary-identifier pathway with later MPI reconciliation. |
| C10 | Three-click rule; patient lookup < 3 s | Information architecture and index design are hard requirements. |

## 4. Users

Seven personas drive the UX budgets: **registration clerk** (100+ registrations/day, keyboard-only, < 60 s per new registration), **GP/family physician** (5–8 min consultations; the system may add at most 1–2 minutes), **nurse/midwife/vaccinator** (heaviest structured data entry), **pharmacy technician** (dispense against e-prescriptions), **facility director** (actionable dashboards), **regional/national programme manager** (coverage, quality, DHIS-2), and **the citizen** (portal, certificates, appointments). Assume low digital literacy, high clinical competence, and justified scepticism: the interface must feel closer to WhatsApp than to a hospital ERP.

## 5. Architecture Overview — Four Layers

```
┌──────────────────────────────────────────────────────────────────┐
│ ACCESS LAYER                                                     │
│ Clinician React PWA · Admin/manager dashboards (React) ·         │
│ Citizen portal (React, mobile-first) · FHIR R4 REST API          │
└──────────────────────────────┬───────────────────────────────────┘
┌──────────────────────────────┴───────────────────────────────────┐
│ NATIONAL LAYER (2 Libyan data centres, active + DR)              │
│ Shared Health Record (MongoDB sharded cluster) · Master Patient  │
│ Index · Terminology service · Facility & provider registries ·   │
│ Registries & analytics · Object store (MinIO)                    │
└──────────────────────────────┬───────────────────────────────────┘
┌──────────────────────────────┴───────────────────────────────────┐
│ SYNC & INTEGRATION LAYER                                         │
│ Sync hub (store-and-forward, priority lanes) · Interop engine    │
│ (OpenHIM-style channels): referrals, notifiable diseases,        │
│ DHIS-2 ADX, Civil Registry, SMS gateway                          │
└──────────────────────────────┬───────────────────────────────────┘
┌──────────────────────────────┴───────────────────────────────────┐
│ FACILITY LAYER — must never fail                                 │
│ Edge node per PHC centre: local MongoDB (single-node replica     │
│ set) · Node/Express clinic API · React PWA served locally ·      │
│ Redis · MinIO · sync agent · Caddy TLS · UPS-aware shutdown      │
└──────────────────────────────────────────────────────────────────┘
```

**Sources of truth.** The facility node owns *care in progress*; the national layer owns the *longitudinal record*. Reconciliation between them is explicit, versioned, and auditable — never silent.

## 6. Stack Decision (ADR-001): MERN, and What It Changes

The programme's earlier build-prompt series fixed Next.js + PostgreSQL. This blueprint, per the Ministry's direction, designs the same system on **React + Node/Express + MongoDB**. The functional requirements, constraints, module map, and phase sequence are unchanged; the persistence and rendering strategies change as follows.

**Why MongoDB is a defensible clinical store here:**
- FHIR R4 resources are JSON documents with deep optional nesting. Document storage eliminates the relational↔FHIR mapping layer (~30 bidirectional mappers) — the FHIR façade becomes a thin validate-and-project step.
- The offline sync unit is "a document with a version" — exactly MongoDB's native shape. Change streams give near-free change capture on the facility node.
- Replica sets give the facility node crash-safe journaled writes and give the national layer HA; sharding gives 7M+ file scale horizontally.

**What relational databases gave us, and the compensating control for each:**

| PostgreSQL capability lost | Compensating control in this design |
|---|---|
| Row-Level Security (RLS) at the SQL layer | A single mandatory data-access layer (`repositories/`) that injects facility/sensitivity/consent filters into **every** query; direct collection access is lint-banned; MongoDB roles give app users access only through the API service account; contract tests assert cross-facility isolation. |
| Declarative FK integrity | Application-level referential checks in repositories + nightly integrity job (orphan scan) + FHIR reference validation on write. |
| SQL analytics for reporting | MongoDB aggregation pipelines + pre-computed indicator collections (materialised nightly and on-demand); heavy national analytics read from a dedicated analytics replica, never from primaries. |
| Native table partitioning | Yearly bucketed collections for `observations`, `auditEvents`, `changeLog` (e.g. `observations_2026`) behind a repository router, plus TTL-free archival jobs. |
| Transparent enterprise encryption-at-rest | Full-disk encryption (LUKS/dm-crypt) on all data volumes + explicit client-side field-level encryption (CSFLE, community driver) for the highest-sensitivity fields + AES-256 encrypted backups. |
| `pg_trgm` fuzzy Arabic search | Stored `normalizedName` + n-gram token array + Arabic phonetic key, all indexed; ranked in the API (see §9.5). |

**Rules that keep the document model safe:** every write goes through a repository function; multi-document invariants (e.g. dispense decrements stock; merge updates two patients) use MongoDB multi-document transactions (both facility and national nodes run replica sets, so transactions are always available); `$jsonSchema` validators on every collection reject malformed documents even if application validation is bypassed.

## 7. Frontend Architecture (React)

### 7.1 Stack

| Concern | Choice | Notes |
|---|---|---|
| Framework | React 18 + TypeScript `strict` | `any` forbidden; `unknown` + Zod parse |
| Build/PWA | Vite + Workbox service worker | Precached app shell; offline fallback; versioned asset caching |
| Routing | React Router v7 (data routers) | Locale-prefixed routes `/:locale/...`, `ar` default |
| Server state | TanStack Query v5 | Facility-API queries; persisted cache to IndexedDB |
| Local/UI state | Zustand | Session, UI, queue of optimistic writes |
| Forms | react-hook-form + Zod | One shared resolver; schema shared with the API |
| i18n | react-i18next + ICU | `ar.json` / `en.json`; no hardcoded strings; typed keys |
| Styling | Tailwind CSS v4 — **logical properties only** | ESLint rule bans `ml-`/`mr-`/`left`/`right` |
| Components | Radix primitives restyled to MoH tokens (shadcn approach) | Self-hosted Storybook renders every component in RTL + LTR |
| Offline store | Dexie (IndexedDB) | Clinical cache + durable outbox + form drafts |
| Charts | Lightweight SVG components (self-written) | RTL-correct axes, Arabic labels |

### 7.2 Application structure (feature-sliced)

```
clinic-web/
├── src/
│   ├── app/                # providers, router, service-worker registration, guards
│   ├── features/
│   │   ├── registration/   # search-before-create, quadripartite name entry, MPI warnings
│   │   ├── family/         # family file, household view, home visits
│   │   ├── encounter/      # SOAP screen, problems, vitals, growth
│   │   ├── prescribing/    # EML search, paediatric dosing, safety checks
│   │   ├── pharmacy/       # dispense queue, stock, substitution
│   │   ├── immunisation/   # EPI session, schedule engine UI, defaulters, certificates
│   │   ├── mch/            # ANC, birth notification, PNC, well-child
│   │   ├── chronic/        # registries, flow sheets, recall lists
│   │   ├── lab/            # orders, results inbox, critical values
│   │   ├── referral/       # create, track, counter-referral review
│   │   ├── appointments/   # scheduling, queue display, SMS consent
│   │   ├── surveillance/   # case notification, syndromic prompts
│   │   ├── dashboards/     # facility & clinician dashboards
│   │   └── admin/          # local user mgmt, downtime kit, sync status
│   ├── shared/
│   │   ├── ui/             # design system: Stack, Inline, Field, PatientBanner,
│   │   │                   # AlertStrip, VitalInput, CodePicker, OfflineBadge…
│   │   ├── api/            # typed API client, FHIR types, Zod schemas
│   │   ├── offline/        # Dexie schema, outbox writer, sync state hooks
│   │   ├── clinical/       # pure functions: EPI due dates, z-scores, EDD, risk scores
│   │   └── i18n/           # catalogues, formatters (numerals, Hijri, age, UCUM)
│   └── pages/              # route components composing features
```

Portal (`portal-web`) and admin (`admin-web`) are separate React apps sharing `shared/ui`, `shared/api`, and `shared/i18n` via a pnpm workspace.

### 7.3 Data flow

Reads: TanStack Query → facility API → local MongoDB; query cache persisted to IndexedDB so the last-known record renders instantly and offline. Writes: **optimistic UI + durable outbox** — the mutation writes to Dexie's outbox first (survives crash/power cut), updates the UI immediately, then a background flusher posts to the facility API with an idempotency key; per-record sync state (`saved locally → syncing → synced → conflict`) is visible in the UI. Forms autosave drafts to IndexedDB on every change (300 ms debounce); killing the browser mid-consultation and reopening restores the consultation exactly.

Connectivity is probed against the facility node's `/health` (not `navigator.onLine`), and the app distinguishes three modes: **online** (LAN + national reachable — irrelevant to the clinician), **facility-only** (normal), and **downtime** (facility node unreachable: read-only cached records, queued registrations, printable Arabic paper forms).

### 7.4 Arabic-first design rules (all apps)

1. RTL is the default; LTR only for the English locale. 2. Logical CSS properties exclusively (lint-enforced). 3. Western digits stored canonically; Arabic-Indic rendered per user preference. 4. Dates stored UTC ISO-8601; displayed Gregorian + Hijri (`islamic-umalqura`) where significant; paediatric age as years/months/days. 5. Names are quadripartite (given, father, grandfather, family) + optional transliteration — never firstName/lastName. 6. `normalizeArabicName()` (hamza/teh-marbuta/yeh unification, diacritic stripping, tatweel collapse) implemented once in `shared/clinical`, used for every index and match. 7. Self-hosted IBM Plex Sans Arabic; ~10 % extra line-height for Arabic type scale. 8. Bilingual clinical coding: Arabic term primary, code + English beneath. 9. All LTR fragments (drug names, codes) wrapped in `<bdi>`. 10. WCAG 2.1 AA: keyboard-complete, ≥44 px targets, ≥4.5:1 contrast, high-contrast theme for daylit rooms.

### 7.5 Performance budgets

Patient lookup < 500 ms local (< 3 s worst case) · first contentful paint < 2 s on a 2015-era laptop · ≤ 250 KB gzipped JS on the registration route · new registration < 60 s keyboard-only · routine consultation documented < 90 s · EPI session for three children < 3 min. These are enforced by Playwright timing assertions, not aspirations.

## 8. Backend Architecture (Node.js + Express)

### 8.1 Service decomposition

**Facility node — one modular monolith (`clinic-api`).** A single Express process (clustered per CPU) with module boundaries mirroring the 14 functional modules. A monolith is deliberate: one deployable per facility, simple for a Tier-1 super-user to operate, no intra-facility network failure modes.

**National platform — focused services**, each a Node/Express deployable: `identity` (OIDC-style auth server + directory, source for facility credential caches), `mpi` (deterministic + probabilistic matching, merge authority), `terminology` (code systems, value sets, `$lookup/$expand/$translate`, bundle publisher), `sync-hub` (batch receiver/sender, per-node cursors, priority lanes, conflict queue), `interop` (channel router: referrals, NCDC notifications, DHIS-2 ADX, Civil Registry, SMS), `reporting` (indicator engine, DHIS-2 submission, data-quality audits), `fhir-gateway` (national FHIR R4 API + Bulk `$export`), `admin-api` (facility registry, content management, audit viewer, support desk).

### 8.2 Express layering (identical pattern in every service)

```
src/
├── modules/<name>/
│   ├── <name>.routes.ts        # Express router: paths, middleware chain
│   ├── <name>.controller.ts    # HTTP concerns only
│   ├── <name>.service.ts       # use-cases, transactions, business rules
│   ├── <name>.repository.ts    # ALL MongoDB access; enforces access filters
│   └── <name>.schemas.ts       # Zod request/response + shared domain schemas
├── middleware/                 # requestId, pino logger, helmet, cors, rateLimit,
│                               # authenticate, requireCapability, audit, errorHandler
├── jobs/                       # BullMQ processors (sync flush, SMS, recalls, reports)
├── fhir/                       # projection/validation to FHIR R4 + LY profiles
└── platform/                   # mongo client, redis, minio, config (Zod-validated env)
```

**Middleware pipeline (order is contractual):** requestId → pino structured logger (PHI-free, hashes only) → helmet + strict CSP → CORS (facility origins only) → rate limit (Redis) → `authenticate` (JWT access token; offline-capable, §11.1) → `requireCapability('encounter:write')` → `canAccessPatient` ABAC guard → Zod body/query validation → controller → service (transaction) → audit hook (writes `AuditEvent` for every patient-data read/write) → centralized error handler (RFC 7807 problem+json, Arabic-ready error codes).

### 8.3 API design

Two API surfaces, one service: an **internal REST API** (`/api/v1/...`) optimised for the UI, and the **FHIR R4 façade** (`/fhir/R4/...`) for interoperability.

| Area | Representative endpoints |
|---|---|
| Patients & MPI | `POST /api/v1/patients` · `GET /api/v1/patients?q=` (ranked Arabic fuzzy search) · `POST /api/v1/patients/:id/merge-candidates` |
| Families | `GET/POST /api/v1/families` · `GET /api/v1/families/:id/overview` (household risk view) |
| Encounters | `POST /api/v1/encounters` · `PATCH /api/v1/encounters/:id` (autosave-friendly partial updates) · `POST .../amend` |
| Prescribing | `POST /api/v1/medication-requests` (safety checks server-side too) · `POST /api/v1/dispenses` |
| EPI | `GET /api/v1/patients/:id/epi-status` · `POST /api/v1/immunizations` · `GET /api/v1/facilities/:id/defaulters` |
| Orders/results | `POST /api/v1/service-requests` · `POST /api/v1/results` · `GET /api/v1/inbox/results` |
| Referrals | `POST /api/v1/referrals` · `POST /api/v1/referrals/:id/counter` (arrives as reviewable proposals) |
| Scheduling | `POST /api/v1/appointments` · `GET /api/v1/queue/:serviceId` (SSE stream for the display screen) |
| Sync | `POST /sync/v1/batches` (facility→national) · `GET /sync/v1/updates?cursor=` (national→facility) |
| FHIR | `GET /fhir/R4/metadata` · `GET /fhir/R4/Patient/:id` · `GET /fhir/R4/Patient/:id/$everything` · `POST /fhir/R4/$export` |
| Terminology | `GET /fhir/R4/CodeSystem/$lookup` · `ValueSet/$expand` · `ConceptMap/$translate` |

Conventions: cursor pagination everywhere; `Idempotency-Key` honoured on all clinical POSTs (sync-safe); optimistic concurrency via document `version` (`409` on stale writes with the current document returned); OpenAPI 3.1 spec generated from the Zod schemas; all errors carry stable machine codes mapped to Arabic messages in the client.

### 8.4 Background jobs (BullMQ on Redis)

Sync batch build/flush · defaulter & recall list regeneration (nightly + on-write triggers) · SMS queue with consent check, quiet hours, retry · monthly DHIS-2 report build · data-quality audit · MPI candidate-duplicate scan · backup + integrity verification · audit hash-chain verification.

### 8.5 Realtime

Server-Sent Events from the facility node for: waiting-room queue display (ticket numbers only — never names), results-inbox badges, and sync status. SSE (not WebSockets) keeps the LAN story simple and proxy-friendly.

## 9. Data Architecture (MongoDB)

### 9.1 Modelling philosophy — FHIR-aligned collections

Each major FHIR resource type gets a collection whose documents are **valid FHIR R4 resources extended with an operational envelope**. The envelope is stripped when serving FHIR; the resource body is served as-is after profile validation. This gives: zero-cost FHIR conformance, natural sync units, and a schema the Ministry can read in the FHIR specification itself.

```jsonc
// every clinical document shares this envelope
{
  "_id": "uuid",
  "resource": { /* FHIR R4 resource body (LY profile) */ },
  "meta": {
    "patientId": "uuid",            // denormalised for index/ABAC
    "facilityId": "uuid",           // owning facility
    "recordedBy": "practitionerId",
    "recordedAt": "ISODate",
    "version": 4,                    // optimistic concurrency
    "deletedAt": null,               // soft delete only (tombstone)
    "sensitivity": "routine|sensitive|restricted",
    "origin": "point_of_care|back_captured|external",
    "retentionClass": "clinical_core",
    "legalHold": false,
    "sync": { "nodeId": "fac-0421", "lsn": 88231, "hlc": "2026-07-31T10:22:04.001Z-0003", "syncedAt": null }
  }
}
```

### 9.2 Collection catalogue

| Group | Collections |
|---|---|
| Identity & family | `patients` (identifiers embedded), `families`, `familyMembers`, `mpiLinks` (match decisions, merge history) |
| Clinical core | `encounters`, `conditions`, `allergyIntolerances`, `observations_<year>`, `procedures`, `familyMemberHistories`, `historicalSummaries` |
| Medication | `medicationRequests`, `medicationDispenses`, `stockItems`, `stockMovements` |
| Prevention & MCH | `immunizations`, `epiSchedules` (versioned config), `pregnancyEpisodes`, `ancVisits`, `birthNotifications`, `growthMeasurements` |
| Diagnostics | `serviceRequests`, `diagnosticReports`, `documentReferences` (MinIO object refs, PDF/A) |
| Coordination | `referralTasks`, `appointments`, `queueTickets`, `carePlans`, `caseNotifications` (surveillance) |
| Directory | `facilities`, `locations`, `practitioners`, `practitionerRoles`, `users`, `roles`, `capabilities` |
| Consent & audit | `consents`, `auditEvents_<year>` (append-only, hash-chained), `provenance` |
| Sync | `changeLog_<year>` (append-only, monotonic `lsn` per node), `outbox`, `syncCursors`, `conflicts` |
| Terminology | `codeSystems`, `concepts`, `valueSets`, `conceptMaps`, `terminologyBundles` (versioned offline packages) |
| Reporting | `indicators` (definitions), `indicatorValues` (materialised), `dhis2Submissions`, `dataQualityAudits` |
| Ops | `smsMessages`, `notifications`, `supportTickets`, `trainingRecords`, `backupEvidence` |

### 9.3 Representative document shapes

**`patients`** — quadripartite name, matching fields precomputed:

```jsonc
{
  "_id": "uuid",
  "resource": {
    "resourceType": "Patient",
    "identifier": [
      { "system": "https://moh.ly/id/health-number", "value": "LY-XXXXXXXXX", "period": {...} },
      { "system": "https://moh.ly/id/temp", "value": "FAC0421-2026-000318" }
    ],
    "name": [{ "text": "…", "given": ["الاسم","اسم الأب","اسم الجد"], "family": "اللقب",
               "_transliteration": "…" }],
    "gender": "female", "birthDate": "1988-03-00", "extension": [ /* birthDatePrecision, hijriBirthDate, legalStatus */ ],
    "address": [{ "district": "municipality-code" }]
  },
  "matching": {
    "normalizedName": "…", "nameGrams": ["الا","لاس","اسم", "…"],
    "phoneticKey": "…", "motherNameNormalized": "…", "phones": ["+2189…"]
  },
  "flags": { "pendingIdentityReconciliation": false, "deceased": false, "mergedInto": null,
             "bloodGroup": "O+", "photoConsent": false },
  "meta": { /* envelope */ }
}
```

**`observations_2026`** — bucketed per patient/encounter for vitals-heavy load:

```jsonc
{
  "_id": "uuid",
  "resource": { "resourceType": "Observation", "code": { "coding": [{ "system": "http://loinc.org", "code": "8867-4" }] },
                "valueQuantity": { "value": 92, "unit": "beats/min", "system": "http://unitsofmeasure.org", "code": "/min" },
                "effectiveDateTime": "…", "referenceRange": [ … ], "interpretation": [ … ] },
  "meta": { /* envelope; patientId + effectiveTime drive the shard key */ }
}
```

**`auditEvents_2026`** — append-only with hash chain:

```jsonc
{ "_id": "uuid", "seq": 918274, "prevHash": "sha256:…", "hash": "sha256:…",
  "action": "read", "entity": "Patient", "entityId": "uuid",
  "actor": { "userId": "…", "role": "nurse", "facilityId": "…" },
  "context": { "reason": null, "breakGlass": false, "requestId": "…" }, "at": "ISODate" }
```

### 9.4 Integrity & immutability rules

- `$jsonSchema` validators on every collection (envelope + resource skeleton) — malformed writes are rejected by the database itself.
- `auditEvents_*` and `changeLog_*`: the API's MongoDB role has **insert + read only** (no update/remove privilege); a scheduled job re-verifies the SHA-256 hash chain and alerts on breakage.
- Soft delete only: `meta.deletedAt` + tombstone in the change log; corrections create a new `version` plus a `provenance` entry — the original remains retrievable.
- Multi-document invariants (dispense↔stock, merge, encounter close-out) run inside replica-set transactions with retry-on-transient-error wrappers.
- Nightly referential integrity scan (orphaned `patientId`/`encounterId` references) reported to the facility data-quality score.

### 9.5 Arabic patient search without external engines

Stored per patient at write time: `normalizedName` (via `normalizeArabicName()`), `nameGrams` (2–3-char n-grams of the normalized full name), `phoneticKey` (Arabic-tuned soundex), phones, and identifiers. The search service ranks candidates by: exact Health Number → exact normalized name → n-gram overlap score (`$size` of `$setIntersection` on indexed grams) → phonetic match → phone/family-file match. Compound indexes: `{ "matching.nameGrams": 1 }` (multikey), `{ "matching.phoneticKey": 1 }`, `{ "resource.identifier.value": 1 }` (unique partial on health-number system), `{ "matching.phones": 1 }`. Result: misspelled `سكرى`-style queries return ranked candidates in < 300 ms at 1M patients (load-tested), fully offline, no Atlas/ElasticSearch dependency.

### 9.6 Scale plan (national layer)

- **Sharding:** `patients` sharded on hashed `_id`; longitudinal collections sharded on `{ "meta.patientId": 1, "resource.effectiveDateTime": 1 }` so a patient's record is co-located and `$everything` is a targeted query. Config servers ×3, `mongos` per API pod, shards as 3-member PSA-free replica sets (PSS) split across the two data centres.
- **Yearly bucketed collections** for `observations`, `auditEvents`, `changeLog` keep working sets and index sizes bounded; a repository router fans queries across years only when the requested range demands it.
- **Analytics isolation:** reporting reads from hidden/analytics-tagged replica members via read preference; primaries never serve dashboards.
- Capacity anchor: 7M patients × (avg 40 clinical docs early-programme) ≈ ~300M documents ≈ low single-digit TB with indexes — comfortably 3–4 shards at launch, scaling linearly by adding shards per rollout wave.

### 9.7 Facility node data layout

Same collections, unsharded, one MongoDB 7 instance run as a **single-node replica set** (journaled, majority write concern locally, transactions and change streams enabled), holding the facility's catchment plus any fetched-on-referral records. Change streams feed the sync agent's outbox builder. Local retention: full local history for its catchment; national layer is the archive of record.

## 10. Offline-First Sync (the heart of the system)

### 10.1 Change capture

Every committed clinical write appends to `changeLog` `{ nodeId, lsn (monotonic per node), entityType, entityId, op, payloadRef, version, hlc, recordedAt }`. The **hybrid logical clock** (physical time + logical counter, stamped per node) orders events without trusting facility wall clocks (±6 h skew tolerated).

### 10.2 Transport

Store-and-forward over HTTPS (mutual TLS with per-node certificates): the sync agent builds compressed, signed batches of change-log entries (with attachment manifests for MinIO objects), uploads resumable chunks, and marks entries applied only on the hub's signed acknowledgement. Idempotent by `(nodeId, lsn)` — a connection that dies every 40 seconds still converges, with no duplicates. Direction is bidirectional: clinical writes up; MPI decisions, terminology bundles, configuration, counter-referrals, and transferring-patient records down (`GET /sync/v1/updates?cursor=`).

**Priority lanes:** `emergency` (notifiable-disease immediate cases, emergency referrals) → `clinical` (routine change log) → `bulk` (back-capture, attachments). A facility returning from 30 days offline drains lanes in that order, and hub-side fair scheduling (weighted round-robin per node) prevents one backlog from starving the country.

### 10.3 Conflict policy — explicit, per entity class

| Entity class | Policy |
|---|---|
| Append-only clinical events (observations, immunisations, dispenses, encounters) | No conflict possible — union. |
| Mutable structured records (demographics, problem status, medication status) | Last-writer-wins **by HLC**; the losing version is retained and visible in the amendment trail. |
| Free-text narrative | **Never auto-merged.** Both versions preserved; a `conflicts` document is created and a human resolves it in a facility queue. |
| Identity merges | Only the national MPI merges; facilities receive and apply merge instructions (reversible 30 days). |
| Deletions | Tombstones only, ever. |

### 10.4 Downtime & crash safety

Facility-node loss degrades the PWA to documented **downtime mode**: cached read-only records, a durable registration/encounter queue in IndexedDB, and printable Arabic paper forms (A4/A5). Recovery triggers a guided back-entry workflow with an outstanding-back-entry counter on the facility dashboard. Browser crash mid-form restores the draft exactly (autosave ≤300 ms). Power cut mid-write loses nothing (journaled writes + outbox).

## 11. Security & Privacy Architecture

### 11.1 Authentication — offline-capable by construction

The national `identity` service is the directory of record; every facility node holds a **synchronised credential cache** (argon2id password hashes, TOTP secrets encrypted, role assignments) so staff log in with the WAN down for weeks. Sessions: short-lived JWT access tokens (10 min) + rotating refresh tokens bound to the device; shared-workstation mode with fast user switching and PIN re-auth; idle timeout 15 min clinical / 5 min registration desk; TOTP mandatory for national/admin roles. Deprovisioning propagates a revocation list on next sync and kills active sessions within 60 s wherever connectivity exists.

### 11.2 Authorisation — RBAC × ABAC

Roles (clerk, nurse, midwife, vaccinator, GP, family physician, pharmacist, lab tech, facility director, super-user, regional IT/coordinator, PMO analyst, security officer, national admin, patient, system) map to **capability strings** (`encounter:write`, `medication:prescribe`, `sensitive:mental_health:read`, `breakglass:invoke`…). Access to a *specific patient* additionally requires an attribute path: same catchment, active encounter, inbound referral, patient-granted portal delegation — or break-glass. Enforced three times: UI (hide), API (`requireCapability` + `canAccessPatient`), repository (mandatory query filters). **Sensitivity tiers** (`routine`/`sensitive`/`restricted`) gate mental-health, reproductive-health, HIV/STI and substance-use content out of summaries, exports and FHIR responses unless explicitly scoped; authorised clinicians see a neutral existence marker so concealment never makes care unsafe.

### 11.3 Break-glass

Always available (never block care): typed justification (minimum length), 60-minute elevated scope for that one patient, high-severity audit event, immediate notification to the facility director and regional coordinator, and mandatory retrospective review in the admin console.

### 11.4 Audit

Every read and write of patient data emits a FHIR-conformant `AuditEvent` into the append-only, hash-chained yearly collections (§9.4). Patients can see their own access log — human-readable, in Arabic, including break-glass events. Audit-viewer access is itself a capability and is itself audited.

### 11.5 Data protection

TLS 1.3 everywhere (Caddy terminates at the facility; mTLS on all node↔hub traffic) · LUKS full-disk encryption on facility and national data volumes · explicit CSFLE for highest-sensitivity fields · AES-256 encrypted backups · secrets via SOPS-encrypted env, never in the repo · structured pino logs carry surrogate IDs and hashes only — **never a name, Health Number, or diagnosis** · SMS messages never contain clinical content · seed/demo data is 100 % synthetic.

### 11.6 Consent

FHIR `Consent` documents for: registration, inter-facility sharing, secondary use, portal access, SMS contact, photography (respected permanently; declining a photo never marks a record incomplete). Versioned Arabic plain-language consent texts; every consent stores the text version consented to.

## 12. Interoperability

- **FHIR R4 API** with Libyan profiles (`LY-Patient` — Health Number identifier system, quadripartite `HumanName` + grandfather-name extension, Hijri birth-date extension; `LY-Encounter`, `LY-Condition`, `LY-Immunization`), `Patient/$everything`, and **Bulk `$export`** (system/group/patient, NDJSON, async) — the technical substance of the anti-lock-in commitment: the Ministry can extract the entire national dataset on demand.
- **Terminology service:** ICD-11 (build-time import, never runtime WHO calls), ICPC-2 (primary family-practice coding, ~700 rubrics, mapped to ICD-11), LOINC PHC subset (~300 codes), ATC/INN + Libyan EML (admin-replaceable via versioned CSV import, `PLACEHOLDER_REQUIRES_MOH_APPROVAL` until ratified), local value sets (municipalities, facilities, EPI vaccines, notifiable diseases). Distributed to facilities and browsers as versioned compressed bundles; searchable offline in < 100 ms; facility-frequency boosting; per-clinician favourites.
- **DHIS-2:** monthly aggregates auto-generated by the indicator engine, director sign-off, ADX (or dataValueSets) submission with idempotent resubmission and full payload log; dual-reporting reconciliation view for the permitted ≤3 months.
- **Civil Registry:** verification client with `live`/`cached`/`offline-queued` modes behind one interface; birth notifications queued as FHIR messages.
- **NCDC surveillance:** case notifications as priority-lane FHIR messages; SMS fallback for immediate-category diseases.
- **SMS gateway:** self-hosted abstraction over Libyan operators (+ generic SMPP/HTTP), consent-checked, quiet-hours aware, UCS-2 Arabic length handling, delivery receipts, full send log, PMO-approved templates only.
- **QR-signed documents:** prescriptions and vaccination certificates carry Ed25519-signed payloads verifiable **offline** against the national public key — legal validity without a server round-trip. IHE alignment where applicable: MHD/XDS-SD for documents, PIXm/PDQm for identity, ATNA-equivalent audit, CT time sync.

## 13. Deployment & Operations

### 13.1 Facility node (Docker Compose, one command install)

`caddy` (TLS, static React apps, reverse proxy) · `clinic-api` (Node/Express) · `mongo` (single-node RS, journaled) · `redis` (queues/sessions) · `minio` (documents/photos) · `sync-agent` · `backup` (nightly encrypted dump, 14-day local retention) · `status-page` (Arabic, super-user readable). UPS integration: low-battery webhook triggers graceful shutdown. Quarterly `make restore-drill` restores yesterday's backup into a clean container and asserts integrity — automated and evidence-logged. Hardware envelope: a mini-PC (≥16 GB RAM, SSD, ≥4 h UPS) serves a large PHC centre.

### 13.2 National platform

Self-hosted Kubernetes (RKE2/k3s) across **two Libyan data centres** (active + DR). MongoDB sharded cluster (config ×3, 3-member PSS replica sets per shard, members split across DCs), Redis Sentinel, MinIO distributed, the Node services of §8.1 as deployments with HPA, observability stack self-hosted (OpenTelemetry → Prometheus/Grafana/Loki — no external telemetry). **Version skew is a design condition:** facility nodes may run one minor version behind; sync payloads are versioned and negotiated; you cannot upgrade 1,500 facilities simultaneously.

### 13.3 Continuity targets

| Layer | RPO | RTO |
|---|---|---|
| Facility | ≈ 0 (local durable writes) | ≤ 2 h with spare appliance |
| National | ≤ 1 sync cycle | ≤ 4 h (DR promotion runbook) |

### 13.4 Environments & release

`dev` → `staging` (synthetic national dataset) → `pilot wave` → `national`. CI: typecheck, lint (incl. RTL lint rules), unit (clinical calculations vs published reference values), Playwright E2E including offline scenarios, dependency/SBOM/secret scanning, container scan. Rollback documented for every migration; migrations are additive-first with dual-read windows.

## 14. Module Map & Build Sequence

The 14 modules build in the proven 20-phase order: **Foundation** (1 scaffold/RTL/design system → 2 data platform → 3 identity/RBAC/audit → 4 sync engine → 5 terminology) is strictly sequential; **clinical modules** (6 registration/MPI → 7 family file → 8 encounter → 9 pharmacy → 10 EPI → 11 MCH → 12 chronic → 13 lab → 14 referral → 15 appointments/SMS → 16 surveillance) parallelise after the foundation; **programme completion** (17 reporting/DHIS-2 → 18 portal → 19 CDS *deliberately last* → 20 admin/hardening/DR/acceptance) closes the loop. Decision support waits until documentation-quality KPIs prove the data is good enough to reason on — alerts built on poor data create alert fatigue and kill trust.

## 15. Quality Attributes (summary)

| Attribute | Commitment |
|---|---|
| Availability | 99.5 % at facility level, independent of national uptime |
| Durability | No silent data loss, ever; outbox + journal + amendment trails |
| Performance | Budgets of §7.5, load-tested at 1M+ patients per facility-search path |
| Safety | Non-dismissible allergy/pregnancy alerts (reason required); typed UCUM quantities; calculated paediatric dosing with visible formula; pure, reference-tested clinical calculations |
| Auditability | 100 % of patient-data reads/writes audited; hash-chain verified on schedule |
| Interoperability | FHIR R4 + national profiles; full-dataset `$export` rehearsed |
| Localisation | Arabic-first RTL; Hijri/Gregorian; Arabic-Indic numerals; quadripartite names |
| Operability | One-command facility install; Arabic status page; three-tier support with measured SLAs |

## 16. Top Risks & Mitigations

1. **Clinician rejection (time cost)** → 90-second consultation budget enforced by E2E timing tests; picklists-first coding; instrumented time-to-document reported to the PMO. 2. **Duplicate identities** → MPI probabilistic matching + review queue + reversible merges. 3. **Sync conflicts corrupting records** → per-class conflict policy; narrative never auto-merged; conflict queue. 4. **ABAC bypass without RLS** → single repository layer, lint ban on raw collection access, cross-facility isolation contract tests in CI. 5. **Power/connectivity failure** → offline-first + downtime mode + UPS-aware shutdown. 6. **Data exfiltration** → residency-by-design, egress-blocked networks, audited exports, k-anonymity thresholds on research extracts. 7. **Terminology staleness** → versioned bundles, never hard cut-over, records keep their coding version. 8. **Backlog starvation after long outages** → priority lanes + fair scheduling. 9. **Vendor lock-in** → FHIR Bulk export rehearsed and timed; open formats; documented schema. 10. **Scale surprises** → sharding + yearly buckets from day one; load tests in CI at representative volumes.

## 17. ADR Index

ADR-001 MERN stack (this §6) · ADR-002 FHIR-aligned collections vs relational+façade · ADR-003 sync protocol (HLC, outbox, per-class conflicts) · ADR-004 Arabic search with n-grams/phonetics (no external search engine) · ADR-005 encryption approach (LUKS + explicit CSFLE) · ADR-006 SSE over WebSockets for facility realtime · ADR-007 modular monolith at facility, services nationally · ADR-008 yearly bucketed collections vs TTL/partitions · ADR-009 CDS deferred to last phase · ADR-010 sensitive-data neutral markers.
