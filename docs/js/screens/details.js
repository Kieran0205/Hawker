import {
  h,
  icon,
  screenHeader,
  emptyState,
  formatMoney,
  monthSelect
} from '../ui.js';

export async function detailsScreen(ctx) {
  const months = await ctx.loadMonths();
  let selected = ctx.state.detailsMonth;
  if (!selected || months.indexOf(selected) < 0) {
    selected = months.indexOf(ctx.state.currentMonth) >= 0 ? ctx.state.currentMonth : months[0];
  }
  ctx.state.detailsMonth = selected;

  const data = await ctx.loadMonth(selected);

  const root = h('div', { class: 'screen details' });
  root.appendChild(screenHeader(ctx, ctx.t('details')));

  root.appendChild(
    h(
      'section',
      { class: 'month-bar' },
      h('span', { class: 'month-bar-label' }, ctx.t('month')),
      monthSelect(months, selected, (value) => {
        ctx.state.detailsMonth = value;
        ctx.render();
      }, ctx.t.bind(ctx)),
      selected === ctx.state.currentMonth
        ? h('span', { class: 'month-current-chip' }, ctx.t('currentMonth'))
        : null
    )
  );

  root.appendChild(
    h('p', { class: 'screen-note' }, ctx.t('detailsHint'))
  );

  const summary = (data.summary || []).slice();
  if (!summary.length) {
    for (const category of data.categories || []) {
      summary.push({ name: category, amount: 0 });
    }
  }

  if (!summary.length) {
    root.appendChild(h('section', { class: 'panel' }, emptyState(ctx.t('detailsEmpty'))));
    return root;
  }

  const table = h(
    'table',
    { class: 'data-table detail-table' },
    h('thead', null,
      h('tr', null,
        h('th', { class: 'col-category' }, ctx.t('category')),
        h('th', { class: 'col-amount' }, ctx.t('amount'))
      )
    ),
    h(
      'tbody',
      null,
      summary.map((row) => {
        const open = () => ctx.openCategory(selected, row.name);
        return h(
          'tr',
          {
            class: 'detail-link',
            role: 'button',
            tabindex: '0',
            'aria-label': ctx.cat(row.name),
            onclick: open,
            onkeydown: (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                open();
              }
            }
          },
          h('td', { class: 'col-category' },
            h('span', { class: 'category-main' }, ctx.cat(row.name)),
            ctx.cat(row.name) !== row.name
              ? h('span', { class: 'category-sub' }, row.name)
              : null
          ),
          h('td', { class: 'col-amount' },
            h('span', { class: 'row-amount-wrap' },
              h('span', { class: 'row-amount' }, formatMoney(row.amount)),
              icon('chevron', 'row-chevron')
            )
          )
        );
      })
    )
  );

  root.appendChild(
    h('section', { class: 'panel' }, h('div', { class: 'table-scroll' }, table))
  );

  return root;
}
