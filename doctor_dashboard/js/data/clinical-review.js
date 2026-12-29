// Clinical review (GMP): the doctor's review of the patient information GMP depends on, through the EXISTING backend
// endpoints of backend/app/api/v1/patient_info.py (no other API, no database access, no decision made here).
//
//   GET  /patients/{id}/patient-info                                sections, measurements, target sets, gmp_view
//   GET  /patients/{id}/nutrition-targets                           target sets + current_id (the set GMP uses)
//   POST /patients/{id}/patient-info/allergies/review               {supplied_at}  confirm the patient's version
//   POST /patients/{id}/patient-info/dietary-restrictions/review    {supplied_at}  (content unchanged)
//   POST /patients/{id}/nutrition-targets                           NutritionTargetsIn -> draft
//   PUT  /patients/{id}/nutrition-targets/{target_id}               edit the doctor's own draft
//   POST /patients/{id}/nutrition-targets/{target_id}/submit        draft -> pending_approval
//   POST /patients/{id}/nutrition-targets/{target_id}/approve       pending -> approved (configured approver only)
//   POST /patients/{id}/nutrition-targets/{target_id}/reject        pending -> rejected {reason}
//
// The backend authenticates the doctor (Firebase token, js/data/http.js), resolves the patient NUMBER of this doctor
// (another number answers 404) and validates every change. Its answer is the result: nothing here approves, rejects,
// fills in or changes a value, and a failed request is reported as failed (errorKind + the backend's own detail).
// Not supported by the backend (so not offered): rejecting a patient's allergies / restrictions, reading the earlier
// versions of those records, and reading a GMP generation hold (the GMP Backend has no doctor read endpoint).
// Pure helpers below (summarize, reviewHistory, buildTargetBody) are unit-tested without a browser.
import { CONFIG } from '../config.js';
import { http } from './http.js';

const MOCK = CONFIG.dataSource !== 'api';
// Clinical review needs the backend: the demo data has no patient information, and none is made up for it
export const REVIEW_AVAILABLE = !MOCK;

export const SECTIONS = ['allergies', 'dietary_restrictions'];
const SECTION_PATH = { allergies: 'allergies', dietary_restrictions: 'dietary-restrictions' };
// The nutrients, units and slots of the backend schema (backend/app/schemas/patient_info.py): units are fixed, never converted
export const NUTRIENTS = ['energy_kcal', 'carbohydrate_g', 'protein_g', 'fat_g', 'fiber_g'];
export const NUTRIENT_UNITS = { energy_kcal: 'kcal', carbohydrate_g: 'g', protein_g: 'g', fat_g: 'g', fiber_g: 'g' };
export const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack_1', 'snack_2', 'snack_3', 'snack_4'];
export const TARGET_STATUSES = ['draft', 'pending_approval', 'approved', 'rejected', 'superseded'];
const TARGET_ID = /^[A-Za-z0-9]{1,64}$/;
export const REASON_MAX = 500;

// What the GMP Backend would need for the hold review: it has POST /gmp/meal-plans/holds/clear, but no endpoint where
// the doctor can READ a patient's hold (status, reason, glucose episode, history). Clearing a hold the doctor cannot see
// is not offered; this names the missing capability for the page and the report.
export const HOLD_REVIEW = { available: false, missing: 'GET /gmp/clinician/patients/{patient_uid}/hold (GMP Backend)' };

function fail(kind, detail = null) { const e = new Error(kind); e.kind = kind; e.detail = detail; return e; }
function need() { if (MOCK) throw fail('needs_backend'); }
function checkPid(pid) { if (!Number.isInteger(pid) || pid < 1) throw fail('not_found'); return pid; }
function checkTarget(id) { if (!TARGET_ID.test(String(id ?? ''))) throw fail('not_found'); return id; }

// A failed request, in the words the page uses. The backend's detail (e.detail, data/http.js) is shown next to it
export function errorKind(e) {
  if (e?.kind) return e.kind;
  const s = e?.status;
  if (s === 403) return 'forbidden';
  if (s === 404) return 'not_found';
  if (s === 409) return 'conflict';
  if (s === 422 || s === 400) return 'invalid';
  if (s === 503) return 'unavailable';
  if (Number.isInteger(s) && s >= 500) return 'server';
  return 'network';
}

// Backend times are ISO strings (UTC); shown as Unix seconds. A missing or unreadable time stays null (never "now")
export function seconds(v) {
  if (typeof v !== 'string' && !(v instanceof Date)) return null;
  const ms = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

// ===== Reading =====
export function normalizeReview(info, targets) {
  const sets = Array.isArray(targets?.target_sets) ? targets.target_sets : Array.isArray(info?.target_sets) ? info.target_sets : [];
  return {
    uid: typeof info?.patient_uid === 'string' ? info.patient_uid : null,
    sections: { allergies: info?.sections?.allergies ?? null, dietary_restrictions: info?.sections?.dietary_restrictions ?? null,
      sex: info?.sections?.sex ?? null },
    measurements: Array.isArray(info?.measurements) ? info.measurements : [],
    targetSets: [...sets].sort((a, b) => (seconds(b.created_at) ?? 0) - (seconds(a.created_at) ?? 0)),
    currentTargetId: typeof targets?.current_id === 'string' ? targets.current_id : null,
    gmp: info?.gmp_view && typeof info.gmp_view === 'object' ? info.gmp_view : {},
  };
}

export async function getReview(pid) {
  need(); checkPid(pid);
  const [info, targets] = await Promise.all([http.get(`/patients/${pid}/patient-info`), http.get(`/patients/${pid}/nutrition-targets`)]);
  return normalizeReview(info, targets);
}

// Every patient's review, a few at a time; one patient that fails is reported for that patient only
export async function getReviewOverview(pids, { concurrency = 4 } = {}) {
  need();
  const out = {}, queue = [...pids];
  const worker = async () => {
    while (queue.length) {
      const pid = queue.shift();
      try { const review = await getReview(pid); out[pid] = { ok: true, review, summary: summarize(review) }; }
      catch (e) { out[pid] = { ok: false, kind: errorKind(e), status: e?.status ?? null }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, pids.length) }, worker));
  return out;
}

// ===== What needs the doctor's attention (only what the backend's statuses say) =====
// section state: missing (nothing recorded) | awaiting_review (entered by the patient, not reviewed) | unsupported
// (an entry GMP cannot filter: GMP refuses) | reviewed (confirmed by a clinician) | entered (entered by a clinician)
export function sectionState(record, gmpField) {
  if (!record) return 'missing';
  if (String(gmpField?.source ?? '').endsWith('_outside_supported_codes')) return 'unsupported';
  if (record.review_status === 'patient_reported') return 'awaiting_review';
  if (record.review_status === 'clinician_reviewed') return 'reviewed';
  if (record.review_status === 'clinician_entered') return 'entered';
  return 'unknown';
}

export function summarize(review) {
  const sections = Object.fromEntries(SECTIONS.map(s => [s, sectionState(review.sections[s], review.gmp[s])]));
  const count = st => review.targetSets.filter(x => x.status === st).length;
  const pending = count('pending_approval'), drafts = count('draft'), approved = count('approved');
  const attention = [];
  for (const s of SECTIONS) if (sections[s] !== 'reviewed' && sections[s] !== 'entered') attention.push(`${s}.${sections[s]}`);
  if (pending) attention.push('targets.pending');
  else if (drafts) attention.push('targets.draft');
  else if (!approved) attention.push('targets.none_approved');
  if (review.gmp?.diabetes_type?.source === 'conflict_patient_vs_doctor') attention.push('diabetes_type.conflict');
  return { sections, pendingTargets: pending, draftTargets: drafts, approvedTargets: approved, attention };
}

// ===== History: only what the backend recorded (no made-up step or time) =====
// who: 'patient' | 'you' (this signed-in doctor) | 'clinician' (another clinician account) | null (not recorded)
const who = (role, uid, me) => (role === 'patient' ? 'patient' : uid && me && uid === me ? 'you' : uid || role === 'clinician' ? 'clinician' : null);
export function reviewHistory(review, me = null) {
  const ev = [];
  // full precision for the order (steps a few milliseconds apart), seconds for display; same instant: lifecycle order
  const push = (at, e) => { const ms = typeof at === 'string' ? Date.parse(at) : NaN; if (Number.isFinite(ms)) ev.push({ at: Math.floor(ms / 1000), ms, ...e }); };
  for (const name of [...SECTIONS, 'sex']) {
    const r = review.sections[name];
    if (!r) continue;
    push(r.supplied_at, { subject: name, kind: r.supplied_by_role === 'patient' ? 'supplied_patient' : 'supplied_clinician', by: who(r.supplied_by_role, r.supplied_by_uid, me) });
    if (r.review_status === 'clinician_reviewed') push(r.reviewed_at, { subject: name, kind: 'reviewed', by: who('clinician', r.reviewed_by_uid, me) });
  }
  for (const t of review.targetSets) {
    const base = { subject: 'targets', targetId: t.id };
    push(t.created_at, { ...base, kind: 'target_created', by: who('clinician', t.created_by_uid, me) });
    push(t.submitted_at, { ...base, kind: 'target_submitted', by: who('clinician', t.created_by_uid, me) });
    push(t.approved_at, { ...base, kind: 'target_approved', by: who('clinician', t.approved_by_uid, me) });
    push(t.rejected_at, { ...base, kind: 'target_rejected', by: who('clinician', t.rejected_by_uid, me), reason: t.reject_reason ?? null });
    push(t.superseded_at, { ...base, kind: 'target_superseded', by: null, supersededBy: t.superseded_by ?? null });
  }
  return ev.sort((a, b) => (b.ms - a.ms) || ((STEP[b.kind] ?? 0) - (STEP[a.kind] ?? 0)));
}
const STEP = { supplied_patient: 1, supplied_clinician: 1, reviewed: 2, target_created: 1, target_submitted: 2, target_approved: 3, target_rejected: 3, target_superseded: 4 };

// ===== Actions (each returns the backend's answer; nothing is assumed to have worked) =====
export async function confirmSection(pid, section, suppliedAt) {
  need(); checkPid(pid);
  if (!SECTIONS.includes(section)) throw fail('invalid');
  if (typeof suppliedAt !== 'string' || !suppliedAt) throw fail('invalid');
  return http.post(`/patients/${pid}/patient-info/${SECTION_PATH[section]}/review`, { supplied_at: suppliedAt });
}
export async function createTargets(pid, body) { need(); checkPid(pid); return http.post(`/patients/${pid}/nutrition-targets`, body); }
export async function editTargets(pid, id, body) { need(); checkPid(pid); checkTarget(id); return http.put(`/patients/${pid}/nutrition-targets/${id}`, body); }
export async function submitTargets(pid, id) { need(); checkPid(pid); checkTarget(id); return http.post(`/patients/${pid}/nutrition-targets/${id}/submit`); }
export async function approveTargets(pid, id) { need(); checkPid(pid); checkTarget(id); return http.post(`/patients/${pid}/nutrition-targets/${id}/approve`); }
// A rejection always carries the doctor's reason (1-500 characters, as the backend requires)
export async function rejectTargets(pid, id, reason) {
  need(); checkPid(pid); checkTarget(id);
  const r = String(reason ?? '').trim();
  if (!r) throw fail('reason_required');
  if (r.length > REASON_MAX) throw fail('reason_too_long');
  return http.post(`/patients/${pid}/nutrition-targets/${id}/reject`, { reason: r });
}

// ===== The target form: exactly what the doctor typed (empty stays empty; the backend validates the rest) =====
// values: { daily: {nutrient: {min, max}}, per_slot: {slot: {nutrient: {min, max}}}, effective_from, effective_until, notes }
// -> { body, errors: [{ field, code }] }. A row without any number is left out; no number is invented or rounded
export function buildTargetBody(values) {
  const errors = [];
  const num = (raw, field) => {
    const s = String(raw ?? '').trim();
    if (!s) return null;
    const n = Number(s);
    if (!Number.isFinite(n)) { errors.push({ field, code: 'not_a_number' }); return null; }
    return n;
  };
  const row = (cells, where) => {
    const out = {};
    for (const k of NUTRIENTS) {
      const c = cells?.[k] ?? {};
      const min = num(c.min, `${where}.${k}.min`), max = num(c.max, `${where}.${k}.max`);
      if (min !== null || max !== null) out[k] = { minimum: min, maximum: max, unit: NUTRIENT_UNITS[k] };
    }
    return out;
  };
  const per_slot = {};
  for (const s of SLOTS) { const r = row(values?.per_slot?.[s], s); if (Object.keys(r).length) per_slot[s] = r; }
  const from = String(values?.effective_from ?? '').trim(), until = String(values?.effective_until ?? '').trim();
  if (!from) errors.push({ field: 'effective_from', code: 'required' });
  const body = { daily: row(values?.daily, 'daily'), per_slot, effective_from: from || null, effective_until: until || null, notes: String(values?.notes ?? '') };
  return { body, errors };
}
// The form values of a stored draft (for editing it): the stored numbers as they are
export function targetFormValues(set) {
  const cells = ranges => Object.fromEntries(Object.entries(ranges ?? {}).map(([k, r]) => [k, { min: r?.minimum ?? '', max: r?.maximum ?? '' }]));
  return { daily: cells(set?.daily), per_slot: Object.fromEntries(Object.entries(set?.per_slot ?? {}).map(([s, r]) => [s, cells(r)])),
    effective_from: set?.effective_from ?? '', effective_until: set?.effective_until ?? '', notes: set?.notes ?? '' };
}
