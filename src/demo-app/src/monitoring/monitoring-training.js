// Opt-in synthetic training data — the Dexie/JSON wrapper around the pure
// builder in monitoring-training-builder.js. Never runs automatically.
import { db } from '../db.js';
import schema from './data/monitoring-schema.json';
import manifest from './data/monitoring-manifest.json';
import { audit, setTrainingMode, DOMAIN_QUESTIONS, DOMAIN_SHEET_LIST } from './monitoring-store.js';
import { buildTrainingRecords, SEEDED_ERRORS, TRAINING_LABEL } from './monitoring-training-builder.js';

export { buildTrainingRecords, SEEDED_ERRORS, TRAINING_LABEL };

const TABLE_FOR = {
  reports: 'monthlyServiceReports', rounds: 'monitoringAssessmentRounds',
  domainResponses: 'monitoringDomainResponses', workforce: 'workforceRecords',
  medicines: 'medicineCommodityRecords', equipment: 'equipmentDiagnosticRecords',
  readiness: 'serviceReadinessRecords', actions: 'correctiveActions',
  visits: 'supervisionVisits',
};

export const trainingBuildOptions = () => ({
  vocabularies: schema.vocabularies,
  domainQuestions: DOMAIN_QUESTIONS,
  domainSheets: DOMAIN_SHEET_LIST,
  provenanceInfo: { workbookVersion: manifest.workbookVersion, importerVersion: manifest.importerVersion },
});

/** Build and persist a training set, then switch training mode on. */
export async function loadTrainingData(facilities, opts = {}) {
  requireActor(PERMISSION.TRAINING_MANAGE, 'loading synthetic training data');
  const built = buildTrainingRecords(facilities, { ...trainingBuildOptions(), ...opts });
  for (const [key, rows] of Object.entries(built.records)) {
    const table = db[TABLE_FOR[key]];
    for (const row of rows) await table.put(row);
  }
  await setTrainingMode(true, opts.by ?? null);
  await audit('trainingMode', 'load', 'training_data_loaded',
    { facilities: built.facilities, created: built.created, seededErrors: SEEDED_ERRORS.length });
  return built;
}
