// Clinical review (GMP): review.html lists the doctor's patients whose GMP information needs a clinical decision;
// review.html?id=N opens one patient (allergies and dietary restrictions, nutrition targets, GMP hold, history).
// Every action is sent to the backend (js/data/clinical-review.js) after an explicit confirmation; the page then shows
// the backend's answer and reads the patient's information again. A failure is shown as a failure with the backend's
// reason, never as a success. The backend decides who may act (signed-in doctor, linked patient, approver setting).
import { mount, wireTabs } from '../ui/layout.js';
import { t, has } from '../core/i18n.js';
import { $, $$, qint } from '../core/dom.js';
import { getPatients } from '../data/api.js';
import { currentUid } from '../data/auth.js';
import { emptyState } from '../ui/components.js';
import { REVIEW_AVAILABLE, getReview, getReviewOverview, errorKind, confirmSection, createTargets, editTargets, submitTargets,
  approveTargets, rejectTargets, buildTargetBody, targetFormValues } from '../data/clinical-review.js';
import { overviewHtml, patientHtml, resultHtml, errorText, targetFormHtml, readTargetForm } from '../ui/clinical-review-ui.js';

const pid = qint('id');
const me = currentUid();
const heading = t('cr.title');
const loading = `<div class="ld skel-on" role="status" aria-live="polite" aria-busy="true"><div class="ld-bar"></div><span class="ld-t">${t('ui.loading')}</span></div>`;

if (!REVIEW_AVAILABLE) {
  await mount({ page: 'review', title: heading, heading, sub: '' }, emptyState('info', 'cr.needs_backend', 'cr.needs_backend_sub'));
} else if (!pid) {
  await overviewPage();
} else {
  await patientPage();
}

async function overviewPage() {
  await mount({ page: 'review', title: heading, heading, sub: t('cr.sub') }, `<div id="cr-root">${loading}</div>`);
  const draw = async () => {
    $('#cr-root').innerHTML = loading;
    try {
      const patients = await getPatients();
      const results = await getReviewOverview(Object.keys(patients).map(Number));
      $('#cr-root').innerHTML = overviewHtml(patients, results, me);
    } catch (e) {
      $('#cr-root').innerHTML = `${errorText(errorKind(e), e?.detail)}<button type="button" class="btn secondary sm" id="cr-retry">${t('ui.retry')}</button>`;
      $('#cr-retry').onclick = draw;
    }
  };
  await draw();
}

async function patientPage() {
  const patients = await getPatients().catch(() => ({}));
  const name = patients[pid]?.name ?? null;
  await mount({ page: 'review', title: heading, heading, sub: t('cr.sub') }, `<div id="cr-root">${loading}</div>`);
  let review = null, form = null;

  const say = html => { const m = $('#cr-msg'); if (m) { m.innerHTML = html; m.scrollIntoView?.({ block: 'nearest' }); } };
  const failed = e => say(errorText(errorKind(e), e?.detail));

  async function load(msg = '') {
    try { review = await getReview(pid); }
    catch (e) {
      const kind = errorKind(e);
      $('#cr-root').innerHTML = kind === 'not_found'
        ? emptyState('users', 'cr.err.not_found', 'cr.not_linked_sub', `<a class="btn secondary sm" href="review.html">${t('cr.back')}</a>`)
        : `${errorText(kind, e?.detail)}<button type="button" class="btn secondary sm" id="cr-retry">${t('ui.retry')}</button>`;
      $('#cr-retry')?.addEventListener('click', () => load());
      return;
    }
    draw(msg);
  }

  function draw(msg = '') {
    const open = location.hash.slice(1);
    $('#cr-root').innerHTML = patientHtml({ pid, name, review, me, msg, form });
    wireTabs();
    if (open) $$('.tabs button').find(b => b.dataset.tab === open)?.click();
    wire();
  }

  // One action at a time: buttons are disabled while the backend answers; the result (or the failure) is shown after
  async function act(run, okKey, button) {
    $$('#cr-root button').forEach(b => { b.disabled = true; });
    if (button) button.setAttribute('aria-busy', 'true');
    say(resultHtml('ok', 'cr.sending'));
    try {
      const out = await run();
      form = null;
      // What the backend answered: the new status of the target set, or the review status of the record
      const st = out?.status ?? out?.review_status ?? null;
      await load(resultHtml('ok', okKey, st ? t('cr.backend_status', { status: has('cr.ts.' + st) ? t('cr.ts.' + st) : has('cr.rs.' + st) ? t('cr.rs.' + st) : st }) : ''));
    } catch (e) {
      $$('#cr-root button').forEach(b => { b.disabled = false; });
      button?.removeAttribute('aria-busy');
      failed(e);
    }
  }

  function wire() {
    // Allergies / restrictions: confirm the version that is on screen (the backend refuses if it changed meanwhile)
    $$('[data-confirm]').forEach(b => b.onclick = () => {
      if (!confirm(t('cr.confirm_q', { what: t('cr.sec.' + b.dataset.confirm) }))) return;
      act(() => confirmSection(pid, b.dataset.confirm, b.dataset.at), 'cr.ok.confirmed', b);
    });
    // Nutrition targets
    const newBtn = $('#cr-new');
    if (newBtn) newBtn.onclick = () => { form = targetFormHtml({}); draw(); location.hash = 't-tg'; $('#cr-form input')?.focus(); };
    $$('[data-edit]').forEach(b => b.onclick = () => {
      const set = review.targetSets.find(s => s.id === b.dataset.edit);
      form = targetFormHtml(targetFormValues(set), { editing: set.id }); draw(); $('#cr-form input')?.focus();
    });
    const f = $('#cr-form');
    if (f) {
      $('#cr-form-cancel').onclick = () => { form = null; draw(); };
      f.onsubmit = ev => {
        ev.preventDefault();
        const values = readTargetForm(f), { body, errors } = buildTargetBody(values), editing = f.dataset.editing || null;
        if (errors.length) { form = targetFormHtml(values, { editing, errors }); draw(); return; }
        // A refusal (e.g. 422 validation) keeps the form exactly as typed, with the backend's reason above it
        form = targetFormHtml(values, { editing });
        act(() => (editing ? editTargets(pid, editing, body) : createTargets(pid, body)), 'cr.ok.draft_saved', f.querySelector('[type=submit]'));
      };
    }
    $$('[data-submit]').forEach(b => b.onclick = () => {
      if (!confirm(t('cr.submit_q'))) return;
      act(() => submitTargets(pid, b.dataset.submit), 'cr.ok.submitted', b);
    });
    $$('[data-approve]').forEach(b => b.onclick = () => {
      if (!confirm(t('cr.approve_q'))) return;
      act(() => approveTargets(pid, b.dataset.approve), 'cr.ok.approved', b);
    });
    $$('[data-reject-open]').forEach(b => b.onclick = () => {
      const fm = $(`form[data-reject="${b.dataset.rejectOpen}"]`); fm.hidden = false; fm.querySelector('textarea').focus();
    });
    $$('[data-reject-cancel]').forEach(b => b.onclick = () => { $(`form[data-reject="${b.dataset.rejectCancel}"]`).hidden = true; });
    $$('form[data-reject]').forEach(fm => fm.onsubmit = ev => {
      ev.preventDefault();
      const reason = fm.elements.reason.value;
      if (!reason.trim()) { say(errorText('reason_required')); fm.elements.reason.focus(); return; }
      if (!confirm(t('cr.reject_q'))) return;
      act(() => rejectTargets(pid, fm.dataset.reject, reason), 'cr.ok.rejected', fm.querySelector('[type=submit]'));
    });
  }

  await load();
}
