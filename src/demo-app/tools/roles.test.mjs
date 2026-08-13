// Tests for the role and permission model, and above all for separation of
// duties — the one control that still means something without a server.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROLES, ROLE_BY_ID, PERMISSION, can, canReviewRecord, permissionsOf,
  requirePermission, requireReview, roleLabel, REVIEW_REFUSAL, ROLES_ARE_NOT_SECURITY,
} from '../src/roles.js';

const actor = (roleId, name) => ({ roleId, name });

test('every role is bilingual, described, and holds at least one permission', () => {
  for (const r of ROLES) {
    assert.ok(r.ar && r.en, `${r.id} needs both labels`);
    assert.ok(r.ar_desc && r.en_desc, `${r.id} needs both descriptions`);
    assert.ok(r.permissions.length > 0, `${r.id} holds nothing`);
    assert.ok(['clinical', 'monitoring'].includes(r.group));
    for (const p of r.permissions) {
      assert.ok(Object.values(PERMISSION).includes(p), `${r.id} holds unknown permission ${p}`);
    }
  }
  assert.equal(ROLES.length, new Set(ROLES.map(r => r.id)).size, 'role ids must be unique');
  assert.ok(ROLES_ARE_NOT_SECURITY.en && ROLES_ARE_NOT_SECURITY.ar);
  assert.equal(roleLabel('district_reviewer', 'ar'), 'مراجع المتابعة بالمديرية');
  assert.equal(roleLabel('district_reviewer', 'en'), 'District M&E reviewer');
  assert.equal(roleLabel('no_such_role', 'en'), '');
});

test('entry and review are separate authorities', () => {
  const entry = actor('facility_entry', 'Fatima');
  const reviewer = actor('district_reviewer', 'Omar');

  assert.equal(can(entry, PERMISSION.MONITORING_ENTER), true);
  assert.equal(can(entry, PERMISSION.MONITORING_REVIEW), false, 'an entry clerk must not verify');
  assert.equal(can(reviewer, PERMISSION.MONITORING_REVIEW), true);
  assert.equal(can(reviewer, PERMISSION.MONITORING_ENTER), false, 'a reviewer does not enter the data they check');
});

test('a clinical role carries no monitoring authority', () => {
  for (const id of ['clerk', 'nurse', 'gp']) {
    const a = actor(id, 'Someone');
    assert.equal(can(a, PERMISSION.PATIENT_WRITE), true, `${id} should still do clinical work`);
    assert.equal(can(a, PERMISSION.MONITORING_REVIEW), false, `${id} must not verify M&E records`);
    assert.equal(can(a, PERMISSION.CONFIG_APPROVE), false);
    assert.equal(can(a, PERMISSION.IMPORT_COMMIT), false);
  }
});

test('read-only means read-only, and admin means everything', () => {
  const ro = actor('regional_readonly', 'Regional office');
  assert.deepEqual(permissionsOf(ro).sort(), [PERMISSION.DASHBOARD_VIEW, PERMISSION.DATA_EXPORT].sort());
  for (const p of [PERMISSION.MONITORING_ENTER, PERMISSION.MONITORING_REVIEW,
    PERMISSION.PATIENT_WRITE, PERMISSION.CONFIG_APPROVE, PERMISSION.CORRECTION_APPROVE]) {
    assert.equal(can(ro, p), false, `read-only must not hold ${p}`);
  }
  const admin = actor('administrator', 'Admin');
  for (const p of Object.values(PERMISSION)) assert.equal(can(admin, p), true, `admin should hold ${p}`);
});

test('an unknown or missing role holds nothing', () => {
  assert.equal(can(null, PERMISSION.DASHBOARD_VIEW), false);
  assert.equal(can(actor('ghost', 'X'), PERMISSION.DASHBOARD_VIEW), false);
  assert.equal(can(undefined, PERMISSION.PATIENT_READ), false);
  assert.deepEqual(permissionsOf(null), []);
});

test('nobody verifies a record they entered', () => {
  const record = { createdBy: 'Fatima', submittedBy: 'Fatima' };

  const self = canReviewRecord(actor('district_reviewer', 'Fatima'), record);
  assert.equal(self.allowed, false);
  assert.equal(self.code, 'self_review');
  assert.ok(REVIEW_REFUSAL.self_review.ar, 'the refusal is explained in both languages');

  const other = canReviewRecord(actor('district_reviewer', 'Omar'), record);
  assert.equal(other.allowed, true);

  // Case and stray whitespace must not defeat the rule.
  assert.equal(canReviewRecord(actor('district_reviewer', '  fatima '), record).code, 'self_review');
  // Nor may submitting under a different name than you entered under.
  assert.equal(canReviewRecord(actor('district_reviewer', 'Ali'), { createdBy: 'Ali', submittedBy: 'Fatima' }).code, 'self_review');
});

test('a review is refused when it could not be attributed', () => {
  assert.equal(canReviewRecord(actor('district_reviewer', ''), { createdBy: 'Fatima' }).code, 'reviewer_unnamed');
  assert.equal(canReviewRecord(actor('district_reviewer', '   '), {}).code, 'reviewer_unnamed');
  assert.equal(canReviewRecord(actor('facility_entry', 'Fatima'), { createdBy: 'Omar' }).code, 'not_a_reviewer');

  // An unattributed record is reviewable — the rule protects against
  // self-review, and cannot infer a conflict that was never recorded.
  assert.equal(canReviewRecord(actor('district_reviewer', 'Omar'), { createdBy: null }).allowed, true);
  assert.equal(canReviewRecord(actor('district_reviewer', 'Omar'), {}).allowed, true);
});

test('the throwing forms name the role and the refused action', () => {
  assert.equal(requirePermission(actor('administrator', 'A'), PERMISSION.CONFIG_APPROVE), true);
  assert.throws(() => requirePermission(actor('regional_readonly', 'R'), PERMISSION.MONITORING_ENTER, 'data entry'),
    /Regional \/ national read-only role cannot perform data entry/);
  assert.throws(() => requirePermission(null, PERMISSION.PATIENT_WRITE), /signed-in role is required/);

  assert.equal(requireReview(actor('district_reviewer', 'Omar'), { createdBy: 'Fatima' }), true);
  assert.throws(() => requireReview(actor('district_reviewer', 'Fatima'), { createdBy: 'Fatima' }),
    /cannot also verify it/);
});
