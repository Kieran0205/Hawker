import { h, icon, formatMoney, formatDate } from '../ui.js';
import { APP_VERSION, BUILD_DATE } from '../version.js';

const ACTIONS = [
  { route: 'earn', icon: 'earn', key: 'earnings' },
  { route: 'spend', icon: 'spend', key: 'spending' },
  { route: 'details', icon: 'details', key: 'details' },
  { route: 'setup', icon: 'setup', key: 'setup' },
  { route: 'graph', icon: 'graph', key: 'graph' }
];

export async function homeScreen(ctx) {
  const month = ctx.state.currentMonth;
  ctx.warmSync();
  const data = await ctx.loadMonth(month);
  const totals = data.totals || { earn: 0, spend: 0, profit: 0 };
  const earnings = (data.earnings || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1));

  const root = h('div', { class: 'screen home' });

  root.appendChild(
    h(
      'header',
      { class: 'home-header' },
      h(
        'div',
        { class: 'home-brand' },
        h('div', { class: 'brand-mark' }, h('span', null, '账')),
        h(
          'div',
          null,
          h('h1', { class: 'brand-name' }, ctx.t('appName')),
          h('div', { class: 'month-caption' }, ctx.t('currentMonth') + '：' + month)
        )
      ),
      syncChip(ctx)
    )
  );

  if (!ctx.configured()) {
    root.appendChild(
      h(
        'section',
        { class: 'setup-banner' },
        h('div', { class: 'setup-banner-icon' }, icon('alert')),
        h(
          'div',
          { class: 'setup-banner-body' },
          h('strong', null, ctx.t('setupFirst')),
          h('p', null, ctx.t('setupBanner'))
        ),
        h(
          'button',
          { class: 'btn primary small', type: 'button', onclick: () => ctx.navigate('setup') },
          ctx.t('openSettings')
        )
      )
    );
  }

  root.appendChild(
    h(
      'section',
      { class: 'summary-cards', 'aria-label': ctx.t('dailyEarnings') },
      summaryCard(ctx, 'earn', ctx.t('earnShort'), ctx.t('earnedThisMonth'), totals.earn),
      summaryCard(ctx, 'spend', ctx.t('spendShort'), ctx.t('spentThisMonth'), totals.spend),
      summaryCard(ctx, 'profit', ctx.t('profitShort'), ctx.t('profitThisMonth'), totals.profit)
    )
  );

  root.appendChild(
    h(
      'nav',
      { class: 'action-grid', 'aria-label': ctx.t('home') },
      ACTIONS.map((action) =>
        h(
          'button',
          {
            class: 'action-button action-' + action.route,
            type: 'button',
            onclick: () => ctx.navigate(action.route)
          },
          h('span', { class: 'action-icon' }, icon(action.icon)),
          h('span', { class: 'action-label' }, ctx.t(action.key))
        )
      )
    )
  );

  const table = h(
    'table',
    { class: 'data-table earnings-table' },
    h('thead', null,
      h('tr', null,
        h('th', { class: 'col-date' }, ctx.t('date')),
        h('th', { class: 'col-amount' }, ctx.t('amount'))
      )
    ),
    h(
      'tbody',
      null,
      earnings.length
        ? earnings.map((row) =>
            h('tr', null,
              h('td', { class: 'col-date' }, formatDate(row.date)),
              h('td', { class: 'col-amount' }, formatMoney(row.amount))
            )
          )
        : h('tr', null,
            h('td', { class: 'empty-cell', colspan: 2 }, ctx.t('noRecords'))
          )
    )
  );

  if (earnings.length) {
    const total = earnings.reduce((sum, row) => sum + Number(row.amount || 0), 0);
    table.appendChild(
      h('tfoot', null,
        h('tr', null,
          h('td', { class: 'col-date' }, ctx.t('spendTotal')),
          h('td', { class: 'col-amount' }, formatMoney(total))
        )
      )
    );
  }

  root.appendChild(
    h(
      'section',
      { class: 'panel' },
      h(
        'div',
        { class: 'panel-head' },
        h('h2', null, ctx.t('dailyEarnings')),
        h('span', { class: 'panel-meta' }, earnings.length ? earnings.length + ' ' + (ctx.lang === 'zh' ? '天' : 'days') : '')
      ),
      h('div', { class: 'table-scroll' }, table)
    )
  );

  root.appendChild(
    h(
      'footer',
      { class: 'home-footer' },
      ctx.configured() ? h('div', null, ctx.t('dataSource')) : null,
      h(
        'div',
        { class: 'app-version' },
        ctx.t('version') + ' ' + APP_VERSION + ' · ' + BUILD_DATE
      )
    )
  );

  return root;
}

function summaryCard(ctx, kind, label, sub, value) {
  const text = formatMoney(value);
  const size = text.length > 11 ? ' tiny' : text.length > 9 ? ' compact' : '';
  return h(
    'div',
    { class: 'summary-card card-' + kind },
    h('div', { class: 'card-label' }, label),
    h('div', { class: 'card-value' + size }, text),
    h('div', { class: 'card-sub' }, sub)
  );
}

function syncChip(ctx) {
  let label;
  let kind;
  let onclick;

  if (!ctx.configured()) {
    label = ctx.t('notSet');
    kind = 'warn';
    onclick = () => ctx.navigate('setup');
  } else if (!ctx.state.online) {
    label = ctx.t('offline');
    kind = 'offline';
    onclick = () => ctx.toast(ctx.t('offlineHint'), 'info');
  } else if (ctx.state.failed > 0) {
    label = ctx.t('syncFailed') + ' ' + ctx.state.failed;
    kind = 'error';
    onclick = () => ctx.navigate('setup');
  } else if (ctx.state.pending > 0) {
    label = ctx.t('pendingSync') + ' ' + ctx.state.pending;
    kind = 'pending';
    onclick = async () => {
      const result = await ctx.flushOutbox();
      if (result && result.ok) {
        ctx.toast(ctx.t('synced'), 'ok');
        ctx.render();
      }
    };
  } else if (ctx.state.lastSyncError) {
    label = ctx.t('syncFailed');
    kind = 'error';
    onclick = async () => {
      const result = await ctx.flushOutbox();
      if (result && result.ok) {
        ctx.toast(ctx.t('synced'), 'ok');
        ctx.render();
      }
    };
  } else {
    label = ctx.t('synced');
    kind = 'ok';
    onclick = async () => {
      const result = await ctx.flushOutbox();
      if (result && result.ok) {
        ctx.toast(ctx.t('synced'), 'ok');
        ctx.render();
      }
    };
  }

  return h(
    'button',
    {
      class: 'sync-chip sync-' + kind,
      type: 'button',
      onclick: onclick,
      'aria-label': ctx.t('syncStatus')
    },
    h('span', { class: 'sync-dot' }),
    label
  );
}
