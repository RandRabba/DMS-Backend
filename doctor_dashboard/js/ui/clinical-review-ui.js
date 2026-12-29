// Clinical review (GMP) screens as HTML strings (pure: unit-tested without a browser; js/pages/review.js wires them).
// Everything shown comes from the backend answer (js/data/clinical-review.js). Missing information is shown as missing,
// never as a value; a value is shown with where it came from and its review / approval status.
import { t, tt, tv, ldate, DF, ltr } from '../core/i18n.js';
import { h, ic, url } from '../core/dom.js';
import { emptyState } from './components.js';
import { SECTIONS, NUTRIENTS, NUTRIENT_UNITS, SLOTS, HOLD_REVIEW, REASON_MAX, sectionState, seconds, reviewHistory } from '../data/clinical-review.js';

const when = v => { const s = typeof v === 'number' ? v : seconds(v); return s === null ? tt('cr.not_recorded') : h(ldate(DF.DATE_TIME, s)); };
const day = v => (v ? ltr(v) : tt('cr.not_recorded'));
export const sectionPill = st => `<span class="pill cr-st cr-st-${h(st)}">${tt('cr.sst.' + st)}</span>`;
export const targetPill = st => `<span class="pill cr-st cr-ts-${h(st)}">${h(tv('cr.ts.', st) || st)}</span>`;
const gmpPill = st => `<span class="pill cr-st cr-gs-${h(st)}">${h(tv('cr.gs.', st) || st)}</span>`;
const by = b => (b ? tt('cr.by.' + b) : tt('cr.not_recorded'));

// A message after an action or a failed load: ok = what the backend answered; err = what failed and the backend's reason
export function resultHtml(kind, key, detail = '') {
  const role = kind === 'ok' ? 'status' : 'alert';
  return `<div class="cr-msg cr-${kind}" role="${role}">${ic(kind === 'ok' ? 'check' : 'alert')}<div><b>${tt(key)}</b>${detail ? `<p dir="auto">${h(detail)}</p>` : ''}</div></div>`;
}
export const errorText = (kind, detail) => resultHtml('err', 'cr.err.' + kind, detail ?? '');

// ===== Overview =====
const attnText = a => tt('cr.attn.' + a);
export function overviewHtml(patients, results, me = null) {
  const ids = Object.keys(patients).map(Number).sort((a, b) => String(patients[a]?.name ?? '').localeCompare(String(patients[b]?.name ?? '')));
  if (!ids.length) return emptyState('users', 'cr.no_patients', 'cr.no_patients_sub');
  const ok = ids.filter(i => results[i]?.ok), failed = ids.filter(i => results[i] && !results[i].ok);
  const need = ok.filter(i => results[i].summary.attention.length);
  const pendingT = ok.filter(i => results[i].summary.pendingTargets);
  const pendingS = ok.filter(i => SECTIONS.some(s => results[i].summary.sections[s] === 'awaiting_review'));
  const name = i => `<bdi>${h(patients[i]?.name ?? t('cr.patient_n', { n: i }))}</bdi>`;
  const open = (i, tab = '') => `<a class="btn secondary sm" href="${h(url('review.html', { id: i }, tab))}">${ic('arrowright')}<span>${tt('cr.open')}</span></a>`;
  const stat = (icon, key, n, cls = '') => `<div class="card cr-card ${cls}"><span class="ico">${ic(icon)}</span><div><small>${tt(key)}</small><b>${n}</b></div></div>`;
  // Decisions across patients: approvals, rejections and reviews (newest first)
  const decisions = ok.flatMap(i => reviewHistory(results[i].review, me).filter(e => ['reviewed', 'target_approved', 'target_rejected'].includes(e.kind)).map(e => ({ ...e, pid: i })))
    .sort((a, b) => b.at - a.at).slice(0, 20);
  return `
  <div class="stats four cr-stats">
    ${stat('alert', 'cr.ov.need', need.length, need.length ? 'c-high' : 'c-ok')}
    ${stat('note', 'cr.ov.targets', pendingT.length, pendingT.length ? 'c-ctrl' : 'c-ok')}
    ${stat('shield', 'cr.ov.sections', pendingS.length, pendingS.length ? 'c-ctrl' : 'c-ok')}
    <div class="card cr-card c-info"><span class="ico">${ic('info')}</span><div><small>${tt('cr.ov.holds')}</small><b class="cr-na">${tt('cr.unavailable')}</b></div></div>
  </div>
  ${failed.length ? resultHtml('err', 'cr.ov.some_failed', failed.map(i => `${patients[i]?.name ?? i}: ${t('cr.err.' + results[i].kind)}`).join(' · ')) : ''}

  <section class="panel cr-sec" aria-labelledby="cr-h-need"><h2 id="cr-h-need">${tt('cr.ov.need_h')}</h2>
    ${need.length ? `<div class="ptbl-wrap"><table class="ptbl cr-tbl"><caption class="sr">${tt('cr.ov.need_h')}</caption>
      <thead><tr><th scope="col">${tt('cr.col.patient')}</th><th scope="col">${tt('cr.sec.allergies')}</th><th scope="col">${tt('cr.sec.dietary_restrictions')}</th><th scope="col">${tt('cr.col.targets')}</th><th scope="col">${tt('cr.col.attention')}</th><th scope="col"><span class="sr">${tt('cr.open')}</span></th></tr></thead>
      <tbody>${need.map(i => { const s = results[i].summary; return `<tr data-pid="${i}"><td data-l="${tt('cr.col.patient')}">${name(i)}</td>
        <td data-l="${tt('cr.sec.allergies')}">${sectionPill(s.sections.allergies)}</td><td data-l="${tt('cr.sec.dietary_restrictions')}">${sectionPill(s.sections.dietary_restrictions)}</td>
        <td data-l="${tt('cr.col.targets')}">${s.pendingTargets ? targetPill('pending_approval') : s.approvedTargets ? targetPill('approved') : s.draftTargets ? targetPill('draft') : `<span class="pill cr-st cr-st-missing">${tt('cr.targets_none')}</span>`}</td>
        <td data-l="${tt('cr.col.attention')}"><ul class="cr-attn">${s.attention.map(a => `<li>${attnText(a)}</li>`).join('')}</ul></td><td>${open(i)}</td></tr>`; }).join('')}</tbody></table></div>`
      : `<p class="empty">${tt('cr.ov.need_none')}</p>`}
  </section>

  <div class="dgrid cr-grid">
    <section class="panel cr-sec" aria-labelledby="cr-h-t"><h2 id="cr-h-t">${tt('cr.ov.targets_h')}</h2>
      ${pendingT.length ? `<ul class="cr-list">${pendingT.map(i => `<li><span>${name(i)} · ${t('cr.n_pending', { n: results[i].summary.pendingTargets })}</span>${open(i, 't-tg')}</li>`).join('')}</ul>` : `<p class="empty">${tt('cr.ov.targets_none')}</p>`}
    </section>
    <section class="panel cr-sec" aria-labelledby="cr-h-s"><h2 id="cr-h-s">${tt('cr.ov.sections_h')}</h2>
      ${pendingS.length ? `<ul class="cr-list">${pendingS.map(i => `<li><span>${name(i)} · ${SECTIONS.filter(s => results[i].summary.sections[s] === 'awaiting_review').map(s => tt('cr.sec.' + s)).join(', ')}</span>${open(i, 't-ar')}</li>`).join('')}</ul>` : `<p class="empty">${tt('cr.ov.sections_none')}</p>`}
    </section>
  </div>

  <section class="panel cr-sec" aria-labelledby="cr-h-hold"><h2 id="cr-h-hold">${tt('cr.ov.holds_h')}</h2>${holdNotice()}</section>

  <section class="panel cr-sec" aria-labelledby="cr-h-dec"><h2 id="cr-h-dec">${tt('cr.ov.decisions_h')}</h2>
    ${decisions.length ? `<ul class="cr-hist">${decisions.map(e => `<li>${name(e.pid)} · ${historyLine(e)}</li>`).join('')}</ul>` : `<p class="empty">${tt('cr.ov.decisions_none')}</p>`}
  </section>`;
}

// ===== One patient =====
const TABS = { 't-ar': 'cr.tab.sections', 't-tg': 'cr.tab.targets', 't-hold': 'cr.tab.hold', 't-hist': 'cr.tab.history' };
export function patientHtml({ pid, name, review, me = null, msg = '', form = null }) {
  return `
  <div class="cr-head"><a class="btn-back" href="review.html">${ic('arrowleft')}<span>${tt('cr.back')}</span></a>
    <h2 class="cr-pname"><bdi>${h(name ?? t('cr.patient_n', { n: pid }))}</bdi></h2>
    <a class="btn text sm" href="${h(url('patient.html', { id: pid }))}">${tt('cr.open_file')}</a></div>
  <div id="cr-msg" aria-live="polite">${msg}</div>
  ${gmpViewHtml(review)}
  <div class="tabs" role="tablist">${Object.entries(TABS).map(([k, v], n) => `<button type="button" data-tab="${k}" class="${n ? '' : 'on'}">${tt(v)}</button>`).join('')}</div>
  <section class="tab" id="t-ar">${SECTIONS.map(s => sectionCard(s, review)).join('')}${aboutPatientHtml(review)}</section>
  <section class="tab" id="t-tg" hidden>${targetsHtml(review, me, form)}</section>
  <section class="tab" id="t-hold" hidden><div class="panel cr-sec"><h3>${tt('cr.hold.h')}</h3>${holdNotice()}</div></section>
  <section class="tab" id="t-hist" hidden>${historyHtml(review, me)}</section>`;
}

// What GMP would receive for these fields now (the backend's gmp_view: status and source, nothing else)
const GMP_FIELDS = ['allergies', 'dietary_restrictions', 'nutrition_targets', 'diabetes_type', 'sex', 'height', 'weight'];
export function gmpViewHtml(review) {
  return `<details class="msec adv cr-gmp"><summary><h3>${tt('cr.gmp.h')}</h3></summary>
    <p class="hint">${tt('cr.gmp.sub')}</p>
    <div class="ptbl-wrap"><table class="ptbl cr-tbl"><thead><tr><th scope="col">${tt('cr.col.field')}</th><th scope="col">${tt('cr.col.gmp_status')}</th><th scope="col">${tt('cr.col.source')}</th></tr></thead>
    <tbody>${GMP_FIELDS.map(f => { const g = review.gmp?.[f] ?? {}; return `<tr><td data-l="${tt('cr.col.field')}">${tt('cr.field.' + f)}</td><td data-l="${tt('cr.col.gmp_status')}">${g.status ? gmpPill(g.status) : tt('cr.not_recorded')}</td>
      <td data-l="${tt('cr.col.source')}">${g.source ? h(tv('cr.src.', g.source) || g.source) : '—'}</td></tr>`; }).join('')}</tbody></table></div></details>`;
}

const codeLabel = (kind, code) => h(tv(`cr.${kind}.`, code) || code);
function sectionContent(name, data) {
  if (!data) return '';
  if (data.confirmed_none) return `<p class="cr-none"><b>${tt(name === 'allergies' ? 'cr.none_allergies' : 'cr.none_restrictions')}</b></p>`;
  const items = name === 'allergies' ? data.allergens ?? [] : data.restrictions ?? [];
  const others = name === 'allergies' ? data.other_allergies ?? [] : data.other_restrictions ?? [];
  return `<ul class="cr-items">${items.map(x => `<li><b>${codeLabel(name === 'allergies' ? 'alg' : 'rst', x.code)}</b>${x.kind ? ` · ${tt('cr.kind.' + x.kind)}` : ''}${x.details ? ` · <span dir="auto">${h(x.details)}</span>` : ''}</li>`).join('')}
    ${others.map(o => `<li><b dir="auto">${h(o)}</b> · <span class="cr-warn-t">${tt('cr.other_unsupported')}</span></li>`).join('')}</ul>`;
}
export function sectionCard(name, review) {
  const r = review.sections[name], st = sectionState(r, review.gmp?.[name]);
  const prov = r ? `<dl class="kv sm cr-prov">
      <div><dt>${tt('cr.entered_by')}</dt><dd>${tt(r.supplied_by_role === 'patient' ? 'cr.by.patient' : 'cr.by.clinician')}</dd></div>
      <div><dt>${tt('cr.entered_at')}</dt><dd>${when(r.supplied_at)}</dd></div>
      <div><dt>${tt('cr.review_status')}</dt><dd>${sectionPill(st)}</dd></div>
      ${r.review_status === 'clinician_reviewed' ? `<div><dt>${tt('cr.reviewed_at')}</dt><dd>${when(r.reviewed_at)}</dd></div>` : ''}</dl>` : '';
  const action = st === 'awaiting_review'
    ? `<div class="cr-actions"><button type="button" class="btn sm" data-confirm="${name}" data-at="${h(r.supplied_at)}">${ic('check')}<span>${tt('cr.confirm')}</span></button></div>
       <p class="hint">${tt('cr.confirm_hint')}</p><p class="hint cr-nosupport">${tt('cr.no_reject_sections')}</p>`
    : st === 'unsupported' ? `<p class="hint cr-warn-t">${tt('cr.unsupported_hint')}</p>` : '';
  return `<article class="panel cr-sec" id="cr-${name}"><div class="cr-card-h"><h3>${tt('cr.sec.' + name)}</h3>${sectionPill(st)}</div>
    ${r ? sectionContent(name, r.data) : `<p class="empty">${tt('cr.section_missing')}</p>`}${prov}${action}</article>`;
}

// Sex, height / weight and diabetes type: shown with their source; no approval step exists for them in the backend
export function aboutPatientHtml(review) {
  const latest = kind => review.measurements.filter(m => m.kind === kind).sort((a, b) => String(b.measured_on).localeCompare(String(a.measured_on)) || (seconds(b.recorded_at) ?? 0) - (seconds(a.recorded_at) ?? 0))[0];
  const meas = kind => { const m = latest(kind); return m ? `${ltr(`${m.value} ${m.unit}`)} · ${tt('cr.measured_on')} ${day(m.measured_on)} · ${tt(m.recorded_by_role === 'patient' ? 'cr.by.patient' : 'cr.by.clinician')}` : tt('cr.not_recorded'); };
  const sex = review.sections.sex;
  const dt = review.gmp?.diabetes_type ?? {}, src = dt.sources ?? {};
  return `<article class="panel cr-sec"><h3>${tt('cr.about.h')}</h3>
    <dl class="kv cr-prov">
      <div><dt>${tt('cr.field.sex')}</dt><dd>${sex?.data?.value ? h(tv('cr.sex.', sex.data.value)) + ` · ${tt(sex.supplied_by_role === 'patient' ? 'cr.by.patient' : 'cr.by.clinician')}` : tt('cr.not_recorded')}</dd></div>
      <div><dt>${tt('cr.field.height')}</dt><dd>${meas('height')}</dd></div>
      <div><dt>${tt('cr.field.weight')}</dt><dd>${meas('weight')}</dd></div>
      <div><dt>${tt('cr.field.diabetes_type')}</dt><dd>${dt.status ? gmpPill(dt.status) : ''} ${dt.source === 'conflict_patient_vs_doctor' ? `<span class="cr-warn-t">${tt('cr.dt_conflict')}</span>` : ''}
        <small class="hint">${tt('cr.dt_sources', { patient: src.patient_reported ?? src.patient ?? '—', doctor: src.doctor_confirmed ?? src.doctor ?? '—' })}</small></dd></div>
    </dl><p class="hint">${tt('cr.about.no_approval')}</p></article>`;
}

// ===== Nutrition targets =====
const range = r => (!r ? '—' : ltr(`${r.minimum ?? '…'} – ${r.maximum ?? '…'} ${r.unit ?? ''}`.trim()));
export function rangesTable(set) {
  const rows = [['daily', set.daily], ...SLOTS.filter(s => set.per_slot?.[s]).map(s => [s, set.per_slot[s]])];
  return `<div class="ptbl-wrap"><table class="ptbl cr-tbl cr-ranges"><thead><tr><th scope="col">${tt('cr.col.row')}</th>${NUTRIENTS.map(k => `<th scope="col">${tt('cr.nut.' + k)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(([k, r]) => `<tr><th scope="row">${tt('cr.slot.' + k)}</th>${NUTRIENTS.map(n => `<td data-l="${tt('cr.nut.' + n)}">${range(r?.[n])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
export function targetSetCard(set, { current = false, mine = false } = {}) {
  const st = set.status;
  const actions = st === 'draft' && mine ? `<button type="button" class="btn secondary sm" data-edit="${h(set.id)}">${ic('pencil')}<span>${tt('cr.edit')}</span></button>
        <button type="button" class="btn sm" data-submit="${h(set.id)}">${ic('arrowright')}<span>${tt('cr.submit')}</span></button>`
    : st === 'pending_approval' ? `<button type="button" class="btn sm" data-approve="${h(set.id)}">${ic('check')}<span>${tt('cr.approve')}</span></button>
        <button type="button" class="btn secondary sm" data-reject-open="${h(set.id)}">${ic('xcircle')}<span>${tt('cr.reject')}</span></button>` : '';
  const reject = st === 'pending_approval' ? `<form class="cr-reject" data-reject="${h(set.id)}" hidden>
      <label for="rr-${h(set.id)}">${tt('cr.reject_reason')} <small class="hint">${tt('cr.required')}</small></label>
      <textarea id="rr-${h(set.id)}" name="reason" maxlength="${REASON_MAX}" required rows="3" dir="auto"></textarea>
      <div class="cr-actions"><button type="submit" class="btn sm">${tt('cr.reject_send')}</button><button type="button" class="btn text sm" data-reject-cancel="${h(set.id)}">${tt('cr.cancel')}</button></div></form>` : '';
  return `<article class="panel cr-sec cr-set" data-set="${h(set.id)}"><div class="cr-card-h"><h3>${tt('cr.set_h', { from: set.effective_from ?? '—' })}</h3>${targetPill(st)}${current && st === 'approved' ? `<span class="pill cr-current">${tt('cr.current')}</span>` : ''}</div>
    <dl class="kv sm cr-prov">
      <div><dt>${tt('cr.effective')}</dt><dd>${day(set.effective_from)} – ${set.effective_until ? day(set.effective_until) : tt('cr.open_ended')}</dd></div>
      <div><dt>${tt('cr.created')}</dt><dd>${when(set.created_at)}${mine ? ` · ${tt('cr.by.you')}` : ''}</dd></div>
      ${set.submitted_at ? `<div><dt>${tt('cr.submitted')}</dt><dd>${when(set.submitted_at)}</dd></div>` : ''}
      ${set.approved_at ? `<div><dt>${tt('cr.approved')}</dt><dd>${when(set.approved_at)}</dd></div>` : ''}
      ${set.rejected_at ? `<div><dt>${tt('cr.rejected')}</dt><dd>${when(set.rejected_at)}</dd></div><div><dt>${tt('cr.reject_reason')}</dt><dd dir="auto">${h(set.reject_reason ?? '')}</dd></div>` : ''}
      ${set.superseded_at ? `<div><dt>${tt('cr.superseded')}</dt><dd>${when(set.superseded_at)}</dd></div>` : ''}
    </dl>
    ${rangesTable(set)}
    ${set.notes ? `<p class="cr-notes"><b>${tt('cr.notes')}</b> <span dir="auto">${h(set.notes)}</span></p>` : ''}
    ${actions ? `<div class="cr-actions">${actions}</div>` : ''}${reject}</article>`;
}
export function targetsHtml(review, me = null, form = null) {
  const sets = review.targetSets;
  return `<div class="cr-tg-head"><p class="hint">${tt('cr.targets_intro')}</p>
      ${form ? '' : `<button type="button" class="btn sm" id="cr-new">${ic('note')}<span>${tt('cr.new_set')}</span></button>`}</div>
    ${form ?? ''}
    ${sets.length ? sets.map(s => targetSetCard(s, { current: s.id === review.currentTargetId, mine: !!me && s.created_by_uid === me })).join('')
      : emptyState('note', 'cr.targets_empty', 'cr.targets_empty_sub')}`;
}
// The entry form: every cell starts empty (or with the draft's own numbers); nothing is suggested or pre-filled
export function targetFormHtml(values = {}, { editing = null, errors = [] } = {}) {
  const bad = new Set(errors.map(e => e.field));
  const cell = (row, k, side) => { const f = `${row}.${k}.${side}`, v = (row === 'daily' ? values.daily?.[k] : values.per_slot?.[row]?.[k])?.[side] ?? '';
    return `<input type="text" inputmode="decimal" name="${f}" value="${h(v)}" aria-label="${tt('cr.slot.' + row)} · ${tt('cr.nut.' + k)} · ${tt('cr.' + side)}"${bad.has(f) ? ' aria-invalid="true"' : ''} dir="ltr">`; };
  return `<form class="panel cr-sec cr-form" id="cr-form"${editing ? ` data-editing="${h(editing)}"` : ''} novalidate>
    <h3>${tt(editing ? 'cr.form_edit_h' : 'cr.form_h')}</h3><p class="hint">${tt('cr.form_hint')}</p>
    <div class="cr-scroll"><table class="cr-intbl"><thead><tr><th scope="col">${tt('cr.col.row')}</th>${NUTRIENTS.map(k => `<th scope="col">${tt('cr.nut.' + k)} <small>(${h(NUTRIENT_UNITS[k])})</small><br><small>${tt('cr.min')} / ${tt('cr.max')}</small></th>`).join('')}</tr></thead>
    <tbody>${['daily', ...SLOTS].map(row => `<tr><th scope="row">${tt('cr.slot.' + row)}${['breakfast', 'lunch', 'dinner'].includes(row) ? ` <small class="hint">${tt('cr.required')}</small>` : ''}</th>
      ${NUTRIENTS.map(k => `<td><span class="cr-mm">${cell(row, k, 'min')}${cell(row, k, 'max')}</span></td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="cr-dates"><label>${tt('cr.effective_from')} <small class="hint">${tt('cr.required')}</small><input type="date" name="effective_from" value="${h(values.effective_from ?? '')}"${bad.has('effective_from') ? ' aria-invalid="true"' : ''}></label>
      <label>${tt('cr.effective_until')}<input type="date" name="effective_until" value="${h(values.effective_until ?? '')}"></label></div>
    <label class="cr-notes-in">${tt('cr.notes')}<textarea name="notes" maxlength="1000" rows="2" dir="auto">${h(values.notes ?? '')}</textarea></label>
    ${errors.length ? resultHtml('err', 'cr.form_errors', errors.map(e => `${e.field}: ${t('cr.ferr.' + e.code)}`).join(' · ')) : ''}
    <div class="cr-actions"><button type="submit" class="btn sm">${tt('cr.save_draft')}</button><button type="button" class="btn text sm" id="cr-form-cancel">${tt('cr.cancel')}</button></div></form>`;
}
// The numbers of the form, as typed
export function readTargetForm(form) {
  const v = { daily: {}, per_slot: {}, effective_from: form.elements.effective_from.value, effective_until: form.elements.effective_until.value, notes: form.elements.notes.value };
  for (const el of form.querySelectorAll('input[name*="."]')) {
    const [row, k, side] = el.name.split('.');
    const bucket = row === 'daily' ? v.daily : (v.per_slot[row] ??= {});
    (bucket[k] ??= {})[side] = el.value;
  }
  return v;
}

// ===== GMP generation hold =====
// The GMP Backend has no endpoint where the doctor can read a hold, so nothing is shown as a hold status and nothing
// can be cleared from here (clearing a hold the doctor cannot see would not be safe)
export const holdNotice = () => `<div class="state state-empty cr-hold" role="note">${ic('info')}<div><b>${tt('cr.hold.unavailable')}</b>
  <p>${tt('cr.hold.why')}</p><p class="hint"><code dir="ltr">${h(HOLD_REVIEW.missing)}</code></p><p class="hint">${tt('cr.hold.safety')}</p></div></div>`;

// ===== History =====
export function historyLine(e) {
  const subj = e.subject === 'targets' ? tt('cr.hist.targets') : tt('cr.sec.' + e.subject);
  return `<span class="cr-h-at">${when(e.at)}</span> · ${subj} · <b>${tt('cr.hist.' + e.kind)}</b> · ${by(e.by)}${e.reason ? ` · ${tt('cr.reject_reason')}: <span dir="auto">${h(e.reason)}</span>` : ''}`;
}
export function historyHtml(review, me = null) {
  const ev = reviewHistory(review, me);
  return `<div class="panel cr-sec"><h3>${tt('cr.hist.h')}</h3>
    ${ev.length ? `<ol class="cr-hist">${ev.map(e => `<li data-kind="${h(e.kind)}">${historyLine(e)}</li>`).join('')}</ol>` : `<p class="empty">${tt('cr.hist.none')}</p>`}
    <p class="hint">${tt('cr.hist.limits')}</p></div>`;
}
