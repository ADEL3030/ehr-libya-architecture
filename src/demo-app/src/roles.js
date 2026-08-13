// PURE role and permission model. No Dexie, no React, no JSON imports.
//
// WHAT THIS IS NOT: a security boundary. sijil is a browser-local demo with
// no server, no authentication and no session — every record lives in the
// user's own IndexedDB, and anyone can change the selected role or edit the
// database directly through devtools. These roles exist to model the real
// approval chain and to stop honest mistakes: they keep an entry clerk from
// verifying their own numbers, and they keep read-only viewers from editing
// by accident. A production deployment must enforce the same matrix on a
// server against an authenticated identity. Nothing here substitutes for it.
export const ROLES_ARE_NOT_SECURITY = {
  en: 'Roles guide the workflow. They are not access control: this demo has no server or login, so anyone can switch roles.',
  ar: 'الأدوار تنظّم سير العمل، وليست تحكماً في الوصول: لا خادم ولا تسجيل دخول في هذا العرض، ويمكن لأي مستخدم تغيير الدور.',
};

export const PERMISSION = {
  PATIENT_READ: 'patient.read',
  PATIENT_WRITE: 'patient.write',
  MONITORING_ENTER: 'monitoring.enter',     // create, edit and submit drafts
  MONITORING_REVIEW: 'monitoring.review',   // verify or return a submitted record
  LOCATION_VERIFY: 'location.verify',       // accept a captured coordinate
  CORRECTION_APPROVE: 'correction.approve', // change a verified value
  CONFIG_APPROVE: 'config.approve',         // activate a governed configuration
  IMPORT_COMMIT: 'import.commit',           // write an imported batch
  TRAINING_MANAGE: 'training.manage',       // load or clear synthetic data
  DATA_EXPORT: 'data.export',
  DASHBOARD_VIEW: 'dashboard.view',
};

const P = PERMISSION;

/**
 * The four governance roles from the monitoring design, plus the clinical
 * roles the demo already used. A clinical role carries no M&E authority: a
 * nurse entering immunisations has no business verifying district returns.
 */
export const ROLES = [
  {
    id: 'clerk', ar: 'موظف تسجيل', en: 'Registration clerk', group: 'clinical',
    ar_desc: 'تسجيل المرضى والبحث.', en_desc: 'Patient registration and search.',
    permissions: [P.PATIENT_READ, P.PATIENT_WRITE, P.DASHBOARD_VIEW],
  },
  {
    id: 'nurse', ar: 'ممرض/ممرضة', en: 'Nurse', group: 'clinical',
    ar_desc: 'الرعاية السريرية والتطعيم.', en_desc: 'Clinical care and immunisation.',
    permissions: [P.PATIENT_READ, P.PATIENT_WRITE, P.DASHBOARD_VIEW],
  },
  {
    id: 'gp', ar: 'طبيب عائلة', en: 'Family physician', group: 'clinical',
    ar_desc: 'الرعاية السريرية والوصف الدوائي.', en_desc: 'Clinical care and prescribing.',
    permissions: [P.PATIENT_READ, P.PATIENT_WRITE, P.DASHBOARD_VIEW],
  },
  {
    id: 'facility_entry', ar: 'إدخال بيانات المرفق', en: 'Facility data entry', group: 'monitoring',
    ar_desc: 'إدخال التقارير والتقييمات وإرسالها للمراجعة. لا يعتمد بياناته بنفسه.',
    en_desc: 'Enters reports and assessments and submits them for review. Cannot verify their own data.',
    permissions: [P.PATIENT_READ, P.MONITORING_ENTER, P.DASHBOARD_VIEW, P.DATA_EXPORT],
  },
  {
    id: 'district_reviewer', ar: 'مراجع المتابعة بالمديرية', en: 'District M&E reviewer', group: 'monitoring',
    ar_desc: 'يعتمد أو يعيد السجلات المرسلة، ويعتمد الإحداثيات والتصحيحات.',
    en_desc: 'Verifies or returns submitted records, and approves coordinates and corrections.',
    permissions: [P.MONITORING_REVIEW, P.LOCATION_VERIFY, P.CORRECTION_APPROVE, P.DASHBOARD_VIEW, P.DATA_EXPORT],
  },
  {
    id: 'regional_readonly', ar: 'اطلاع إقليمي/وطني', en: 'Regional / national read-only', group: 'monitoring',
    ar_desc: 'اطلاع على اللوحات والتصدير فقط. لا يعدّل أي سجل.',
    en_desc: 'Views dashboards and exports. Changes nothing.',
    permissions: [P.DASHBOARD_VIEW, P.DATA_EXPORT],
  },
  {
    id: 'administrator', ar: 'مدير النظام', en: 'Administrator', group: 'monitoring',
    ar_desc: 'اعتماد الإعدادات المحكومة، وتنفيذ الاستيراد، وإدارة بيانات التدريب.',
    en_desc: 'Approves governed configuration, commits imports, and manages training data.',
    permissions: Object.values(PERMISSION),
  },
];

export const ROLE_BY_ID = Object.fromEntries(ROLES.map(r => [r.id, r]));
export const roleLabel = (role, lang) => {
  const r = typeof role === 'string' ? ROLE_BY_ID[role] : role;
  return r ? (lang === 'ar' ? r.ar : r.en) : '';
};

const roleOf = actor => (typeof actor === 'string' ? ROLE_BY_ID[actor] : ROLE_BY_ID[actor?.roleId ?? actor?.id]);

/** Does this actor hold this permission? Unknown role → no. */
export function can(actor, permission) {
  const role = roleOf(actor);
  if (!role) return false;
  return role.permissions.includes(permission);
}

/** Every permission a role holds, for the "what can I do here" panel. */
export const permissionsOf = actor => roleOf(actor)?.permissions ?? [];

const sameParty = (a, b) => {
  const norm = v => String(v ?? '').trim().toLowerCase();
  return Boolean(norm(a)) && norm(a) === norm(b);
};

/**
 * Separation of duties: the person who entered or submitted a record may not
 * be the one who verifies it. This is the whole point of a review step — a
 * second pair of eyes — and it is the one rule that survives the absence of
 * real authentication, because it compares the names actually written on the
 * record rather than trusting who is logged in.
 *
 * Returns { allowed, code } so the UI can explain a refusal instead of just
 * greying a button out.
 */
export function canReviewRecord(actor, record) {
  if (!can(actor, PERMISSION.MONITORING_REVIEW)) return { allowed: false, code: 'not_a_reviewer' };
  const name = actor?.name ?? actor?.displayName ?? null;
  if (!String(name ?? '').trim()) return { allowed: false, code: 'reviewer_unnamed' };
  if (sameParty(name, record?.createdBy) || sameParty(name, record?.submittedBy)) {
    return { allowed: false, code: 'self_review' };
  }
  return { allowed: true, code: null };
}

export const REVIEW_REFUSAL = {
  not_a_reviewer: {
    en: 'Only a district M&E reviewer can verify or return a record.',
    ar: 'لا يعتمد السجلات أو يعيدها إلا مراجع المتابعة بالمديرية.',
  },
  reviewer_unnamed: {
    en: 'A review must be attributable, so the reviewer needs a name.',
    ar: 'المراجعة يجب أن تُنسب إلى شخص، لذا يلزم اسم المراجع.',
  },
  self_review: {
    en: 'You entered this record, so you cannot also verify it. A second person must review it.',
    ar: 'أنت من أدخل هذا السجل، فلا يمكنك اعتماده. يجب أن يراجعه شخص آخر.',
  },
};

/** Throwing form, for store write paths. */
export function requirePermission(actor, permission, what = 'this action') {
  if (can(actor, permission)) return true;
  const role = roleOf(actor);
  throw new Error(role
    ? `The ${role.en} role cannot perform ${what}.`
    : `A signed-in role is required to perform ${what}.`);
}

/** Throwing form of the separation-of-duties rule. */
export function requireReview(actor, record) {
  const verdict = canReviewRecord(actor, record);
  if (verdict.allowed) return true;
  throw new Error(REVIEW_REFUSAL[verdict.code]?.en ?? 'This review is not permitted.');
}
