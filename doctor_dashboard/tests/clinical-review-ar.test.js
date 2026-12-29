// Clinical review (GMP) in Arabic: right-to-left, every label translated (no raw keys, no English fallback for the
// review strings), user and backend text isolated. SYNTHETIC data only. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map([['dms-lang', 'ar']]);
const store = () => ({ getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k), clear: () => mem.clear() });
globalThis.sessionStorage = store();
globalThis.localStorage = store();
globalThis.location = { pathname: '/doctor_dashboard/review.html', search: '', hash: '', replace() {} };
globalThis.document = globalThis.document ?? { documentElement: {}, cookie: '' };

const { CONFIG } = await import('../js/config.js');
CONFIG.dataSource = 'api';
const { DIR, LANG } = await import('../js/core/i18n.js');
const cr = await import('../js/data/clinical-review.js');
const ui = await import('../js/ui/clinical-review-ui.js');
const en = (await import('../js/i18n/en.js')).default, ar = (await import('../js/i18n/ar.js')).default;

const review = cr.normalizeReview({
  patient_uid: 'p1', measurements: [],
  sections: { allergies: { data: { confirmed_none: false, allergens: [{ code: 'eggs', details: '' }], other_allergies: [] }, supplied_by_role: 'patient', supplied_by_uid: 'p1',
    supplied_at: '2026-12-20T09:00:00Z', review_status: 'patient_reported' }, dietary_restrictions: null, sex: null },
  gmp_view: { allergies: { status: 'unknown', source: 'patient_reported_unreviewed' } } },
{ target_sets: [{ id: 'ts1', status: 'pending_approval', daily: { energy_kcal: { minimum: 1500, maximum: 1800, unit: 'kcal' } }, per_slot: {}, effective_from: '2027-01-01',
  created_by_uid: 'doc1', created_at: '2026-12-21T08:00:00Z', submitted_at: '2026-12-21T08:05:00Z' }], current_id: null });

test('the page is right-to-left in Arabic', () => {
  assert.equal(LANG, 'ar');
  assert.equal(DIR, 'rtl');
});

test('every clinical review string has an Arabic translation', () => {
  const missing = Object.keys(en).filter(k => (k.startsWith('cr.') || k === 'nav.review') && !(k in ar));
  assert.deepEqual(missing, []);
});

test('the patient review renders in Arabic with no raw key and keeps numbers left-to-right', () => {
  const html = ui.patientHtml({ pid: 1, name: 'مريض تجريبي', review, me: 'doc1' });
  assert.match(html, /الحساسية الغذائية/);
  assert.match(html, /الأهداف الغذائية/);
  assert.match(html, /تأكيد المراجعة/);
  assert.match(html, /اعتماد/);
  assert.match(html, /لا يمكن عرض حالة الإيقاف/);
  assert.doesNotMatch(html, /cr\.[a-z_]+\.[a-z_]/);
  assert.match(html, /<bdi dir="ltr">1500 – 1800 kcal<\/bdi>/, 'a range reads in the right order inside Arabic text');
});

test('the overview renders in Arabic', () => {
  const res = { 1: { ok: true, review, summary: cr.summarize(review) } };
  const html = ui.overviewHtml({ 1: { id: 1, name: 'مريض تجريبي' } }, res, 'doc1');
  assert.match(html, /مرضى يحتاجون إلى مراجعة سريرية/);
  assert.match(html, /الحساسية بانتظار المراجعة/);
});
