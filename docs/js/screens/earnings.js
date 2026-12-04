import {
  h,
  screenHeader,
  parseAmount,
  todayISO,
  monthKeyFromISO,
  formatDateValue
} from '../ui.js';

export async function earningsScreen(ctx) {
  const today = todayISO();
  let mode = 'replace';
  ctx.warmSync();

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
  // iOS and Android render the native date input in the device locale, so the
  // field itself may say "3 Dec 2026" or "3/12/2026". Show the app's DD/MM/YYYY
  // form underneath so the stored date is never ambiguous.
  const dateHint = h('div', { class: 'field-caption date-preview' }, '');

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
      dateHint,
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
      dateHint.textContent = ctx.t('chooseDate');
      return;
    }
    targetMonth.textContent = monthKeyFromISO(dateInput.value);
    dateHint.textContent =
      ctx.t('selectedDate') + ' ' + formatDateValue(dateInput.value);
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

    // Remember what this date held before the change. The server uses it to
    // recognise a retry that already reached the Sheet.
    let before = 0;
    try {
      const cached = await ctx.db.getMonth(month);
      const existing =
        cached &&
        cached.data &&
        (cached.data.earnings || []).find((row) => row.date === date);
      if (existing) before = Number(existing.amount) || 0;
    } catch (err) {
      before = 0;
    }

    submitBtn.disabled = true;

    let queued = false;
    try {
      await ctx.applyEarning(month, date, amount, mode);
      await ctx.enqueue(
        'upsertEarning',
        {
          month: month,
          opId: opId,
          date: date,
          amount: amount,
          mode: mode,
          before: before
        },
        opId
      );
      queued = true;
    } catch (err) {
      ctx.toast(ctx.errorText(err), 'error');
    } finally {
      submitBtn.disabled = false;
    }
    if (!queued) return;

    // Navigate immediately; the optimistic value is already cached and the
    // network write continues in the background.
    ctx.navigate('home');
    syncInBackground(
      ctx,
      month !== ctx.state.currentMonth
        ? ctx.t('savedTo') + ' ' + month
        : ctx.t('earningSaved')
    );
  });

  amountInput.addEventListener('input', () => amountInput.classList.remove('invalid'));
  setTimeout(() => amountInput.focus(), 120);

  return root;
}

function syncInBackground(ctx, savedText) {
  const offline = !ctx.state.online;
  ctx
    .flushOutbox()
    .then((result) => {
      if (offline || (result && result.reason === 'offline')) {
        ctx.toast(ctx.t('offlineQueued'), 'info');
      } else if (result && result.ok) {
        ctx.toast(savedText, 'ok');
      }
      // Refresh the sync chip now that the queue is empty.
      if (
        window.scrollY < 80 &&
        (ctx.state.route === 'home' || ctx.state.route === 'details')
      ) {
        ctx.render();
      }
    })
    .catch((err) => ctx.toast(ctx.errorText(err), 'error'));
}
