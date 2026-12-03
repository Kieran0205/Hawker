// Tiny DOM helpers and formatting utilities. No framework, no build step.

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const key of Object.keys(props)) {
      const value = props[key];
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
      else if (key === 'html') el.innerHTML = value;
      else if (key === 'text') el.textContent = value;
      else if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key in el && key !== 'list' && key !== 'form') {
        el[key] = value;
      } else {
        el.setAttribute(key, value);
      }
    }
  }
  append(el, children);
  return el;
}

function append(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(parent, child);
    else if (child instanceof Node) parent.appendChild(child);
    else parent.appendChild(document.createTextNode(String(child)));
  }
}

const ICONS = {
  earn: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v9M8.5 13l3.5 3.5 3.5-3.5"/>',
  spend: '<circle cx="12" cy="12" r="9"/><path d="M12 16.5v-9M8.5 11l3.5-3.5L15.5 11"/>',
  details: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r=".8" fill="currentColor"/><circle cx="3.5" cy="12" r=".8" fill="currentColor"/><circle cx="3.5" cy="18" r=".8" fill="currentColor"/>',
  graph: '<path d="M3 20h18"/><path d="M6 20v-6M11 20V8M16 20v-9M21 20V5"/>',
  setup: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  trash: '<path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/><path d="M10 11v6M14 11v6"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M14 6l4 4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="M18 6L6 18M6 6l12 12"/>',
  sync: '<path d="M20.5 12a8.5 8.5 0 0 1-14.6 5.9M3.5 12A8.5 8.5 0 0 1 18.1 6.1"/><path d="M3.5 4.5v5h5M20.5 19.5v-5h-5"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>'
};

export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.className = 'icon ' + cls;
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || '') + '</svg>';
  return span;
}

export function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

export function todayISO() {
  const d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

export function monthKeyFromISO(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-\d{2}$/);
  if (!m) return currentMonthKey();
  return m[2] + '/' + m[1].slice(2);
}

export function currentMonthKey() {
  return monthKeyFromISO(todayISO());
}

export function monthFromParts(year, monthIndex) {
  return pad2(monthIndex + 1) + '/' + String(year).slice(2);
}

export function monthParts(month) {
  const m = String(month || '').match(/^(\d{2})\/(\d{2})$/);
  if (!m) return null;
  return { month: Number(m[1]), year: 2000 + Number(m[2]) };
}

export function daysInMonth(month) {
  const parts = monthParts(month);
  if (!parts) return 30;
  return new Date(parts.year, parts.month, 0).getDate();
}

export function formatDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return String(iso || '');
  return m[3] + '/' + m[2];
}

export function formatDateValue(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  return m[3] + '/' + m[2] + '/' + m[1];
}

export function formatMoney(value, withSign = false) {
  let n = Number(value);
  if (!isFinite(n)) n = 0;
  const negative = n < 0;
  const fixed = Math.abs(n).toFixed(2);
  const parts = fixed.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = negative ? '-' : withSign && n > 0 ? '+' : '';
  return sign + 'S$' + parts[0] + '.' + parts[1];
}

export function parseAmount(value) {
  const cleaned = String(value || '')
    .replace(/,/g, '')
    .replace(/S\$/gi, '')
    .replace(/\$/g, '')
    .replace(/\s/g, '')
    .trim();
  if (!cleaned) return NaN;
  const n = Number(cleaned);
  return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

export function sortMonths(months) {
  return months.slice().sort((a, b) => {
    const pa = monthParts(a) || { month: 0, year: 0 };
    const pb = monthParts(b) || { month: 0, year: 0 };
    return pb.year * 100 + pb.month - (pa.year * 100 + pa.month);
  });
}

export function toast(message, kind = 'info') {
  const host = document.getElementById('toast');
  if (!host) return;
  const node = h('div', { class: 'toast toast-' + kind }, message);
  host.appendChild(node);
  requestAnimationFrame(() => node.classList.add('show'));
  setTimeout(() => {
    node.classList.remove('show');
    setTimeout(() => node.remove(), 260);
  }, 3200);
}

let dialogSeq = 0;

/**
 * Promise-based modal.
 * Resolves to { option, value } or null when cancelled.
 */
export function dialog(opts) {
  const options = opts.options || [];
  const id = 'dlg-' + ++dialogSeq;
  return new Promise((resolve) => {
    let settled = false;
    const overlay = h('div', { class: 'modal-overlay', id });
    const inputEl = opts.input
      ? h('input', {
          class: 'dialog-input',
          type: opts.input.type || 'text',
          inputmode: opts.input.inputmode || 'text',
          placeholder: opts.input.placeholder || '',
          value: opts.input.value || '',
          autocomplete: 'off',
          autocapitalize: 'none'
        })
      : null;

    const actionButtons = options.length
      ? options.map((opt) => {
          const btn = h(
            'button',
            {
              class: 'btn ' + (opt.primary ? 'primary' : 'ghost') + ' wide',
              type: 'button'
            },
            opt.label
          );
          btn.addEventListener('click', () => finish({ option: opt.value, value: inputEl ? inputEl.value.trim() : '' }));
          return btn;
        })
      : [
          h(
            'button',
            { class: 'btn ' + (opts.danger ? 'danger' : 'primary') + ' wide', type: 'button' },
            opts.confirmLabel || '确认'
          )
        ];

    if (!options.length) {
      actionButtons[0].addEventListener('click', () =>
        finish({ option: 'ok', value: inputEl ? inputEl.value.trim() : '' })
      );
    }

    const cancelBtn = h(
      'button',
      { class: 'btn ghost wide', type: 'button' },
      opts.cancelLabel || '取消'
    );
    cancelBtn.addEventListener('click', () => finish(null));

    const box = h(
      'div',
      { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      h('h2', { class: 'modal-title' }, opts.title || ''),
      opts.message ? h('p', { class: 'modal-message' }, opts.message) : null,
      inputEl,
      opts.hint ? h('p', { class: 'modal-hint' }, opts.hint) : null,
      h('div', { class: 'modal-actions' }, actionButtons, cancelBtn)
    );

    overlay.appendChild(box);
    document.body.appendChild(overlay);
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => overlay.classList.add('show'));

    const onKey = (event) => {
      if (event.key === 'Escape') finish(null);
      if (event.key === 'Enter' && inputEl) {
        event.preventDefault();
        const first = actionButtons[0];
        if (first && !first.disabled) first.click();
      }
    };
    document.addEventListener('keydown', onKey);

    if (inputEl) {
      setTimeout(() => inputEl.focus(), 80);
      const update = () => {
        const empty = !inputEl.value.trim();
        for (const btn of actionButtons) btn.disabled = empty;
      };
      inputEl.addEventListener('input', update);
      update();
    }

    function finish(result) {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey);
      overlay.classList.remove('show');
      setTimeout(() => {
        overlay.remove();
        if (!document.querySelector('.modal-overlay')) {
          document.body.classList.remove('modal-open');
        }
      }, 200);
      resolve(result);
    }
  });
}

export function screenHeader(ctx, title, opts = {}) {
  const goBack =
    typeof opts.onBack === 'function' ? opts.onBack : () => ctx.navigate('home');
  const back = h(
    'button',
    {
      class: 'icon-btn',
      type: 'button',
      'aria-label': ctx.t('homeBack'),
      onclick: goBack
    },
    icon('back')
  );
  return h(
    'header',
    { class: 'screen-header' },
    back,
    h('div', { class: 'screen-heading' },
      h('h1', { class: 'screen-title' }, title),
      opts.subtitle ? h('div', { class: 'screen-subtitle' }, opts.subtitle) : null
    ),
    opts.right || h('span', { class: 'header-spacer' })
  );
}

export function emptyState(text) {
  return h('div', { class: 'empty-state' }, text);
}

export function monthSelect(months, value, onChange, t) {
  const select = h('select', { class: 'month-select', 'aria-label': t('month') });
  if (!months.length) {
    select.appendChild(h('option', { value: '' }, t('month')));
    select.disabled = true;
    return select;
  }
  for (const month of months) {
    select.appendChild(
      h('option', { value: month, selected: month === value }, month)
    );
  }
  select.value = value;
  select.addEventListener('change', () => onChange(select.value));
  return select;
}
