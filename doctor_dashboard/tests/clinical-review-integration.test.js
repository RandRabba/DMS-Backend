// OPT-IN integration test: the dashboard's clinical review module (js/data/clinical-review.js, real js/data/http.js)
// against the REAL System Backend app (tests/support/review_test_server.py: backend code + its own in-memory test
// doubles, test tokens, no Firebase). SYNTHETIC data only. Not part of `npm test` (it needs the backend's Python):
//
//   REVIEW_E2E_PYTHON=<backend/.venv python> REVIEW_E2E_BACKEND=<backend dir> node --test tests/clinical-review-integration.test.js
//
// Two backend processes: one with the backend's safe defaults (nobody may approve nutrition targets) and one
// configured for the single doctor (GMP_NUTRITION_TARGET_APPROVER_UIDS=["doc1"], ALLOW_SELF_APPROVAL=true).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const PY = process.env.REVIEW_E2E_PYTHON, BACKEND = process.env.REVIEW_E2E_BACKEND;
const skip = !PY || !BACKEND ? 'set REVIEW_E2E_PYTHON and REVIEW_E2E_BACKEND to run' : false;

const mem = new Map();
const store = () => ({ getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k), clear: () => mem.clear() });
globalThis.sessionStorage = store();
globalThis.localStorage = store();
globalThis.location = { pathname: '/doctor_dashboard/review.html', search: '', hash: '', replace() {} };
globalThis.document = globalThis.document ?? { documentElement: {}, cookie: '' };
const { CONFIG } = await import('../js/config.js');
CONFIG.dataSource = 'api';
const cr = await import('../js/data/clinical-review.js');
const signIn = token => mem.set('dms-auth', JSON.stringify({ idToken: token, refreshToken: 'r', exp: Date.now() + 3600e3 }));

const freePort = () => new Promise(res => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function start(env = {}) {
  const port = await freePort();
  const script = fileURLToPath(new URL('./support/review_test_server.py', import.meta.url));
  const proc = spawn(PY, ['-B', script, BACKEND, String(port)], { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = ''; proc.stderr.on('data', d => { err += d; });
  const base = `http://127.0.0.1:${port}/api/v1`;
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`${base}/patients/1/patient-info`); if (r.status) return { proc, base }; } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 200));
  }
  proc.kill(); throw new Error('test server did not start: ' + err.slice(-500));
}
// The patient enters information with their own token through the real patient endpoints
async function patientPut(base, path, body, token = 'patient-token') {
  const r = await fetch(base + path, { method: path.endsWith('measurements') ? 'POST' : 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.ok(r.ok, `${path}: ${r.status}`);
  return r.json();
}
const TARGETS = { daily: { energy_kcal: { minimum: 1500, maximum: 1900, unit: 'kcal' } },
  per_slot: { breakfast: { energy_kcal: { minimum: 300, maximum: 500, unit: 'kcal' } }, lunch: { energy_kcal: { minimum: 400, maximum: 650, unit: 'kcal' } },
    dinner: { energy_kcal: { minimum: 400, maximum: 650, unit: 'kcal' } } }, effective_from: '2027-01-01', effective_until: null, notes: 'SYNTHETIC test targets' };

test('with the backend\'s safe defaults', { skip }, async t => {
  const { proc, base } = await start();
  CONFIG.apiBaseUrl = base; signIn('doctor-token');
  try {
    await t.test('the doctor reads the patient\'s information; unreviewed allergies are not "approved"', async () => {
      await patientPut(base, '/me/patient-info/allergies', { confirmed_none: false, allergens: [{ code: 'milk', details: 'SYNTHETIC' }], other_allergies: [] });
      const r = await cr.getReview(1);
      assert.equal(r.uid, 'p1');
      assert.equal(r.sections.allergies.review_status, 'patient_reported');
      assert.equal(r.gmp.allergies.status, 'unknown', 'GMP receives unknown until a clinician confirms');
      assert.deepEqual(cr.summarize(r).attention.slice(0, 2), ['allergies.awaiting_review', 'dietary_restrictions.missing']);
    });
    await t.test('confirming the allergies: the backend marks them reviewed, content unchanged, and GMP now receives them', async () => {
      const before = await cr.getReview(1);
      const out = await cr.confirmSection(1, 'allergies', before.sections.allergies.supplied_at);
      assert.equal(out.review_status, 'clinician_reviewed');
      assert.deepEqual(out.data, before.sections.allergies.data);
      const after = await cr.getReview(1);
      assert.equal(after.gmp.allergies.status, 'provided');
      assert.equal(after.gmp.allergies.source, 'clinician_reviewed');
      assert.equal(cr.reviewHistory(after, 'doc1').find(e => e.kind === 'reviewed').by, 'you');
    });
    await t.test('a version the patient changed meanwhile is refused (409), never confirmed unseen', async () => {
      const seen = await cr.getReview(1);
      await new Promise(r => setTimeout(r, 20));
      await patientPut(base, '/me/patient-info/allergies', { confirmed_none: false, allergens: [{ code: 'eggs', details: '' }], other_allergies: [] });
      await assert.rejects(cr.confirmSection(1, 'allergies', seen.sections.allergies.supplied_at), e => cr.errorKind(e) === 'conflict' || cr.errorKind(e) === 'invalid');
      assert.equal((await cr.getReview(1)).sections.allergies.review_status, 'patient_reported');
    });
    await t.test('targets: draft, invalid values refused with the backend\'s reason, submit', async () => {
      await assert.rejects(cr.createTargets(1, { ...TARGETS, per_slot: { lunch: TARGETS.per_slot.lunch } }), e => cr.errorKind(e) === 'invalid' && /breakfast/.test(e.detail));
      const draft = await cr.createTargets(1, TARGETS);
      assert.equal(draft.status, 'draft');
      const sub = await cr.submitTargets(1, draft.id);
      assert.equal(sub.status, 'pending_approval');
      const r = await cr.getReview(1);
      assert.equal(r.gmp.nutrition_targets.status, 'provided');
      assert.equal(cr.summarize(r).pendingTargets, 1);
    });
    await t.test('approval without a configured approver is refused (403) with the backend\'s reason; nothing changes', async () => {
      const id = (await cr.getReview(1)).targetSets.find(s => s.status === 'pending_approval').id;
      await assert.rejects(cr.approveTargets(1, id), e => cr.errorKind(e) === 'forbidden' && /GMP_NUTRITION_TARGET_APPROVER_UIDS/.test(e.detail));
      await assert.rejects(cr.rejectTargets(1, id, 'SYNTHETIC reason'), e => cr.errorKind(e) === 'forbidden');
      assert.equal((await cr.getReview(1)).targetSets.find(s => s.id === id).status, 'pending_approval');
    });
    await t.test('patient isolation: a number that is not this doctor\'s patient answers 404; a patient token is refused', async () => {
      await assert.rejects(cr.getReview(2), e => cr.errorKind(e) === 'not_found');
      await assert.rejects(cr.createTargets(2, TARGETS), e => cr.errorKind(e) === 'not_found');
      signIn('patient-token');
      await assert.rejects(cr.getReview(1), e => e.status === 403 || e.status === 401 || cr.errorKind(e) === 'forbidden');
      signIn('doctor-token');
    });
  } finally { proc.kill(); }
});

test('configured for the single doctor (approver, self-approval allowed)', { skip }, async t => {
  const { proc, base } = await start({ GMP_NUTRITION_TARGET_APPROVER_UIDS: '["doc1"]', GMP_NUTRITION_TARGET_ALLOW_SELF_APPROVAL: 'true' });
  CONFIG.apiBaseUrl = base; signIn('doctor-token');
  try {
    await t.test('approve: the backend approves, GMP receives approved targets, history shows each recorded step', async () => {
      const d = await cr.createTargets(1, TARGETS);
      await cr.submitTargets(1, d.id);
      const a = await cr.approveTargets(1, d.id);
      assert.equal(a.status, 'approved');
      assert.equal(a.approved_by_uid, 'doc1');
      const r = await cr.getReview(1);
      assert.equal(r.currentTargetId, d.id);
      assert.deepEqual(cr.reviewHistory(r, 'doc1').filter(e => e.targetId === d.id).map(e => e.kind), ['target_approved', 'target_submitted', 'target_created']);
    });
    await t.test('reject with a reason: recorded with the reason; the approved set stays the one GMP uses', async () => {
      const first = (await cr.getReview(1)).currentTargetId;
      const d = await cr.createTargets(1, { ...TARGETS, notes: 'SYNTHETIC second set' });
      await cr.submitTargets(1, d.id);
      await assert.rejects(cr.rejectTargets(1, d.id, ''), e => cr.errorKind(e) === 'reason_required');
      const rj = await cr.rejectTargets(1, d.id, 'SYNTHETIC: lunch range too wide');
      assert.equal(rj.status, 'rejected');
      assert.equal(rj.reject_reason, 'SYNTHETIC: lunch range too wide');
      const r = await cr.getReview(1);
      assert.equal(r.currentTargetId, first);
      assert.equal(cr.reviewHistory(r, 'doc1').find(e => e.kind === 'target_rejected').reason, 'SYNTHETIC: lunch range too wide');
    });
    await t.test('an approved or rejected set cannot be approved again (409)', async () => {
      const id = (await cr.getReview(1)).currentTargetId;
      await assert.rejects(cr.approveTargets(1, id), e => cr.errorKind(e) === 'conflict');
    });
  } finally { proc.kill(); }
});
