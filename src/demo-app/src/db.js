import Dexie from 'dexie';
import { normalizeArabicName } from './clinical.js';

export const db = new Dexie('sijil_demo');
db.version(1).stores({
  patients: 'id, healthNumber, normalizedName, familyFile',
  encounters: 'id, patientId, date',
  observations: 'id, patientId, encounterId, kind',
  prescriptions: 'id, patientId, encounterId',
  immunizations: 'id, patientId, vaccineKey',
  outbox: '++seq, entity, entityId, status',
});
// v2 — Facility Directory (source-imported reference data from the MoH
// workbook; see src/directory/ and DIRECTORY_IMPORT.md). Existing tables and
// their data are untouched; Dexie carries them forward unchanged.
db.version(2).stores({
  facilities: 'id, sourceFacilityCode, municipalityId, healthZoneId, facilityType, category',
  municipalities: 'id, healthZoneId, region',
  healthZones: 'id',
  populationProfiles: 'id, municipalityId',
  facilityImportIssues: 'id, kind',
  directoryMetadata: 'key',
});
// v3 — PHC Facility Assessment (I-01 / I-07) and its budget planning model.
// Existing clinical and directory tables are untouched; Dexie carries them
// forward. Assessment data is kept strictly separate from the patient record:
// no assessment field is ever written to `patients`, and exit interviews hold
// no patient identifier of any kind.
db.version(3).stores({
  assessmentDefinitions: 'formId, formVersion',
  facilityAssessments: 'id, facilityId, formId, status, assessmentDate, [facilityId+status]',
  exitInterviews: 'id, facilityId, facilityAssessmentId, formId, createdAt',
  assessmentAuditEvents: '++seq, entityType, entityId, at, action',
  assessmentBudgetScenarios: 'id, createdAt',
  assessmentMetadata: 'key',
});
// v4 — Monitoring & Improvement (PHC Monitoring Workbook v1.1). Operational
// monthly/quarterly/corrective-action data, kept as a separate data stream
// from the v3 I-01/I-07 assessment snapshots. All earlier tables are carried
// forward untouched. No monitoring table holds any patient identifier.
db.version(4).stores({
  monitoringDefinitions: 'key',
  monitoringFacilityMappings: 'id, facilityId, workbookFacilityId, status',
  monitoringAssessmentRounds: 'id, facilityId, roundLabel, assessmentDate, status, [facilityId+status]',
  monitoringDomainResponses: 'id, roundId, facilityId, sheet, status, [roundId+sheet]',
  monthlyServiceReports: 'id, facilityId, reportingMonth, status, [facilityId+reportingMonth], [facilityId+status]',
  workforceRecords: 'id, facilityId, roundId, cadre, [facilityId+cadre]',
  medicineCommodityRecords: 'id, facilityId, roundId, tracerItem, [facilityId+tracerItem]',
  equipmentDiagnosticRecords: 'id, facilityId, roundId, equipmentItem, [facilityId+equipmentItem]',
  serviceReadinessRecords: 'id, facilityId, roundId, service, [facilityId+service]',
  qualityImprovementRecords: 'id, facilityId, quarter, [facilityId+quarter]',
  correctiveActions: 'id, actionId, facilityId, status, dueDate, [facilityId+status]',
  supervisionVisits: 'id, facilityId, visitDate, linkedActionId',
  monitoringBenchmarks: 'configVersion, approvalStatus, effectiveDate',
  monitoringDataQualityResults: 'id, facilityId, computedAt',
  monitoringImportBatches: 'id, entity, status, createdAt',
  monitoringAuditEvents: '++seq, entityType, entityId, at, action',
  monitoringMetadata: 'key',
});
// v5 — MIS v2 workflow extensions. These tables implement the workbook's
// verified-data boundary, quarterly quality/PDSA cycles, and correction audit
// trail without changing any v1.1 monitoring records.
db.version(5).stores({
  misV2Definitions: 'key',
  misV2QuarterlyQuality: 'id, facilityId, reportingQuarter, status, [facilityId+reportingQuarter]',
  misV2AnnualIndicators: 'id, facilityId, year, status, [facilityId+year]',
  misV2PdsaCycles: 'id, projectId, facilityId, status, linkedIndicatorId',
  misV2Corrections: 'id, entityType, entityId, at, facilityId',
  misV2ApprovalEvents: '++seq, entityType, entityId, at, action',
  misV2Metadata: 'key',
});
// v6 — governed facility-location capture. Observations live in their own
// table and never overwrite a directory record; a coordinate becomes a
// facility's active position only after a named human review.
db.version(6).stores({
  facilityLocationObservations: 'id, facilityId, status, capturedAt, [facilityId+status]',
});

const uid = () => crypto.randomUUID();
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

// 100% synthetic demo identities (never real people) — عائلات تخيلية بالكامل
const FAM = [
  ['المنتصر', 'طرابلس — تاجوراء'], ['الأزرق', 'بنغازي — الكيش'], ['بن موسى', 'سبها — الجديد'],
  ['الفلاح', 'مصراتة — الزروق'], ['التاورغي', 'الزاوية — الحرشة'], ['أبو زيد', 'غريان — الأصابعة'],
];
const MALE = ['محمد', 'أحمد', 'علي', 'عمر', 'خالد', 'يوسف', 'إبراهيم', 'سالم'];
const FEMALE = ['فاطمة', 'عائشة', 'مريم', 'خديجة', 'آمنة', 'سعاد', 'هدى', 'نورا'];

function mkPatient(i) {
  const fam = FAM[i % FAM.length];
  const female = i % 2 === 1;
  const pool = female ? FEMALE : MALE;
  const given = pool[i % pool.length];
  const father = MALE[(i + 3) % MALE.length];
  const grand = MALE[(i + 5) % MALE.length];
  // age mix: kids, adults, elderly
  const ageDaysArr = [45, 100, 200, 400, 700, 1500, 3200, 7300, 9500, 12000, 15000, 20000, 23000, 26000];
  const aDays = ageDaysArr[i % ageDaysArr.length];
  const birthDate = daysAgo(aDays);
  const fullName = `${given} ${father} ${grand} ${fam[0]}`;
  return {
    id: uid(),
    healthNumber: `LY-2026-${String(100200 + i * 37)}`,
    given, father, grand, family: fam[0],
    fullName,
    normalizedName: normalizeArabicName(fullName),
    sex: female ? 'F' : 'M',
    birthDate,
    municipality: fam[1],
    phone: `09${(21000000 + i * 12345).toString().slice(0, 8)}`,
    familyFile: `FF-${fam[0]}-${(i % FAM.length) + 1}`,
    bloodGroup: ['O+', 'A+', 'B+', 'AB+', 'O-'][i % 5],
    allergies: i % 7 === 0 ? [{ substance: 'penicillin', ar: 'البنسلين', severity: 'شديدة' }] : [],
    chronic: aDays > 14000 ? (i % 3 === 0 ? ['T90'] : i % 3 === 1 ? ['K86'] : []) : [],
    sensitivityNote: false,
  };
}

export async function seedIfEmpty() {
  const n = await db.patients.count();
  if (n > 0) return false;
  const patients = Array.from({ length: 24 }, (_, i) => mkPatient(i));
  await db.patients.bulkAdd(patients);

  const imms = [];
  const encs = [];
  const obs = [];
  for (const p of patients) {
    const aDays = Math.floor((Date.now() - new Date(p.birthDate)) / 86400000);
    if (aDays < 2000) {
      // child: give some doses, leave some overdue for the defaulter list demo
      const dosesByAge = [
        ['bcg', 0], ['hepb0', 0], ['penta1', 60], ['opv1', 60], ['pcv1', 60],
        ['penta2', 120], ['opv2', 120], ['ipv', 120], ['penta3', 180], ['opv3', 180], ['mcv1', 270], ['mcv2', 540],
      ];
      const completeness = p.id.charCodeAt(1) % 3; // 0 full-for-age, 1 missing last, 2 missing two
      const eligible = dosesByAge.filter(([, d]) => aDays >= d + 10);
      const toGive = completeness === 0 ? eligible : eligible.slice(0, Math.max(0, eligible.length - completeness));
      for (const [key, d] of toGive) {
        imms.push({ id: uid(), patientId: p.id, vaccineKey: key, date: daysAgo(aDays - d - 5), lot: `LOT-${key.toUpperCase()}-24`, origin: 'point_of_care' });
      }
    }
    if (p.chronic.length) {
      const e = { id: uid(), patientId: p.id, date: daysAgo(40), reason: p.chronic[0] === 'T90' ? 'متابعة سكري' : 'متابعة ضغط', dx: p.chronic[0], soap: { s: 'متابعة دورية، لا شكاوى جديدة.', o: '', a: '', p: 'الاستمرار على العلاج، مراجعة بعد شهرين.' }, provider: 'د. النموذجي', status: 'synced' };
      encs.push(e);
      obs.push({ id: uid(), patientId: p.id, encounterId: e.id, kind: 'sbp', value: p.chronic[0] === 'K86' ? 152 : 128, unit: 'mmHg', date: e.date });
      obs.push({ id: uid(), patientId: p.id, encounterId: e.id, kind: 'weight', value: 78, unit: 'kg', date: e.date });
    }
  }
  await db.immunizations.bulkAdd(imms);
  if (encs.length) await db.encounters.bulkAdd(encs);
  if (obs.length) await db.observations.bulkAdd(obs);
  return true;
}

// Outbox simulation: write locally → mark synced shortly after (visible chip)
export async function queueOutbox(entity, entityId) {
  const seq = await db.outbox.add({ entity, entityId, status: 'local', at: Date.now() });
  setTimeout(() => db.outbox.update(seq, { status: 'synced' }), 1400 + Math.random() * 1200);
  return seq;
}
