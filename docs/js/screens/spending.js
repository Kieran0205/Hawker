import {
  h,
  icon,
  screenHeader,
  emptyState,
  formatMoney,
  monthSelect,
  parseAmount
} from '../ui.js';

export async function spendingScreen(ctx) {
  const months = await ctx.loadMonths();
  let month = ctx.state.spendMonth;
  if (!month || months.indexOf(month) < 0) {
    month = months.indexOf(ctx.state.currentMonth) >= 0
      ? ctx.state.currentMonth
      : months[0] || ctx.state.currentMonth;
  }
  ctx.state.spendMonth = month;

  ctx.warmSync();
  const data = await ctx.loadMonth(month);
  const categories = data.categories || [];

  const root = h('div', { class: 'screen spending' });
  root.appendChild(screenHeader(ctx, ctx.t('spending')));

  root.appendChild(
    h(
      'section',
      { class: 'month-bar' },
      h('span', { class: 'month-bar-label' }, ctx.t('month')),
      monthSelect(months, month, (value) => {
        ctx.state.spendMonth = value;
        ctx.render();
      }, ctx.t.bind(ctx)),
      month === ctx.state.currentMonth
        ? h('span', { class: 'month-current-chip' }, ctx.t('currentMonth'))
        : null
    )
  );

  root.appendChild(
    h('p', { class: 'screen-note' }, ctx.t('spendingHint'))
  );

  if (!ctx.configured()) {
    root.appendChild(setupHint(ctx));
  }

  if (!categories.length) {
    root.appendChild(
      h(
        'section',
        { class: 'panel' },
        emptyState(ctx.t('noCategories')),
        h(
          'div',
          { class: 'panel-actions' },
          h(
            'button',
            { class: 'btn primary', type: 'button', onclick: () => ctx.navigate('setup') },
            ctx.t('openSettings')
          )
        )
      )
    );
    return root;
  }

  const list = h('section', { class: 'spend-list' });

  for (const category of categories) {
    const label = ctx.cat(category);
    const lines = h('div', { class: 'spend-lines' });
    const row = h(
      'div',
      { class: 'spend-row' },
      h(
        'div',
        { class: 'spend-name' },
        h('span', { class: 'spend-name-main' }, label),
        label !== category ? h('span', { class: 'spend-name-sub' }, category) : null
      ),
      lines
    );

    addAmountLine(lines, category, false);
    list.appendChild(row);
  }

  root.appendChild(list);

  const totalLabel = h('span', { class: 'submit-total' }, formatMoney(0));
  const submitBtn = h(
    'button',
    { class: 'btn primary wide submit-btn', type: 'button' },
    ctx.t('submit')
  );
  const countLabel = h('span', { class: 'submit-count' }, '');

  const bar = h(
    'div',
    { class: 'submit-bar' },
    h('div', { class: 'submit-summary' },
      h('span', { class: 'submit-label' }, ctx.t('spendTotal')),
      totalLabel,
      countLabel
    ),
    submitBtn
  );
  root.appendChild(bar);

  const updateTotal = () => {
    let total = 0;
    let count = 0;
    for (const input of root.querySelectorAll('input.amount-input')) {
      if (!input.value.trim()) continue;
      const amount = parseAmount(input.value);
      if (isFinite(amount) && amount > 0) {
        total += amount;
        count++;
      }
    }
    totalLabel.textContent = formatMoney(total);
    countLabel.textContent = count
      ? count + ' ' + (ctx.lang === 'zh' ? '笔' : 'entries')
      : '';
  };

  root.addEventListener('input', (event) => {
    if (event.target.classList && event.target.classList.contains('amount-input')) {
      event.target.classList.remove('invalid');
      updateTotal();
    }
  });

  // Keep the row being edited above the sticky submit bar when the iOS
  // keyboard opens. The short delay lets the keyboard finish resizing.
  root.addEventListener('focusin', (event) => {
    const input = event.target;
    if (!input.classList || !input.classList.contains('amount-input')) return;
    setTimeout(() => {
      if (document.activeElement === input) {
        input.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }, 320);
  });

  function addAmountLine(container, category, focus, afterLine) {
    const isFirst = container.childElementCount === 0;
    const input = h('input', {
      class: 'amount-input',
      type: 'text',
      inputmode: 'decimal',
      enterkeyhint: 'done',
      autocomplete: 'off',
      placeholder: ctx.t('amountPlaceholder'),
      'aria-label': ctx.cat(category) + ' ' + ctx.t('amount')
    });
    input.dataset.category = category;

    const addBtn = h(
      'button',
      {
        class: 'mini-btn',
        type: 'button',
        'aria-label': ctx.t('addRow'),
        title: ctx.t('addRow')
      },
      icon('plus')
    );

    const removeBtn = h(
      'button',
      {
        class: 'mini-btn subtle',
        type: 'button',
        'aria-label': ctx.t('remove'),
        title: ctx.t('remove')
      },
      icon('close')
    );

    const line = h(
      'div',
      { class: 'amount-line' },
      h('span', { class: 'currency' }, 'S$'),
      input,
      addBtn,
      isFirst ? null : removeBtn
    );

    addBtn.addEventListener('click', () => {
      const newLine = addAmountLine(container, category, true, line);
      updateTotal();
      newLine.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });

    if (!isFirst) {
      removeBtn.addEventListener('click', () => {
        line.remove();
        updateTotal();
      });
    }

    if (afterLine && afterLine.parentNode === container) {
      container.insertBefore(line, afterLine.nextSibling);
    } else {
      container.appendChild(line);
    }

    if (focus) setTimeout(() => input.focus(), 40);
    return line;
  }

  submitBtn.addEventListener('click', async () => {
    if (!ctx.configured()) {
      ctx.toast(ctx.t('syncNotConfigured'), 'info');
      ctx.navigate('setup');
      return;
    }

    const entries = [];
    let invalid = false;
    for (const input of root.querySelectorAll('input.amount-input')) {
      const raw = input.value.trim();
      if (!raw) continue;
      const amount = parseAmount(raw);
      if (!isFinite(amount) || amount <= 0) {
        input.classList.add('invalid');
        invalid = true;
        continue;
      }
      entries.push({ category: input.dataset.category, amount: amount });
    }

    if (invalid) {
      ctx.toast(ctx.t('invalidAmount'), 'error');
      return;
    }
    if (!entries.length) {
      ctx.toast(ctx.t('nothingToSubmit'), 'info');
      return;
    }

    submitBtn.disabled = true;

    let queued = false;
    try {
      await ctx.applySpending(month, entries);
      const items = entries.map((entry) => ({
        opId: ctx.api.newOpId(),
        category: entry.category,
        amount: entry.amount
      }));
      // Keep each JSONP URL comfortably short; a very long receipt list is
      // split into several idempotent queue entries.
      const chunkSize = 15;
      for (let i = 0; i < items.length; i += chunkSize) {
        await ctx.enqueue(
          'appendSpending',
          { month: month, items: items.slice(i, i + chunkSize) },
          ctx.api.newOpId()
        );
      }
      queued = true;
    } catch (err) {
      ctx.toast(ctx.errorText(err), 'error');
    } finally {
      submitBtn.disabled = false;
    }
    if (!queued) return;

    // The entry is already in the local cache and the outbox, so leave the
    // form immediately and let the network flush finish in the background.
    ctx.state.detailsMonth = month;
    ctx.navigate('details');
    syncInBackground(ctx, ctx.t('spendSaved'));
  });

  updateTotal();
  return root;
}

function setupHint(ctx) {
  return h(
    'section',
    { class: 'setup-banner compact' },
    h('div', { class: 'setup-banner-icon' }, icon('alert')),
    h('div', { class: 'setup-banner-body' }, h('p', null, ctx.t('setupBanner'))),
    h(
      'button',
      { class: 'btn primary small', type: 'button', onclick: () => ctx.navigate('setup') },
      ctx.t('openSettings')
    )
  );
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
