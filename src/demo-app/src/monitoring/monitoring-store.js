// Dexie access for the Monitoring & Improvement module.
//
// SEPARATION INVARIANT: monitoring records are an operational data stream and
// never touch the v3 assessment tables (facilityAssessments, exitInterviews)
// or any clinical table. They share only the facility directory id.
// PRIVACY INVARIANT: no monitoring record may carry a patient identifier;
// stripPatientIdentifiers() is applied on every write path.
import { db } from '../db.js';
import {
  computeFacilityScorecard, runDataQuality, actionFlags, evaluateMonitoringGates,
} from './monitoring-engine.js';
import { proposeFacilityMapping, MAPPING_STATUS } from './monitoring-data.js';
import { makeVerification, readVerification, verificationMirror, VERIFICATION } from './verification.js';
import { cleanFacilityData, cleanCoverage, isCleanRound, summariseExclusions } from './clean-layer.js';
import { requireActor, requireActorReview, currentActorName } from '../actor.js';
import { PERMISSION } from '../roles.js';
import schema from './data/monitoring-schema.json';
import baseConfig from './data/monitoring-config.json';
import dictionary from './data/monitoring-dictionary.json';
import manifest from './data/monitoring-manifest.json';

export { schema as monitoringSchema, dictionary as monitoringDictionary, manifest as monitoringManifest };
export { MAPPING_STATUS, proposeFacilityMapping };
export { makeVerification, readVerification, VERIFICATION };

const uid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID()
  : 'mon-' + Date.now().toString(36) + '-' + (seq++));
let seq = 0;
const now = () => new Date().toISOString();
export const today = () => new Date().toISOString().slice(0, 10);

// Question columns per assessment-domain sheet (everything between
// Assessment_Date and Items_Yes).
export const DOMAIN_QUESTIONS = Object.fromEntries(
  Object.values(schema.entities)
    .filter(e => e.kind === 'assessment_domain')
    .map(e => {
      const names = e.columns.map(c => c.name);
      const start = names.indexOf('Assessment_Date') + 1;
      const end = names.indexOf('Items_Yes');
      return [e.sheet, names.slice(start, end > start ? end : names.length)];
    }));

export const DOMAIN_SHEET_LIST = Object.values(schema.entities)
  .filter(e => e.kind === 'assessment_domain').map(e => e.sheet);

// ---------------------------------------------------------------------------
// Privacy boundary
// ---------------------------------------------------------------------------
export const PATIENT_IDENTIFIER_KEYS =
  /(^|_)(patient|patientid|healthnumber|health_number|nationalid|national_id|mrn|given|surname|fullname|firstname|lastname|dob|dateofbirth|phone|mobile|tel|email|address|diagnosis|diagnoses|clinicalnote|clinical_notes?)($|_)/i;

/** Remove any patient-identifier-shaped key. Returns {clean, removed}. */
export function stripPatientIdentifiers(obj = {}) {
  const clean = {}; const removed = [];
  for (const [k, v] of Object.entries(obj)) {
    if (PATIENT_IDENTIFIER_KEYS.test(k)) { removed.push(k); continue; }
    clean[k] = v;
  }
  return { clean, removed };
}

// ---------------------------------------------------------------------------
// Configuration governance
// ---------------------------------------------------------------------------

/** Seed the imported workbook baseline as the active configuration. */
export async function seedMonitoringIfNeeded() {
  const meta = await db.monitoringMetadata.get('manifest');
  const stamp = `${manifest.importerVersion}:${manifest.configVersion}`;
  if (meta?.stamp === stamp) return false;
  await db.transaction('rw', [db.monitoringDefinitions, db.monitoringBenchmarks, db.monitoringMetadata], async () => {
    await db.monitoringDefinitions.put({ key: 'schema', ...schema, seededAt: now() });
    await db.monitoringDefinitions.put({ key: 'dictionary', ...dictionary, seededAt: now() });
    const existing = await db.monitoringBenchmarks.get(baseConfig.configVersion);
    if (!existing) {
      await db.monitoringBenchmarks.put({
        ...baseConfig,
        approvalStatus: 'active',
        approvedBy: 'imported workbook baseline',
        approvedAt: now(),
        derivedFrom: null,
        seededAt: now(),
      });
    }
    await db.monitoringMetadata.put({
      key: 'manifest', stamp,
      importerVersion: manifest.importerVersion, importedAt: manifest.importedAt,
      workbookVersion: manifest.workbookVersion, configVersion: manifest.configVersion,
      artifacts: manifest.artifacts, warnings: manifest.warnings, policy: manifest.policy,
      seededAt: now(),
    });
  });
  return true;
}

/** The configuration currently marked active. */
export async function getActiveConfig() {
  const all = await db.monitoringBenchmarks.toArray();
  return all.find(c => c.approvalStatus === 'active') || { ...baseConfig, approvalStatus: 'active' };
}
export const listConfigs = () => db.monitoringBenchmarks.toArray();
export const getConfig = v => db.monitoringBenchmarks.get(v);

/**
 * Save a local edit as a DRAFT. A draft is never used for calculation until
 * `approveConfig` is called with an explicit reason and approver.
 */
export async function saveDraftConfig(base, changes, note) {
  const version = `${base.configVersion}~draft-${Date.now().toString(36)}`;
  const rec = {
    ...base, ...changes,
    configVersion: version,
    approvalStatus: 'draft',
    derivedFrom: base.configVersion,
    draftNote: note ?? null,
    approvedBy: null, approvedAt: null,
    effectiveDate: null,
    createdAt: now(), updatedAt: now(),
  };
  await db.monitoringBenchmarks.put(rec);
  await audit('monitoringConfig', version, 'draft_created', { derivedFrom: base.configVersion, note });
  return rec;
}

/** Promote a draft to active. Requires an approver and a documented reason. */
export async function approveConfig(configVersion, { approvedBy, reason, effectiveDate }) {
  requireActor(PERMISSION.CONFIG_APPROVE, 'activating a configuration');
  if (!approvedBy || !String(approvedBy).trim()) throw new Error('An approver name is required to activate a configuration.');
  if (!reason || String(reason).trim().length < 10) throw new Error('A documented reason of at least 10 characters is required.');
  const target = await db.monitoringBenchmarks.get(configVersion);
  if (!target) throw new Error('Configuration not found');
  if (target.approvalStatus === 'active') return target;
  const all = await db.monitoringBenchmarks.toArray();
  await db.transaction('rw', [db.monitoringBenchmarks, db.monitoringAuditEvents], async () => {
    for (const c of all) {
      if (c.approvalStatus === 'active') {
        await db.monitoringBenchmarks.update(c.configVersion, { approvalStatus: 'superseded', supersededAt: now(), supersededBy: configVersion });
        await audit('monitoringConfig', c.configVersion, 'superseded', { by: configVersion });
      }
    }
    await db.monitoringBenchmarks.update(configVersion, {
      approvalStatus: 'active', approvedBy, approvalReason: reason,
      approvedAt: now(), effectiveDate: effectiveDate || today(), updatedAt: now(),
    });
    await audit('monitoringConfig', configVersion, 'approved', { approvedBy, reason });
  });
  return db.monitoringBenchmarks.get(configVersion);
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------
export async function audit(entityType, entityId, action, detail = null) {
  return db.monitoringAuditEvents.add({ entityType, entityId, action, detail, at: now() });
}
export const listMonitoringAudit = id => (id
  ? db.monitoringAuditEvents.where('entityId').equals(id).toArray()
  : db.monitoringAuditEvents.reverse().limit(200).toArray());

// ---------------------------------------------------------------------------
// Facility mapping
// ---------------------------------------------------------------------------
export const listMappings = () => db.monitoringFacilityMappings.toArray();

export async function upsertMapping(proposal, { confirmedBy = null } = {}) {
  const existing = (await db.monitoringFacilityMappings.toArray())
    .find(m => m.workbookFacilityId === proposal.workbookFacilityId);
  const rec = {
    id: existing?.id || uid(),
    workbookFacilityId: proposal.workbookFacilityId,
    facilityId: proposal.facilityId ?? null,
    status: proposal.status,
    candidates: proposal.candidates ?? [],
    reasons: proposal.reasons ?? [],
    confirmedBy, confirmedAt: confirmedBy ? now() : null,
    createdAt: existing?.createdAt || now(), updatedAt: now(),
  };
  await db.monitoringFacilityMappings.put(rec);
  await audit('facilityMapping', rec.id, existing ? 'update' : 'create', { status: rec.status, workbookFacilityId: rec.workbookFacilityId });
  return rec;
}

export async function confirmMapping(id, facilityId, confirmedBy) {
  if (!confirmedBy) throw new Error('Confirming a facility mapping requires a reviewer name.');
  await db.monitoringFacilityMappings.update(id, {
    facilityId, status: MAPPING_STATUS.CONFIRMED, confirmedBy, confirmedAt: now(), updatedAt: now(),
  });
  await audit('facilityMapping', id, 'confirmed', { facilityId, confirmedBy });
  return db.monitoringFacilityMappings.get(id);
}
export async function rejectMapping(id, reason) {
  await db.monitoringFacilityMappings.update(id, { status: MAPPING_STATUS.REJECTED, rejectReason: reason ?? null, updatedAt: now() });
  await audit('facilityMapping', id, 'rejected', { reason });
}

// ---------------------------------------------------------------------------
// Shared record envelope
// ---------------------------------------------------------------------------
function envelope({ id, facility, status = 'draft', dataSource = null, verificationStatus = null, existing = null, extra = {} }) {
  return {
    id: id || uid(),
    facilityId: facility.id ?? facility.facilityId,
    sourceFacilityCodeSnapshot: facility.sourceFacilityCode ?? null,
    facilitySnapshot: {
      nameAr: facility.nameAr ?? null, nameEn: facility.nameEn ?? null,
      municipalityId: facility.municipalityId ?? null,
      healthZoneId: facility.healthZoneId ?? null,
      region: facility.region ?? null,
      dataQuality: facility.dataQuality ?? null,
    },
    status,
    dataSource,
    verificationStatus,
    provenance: {
      workbookVersion: manifest.workbookVersion,
      schemaSource: manifest.artifacts.production.fileName,
      schemaSha256: manifest.artifacts.production.sha256,
      importerVersion: manifest.importerVersion,
      enteredIn: 'browser-local demo (IndexedDB) — not a production or national reporting system',
    },
    synthetic: false,
    createdBy: existing?.createdBy ?? currentActorName(),
    createdAt: existing?.createdAt || now(),
    updatedAt: now(),
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Monthly service reports
// ---------------------------------------------------------------------------
export const listMonthlyReports = () => db.monthlyServiceReports.toArray();
export const listMonthlyReportsForFacility = fid => db.monthlyServiceReports.where('facilityId').equals(fid).toArray();
export const getMonthlyReport = id => db.monthlyServiceReports.get(id);

export async function saveMonthlyReport({ id, facility, reportingMonth, values, attestation = {}, status = 'draft' }) {
  requireActor(PERMISSION.MONITORING_ENTER, 'monthly report entry');
  const { clean, removed } = stripPatientIdentifiers(values || {});
  const existing = id ? await db.monthlyServiceReports.get(id) : null;
  // One canonical verification state; the workbook string is only a mirror.
  const verification = makeVerification({
    state: attestation.verificationState ?? clean.Data_Verified ?? existing?.verification?.state ?? null,
    by: attestation.verifiedBy ?? existing?.verification?.by ?? null,
    at: existing?.verification?.at ?? null,
    method: 'facility_entry',
  });
  const rec = {
    ...envelope({ id, facility, status, existing, dataSource: 'facility_report', verificationStatus: verification?.state ?? null }),
    reportingMonth,
    verification,
    values: { ...clean, Data_Verified: verificationMirror(verification) },
    attestation: stripPatientIdentifiers(attestation).clean,
    submittedDate: status === 'draft' ? (existing?.submittedDate ?? null) : (existing?.submittedDate ?? today()),
    submittedBy: status === 'draft' ? (existing?.submittedBy ?? null) : (existing?.submittedBy ?? currentActorName()),
  };
  if (removed.length) rec.strippedKeys = removed;
  await db.monthlyServiceReports.put(rec);
  await audit('monthlyServiceReport', rec.id, existing ? 'update' : 'create', { reportingMonth, status });
  return rec;
}

export async function setReportStatus(id, status, { by = null, reason = null } = {}) {
  const rec = await db.monthlyServiceReports.get(id);
  if (!rec) throw new Error('Report not found');
  // Verifying and rejecting are review decisions; entry roles may only move
  // their own drafts forward.
  if (status === 'verified' || status === 'rejected') requireActorReview(rec);
  else requireActor(PERMISSION.MONITORING_ENTER, `moving a report to ${status}`);
  if (status === 'submitted') {
    // Supersede any other active report for the same facility-month.
    const siblings = await db.monthlyServiceReports.where('[facilityId+reportingMonth]')
      .equals([rec.facilityId, rec.reportingMonth]).toArray();
    for (const s of siblings) {
      if (s.id !== id && s.status !== 'superseded') {
        await db.monthlyServiceReports.update(s.id, { status: 'superseded', updatedAt: now() });
        await audit('monthlyServiceReport', s.id, 'superseded', { by: id });
      }
    }
  }
  await db.monthlyServiceReports.update(id, {
    status, updatedAt: now(),
    ...(status === 'submitted' ? { submittedDate: rec.submittedDate ?? today() } : {}),
    ...(status === 'verified' ? (() => {
      const v = makeVerification({ state: VERIFICATION.VERIFIED, by, method: 'district_review' });
      return {
        verification: v, verifiedBy: v.by, verifiedAt: v.at,
        values: { ...(rec.values || {}), Data_Verified: verificationMirror(v) },
      };
    })() : {}),
    ...(status === 'rejected' ? { rejectedBy: by, rejectedAt: now(), rejectReason: reason } : {}),
  });
  await audit('monthlyServiceReport', id, status, { by, reason });
  return db.monthlyServiceReports.get(id);
}
export async function deleteMonthlyReport(id) {
  await db.monthlyServiceReports.delete(id);
  await audit('monthlyServiceReport', id, 'delete');
}

// ---------------------------------------------------------------------------
// Assessment rounds and domain responses
// ---------------------------------------------------------------------------
export const listRounds = () => db.monitoringAssessmentRounds.toArray();
export const listRoundsForFacility = fid => db.monitoringAssessmentRounds.where('facilityId').equals(fid).toArray();

export async function createRound({ facility, roundLabel, assessmentDate, assessor = null }) {
  const rec = {
    ...envelope({ facility, status: 'draft', dataSource: 'facility_assessment' }),
    roundLabel, assessmentDate, assessor,
    moduleStream: 'monitoring',
    note: 'Monitoring assessment round. Separate from the I-01 facility-assessment module.',
  };
  await db.monitoringAssessmentRounds.put(rec);
  await audit('monitoringRound', rec.id, 'create', { roundLabel, assessmentDate });
  return rec;
}
export async function setRoundStatus(id, status, by = null) {
  // A round with no named verifier is not auditable, and the clean layer will
  // refuse it anyway — so reject it here rather than store a dead record.
  if (status === 'verified' && !String(by || '').trim()) {
    throw new Error('A named reviewer is required to verify an assessment round.');
  }
  if (status === 'verified') requireActorReview(await db.monitoringAssessmentRounds.get(id));
  await db.monitoringAssessmentRounds.update(id, {
    status, updatedAt: now(), ...(status === 'verified' ? { verifiedBy: String(by).trim(), verifiedAt: now() } : {}),
  });
  await audit('monitoringRound', id, status, { by });
  return db.monitoringAssessmentRounds.get(id);
}

export const listDomainResponses = roundId => db.monitoringDomainResponses.where('roundId').equals(roundId).toArray();

export async function saveDomainResponse({ id, round, facility, sheet, answers, comments = null, dataSource = null, verificationStatus = null, status = 'draft' }) {
  const existing = id ? await db.monitoringDomainResponses.get(id)
    : (await db.monitoringDomainResponses.where('[roundId+sheet]').equals([round.id, sheet]).toArray())[0];
  const { clean } = stripPatientIdentifiers(answers || {});
  const rec = {
    ...envelope({ id: existing?.id, facility, status, existing, dataSource, verificationStatus }),
    roundId: round.id, sheet,
    assessmentDate: round.assessmentDate,
    answers: clean, comments,
  };
  await db.monitoringDomainResponses.put(rec);
  await audit('monitoringDomainResponse', rec.id, existing ? 'update' : 'create', { sheet, roundId: round.id, status });
  return rec;
}

// ---------------------------------------------------------------------------
// Workforce / medicines / equipment / readiness
// ---------------------------------------------------------------------------
const gridTable = {
  workforce: { table: () => db.workforceRecords, key: 'cadre', sheet: 'Workforce' },
  medicines: { table: () => db.medicineCommodityRecords, key: 'tracerItem', sheet: 'Medicines_Commodities' },
  equipment: { table: () => db.equipmentDiagnosticRecords, key: 'equipmentItem', sheet: 'Equipment_Diagnostics' },
  readiness: { table: () => db.serviceReadinessRecords, key: 'service', sheet: 'Service_Readiness' },
};

export const listGrid = (kind, fid) => gridTable[kind].table().where('facilityId').equals(fid).toArray();

/** Bulk upsert one grid for a facility — the usual entry pattern. */
export async function saveGridRows(kind, { facility, roundId = null, rows }) {
  const meta = gridTable[kind];
  const table = meta.table();
  const existing = await table.where('facilityId').equals(facility.id).toArray();
  const out = [];
  for (const row of rows) {
    const keyVal = row[meta.key];
    if (!keyVal) continue;
    const prev = existing.find(e => e[meta.key] === keyVal);
    const { clean } = stripPatientIdentifiers(row.values || {});
    const rec = {
      ...envelope({
        id: prev?.id, facility, existing: prev,
        status: row.status || 'submitted',
        dataSource: row.dataSource ?? null,
        verificationStatus: row.values?.Verification_Status ?? null,
      }),
      roundId, sheet: meta.sheet,
      [meta.key]: keyVal,
      values: clean,
      comments: row.values?.Comments ?? null,
    };
    await table.put(rec);
    out.push(rec);
  }
  await audit(kind, facility.id, 'bulk_save', { rows: out.length });
  return out;
}

// ---------------------------------------------------------------------------
// Quality improvement, corrective actions, supervision
// ---------------------------------------------------------------------------
export const listQi = fid => db.qualityImprovementRecords.where('facilityId').equals(fid).toArray();
export async function saveQi({ id, facility, quarter, values, status = 'submitted' }) {
  const existing = id ? await db.qualityImprovementRecords.get(id) : null;
  const rec = { ...envelope({ id, facility, status, existing }), quarter, values: stripPatientIdentifiers(values).clean };
  await db.qualityImprovementRecords.put(rec);
  await audit('qualityImprovement', rec.id, existing ? 'update' : 'create', { quarter });
  return rec;
}

export const listActions = () => db.correctiveActions.toArray();
export const listActionsForFacility = fid => db.correctiveActions.where('facilityId').equals(fid).toArray();

export async function saveAction({ id, facility, action, status = 'Not started' }) {
  const existing = id ? await db.correctiveActions.get(id) : null;
  const all = await db.correctiveActions.where('facilityId').equals(facility.id ?? facility.facilityId).toArray();
  const priorProblems = all.filter(a => a.id !== id).map(a => a.problem);
  const rec = {
    ...envelope({ id, facility, status: existing?.status ?? 'draft', existing }),
    actionId: existing?.actionId || `ACT-${String(all.length + 1).padStart(4, '0')}`,
    ...stripPatientIdentifiers(action).clean,
    status,
    flags: actionFlags({ ...action, status }, { today: today(), priorProblems }),
  };
  await db.correctiveActions.put(rec);
  await audit('correctiveAction', rec.id, existing ? 'update' : 'create', { status, critical: Boolean(action.criticalGate) });
  return rec;
}
export async function deleteAction(id) {
  await db.correctiveActions.delete(id);
  await audit('correctiveAction', id, 'delete');
}

export const listVisits = () => db.supervisionVisits.toArray();
export const listVisitsForFacility = fid => db.supervisionVisits.where('facilityId').equals(fid).toArray();
export async function saveVisit({ id, facility, visit }) {
  const existing = id ? await db.supervisionVisits.get(id) : null;
  const rec = { ...envelope({ id, facility, status: 'submitted', existing }), ...stripPatientIdentifiers(visit).clean };
  await db.supervisionVisits.put(rec);
  await audit('supervisionVisit', rec.id, existing ? 'update' : 'create', { visitDate: visit.visitDate });
  return rec;
}

// ---------------------------------------------------------------------------
// Import batches
// ---------------------------------------------------------------------------
export async function recordImportBatch({ entity, dryRun, committedRows = 0, committed = false, by = null }) {
  const rec = {
    id: uid(), entity,
    status: committed ? 'committed' : 'dry_run',
    rowsRead: dryRun.rowsRead, accepted: dryRun.accepted, rejected: dryRun.rejected,
    skipped: dryRun.skipped, conflicts: dryRun.conflicts,
    committedRows, by,
    summary: dryRun.results.map(r => ({ rowNumber: r.rowNumber, action: r.action, workbookFacilityId: r.workbookFacilityId, issues: r.issues })),
    createdAt: now(),
  };
  await db.monitoringImportBatches.put(rec);
  await audit('importBatch', rec.id, committed ? 'committed' : 'dry_run', { entity, rows: dryRun.rowsRead });
  return rec;
}
export const listImportBatches = () => db.monitoringImportBatches.reverse().sortBy('createdAt');

export const DUPLICATE_POLICY = { SKIP: 'skip', SUPERSEDE: 'supersede' };

/**
 * Commit a previously dry-run import. Refuses unless the dry run is clean and
 * every facility mapping it touched has been CONFIRMED by a named reviewer —
 * a suggestion is not a confirmation.
 *
 * `duplicatePolicy` decides what happens to an existing active report for the
 * same facility-month: skip the incoming row (default), or supersede the
 * existing report and insert the new one. Nothing is ever silently merged.
 */
export async function commitImport({ entity, rows, dryRun, facilities, duplicatePolicy = DUPLICATE_POLICY.SKIP, by }) {
  requireActor(PERMISSION.IMPORT_COMMIT, 'committing an import');
  if (!String(by ?? '').trim()) throw new Error('Committing an import requires the name of the officer performing it.');
  if (dryRun.rejected > 0) {
    throw new Error(`Cannot commit: ${dryRun.rejected} row(s) still have errors. Resolve them and re-run the dry run.`);
  }
  const mappings = await listMappings();
  const confirmedFor = code => mappings.find(m =>
    m.workbookFacilityId === code && m.status === MAPPING_STATUS.CONFIRMED && m.facilityId);

  // Gate: every distinct facility in the accepted rows must be confirmed.
  const needed = [...new Set(dryRun.results.filter(r => r.accepted).map(r => r.workbookFacilityId))];
  const unconfirmed = needed.filter(code => !confirmedFor(code));
  if (unconfirmed.length) {
    throw new Error(`Confirm the facility mapping for ${unconfirmed.join(', ')} before committing.`);
  }

  const outcomes = [];
  let written = 0;
  for (const result of dryRun.results) {
    if (!result.accepted) {
      outcomes.push({ rowNumber: result.rowNumber, outcome: result.action, reason: result.issues[0]?.message ?? null });
      continue;
    }
    const row = rows[result.rowNumber - 2];
    const mapping = confirmedFor(result.workbookFacilityId);
    const facility = facilities.find(f => f.id === mapping.facilityId);
    if (!facility) {
      outcomes.push({ rowNumber: result.rowNumber, outcome: 'skipped', reason: 'mapped directory record not found' });
      continue;
    }

    if (entity === 'Monthly_Service_Data') {
      const reportingMonth = String(row.Reporting_Month ?? '').trim();
      const existing = (await db.monthlyServiceReports
        .where('[facilityId+reportingMonth]').equals([facility.id, reportingMonth]).toArray())
        .filter(r => r.status !== 'superseded');
      if (existing.length && duplicatePolicy === DUPLICATE_POLICY.SKIP) {
        outcomes.push({ rowNumber: result.rowNumber, outcome: 'skipped_duplicate',
          reason: `an active report already exists for ${reportingMonth}` });
        continue;
      }
      for (const e of existing) {
        await db.monthlyServiceReports.update(e.id, { status: 'superseded', updatedAt: now() });
        await audit('monthlyServiceReport', e.id, 'superseded', { by, via: 'import' });
      }
      const { Facility_ID, Reporting_Month, Row_Key, Data_Verified, ...values } = row;
      const rec = await saveMonthlyReport({
        facility, reportingMonth, values,
        attestation: { verificationState: Data_Verified ?? null, verifiedBy: Data_Verified ? by : null },
        status: 'submitted',
      });
      await db.monthlyServiceReports.update(rec.id, {
        importedFrom: { batchEntity: entity, workbookFacilityId: result.workbookFacilityId, rowNumber: result.rowNumber, by, at: now() },
      });
      outcomes.push({ rowNumber: result.rowNumber, outcome: existing.length ? 'inserted_superseding' : 'inserted', recordId: rec.id });
      written++;
    } else {
      const kind = { Workforce: 'workforce', Medicines_Commodities: 'medicines',
        Equipment_Diagnostics: 'equipment', Service_Readiness: 'readiness' }[entity];
      const keyColumn = { workforce: 'Cadre', medicines: 'Tracer_Item',
        equipment: 'Equipment_Item', readiness: 'Service' }[kind];
      const keyField = { workforce: 'cadre', medicines: 'tracerItem',
        equipment: 'equipmentItem', readiness: 'service' }[kind];
      const keyValue = String(row[keyColumn] ?? '').trim();
      if (!keyValue) {
        outcomes.push({ rowNumber: result.rowNumber, outcome: 'skipped', reason: `${keyColumn} is blank` });
        continue;
      }
      await saveGridRows(kind, { facility, rows: [{ [keyField]: keyValue, values: row, status: 'submitted' }] });
      outcomes.push({ rowNumber: result.rowNumber, outcome: 'upserted' });
      written++;
    }
  }

  const batch = await recordImportBatch({ entity, dryRun, committedRows: written, committed: true, by });
  await db.monitoringImportBatches.update(batch.id, { duplicatePolicy, outcomes });
  await audit('importBatch', batch.id, 'committed', { entity, written, duplicatePolicy, by });
  return { batchId: batch.id, written, outcomes, duplicatePolicy };
}

// ---------------------------------------------------------------------------
// Scorecard assembly
// ---------------------------------------------------------------------------

/** Gather everything the engine needs for one facility. */
export async function buildFacilityDataset(facility, { allFacilities = [] } = {}) {
  const fid = facility.id ?? facility.facilityId;
  const [rounds, reports, workforce, medicines, equipment, readiness, actions, visits] = await Promise.all([
    db.monitoringAssessmentRounds.where('facilityId').equals(fid).toArray(),
    db.monthlyServiceReports.where('facilityId').equals(fid).toArray(),
    db.workforceRecords.where('facilityId').equals(fid).toArray(),
    db.medicineCommodityRecords.where('facilityId').equals(fid).toArray(),
    db.equipmentDiagnosticRecords.where('facilityId').equals(fid).toArray(),
    db.serviceReadinessRecords.where('facilityId').equals(fid).toArray(),
    db.correctiveActions.where('facilityId').equals(fid).toArray(),
    db.supervisionVisits.where('facilityId').equals(fid).toArray(),
  ]);
  // A published score may only be built from district-verified data. Drafts,
  // submitted-but-unreviewed and reported-only records are excluded here, and
  // the count of what was excluded travels with the dataset so no screen can
  // present a reduced picture as a complete one.
  const ordered = rounds.sort((a, b) => String(b.assessmentDate).localeCompare(String(a.assessmentDate)));
  const cleaned = cleanFacilityData({ reports, rounds: ordered });
  const round = cleaned.round;
  const responses = round ? await db.monitoringDomainResponses.where('roundId').equals(round.id).toArray() : [];
  const domainRecords = {};
  for (const r of responses) domainRecords[r.sheet] = { ...r.answers, Assessment_Date: r.assessmentDate, assessmentRoundId: r.roundId };

  const flat = rows => rows.map(r => ({ ...r.values, ...r }));
  return {
    facility: {
      facilityId: fid,
      sourceFacilityCode: facility.sourceFacilityCode ?? null,
      facilityLevel: facility.monitoringLevel ?? null,
      monitoringRegion: facility.monitoringRegion ?? null,
      latitude: facility.latitude ?? null, longitude: facility.longitude ?? null,
      populationUnder5: facility.populationUnder5 ?? null,
      womenOfReproductiveAge: facility.womenOfReproductiveAge ?? null,
    },
    allFacilities,
    round,
    rounds: ordered,
    domainRecords,
    monthlyReports: cleaned.reports.map(r => ({ ...r })),
    provenance: cleaned.provenance,
    workforce: flat(workforce), medicines: flat(medicines),
    equipment: flat(equipment), readiness: flat(readiness),
    actions, supervisionVisits: visits,
    today: today(),
  };
}

/** Compute and persist a scorecard against the active configuration. */
export async function computeAndStoreScorecard(facility, opts = {}) {
  const config = await getActiveConfig();
  const dataset = await buildFacilityDataset(facility, opts);
  const scorecard = computeFacilityScorecard(dataset, config, DOMAIN_QUESTIONS);
  await db.monitoringDataQualityResults.put({
    id: `${scorecard.facilityId}:${scorecard.calculatedAt}`,
    facilityId: scorecard.facilityId,
    computedAt: scorecard.calculatedAt,
    configVersion: config.configVersion,
    scorePercent: scorecard.dataQuality.scorePercent,
    band: scorecard.dataQuality.band,
    checksRun: scorecard.dataQuality.checksRun,
    checksPassed: scorecard.dataQuality.checksPassed,
    violations: scorecard.dataQuality.violations,
    rules: scorecard.dataQuality.rules.map(r => ({ id: r.id, passed: r.passed, violations: r.violations })),
  });
  return { scorecard, dataset, config, provenance: dataset.provenance };
}

/**
 * How much of the entered data is actually publishable, across a set of
 * facilities. Drives the dashboard banner: a reader must be able to see how
 * much was withheld, not just what survived.
 */
export async function getCleanDataCoverage(facilities = []) {
  const [allReports, allRounds] = await Promise.all([
    db.monthlyServiceReports.toArray(), db.monitoringAssessmentRounds.toArray(),
  ]);
  const entries = facilities.map(facility => {
    const reports = allReports.filter(r => r.facilityId === facility.id);
    const rounds = allRounds.filter(r => r.facilityId === facility.id);
    return { facility, provenance: cleanFacilityData({ reports, rounds }).provenance };
  });
  return cleanCoverage(entries);
}

export { isCleanRound, summariseExclusions };

/** Has any operational monitoring record been entered at all? */
export async function hasAnyMonitoringData() {
  const counts = await Promise.all([
    db.monthlyServiceReports.count(), db.monitoringAssessmentRounds.count(),
    db.workforceRecords.count(), db.medicineCommodityRecords.count(),
    db.equipmentDiagnosticRecords.count(), db.serviceReadinessRecords.count(),
    db.correctiveActions.count(), db.supervisionVisits.count(),
  ]);
  return counts.some(n => n > 0);
}

/** Count records flagged as synthetic training data. */
export async function countSynthetic() {
  const tables = [db.monthlyServiceReports, db.monitoringAssessmentRounds, db.workforceRecords,
    db.medicineCommodityRecords, db.equipmentDiagnosticRecords, db.serviceReadinessRecords,
    db.correctiveActions, db.supervisionVisits, db.monitoringDomainResponses];
  let n = 0;
  for (const t of tables) n += await t.filter(r => r.synthetic === true).count();
  return n;
}

/** Remove every synthetic training record, leaving operational data intact. */
export async function resetSyntheticData() {
  requireActor(PERMISSION.TRAINING_MANAGE, 'clearing synthetic data');
  const tables = [db.monthlyServiceReports, db.monitoringAssessmentRounds, db.workforceRecords,
    db.medicineCommodityRecords, db.equipmentDiagnosticRecords, db.serviceReadinessRecords,
    db.correctiveActions, db.supervisionVisits, db.monitoringDomainResponses];
  let removed = 0;
  for (const t of tables) removed += await t.filter(r => r.synthetic === true).delete();
  await db.monitoringMetadata.delete('trainingMode');
  await audit('trainingMode', 'all', 'reset', { removed });
  return removed;
}

export const getTrainingMode = () => db.monitoringMetadata.get('trainingMode');
export async function setTrainingMode(on, by = null) {
  if (on) await db.monitoringMetadata.put({ key: 'trainingMode', enabled: true, enabledBy: by, enabledAt: now() });
  else await db.monitoringMetadata.delete('trainingMode');
  await audit('trainingMode', 'mode', on ? 'enabled' : 'disabled', { by });
}

export function downloadCsv(filename, csv) {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export { computeFacilityScorecard, runDataQuality, evaluateMonitoringGates, actionFlags };
