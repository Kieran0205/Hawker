import {
  h,
  icon,
  screenHeader,
  dialog,
  emptyState,
  formatMoney,
  parseAmount
} from '../ui.js';

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

export async function categoryScreen(ctx) {
  const month = ctx.state.categoryMonth;
  const category = ctx.state.categoryName;

  if (!month || !category) {
    ctx.navigate('details');
    return h('div', { class: 'screen category' });
  }

  const data = await ctx.loadCategory(month, category);
  const pending = await ctx.pendingCategoryItems(month, category);
  const items = (data.items || []).concat(pending);
  const total = round2(items.reduce((sum, item) => sum + Number(item.amount || 0), 0));
  const unit = ctx.lang === 'zh' ? '笔' : 'entries';

  const root = h('div', { class: 'screen category' });
  root.appendChild(
    screenHeader(ctx, ctx.cat(category), {
      subtitle: month + ' · ' + items.length + ' ' + unit,
      onBack: () => {
        ctx.state.detailsMonth = month;
        ctx.navigate('details');
      }
    })
  );

  root.appendChild(
    h(
      'section',
      { class: 'category-total' },
      h('span', { class: 'category-total-label' }, ctx.t('spendTotal')),
      h('span', { class: 'category-total-value' }, formatMoney(total))
    )
  );

  root.appendChild(
    h(
      'p',
      { class: 'screen-note' },
      data.incomplete ? ctx.t('categoryOfflineHint') : ctx.t('categoryEditHint')
    )
  );

  if (!items.length) {
    root.appendChild(h('section', { class: 'panel' }, emptyState(ctx.t('noCategoryEntries'))));
    return root;
  }

  const list = h('section', { class: 'panel category-list' });
  items.forEach((item, index) => {
    const deleteBtn = h(
      'button',
      {
        class: 'entry-delete',
        type: 'button',
        'aria-label': ctx.t('deleteEntry'),
        title: ctx.t('deleteEntry'),
        onclick: (event) => {
          event.stopPropagation();
          deleteEntry(ctx, month, category, item, index);
        }
      },
      icon('trash')
    );

    const main = h(
      'button',
      {
        class: 'entry-main',
        type: 'button',
        onclick: () => editEntry(ctx, month, category, item, index)
      },
      h('span', { class: 'entry-index' }, String(index + 1)),
      h('span', { class: 'entry-amount' }, formatMoney(item.amount)),
      item.pending
        ? h('span', { class: 'entry-pending' }, ctx.t('pendingSync'))
        : null,
      icon('edit', 'entry-edit')
    );

    const row = h(
      'div',
      { class: 'category-entry' },
      main,
      deleteBtn
    );

    list.appendChild(row);
  });

  root.appendChild(list);
  return root;
}

async function editEntry(ctx, month, category, item, index) {
  const result = await dialog({
    title: ctx.t('editEntry') + ' · ' + ctx.cat(category) + ' #' + (index + 1),
    input: {
      value: Number(item.amount).toFixed(2),
      inputmode: 'decimal',
      placeholder: ctx.t('amountPlaceholder')
    },
    options: [
      { label: ctx.t('save'), value: 'save', primary: true },
      { label: ctx.t('delete'), value: 'delete' }
    ],
    cancelLabel: ctx.t('cancel')
  });
  if (!result) return;

  if (result.option === 'delete') {
    await deleteEntry(ctx, month, category, item, index);
    return;
  }

  const amount = parseAmount(result.value);
  if (!isFinite(amount) || amount <= 0) {
    ctx.toast(ctx.t('invalidAmount'), 'error');
    return;
  }
  if (round2(amount) === round2(item.amount)) return;

  try {
    if (item.pending) {
      await ctx.updatePendingCategoryItem(item.opId, month, category, amount);
    } else {
      const opId = ctx.api.newOpId();
      await ctx.applyCategoryItemEdit(month, category, item.row, item.amount, amount);
      await ctx.enqueue(
        'updateSpending',
        {
          month: month,
          category: category,
          row: item.row,
          amount: amount,
          expected: item.amount,
          opId: opId
        },
        opId
      );
    }
    ctx.render();
    if (!item.pending) syncCategory(ctx, month);
  } catch (err) {
    ctx.toast(ctx.errorText(err), 'error');
  }
}

async function deleteEntry(ctx, month, category, item, index) {
  const confirmed = await dialog({
    title: ctx.t('deleteEntry'),
    message: ctx.t('deleteEntryConfirm') + ' ' + formatMoney(item.amount) + '?',
    danger: true,
    confirmLabel: ctx.t('delete'),
    cancelLabel: ctx.t('cancel')
  });
  if (!confirmed) return;

  try {
    if (item.pending) {
      await ctx.deletePendingCategoryItem(item.opId, month, category);
    } else {
      const opId = ctx.api.newOpId();
      await ctx.applyCategoryItemDelete(month, category, item.row, item.amount);
      await ctx.enqueue(
        'deleteSpending',
        {
          month: month,
          category: category,
          row: item.row,
          expected: item.amount,
          opId: opId
        },
        opId
      );
    }
    ctx.render();
    if (!item.pending) syncCategory(ctx, month);
  } catch (err) {
    ctx.toast(ctx.errorText(err), 'error');
  }
}

function syncCategory(ctx, month) {
  const offline = !ctx.state.online;
  ctx
    .flushOutbox()
    .then((result) => {
      if (offline || (result && result.reason === 'offline')) {
        ctx.toast(ctx.t('offlineQueued'), 'info');
      }
    })
    .catch((err) => ctx.toast(ctx.errorText(err), 'error'));
}
