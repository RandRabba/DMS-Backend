// Clinical review (GMP) in API mode: js/data/clinical-review.js against a fake backend (fetch replaced), and the
// screens of js/ui/clinical-review-ui.js. SYNTHETIC data only. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
const store = () => ({ getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k), clear: () => mem.clear() });
globalThis.sessionStorage = store();
globalThis.localStorage = store();
globalThis.location = { pathname: '/doctor_dashboard/review.html', search: '', hash: '', replace() {} };
globalThis.document = globalThis.document ?? { documentElement: {}, cookie: '' };

const { CONFIG } = await import('../js/config.js');
CONFIG.dataSource = 'api';
const cr = await import('../js/data/clinical-review.js');
const ui = await import('../js/ui/clinical-review-ui.js');
mem.set('dms-auth', JSON.stringify({ idToken: 'id-1', refreshToken: 'r-1', exp: Date.now() + 3600e3 }));   // signed in

// ----- a SYNTHETIC patient as GET /patients/1/patient-info answers it -----
const T = '2026-12-20T09:00:00.123456Z';
const allergiesRec = (over = {}) => ({ data: { confirmed_none: false, allergens: [{ code: 'milk', details: 'rash' }], other_allergies: [] },
  supplied_by_uid: 'p1', supplied_by_role: 'patient', supplied_at: T, review_status: 'patient_reported', reviewed_by_uid: null, reviewed_at: null, ...over });
const range = (min, max, unit) => ({ minimum: min, maximum: max, unit });
const targetSet = (over = {}) => ({ id: 'ts1', status: 'pending_approval', daily: { energy_kcal: range(1500, 1800, 'kcal') },
  per_slot: { breakfast: { energy_kcal: range(300, 450, 'kcal') }, lunch: { energy_kcal: range(400, 600, 'kcal') }, dinner: { energy_kcal: range(400, 600, 'kcal') } },
  effective_from: '2027-01-01', effective_until: null, notes: '', created_by_uid: 'doc1', created_at: '2026-12-21T08:00:00Z', updated_at: '2026-12-21T08:00:00Z',
  submitted_at: '2026-12-21T08:05:00Z', approved_by_uid: null, approved_at: null, rejected_by_uid: null, rejected_at: null, reject_reason: null,
  superseded_at: null, superseded_by: null, ...over });
let info, targets, calls, answer;
const reset = () => {
  calls = []; answer = {};
  info = { patient_uid: 'p1', sections: { allergies: allergiesRec(), dietary_restrictions: null, sex: null }, measurements: [], target_sets: [targetSet()],
    gmp_view: { allergies: { status: 'unknown', source: 'patient_reported_unreviewed' }, dietary_restrictions: { status: 'not_collected', source: null },
      nutrition_targets: { status: 'provided', source: 'clinician_entered' }, diabetes_type: { status: 'unknown', source: 'conflict_patient_vs_doctor', sources: { patient_reported: 'Type 1', doctor_confirmed: 'Type 2' } },
      sex: { status: 'not_collected', source: null }, height: { status: 'not_collected', source: null }, weight: { status: 'not_collected', source: null } } };
  targets = { target_sets: [targetSet()], current_id: 'ts1' };
};
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
globalThis.fetch = async (url, init = {}) => {
  const path = String(url).replace(CONFIG.apiBaseUrl, ''), method = init.method ?? 'GET';
  calls.push({ path, method, body: init.body ? JSON.parse(init.body) : undefined, auth: init.headers?.Authorization });
  if (answer[path]) return answer[path]();
  if (path === '/patients/1/patient-info') return json(200, info);
  if (path === '/patients/1/nutrition-targets' && method === 'GET') return json(200, targets);
  if (path === '/patients/1/patient-info/allergies/review') return json(200, { ...info.sections.allergies, review_status: 'clinician_reviewed', reviewed_by_uid: 'doc1', reviewed_at: '2026-12-22T10:00:00Z' });
  if (path === '/patients/1/nutrition-targets/ts1/approve') return json(200, targetSet({ status: 'approved', approved_by_uid: 'doc1', approved_at: '2026-12-22T11:00:00Z' }));
  if (path === '/patients/1/nutrition-targets/ts1/reject') return json(200, targetSet({ status: 'rejected', rejected_at: '2026-12-22T11:00:00Z', reject_reason: JSON.parse(init.body).reason }));
  if (path === '/patients/1/nutrition-targets' && method === 'POST') return json(201, { id: 'ts9', status: 'draft', ...JSON.parse(init.body) });
  return json(404, { detail: 'Patient not found' });
};

test('the review of one patient reads the two existing endpoints, with the patient number and the doctor token', async () => {
  reset();
  const r = await cr.getReview(1);
  assert.deepEqual(calls.map(c => [c.method, c.path]).sort(), [['GET', '/patients/1/nutrition-targets'], ['GET', '/patients/1/patient-info']]);
  assert.ok(calls.every(c => c.auth === 'Bearer id-1'));
  assert.equal(r.uid, 'p1');
  assert.equal(r.currentTargetId, 'ts1');
  assert.equal(r.sections.allergies.supplied_at, T, 'the exact version string is kept for the review');
});

test('what needs attention comes only from the backend statuses', async () => {
  reset();
  const s = cr.summarize(await cr.getReview(1));
  assert.equal(s.sections.allergies, 'awaiting_review');
  assert.equal(s.sections.dietary_restrictions, 'missing');
  assert.equal(s.pendingTargets, 1);
  assert.deepEqual(s.attention, ['allergies.awaiting_review', 'dietary_restrictions.missing', 'targets.pending', 'diabetes_type.conflict']);
});

test('an allergy outside the supported groups is flagged, a clinician-reviewed one is not', () => {
  assert.equal(cr.sectionState(allergiesRec(), { source: 'allergy_outside_supported_codes' }), 'unsupported');
  assert.equal(cr.sectionState(allergiesRec({ review_status: 'clinician_reviewed' }), { source: 'clinician_reviewed' }), 'reviewed');
  assert.equal(cr.sectionState(null, {}), 'missing');
});

test('confirming an allergy record sends exactly the version on screen and returns the backend answer', async () => {
  reset();
  const out = await cr.confirmSection(1, 'allergies', T);
  const post = calls.find(c => c.method === 'POST');
  assert.equal(post.path, '/patients/1/patient-info/allergies/review');
  assert.deepEqual(post.body, { supplied_at: T });
  assert.equal(out.review_status, 'clinician_reviewed');
  assert.deepEqual(out.data, info.sections.allergies.data, 'the content is unchanged');
});

test('nothing is sent for an unknown section, a missing version, or a patient number that is not valid', async () => {
  reset();
  await assert.rejects(cr.confirmSection(1, 'medications', T), e => cr.errorKind(e) === 'invalid');
  await assert.rejects(cr.confirmSection(1, 'allergies', ''), e => cr.errorKind(e) === 'invalid');
  await assert.rejects(cr.getReview(0), e => cr.errorKind(e) === 'not_found');
  await assert.rejects(cr.approveTargets(1, '../x'), e => cr.errorKind(e) === 'not_found');
  assert.equal(calls.length, 0);
});

test('approving and rejecting go to the existing transitions; a rejection needs a reason', async () => {
  reset();
  const a = await cr.approveTargets(1, 'ts1');
  assert.equal(a.status, 'approved');
  assert.deepEqual(calls.map(c => [c.method, c.path]), [['POST', '/patients/1/nutrition-targets/ts1/approve']]);
  calls = [];
  await assert.rejects(cr.rejectTargets(1, 'ts1', '   '), e => cr.errorKind(e) === 'reason_required');
  await assert.rejects(cr.rejectTargets(1, 'ts1', 'x'.repeat(501)), e => cr.errorKind(e) === 'reason_too_long');
  assert.equal(calls.length, 0, 'nothing sent without a valid reason');
  const r = await cr.rejectTargets(1, 'ts1', '  carbohydrate range too wide  ');
  assert.deepEqual(calls[0].body, { reason: 'carbohydrate range too wide' });
  assert.equal(r.status, 'rejected');
});

test('a refusal carries the backend\'s own reason and is never reported as success', async () => {
  reset();
  answer['/patients/1/nutrition-targets/ts1/approve'] = () => json(403, { detail: 'not an approver of nutrition targets (no approver is configured unless GMP_NUTRITION_TARGET_APPROVER_UIDS lists this doctor)' });
  await assert.rejects(cr.approveTargets(1, 'ts1'), e => cr.errorKind(e) === 'forbidden' && /GMP_NUTRITION_TARGET_APPROVER_UIDS/.test(e.detail));
  answer['/patients/1/nutrition-targets'] = () => json(422, { detail: [{ msg: 'Value error, per_slot needs breakfast (breakfast, lunch and dinner are always planned)' }] });
  await assert.rejects(cr.createTargets(1, {}), e => cr.errorKind(e) === 'invalid' && e.detail === 'per_slot needs breakfast (breakfast, lunch and dinner are always planned)');
  answer['/patients/1/patient-info/allergies/review'] = () => json(409, { detail: 'the information changed since it was opened; review the current version' });
  await assert.rejects(cr.confirmSection(1, 'allergies', T), e => cr.errorKind(e) === 'conflict');
  const html = ui.errorText('forbidden', 'not an approver');
  assert.match(html, /role="alert"/);
  assert.match(html, /Not allowed by the backend/);
  assert.match(html, /not an approver/);
});

test('another doctor\'s patient number answers 404 and is shown as not found; a network failure is a network error', async () => {
  reset();
  await assert.rejects(cr.getReview(2), e => cr.errorKind(e) === 'not_found');
  const saved = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  try { await assert.rejects(cr.getReview(1), e => cr.errorKind(e) === 'network'); }
  finally { globalThis.fetch = saved; }
});

test('the overview reports a patient that fails on its own and still shows the others', async () => {
  reset();
  answer['/patients/3/patient-info'] = () => json(503, { detail: 'down' });
  const res = await cr.getReviewOverview([1, 3]);
  assert.equal(res[1].ok, true);
  assert.deepEqual([res[3].ok, res[3].kind], [false, 'unavailable']);
  const html = ui.overviewHtml({ 1: { id: 1, name: 'SYNTHETIC One' }, 3: { id: 3, name: 'SYNTHETIC Three' } }, res, 'doc1');
  assert.match(html, /Some patients could not be loaded/);
  assert.match(html, /SYNTHETIC One/);
  assert.match(html, /Allergies awaiting review/);
  assert.match(html, /Pending nutrition target approvals/);
});

test('no linked patients: an empty state, not an error', () => {
  const html = ui.overviewHtml({}, {});
  assert.match(html, /state-empty/);
  assert.match(html, /No linked patients/);
});

test('the target form sends exactly what was typed: no defaults, empty cells left out, numbers checked', () => {
  const { body, errors } = cr.buildTargetBody({ daily: { energy_kcal: { min: '1500', max: '' }, protein_g: { min: '', max: '' } },
    per_slot: { breakfast: { carbohydrate_g: { min: '30', max: '45' } }, snack_1: { fat_g: { min: '', max: '' } } }, effective_from: '2027-01-01', effective_until: '', notes: 'n' });
  assert.deepEqual(errors, []);
  assert.deepEqual(body.daily, { energy_kcal: { minimum: 1500, maximum: null, unit: 'kcal' } });
  assert.deepEqual(body.per_slot, { breakfast: { carbohydrate_g: { minimum: 30, maximum: 45, unit: 'g' } } });
  assert.equal(body.effective_until, null);
  const bad = cr.buildTargetBody({ daily: { energy_kcal: { min: 'abc' } }, effective_from: '' });
  assert.deepEqual(bad.errors.map(e => e.code).sort(), ['not_a_number', 'required']);
  assert.equal(bad.body.effective_from, null, 'no date is made up');
});

test('history shows only the steps the backend recorded, with the rejection reason', () => {
  const review = cr.normalizeReview({ sections: { allergies: allergiesRec({ review_status: 'clinician_reviewed', reviewed_by_uid: 'doc1', reviewed_at: '2026-12-22T10:00:00Z' }) } },
    { target_sets: [targetSet({ status: 'rejected', rejected_by_uid: 'doc1', rejected_at: '2026-12-22T11:00:00Z', reject_reason: 'too wide' })] });
  const ev = cr.reviewHistory(review, 'doc1');
  assert.deepEqual(ev.map(e => e.kind), ['target_rejected', 'reviewed', 'target_submitted', 'target_created', 'supplied_patient']);
  assert.equal(ev[0].reason, 'too wide');
  assert.equal(ev[0].by, 'you');
  assert.equal(ev.find(e => e.kind === 'supplied_patient').by, 'patient');
  assert.deepEqual(cr.reviewHistory(cr.normalizeReview({}, {})), [], 'nothing recorded: no history is invented');
  const html = ui.historyHtml(review, 'doc1');
  assert.match(html, /too wide/);
  assert.match(html, /cannot be read through its API yet/);
});

test('allergy screen: confirm only for unreviewed patient information, never a rejection button', async () => {
  reset();
  const r = await cr.getReview(1);
  const card = ui.sectionCard('allergies', r);
  assert.match(card, /data-confirm="allergies"/);
  assert.match(card, new RegExp(`data-at="${T.replace(/\./g, '\\.')}"`));
  assert.doesNotMatch(card, /data-reject/);
  assert.match(card, /never treated as &quot;no allergy&quot;|never treated as "no allergy"/);
  const reviewed = ui.sectionCard('allergies', { ...r, sections: { ...r.sections, allergies: allergiesRec({ review_status: 'clinician_reviewed', reviewed_at: '2026-12-22T10:00:00Z' }) }, gmp: {} });
  assert.doesNotMatch(reviewed, /data-confirm/);
  assert.match(ui.sectionCard('dietary_restrictions', r), /Nothing recorded/);
});

test('target screen: approve and reject (with a required reason) only for a submitted set; a draft only for its author', () => {
  const pending = ui.targetSetCard(targetSet());
  assert.match(pending, /data-approve="ts1"/);
  assert.match(pending, /data-reject-open="ts1"/);
  assert.match(pending, /<textarea[^>]*required/);
  const approved = ui.targetSetCard(targetSet({ status: 'approved', approved_at: '2026-12-22T11:00:00Z' }), { current: true });
  assert.doesNotMatch(approved, /data-approve|data-reject|data-submit|data-edit/);
  assert.match(approved, /Used by GMP/);
  assert.doesNotMatch(ui.targetSetCard(targetSet(), { current: true }), /Used by GMP/, 'GMP refuses a pending set: never labelled as used');
  assert.match(pending, /<form class="cr-reject" data-reject="ts1" hidden>/, 'the rejection form opens only on request');
  assert.match(ui.targetSetCard(targetSet({ status: 'draft', submitted_at: null }), { mine: true }), /data-submit="ts1"/);
  assert.doesNotMatch(ui.targetSetCard(targetSet({ status: 'draft', submitted_at: null }), { mine: false }), /data-submit|data-edit/);
  const form = ui.targetFormHtml({});
  assert.doesNotMatch(form, /value="[^"]+"/, 'every cell starts empty');
});

test('GMP hold: shown as unavailable with the missing endpoint, and nothing can be cleared', async () => {
  reset();
  const html = ui.patientHtml({ pid: 1, name: 'SYNTHETIC One', review: await cr.getReview(1), me: 'doc1' });
  assert.match(html, /Hold status cannot be shown/);
  assert.match(html, /GET \/gmp\/clinician\/patients\/\{patient_uid\}\/hold/);
  assert.doesNotMatch(html, /holds\/clear|data-clear/);
  assert.deepEqual([...html.matchAll(/data-tab="([^"]+)"/g)].map(m => m[1]), ['t-ar', 't-tg', 't-hold', 't-hist']);
  assert.doesNotMatch(html, /cr\.[a-z_]+\.[a-z_]/, 'no untranslated key');
});

test('the loading, success and failure messages say what really happened', () => {
  assert.match(ui.resultHtml('ok', 'cr.ok.approved', 'Backend status: Approved'), /role="status"[\s\S]*Approved by the backend[\s\S]*Backend status: Approved/);
  assert.match(ui.resultHtml('err', 'cr.err.network'), /role="alert"[\s\S]*Could not reach the backend/);
});
