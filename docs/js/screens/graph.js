import {
  h,
  icon,
  screenHeader,
  emptyState,
  formatMoney,
  monthSelect,
  daysInMonth,
  monthParts
} from '../ui.js';

export async function graphScreen(ctx) {
  const months = await ctx.loadMonths();
  let selected = ctx.state.graphMonth;
  if (!selected || months.indexOf(selected) < 0) {
    selected = months.indexOf(ctx.state.currentMonth) >= 0 ? ctx.state.currentMonth : months[0];
  }
  ctx.state.graphMonth = selected;

  const data = await ctx.loadMonth(selected);
  const earnings = data.earnings || [];
  const byDay = new Map();
  for (const row of earnings) {
    const day = Number(String(row.date || '').slice(8, 10));
    if (day) byDay.set(day, (byDay.get(day) || 0) + Number(row.amount || 0));
  }

  const total = earnings.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const parts = monthParts(selected) || { month: 1, year: 2000 };
  const dayCount = daysInMonth(selected);
  const max = Math.max(1, ...Array.from(byDay.values()));

  const root = h('div', { class: 'screen graph' });
  root.appendChild(screenHeader(ctx, ctx.t('graph')));

  root.appendChild(
    h(
      'section',
      { class: 'month-bar' },
      h('span', { class: 'month-bar-label' }, ctx.t('month')),
      monthSelect(months, selected, (value) => {
        ctx.state.graphMonth = value;
        ctx.render();
      }, ctx.t.bind(ctx)),
      selected === ctx.state.currentMonth
        ? h('span', { class: 'month-current-chip' }, ctx.t('currentMonth'))
        : null
    )
  );

  root.appendChild(
    h(
      'div',
      { class: 'graph-summary' },
      h('div', null,
        h('div', { class: 'graph-summary-label' }, ctx.t('dailyTotal')),
        h('div', { class: 'graph-summary-value' }, formatMoney(total))
      ),
      h('div', { class: 'graph-unit' }, ctx.lang === 'zh' ? '单位：S$' : 'Unit: S$')
    )
  );

  root.appendChild(
    h(
      'div',
      { class: 'rotate-banner' },
      icon('graph'),
      h('span', null, ctx.t('rotatePhone'))
    )
  );

  if (!earnings.length) {
    root.appendChild(h('section', { class: 'panel' }, emptyState(ctx.t('chartEmpty'))));
    return root;
  }

  const columns = [];
  for (let day = 1; day <= dayCount; day++) {
    const amount = byDay.get(day) || 0;
    const height = amount > 0 ? Math.max(6, Math.round((amount / max) * 170)) : 2;
    columns.push(
      h(
        'div',
        { class: 'chart-col' + (amount > 0 ? '' : ' zero') },
        h(
          'div',
          { class: 'bar-value' + (amount > 0 ? '' : ' hidden') },
          compactAmount(amount)
        ),
        h('div', {
          class: 'bar' + (amount > 0 ? '' : ' bar-zero'),
          style: { height: height + 'px' },
          title: day + ' ' + (ctx.lang === 'zh' ? '日' : 'day') + '：' + formatMoney(amount)
        }),
        h('div', { class: 'bar-day' }, day === 1 || day % 5 === 0 ? String(day) : '')
      )
    );
  }

  root.appendChild(
    h(
      'section',
      { class: 'panel chart-panel' },
      h(
        'div',
        { class: 'chart-scroll' },
        h('div', { class: 'chart', 'aria-label': ctx.t('graphHint') }, columns)
      ),
      h(
        'div',
        { class: 'chart-axis-note' },
        (parts.month < 10 ? '0' : '') + parts.month + ' 月 · ' + dayCount + (ctx.lang === 'zh' ? ' 天' : ' days')
      )
    )
  );

  return root;
}

function compactAmount(value) {
  const n = Number(value) || 0;
  if (n >= 10000) return Math.round(n / 1000) + 'k';
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(1);
}
