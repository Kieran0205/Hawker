import {
  h,
  screenHeader,
  parseAmount,
  todayISO,
  monthKeyFromISO
} from '../ui.js';

export async function earningsScreen(ctx) {
  const today = todayISO();
  let mode = 'replace';

  const root = h('div', { class: 'screen earnings' });
  root.appendChild(screenHeader(ctx, ctx.t('earnings')));

  root.appendChild(
    h(
      'section',
      { class: 'info-banner' },
      h('div', { class: 'info-strong' }, ctx.t('earningsHint')),
      h('p', null, ctx.t('targetMonth') + '：', h('span', { class: 'target-month' }, ctx.state.currentMonth))
    )
  );

  const dateInput = h('input', {
    class: 'text-input date-input',
    type: 'date',
    value: today,
    max: today,
    'aria-label': ctx.t('chooseDate')
  });

  const targetMonth = root.querySelector('.target-month');

  const amountInput = h('input', {
    class: 'text-input amount-input-hero',
    type: 'text',
    inputmode: 'decimal',
    enterkeyhint: 'done',
    autocomplete: 'off',
    placeholder: ctx.t('amountPlaceholder'),
    'aria-label': ctx.t('amount')
  });

  const amountWrap = h(
    'div',
    { class: 'hero-amount' },
    h('span', { class: 'hero-currency' }, 'S$'),
    amountInput
  );

  const replaceBtn = h('button', { class: 'segment', type: 'button' }, ctx.t('replace'));
  const sumBtn = h('button', { class: 'segment', type: 'button' }, ctx.t('sum'));

  const modeHint = h('p', { class: 'mode-hint' }, '');

  const setMode = (next) => {
    mode = next;
    replaceBtn.classList.toggle('active', mode === 'replace');
    sumBtn.classList.toggle('active', mode === 'sum');
    replaceBtn.setAttribute('aria-pressed', mode === 'replace' ? 'true' : 'false');
    sumBtn.setAttribute('aria-pressed', mode === 'sum' ? 'true' : 'false');
    modeHint.textContent =
      mode === 'replace'
        ? ctx.lang === 'zh'
          ? '同一天已有收入时，替换成这个金额。'
          : 'Replace the existing amount for that date.'
        : ctx.lang === 'zh'
          ? '同一天已有收入时，加在这个金额上。'
          : 'Add this amount to the existing amount for that date.';
  };
  replaceBtn.addEventListener('click', () => setMode('replace'));
  sumBtn.addEventListener('click', () => setMode('sum'));
  setMode('replace');

  const submitBtn = h(
    'button',
    { class: 'btn primary wide submit-btn', type: 'button' },
    ctx.t('submit')
  );

  root.appendChild(
    h(
      'section',
      { class: 'form-card' },
      h('label', { class: 'field-label' }, ctx.t('date')),
      dateInput,
      h('div', { class: 'field-caption' }, ctx.t('chooseDate')),
      h('label', { class: 'field-label spaced' }, ctx.t('amount')),
      amountWrap,
      h(
        'div',
        { class: 'mode-block' },
        h('div', { class: 'field-label' }, ctx.t('earnMode')),
        h('div', { class: 'segmented' }, replaceBtn, sumBtn),
        modeHint
      ),
      submitBtn
    )
  );

  const updateTarget = () => {
    if (!dateInput.value) {
      targetMonth.textContent = '—';
      return;
    }
    targetMonth.textContent = monthKeyFromISO(dateInput.value);
  };

  dateInput.addEventListener('change', updateTarget);
  dateInput.addEventListener('input', updateTarget);
  updateTarget();

  submitBtn.addEventListener('click', async () => {
    if (!ctx.configured()) {
      ctx.toast(ctx.t('syncNotConfigured'), 'info');
      ctx.navigate('setup');
      return;
    }

    const date = dateInput.value;
    if (!date) {
      ctx.toast(ctx.t('invalidDate'), 'error');
      return;
    }
    if (date > today) {
      ctx.toast(ctx.t('futureDate'), 'error');
      return;
    }
    const amount = parseAmount(amountInput.value);
    if (!isFinite(amount) || amount <= 0) {
      amountInput.classList.add('invalid');
      ctx.toast(ctx.t('invalidAmount'), 'error');
      return;
    }
    amountInput.classList.remove('invalid');

    const month = monthKeyFromISO(date);
    const opId = ctx.api.newOpId();

    submitBtn.disabled = true;
    const original = submitBtn.textContent;
    submitBtn.textContent = ctx.t('syncing');

    let queued = false;
    try {
      await ctx.applyEarning(month, date, amount, mode);
      await ctx.enqueue(
        'upsertEarning',
        { month: month, opId: opId, date: date, amount: amount, mode: mode },
        opId
      );
      queued = true;
    } catch (err) {
      ctx.toast(ctx.errorText(err), 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = original;
    }
    if (!queued) return;

    let result = null;
    try {
      result = await ctx.flushOutbox();
    } catch (err) {
      ctx.toast(ctx.errorText(err), 'error');
    }

    if (result && result.ok) {
      if (month !== ctx.state.currentMonth) {
        ctx.toast(ctx.t('savedTo') + ' ' + month, 'ok');
      } else {
        ctx.toast(ctx.t('earningSaved'), 'ok');
      }
    } else if (!ctx.state.online || (result && result.reason === 'offline')) {
      ctx.toast(ctx.t('offlineQueued'), 'info');
    }

    ctx.navigate('home');
  });

  amountInput.addEventListener('input', () => amountInput.classList.remove('invalid'));
  setTimeout(() => amountInput.focus(), 120);

  return root;
}
