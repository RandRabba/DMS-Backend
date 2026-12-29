// Clinical review (GMP) with the demo data: not available, and nothing is made up or sent. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
const store = () => ({ getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k), clear: () => mem.clear() });
globalThis.sessionStorage = store();
globalThis.localStorage = store();
globalThis.location = { pathname: '/doctor_dashboard/review.html', search: '?data=mock', hash: '', replace() {} };
globalThis.document = globalThis.document ?? { documentElement: {}, cookie: '' };
let sent = 0;
globalThis.fetch = async () => { sent++; throw new Error('no request expected'); };

const { CONFIG } = await import('../js/config.js');
CONFIG.dataSource = 'mock';
const cr = await import('../js/data/clinical-review.js');

test('demo data: clinical review is not available and sends nothing', async () => {
  assert.equal(cr.REVIEW_AVAILABLE, false);
  await assert.rejects(cr.getReview(1), e => cr.errorKind(e) === 'needs_backend');
  await assert.rejects(cr.getReviewOverview([1]), e => cr.errorKind(e) === 'needs_backend');
  await assert.rejects(cr.approveTargets(1, 'ts1'), e => cr.errorKind(e) === 'needs_backend');
  await assert.rejects(cr.confirmSection(1, 'allergies', '2026-12-20T09:00:00Z'), e => cr.errorKind(e) === 'needs_backend');
  assert.equal(sent, 0);
});
