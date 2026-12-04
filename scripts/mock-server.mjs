// Local mock of the Apps Script backend for browser testing.
// Run: node scripts/mock-server.mjs 8124

import http from 'node:http';

const TOKEN = 'test-token-1234';
const CATEGORIES = [
  '洗碗', '租金', '工钱', '鱼丸', '怡辉', '菜', '豆腐面', '水电', '煤气',
  '鱿鱼', '纸袋', '猪肉', '杂货', '辣椒', '甜酱', '米', '买菜', '豆皮',
  '味精', '麦（工钱）', '唐山', '鸡蛋', '娜', '洗碗剂', '其他'
];

function newMonth(categories) {
  return {
    summary: Object.fromEntries(categories.map((name) => [name, 0])),
    columns: Object.fromEntries(categories.map((name) => [name, []])),
    earnings: []
  };
}

const store = {
  categories: CATEGORIES.slice(),
  months: {
    '12/26': newMonth(CATEGORIES)
  },
  log: new Set()
};

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function monthData(month) {
  const row = store.months[month];
  if (!row) {
    return {
      missing: true,
      month,
      categories: store.categories.slice(),
      summary: store.categories.map((name) => ({ name, amount: 0 })),
      totals: { earn: 0, spend: 0, profit: 0 },
      earnings: []
    };
  }
  const summary = store.categories
    .filter((name) => Object.prototype.hasOwnProperty.call(row.summary, name))
    .map((name) => ({ name, amount: round2(row.summary[name] || 0) }));
  const earn = round2(row.earnings.reduce((sum, entry) => sum + entry.amount, 0));
  const spend = round2(summary.reduce((sum, entry) => sum + entry.amount, 0));
  return {
    missing: false,
    month,
    categories: store.categories.slice(),
    summary,
    totals: { earn, spend, profit: round2(earn - spend) },
    earnings: row.earnings.slice().sort((a, b) => (a.date < b.date ? -1 : 1))
  };
}

function ensureMonth(month) {
  const key = String(month || '');
  if (!/^\d{2}\/\d{2}$/.test(key)) throw new Error('INVALID_MONTH');
  if (!store.months[key]) {
    store.months[key] = newMonth(store.categories);
  }
  return key;
}

function monthColumns(monthRow, category) {
  if (!monthRow.columns) monthRow.columns = {};
  if (!Array.isArray(monthRow.columns[category])) monthRow.columns[category] = [];
  return monthRow.columns[category];
}

function categoryItems(monthRow, category) {
  const columns = monthColumns(monthRow, category);
  const items = [];
  for (let i = 0; i < columns.length; i++) {
    const amount = Number(columns[i]);
    if (!isFinite(amount) || amount <= 0) continue;
    items.push({ row: i + 2, amount: round2(amount) });
  }
  return items;
}

function handle(action, payload) {
  switch (action) {
    case 'ping':
      return { pong: true, now: new Date().toISOString() };

    case 'listMonths':
      return {
        months: Object.keys(store.months).sort((a, b) => (a < b ? 1 : -1))
      };

    case 'getMonth':
      return monthData(String(payload.month || ''));

    case 'ensureMonth': {
      const month = ensureMonth(payload.month);
      return { month, created: false, snapshot: monthData(month) };
    }

    case 'appendSpending': {
      const month = ensureMonth(payload.month);
      const row = store.months[month];
      let appended = 0;
      for (const item of payload.items || []) {
        if (store.log.has(item.opId)) continue;
        if (!store.categories.includes(item.category)) throw new Error('CATEGORY_NOT_FOUND');
        if (!(Number(item.amount) > 0)) throw new Error('INVALID_ITEM');
        monthColumns(row, item.category).push(round2(item.amount));
        row.summary[item.category] = round2((row.summary[item.category] || 0) + Number(item.amount));
        store.log.add(item.opId);
        appended++;
      }
      return { appended, snapshot: monthData(month) };
    }

    case 'getCategory': {
      const month = String(payload.month || '');
      const category = String(payload.category || '').trim();
      if (!/^\d{2}\/\d{2}$/.test(month)) throw new Error('INVALID_MONTH');
      if (!category) throw new Error('MISSING_CATEGORY');
      const monthRow = store.months[month];
      if (!monthRow) {
        return { missing: true, month, category, items: [], total: 0, count: 0 };
      }
      if (!store.categories.includes(category)) throw new Error('CATEGORY_NOT_FOUND');
      const items = categoryItems(monthRow, category);
      const total = round2(items.reduce((sum, item) => sum + item.amount, 0));
      return { missing: false, month, category, items, total, count: items.length };
    }

    case 'updateSpending': {
      const month = ensureMonth(payload.month);
      const monthRow = store.months[month];
      const category = String(payload.category || '').trim();
      const opId = String(payload.opId || '');
      if (!category) throw new Error('MISSING_CATEGORY');
      if (!opId) throw new Error('MISSING_OP_ID');
      if (store.log.has(opId)) return { skipped: true, snapshot: monthData(month) };
      const rowNumber = Number(payload.row);
      const amount = Number(payload.amount);
      const expected = Number(payload.expected);
      if (!(rowNumber >= 2)) throw new Error('INVALID_ROW');
      if (!(amount > 0)) throw new Error('INVALID_AMOUNT');
      const columns = monthColumns(monthRow, category);
      const index = rowNumber - 2;
      const current = Number(columns[index] || 0);
      if (
        !isFinite(current) ||
        Math.abs(round2(current) - round2(expected)) > 0.001
      ) {
        throw new Error('ROW_CHANGED');
      }
      columns[index] = round2(amount);
      monthRow.summary[category] = round2(
        (monthRow.summary[category] || 0) + (amount - current)
      );
      store.log.add(opId);
      return {
        ok: true,
        month,
        category,
        row: rowNumber,
        amount: round2(amount),
        snapshot: monthData(month)
      };
    }

    case 'deleteSpending': {
      const month = ensureMonth(payload.month);
      const monthRow = store.months[month];
      const category = String(payload.category || '').trim();
      const opId = String(payload.opId || '');
      if (!category) throw new Error('MISSING_CATEGORY');
      if (!opId) throw new Error('MISSING_OP_ID');
      if (store.log.has(opId)) return { skipped: true, snapshot: monthData(month) };
      const rowNumber = Number(payload.row);
      const expected = Number(payload.expected);
      if (!(rowNumber >= 2)) throw new Error('INVALID_ROW');
      if (!(expected > 0)) throw new Error('INVALID_ROW');
      const columns = monthColumns(monthRow, category);
      const index = rowNumber - 2;
      const current = Number(columns[index] || 0);
      if (
        !isFinite(current) ||
        Math.abs(round2(current) - round2(expected)) > 0.001
      ) {
        throw new Error('ROW_CHANGED');
      }
      columns[index] = 0;
      monthRow.summary[category] = round2(
        (monthRow.summary[category] || 0) - current
      );
      store.log.add(opId);
      return {
        ok: true,
        month,
        category,
        row: rowNumber,
        deleted: round2(current),
        snapshot: monthData(month)
      };
    }

    case 'upsertEarning': {
      const month = ensureMonth(payload.month);
      const row = store.months[month];
      if (store.log.has(payload.opId)) {
        return { skipped: true, snapshot: monthData(month) };
      }
      const date = String(payload.date || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('INVALID_DATE');
      const amount = Number(payload.amount);
      if (!(amount > 0)) throw new Error('INVALID_AMOUNT');
      const before =
        payload.before === undefined || payload.before === null || payload.before === ''
          ? null
          : Number(payload.before);
      const existing = row.earnings.find((entry) => entry.date === date);
      if (existing) {
        const alreadySum =
          payload.mode === 'sum' &&
          payload.retry === true &&
          before !== null &&
          isFinite(before) &&
          Math.abs(existing.amount - (before + amount)) < 0.005;
        const alreadyReplace =
          payload.mode !== 'sum' && Math.abs(existing.amount - amount) < 0.005;
        if (alreadySum || alreadyReplace) {
          store.log.add(payload.opId);
          return { ok: true, skipped: true, date, mode: payload.mode, snapshot: monthData(month) };
        }
        existing.amount =
          payload.mode === 'sum' ? round2(existing.amount + amount) : round2(amount);
      } else {
        row.earnings.push({ date, amount: round2(amount) });
      }
      row.earnings.sort((a, b) => (a.date < b.date ? -1 : 1));
      store.log.add(payload.opId);
      return { ok: true, date, mode: payload.mode, snapshot: monthData(month) };
    }

    case 'addCategory': {
      const month = ensureMonth(payload.month);
      const name = String(payload.name || '').trim();
      if (!name) throw new Error('MISSING_CATEGORY');
      if (store.categories.includes(name)) throw new Error('CATEGORY_EXISTS');
      store.categories.push(name);
      store.months[month].summary[name] = 0;
      monthColumns(store.months[month], name);
      return { ok: true, name, scope: payload.scope, snapshot: monthData(month) };
    }

    case 'removeCategory': {
      const month = ensureMonth(payload.month);
      const name = String(payload.name || '').trim();
      const index = store.categories.indexOf(name);
      if (index < 0) throw new Error('CATEGORY_NOT_FOUND');
      store.categories.splice(index, 1);
      delete store.months[month].summary[name];
      if (store.months[month].columns) delete store.months[month].columns[name];
      return { ok: true, name, scope: payload.scope, snapshot: monthData(month) };
    }

    default:
      throw new Error('UNKNOWN_ACTION: ' + action);
  }
}

const port = Number(process.argv[2] || 8124);

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1:' + port);
    const callback = url.searchParams.get('callback') || 'callback';
    const token = url.searchParams.get('token');
    const action = url.searchParams.get('action') || 'ping';
    let payload = {};
    try {
      payload = JSON.parse(url.searchParams.get('payload') || '{}');
    } catch (err) {
      payload = {};
    }

    let body;
    if (token !== TOKEN) {
      body = { ok: false, error: 'UNAUTHORIZED' };
    } else {
      try {
        body = { ok: true, data: handle(action, payload) };
      } catch (err) {
        body = { ok: false, error: err.message || String(err) };
      }
    }

    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(`${callback}(${JSON.stringify(body)});`);
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`Mock Apps Script listening on http://127.0.0.1:${port}/exec`);
  });
