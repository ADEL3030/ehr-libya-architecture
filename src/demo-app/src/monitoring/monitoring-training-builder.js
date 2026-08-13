// PURE synthetic training-data builder — no Dexie, no JSON imports, no React.
// Kept dependency-free so it can be unit-tested and rendered directly.
// Callers supply the workbook vocabularies and domain question lists.
//
// Everything produced is fictional and stamped `synthetic: true`. It is NOT
// derived from the Demo workbook: no record from that file is read here.

export const TRAINING_LABEL = { en: 'Synthetic training data', ar: 'بيانات تدريب اصطناعية' };

// Training data must model a real audit trail, not just a status word: a
// record marked verified carries the reviewer who verified it, exactly as an
// operational record does. Without this the clean layer would — correctly —
// refuse the whole training set.
export const TRAINING_REVIEWER = 'Training district reviewer';

/** Canonical verification stamp for a generated record, or null. */
const trainingVerification = (state, at) => {
  const canonical = state === 'Verified' ? 'verified'
    : state === 'Reported only' ? 'reported_only'
    : state === 'Not assessed' ? 'not_assessed' : null;
  if (!canonical) return null;
  return {
    state: canonical, isVerified: canonical === 'verified',
    by: canonical === 'verified' ? TRAINING_REVIEWER : null,
    at: canonical === 'verified' ? at : null,
    note: null, method: 'training_generator',
  };
};

export const SEEDED_ERRORS = [
  { rule: 'R04', where: 'Monthly report — third facility, most recent month', what: { en: 'Referrals completed exceeds referrals made', ar: 'الإحالات المكتملة أكثر من الصادرة' } },
  { rule: 'R08', where: 'Monthly reports — second facility', what: { en: 'Two active reports for the same month', ar: 'تقريران نشطان لنفس الشهر' } },
  { rule: 'R09', where: 'Monthly report — first facility, most recent month', what: { en: 'Outpatient visits spike beyond 3× the facility median', ar: 'قفزة في الزيارات تتجاوز ٣ أضعاف الوسيط' } },
  { rule: 'R11', where: 'Medicines — fourth facility, Insulin', what: { en: 'Available today = Yes with 90 stock-out days', ar: 'متوفر اليوم مع ٩٠ يوم نفاد' } },
  { rule: 'R12', where: 'Workforce — second facility, Nurse', what: { en: 'Staff present exceeds approved posts', ar: 'الحاضرون أكثر من الوظائف المعتمدة' } },
  { rule: 'R14', where: 'Equipment — fifth facility', what: { en: 'Verification status left blank', ar: 'حالة التحقق متروكة فارغة' } },
];

// Deterministic pseudo-random so a training set is always reproducible.
const rng = seed => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];
const intIn = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
const now = () => new Date().toISOString();
const uid = p => `${p}-syn-${Math.random().toString(36).slice(2, 10)}`;

function lastMonths(n, endMonth) {
  const [y, m] = endMonth.split('-').map(Number);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

const YN = (r, pYes = 0.75) => (r() < pYes ? 'Yes' : 'No');
const YN4 = (r) => {
  const v = r();
  if (v < 0.68) return 'Yes';
  if (v < 0.88) return 'No';
  if (v < 0.94) return 'Unknown';
  if (v < 0.97) return 'Not applicable';
  return 'Not assessed';
};

let PROVENANCE = {};
const stamp = (facility, extra) => ({
  facilityId: facility.id,
  sourceFacilityCodeSnapshot: facility.sourceFacilityCode ?? null,
  facilitySnapshot: {
    nameAr: facility.nameAr ?? null, nameEn: facility.nameEn ?? null,
    municipalityId: facility.municipalityId ?? null,
    healthZoneId: facility.healthZoneId ?? null,
    region: facility.region ?? null,
    dataQuality: facility.dataQuality ?? null,
  },
  synthetic: true,
  syntheticLabel: TRAINING_LABEL,
  provenance: {
    origin: 'generated_training_data',
    note: 'Fictional. Not derived from the Demo workbook and not operational data.',
    ...PROVENANCE,
  },
  createdAt: now(), updatedAt: now(),
  ...extra,
});

/**
 * Generate and store a training set over the first `count` directory
 * facilities that carry a code. Returns a summary including the seeded errors.
 */
/**
 * PURE: build the training records without touching the database.
 * Exported so it can be unit-tested and rendered without Dexie.
 */
export function buildTrainingRecords(facilities, {
  count = 6, months = 6, endMonth = null,
  vocabularies, domainQuestions, domainSheets, provenanceInfo = {},
} = {}) {
  const out = { reports: [], rounds: [], domainResponses: [], workforce: [], medicines: [],
    equipment: [], readiness: [], actions: [], visits: [] };
  PROVENANCE = provenanceInfo;
  const usable = facilities.filter(f => f.sourceFacilityCode).slice(0, count);
  if (!usable.length) throw new Error('No directory facilities available to attach training data to.');
  const end = endMonth || new Date().toISOString().slice(0, 7);
  const monthList = lastMonths(months, end);
  const vocab = vocabularies;


  for (let fi = 0; fi < usable.length; fi++) {
    const f = usable[fi];
    const r = rng(1000 + fi * 97);
    const base = intIn(r, 220, 900);

    // ---- monthly reports -------------------------------------------------
    for (let mi = 0; mi < monthList.length; mi++) {
      const month = monthList[mi];
      const drift = 1 + (r() - 0.5) * 0.25;
      let opd = Math.round(base * drift);
      // SEEDED R09: a volume spike on the newest month of the first facility.
      if (fi === 0 && mi === monthList.length - 1) opd = base * 5;

      const htnSeen = intIn(r, 20, 70);
      const dmSeen = intIn(r, 15, 55);
      const refMade = intIn(r, 6, 26);
      let refDone = Math.round(refMade * (0.5 + r() * 0.45));
      // SEEDED R04: completed exceeds made on the third facility's last month.
      if (fi === 2 && mi === monthList.length - 1) refDone = refMade + 4;

      const complaints = intIn(r, 0, 7);
      const values = {
        Total_Outpatient_Visits: opd,
        New_Outpatient_Visits: Math.round(opd * 0.38),
        Follow_Up_Visits: Math.round(opd * 0.62),
        Children_Under_5_Visits: Math.round(opd * 0.22),
        Emergency_Cases: intIn(r, 2, 24),
        Antenatal_First_Visits: intIn(r, 8, 40),
        Antenatal_Fourth_or_Eighth_Visits: intIn(r, 4, 26),
        Deliveries: intIn(r, 0, 12),
        Postnatal_Visits: intIn(r, 3, 22),
        Family_Planning_Clients: intIn(r, 5, 30),
        Fully_Immunized_Children: intIn(r, 6, 28),
        DPT_or_Penta_Doses: intIn(r, 20, 90),
        Measles_Doses: intIn(r, 10, 45),
        Hypertension_Patients_Seen: htnSeen,
        Hypertension_Patients_Controlled: Math.round(htnSeen * (0.3 + r() * 0.4)),
        Diabetes_Patients_Seen: dmSeen,
        Diabetes_Patients_Controlled: Math.round(dmSeen * (0.25 + r() * 0.4)),
        TB_Suspects_Tested: intIn(r, 0, 9),
        TB_Cases_Identified: intIn(r, 0, 2),
        HIV_Tests: intIn(r, 0, 14),
        Positive_HIV_Tests: 0,
        Referrals_Made: refMade,
        Referrals_Completed: refDone,
        Patient_Complaints: complaints,
        Complaints_Resolved: Math.max(0, complaints - intIn(r, 0, 2)),
        Stockout_Days: intIn(r, 0, 12),
        Staff_Days_Absent: intIn(r, 0, 18),
        Total_Staff_Days_Expected: intIn(r, 200, 460),
        Reports_Submitted_On_Time: 1, Reports_Expected: 1,
        Data_Verified: r() < 0.85 ? 'Verified' : 'Reported only',
      };
      const repVerification = trainingVerification(values.Data_Verified, `${month}-08T00:00:00.000Z`);
      out.reports.push(stamp(f, {
        id: uid('rep'), reportingMonth: month, values, attestation: {},
        status: mi === monthList.length - 1 ? 'submitted' : 'verified',
        submittedDate: `${month}-05`, dataSource: 'training_generator',
        verificationStatus: values.Data_Verified,
        verification: repVerification,
        verifiedBy: repVerification?.by ?? null, verifiedAt: repVerification?.at ?? null,
      }));

      // SEEDED R08: a duplicate active facility-month on the second facility.
      if (fi === 1 && mi === 0) {
        out.reports.push(stamp(f, {
          id: uid('rep'), reportingMonth: month,
          values: { ...values, Total_Outpatient_Visits: opd + 11 },
          attestation: {}, status: 'submitted', submittedDate: `${month}-06`,
          dataSource: 'training_generator', verificationStatus: 'Reported only',
        }));
      }
    }

    // ---- assessment round + domains --------------------------------------
    const roundId = uid('rnd');
    const assessmentDate = `${monthList[monthList.length - 1]}-14`;
    out.rounds.push(stamp(f, {
      id: roundId, roundLabel: `Training round ${end}`, assessmentDate,
      status: 'verified', assessor: 'training', moduleStream: 'monitoring',
      dataSource: 'training_generator', verificationStatus: 'Verified',
      verifiedBy: TRAINING_REVIEWER, verifiedAt: `${assessmentDate}T00:00:00.000Z`,
      verification: trainingVerification('Verified', `${assessmentDate}T00:00:00.000Z`),
    }));

    for (const sheet of domainSheets) {
      const answers = {};
      for (const q of domainQuestions[sheet] || []) answers[q] = YN4(r);
      // Make two facilities fail a gate so CRITICAL is visible in training.
      if (fi === 1 && sheet === 'Infrastructure_Utilities') answers.Improved_Water_On_Premises = 'No';
      if (fi === 3 && sheet === 'Referral_Continuity') answers.Transport_Arrangement_24h = 'No';
      // And leave one gate input unanswered so `unknown` is visible too.
      if (fi === 4 && sheet === 'Health_Information_Systems') delete answers.Registers_Complete;
      out.domainResponses.push(stamp(f, {
        id: uid('dom'), roundId, sheet, assessmentDate, answers,
        comments: null, status: 'verified',
        dataSource: 'training_generator', verificationStatus: 'Verified',
      }));
    }

    // ---- grids -----------------------------------------------------------
    for (const cadre of vocab.cadres) {
      const approved = intIn(r, 1, 8);
      const filled = Math.max(0, approved - intIn(r, 0, 3));
      let present = Math.max(0, filled - intIn(r, 0, 2));
      // SEEDED R12: present exceeds approved for the second facility's nurses.
      if (fi === 1 && cadre === 'Nurse') present = approved + 2;
      out.workforce.push(stamp(f, {
        id: uid('wf'), roundId, cadre, sheet: 'Workforce', status: 'verified',
        dataSource: 'training_generator', verificationStatus: 'Verified',
        values: {
          Cadre: cadre, Approved_Positions: approved, Filled_Positions: filled,
          Present_On_Assessment_Day: present, Trained_Last_12m: YN(r, 0.6),
          Days_Absent_Last_Month: intIn(r, 0, 6), Days_Expected_Last_Month: intIn(r, 18, 24),
          Left_Last_12m: intIn(r, 0, 2), Supervision_Visit_Last_90d: YN(r, 0.5),
          Wellbeing_Concern_Reported: YN(r, 0.2), Available_During_Opening_Hours: YN(r, 0.8),
          Verification_Status: 'Verified',
        },
      }));
    }

    for (const { item, group } of vocab.tracerItems) {
      let avail = YN(r, 0.78);
      let outDays = avail === 'Yes' ? intIn(r, 0, 20) : intIn(r, 10, 70);
      // SEEDED R11: available yet out of stock all 90 days.
      if (fi === 3 && item === 'Insulin') { avail = 'Yes'; outDays = 90; }
      // Keep the emergency tracers available except where a gate is intended.
      if (item === 'Adrenaline' || item === 'Oxytocin') { avail = fi === 5 ? 'No' : 'Yes'; }
      out.medicines.push(stamp(f, {
        id: uid('med'), roundId, tracerItem: item, sheet: 'Medicines_Commodities', status: 'verified',
        dataSource: 'training_generator', verificationStatus: 'Verified',
        values: {
          Tracer_Item: item, Item_Group: group, Available_Today: avail,
          Stockout_Days_Last_90d: outDays, Expired_Stock_On_Shelf: YN(r, 0.1),
          Stock_Card_Accurate: YN(r, 0.7), Storage_Adequate: YN(r, 0.8),
          Verification_Status: 'Verified',
        },
      }));
    }

    for (const item of vocab.equipmentItems) {
      // SEEDED R14: the fifth facility leaves verification blank.
      const verification = fi === 4 ? '' : 'Verified';
      out.equipment.push(stamp(f, {
        id: uid('eq'), roundId, equipmentItem: item, sheet: 'Equipment_Diagnostics', status: 'verified',
        dataSource: 'training_generator', verificationStatus: verification || null,
        values: {
          Equipment_Item: item, Available: YN(r, 0.85), Functional: YN(r, 0.72),
          Calibrated_Or_Checked: YN(r, 0.55), Maintenance_Arrangement: YN(r, 0.5),
          Staff_Competent: YN(r, 0.75), Verification_Status: verification,
        },
      }));
    }

    for (const service of vocab.services) {
      const offered = r() < 0.7 ? 'Yes' : 'No';
      const comp = () => (offered === 'Yes' ? YN4(r) : 'Not applicable');
      out.readiness.push(stamp(f, {
        id: uid('sr'), roundId, service, sheet: 'Service_Readiness', status: 'verified',
        dataSource: 'training_generator', verificationStatus: 'Verified',
        values: {
          Service: service, Service_Offered: offered,
          Trained_Staff: comp(), Guidelines_Available: comp(), Equipment_Ready: comp(),
          Medicines_Ready: comp(), Diagnostics_Ready: comp(),
          Verification_Status: 'Verified',
        },
      }));
    }

    // ---- corrective actions and supervision ------------------------------
    const problems = [
      'Stock-out of essential NCD medicines', 'Referral transport unavailable at night',
      'Cold chain temperature log incomplete', 'Long patient waiting times',
    ];
    const n = intIn(r, 1, 3);
    for (let i = 0; i < n; i++) {
      const overdue = i === 0 && fi % 2 === 0;
      const due = overdue ? `${monthList[1]}-20` : `${end}-28`;
      out.actions.push(stamp(f, {
        id: uid('act'), actionId: `ACT-${String(fi + 1).padStart(2, '0')}${i + 1}`,
        problem: pick(r, problems), indicator: 'Essential medicine availability',
        baseline: `${intIn(r, 40, 70)}%`, target: i === 1 ? '' : '90%',
        rootCause: 'Delayed district resupply', intervention: 'Weekly stock review with the district pharmacist',
        responsiblePerson: i === 1 ? '' : 'Facility manager',
        responsibleLevel: 'Facility', requiredResources: 'Transport for collection',
        budgetConfirmed: i === 2 ? 'No' : 'Yes',
        startDate: `${monthList[0]}-01`, dueDate: due,
        status: overdue ? 'In progress' : pick(r, ['Not started', 'In progress', 'Completed']),
        completionPercentage: String(intIn(r, 0, 90)),
        verificationMethod: 'Stock card review', verificationDate: '',
        supervisorComments: '', evidenceLink: '', escalationRequired: overdue ? 'Yes' : 'No',
        status_: undefined,
      }));
    }

    out.visits.push(stamp(f, {
      id: uid('sup'), visitDate: `${monthList[monthList.length - 2]}-18`,
      supervisorName: 'District supervisor', supervisionLevel: 'District',
      checklistScorePercent: String(intIn(r, 55, 95)),
      keyFindings: 'Registers complete; medicine store needs reorganisation',
      actionsAgreed: 'Reorganise store and update stock cards',
      linkedActionId: `ACT-${String(fi + 1).padStart(2, '0')}1`,
      followUpDue: `${end}-25`, followUpDone: '', comments: '',
      status: 'submitted',
    }));
  }

  const created = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length]));
  return {
    records: out,
    facilities: usable.length, facilityIds: usable.map(f => f.id),
    months: monthList.length, monthList, created,
    seededErrors: SEEDED_ERRORS,
    total: Object.values(created).reduce((a, b) => a + b, 0),
  };
}

