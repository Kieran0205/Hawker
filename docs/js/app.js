import { db } from './db.js';
import * as api from './api.js';
import { t as translate, categoryLabel } from './i18n.js';
import {
  h,
  icon,
  toast as showToast,
  currentMonthKey,
  todayISO,
  monthKeyFromISO,
  sortMonths
} from './ui.js';
import { homeScreen } from './screens/home.js';
import { spendingScreen } from './screens/spending.js';
import { earningsScreen } from './screens/earnings.js';
import { detailsScreen } from './screens/details.js';
import { categoryScreen } from './screens/category.js';
import { graphScreen } from './screens/graph.js';
import { setupScreen } from './screens/setup.js';

const SCREENS = {
  home: homeScreen,
  spend: spendingScreen,
  earn: earningsScreen,
  details: detailsScreen,
  category: categoryScreen,
  graph: graphScreen,
  setup: setupScreen
};

const DEFAULTS = {
  language: 'zh',
  sheetUrl: '',
  syncUrl: '',
  syncToken: ''
};

const FALLBACK_CATEGORIES = [
  '洗碗', '租金', '工钱', '鱼丸', '怡辉', '菜', '豆腐面', '水电', '煤气',
  '鱿鱼', '纸袋', '猪肉', '杂货', '辣椒', '甜酱', '米', '买菜', '豆皮',
  '味精', '麦（工钱）', '唐山', '鸡蛋', '娜', '洗碗剂', '其他'
];

const state = {
  settings: { ...DEFAULTS },
  currentMonth: currentMonthKey(),
  online: navigator.onLine,
  route: 'home',
  months: [],
  pending: 0,
  failed: 0,
  flushing: null,
  refreshing: {},
  monthsRefreshing: false,
  lastWarm: 0,
  lastSyncError: '',
  spendMonth: '',
  detailsMonth: '',
  categoryMonth: '',
  categoryName: '',
  graphMonth: '',
  setupBusy: false
};

const ctx = {
  state,
  db,
  api,

  get settings() {
    return state.settings;
  },

  get lang() {
    return state.settings.language === 'en' ? 'en' : 'zh';
  },

  t(key) {
    return translate(state.settings.language, key);
  },

  cat(name) {
    return categoryLabel(state.settings.language, name);
  },

  navigate(route) {
    const target = '#/' + (SCREENS[route] ? route : 'home');
    if (location.hash === target) {
      render();
    } else {
      location.hash = target;
    }
  },

  openCategory(month, category) {
    state.categoryMonth = month;
    state.categoryName = category;
    state.detailsMonth = month;
    const target =
      '#/category?month=' +
      encodeURIComponent(month) +
      '&name=' +
      encodeURIComponent(category);
    if (location.hash === target) {
      render();
    } else {
      location.hash = target;
    }
  },

  render() {
    render();
  },

  toast(message, kind) {
    showToast(message, kind);
  },

  async saveSettings(patch) {
    await db.setSettings(patch);
    state.settings = { ...state.settings, ...patch };
    applyLanguage();
  },

  configured() {
    return api.isConfigured(state.settings);
  },

  // Warm the Apps Script deployment while the user is still typing, so the
  // submit itself is less likely to hit a cold start. Throttled to once a
  // minute; failures are ignored.
  warmSync() {
    if (!api.isConfigured(state.settings) || !state.online) return;
    const now = Date.now();
    if (state.lastWarm && now - state.lastWarm < 60000) return;
    state.lastWarm = now;
    api.ping(state.settings).catch(() => {});
  },

  async refreshPending() {
    try {
      const all = await db.getOutbox();
      state.pending = all.filter((entry) => entry.status === 'pending').length;
      state.failed = all.filter((entry) => entry.status === 'error').length;
    } catch (err) {
      state.pending = 0;
      state.failed = 0;
    }
    return state.pending;
  },

  async loadMonths(options = {}) {
    const force = !!options.force;
    const cached = await db.getSetting('monthsCache');
    const fresh = cached && Date.now() - (cached.fetchedAt || 0) < 60000;
    const hasCached = !!(cached && cached.months && cached.months.length);

    let months = (cached && cached.months) || [];
    if (api.isConfigured(state.settings) && state.online) {
      if (force || !hasCached) {
        try {
          const result = await api.listMonths(state.settings);
          months = (result && result.months) || [];
          await db.setSetting('monthsCache', { months, fetchedAt: Date.now() });
          state.lastSyncError = '';
        } catch (err) {
          state.lastSyncError = ctx.errorText(err);
        }
      } else if (!fresh) {
        // Return the cached list now and refresh it behind the scenes, so
        // switching screens never waits for Apps Script.
        ctx.refreshMonths();
      }
    }

    const merged = months.slice();
    if (merged.indexOf(state.currentMonth) < 0) merged.push(state.currentMonth);
    state.months = sortMonths(merged);
    return state.months;
  },

  async refreshMonths() {
    if (state.monthsRefreshing) return;
    if (!api.isConfigured(state.settings) || !state.online) return;
    state.monthsRefreshing = true;
    try {
      const result = await api.listMonths(state.settings);
      const months = (result && result.months) || [];
      await db.setSetting('monthsCache', { months, fetchedAt: Date.now() });
      const merged = months.slice();
      if (merged.indexOf(state.currentMonth) < 0) merged.push(state.currentMonth);
      state.months = sortMonths(merged);
      state.lastSyncError = '';
      if (
        (state.route === 'details' || state.route === 'graph') &&
        window.scrollY < 40
      ) {
        render();
      }
    } catch (err) {
      state.lastSyncError = ctx.errorText(err);
    } finally {
      state.monthsRefreshing = false;
    }
  },

  async invalidateMonths() {
    await db.setSetting('monthsCache', { months: [], fetchedAt: 0 });
  },

  async invalidateMonth(month) {
    await db.deleteMonth(month);
  },

  // Writes return a fresh month snapshot, so the app can update its cache
  // without a second getMonth round trip.
  async cacheMonth(month, data) {
    if (!data) return null;
    data.missing = !!data.missing;
    data.month = month;
    await db.putMonth(month, data, Date.now());
    return data;
  },

  async rememberMonths(months) {
    const cached = await db.getSetting('monthsCache');
    const seen = new Set((cached && cached.months) || []);
    for (const month of state.months || []) seen.add(month);
    for (const month of months || []) seen.add(month);
    const list = sortMonths(Array.from(seen));
    await db.setSetting('monthsCache', { months: list, fetchedAt: Date.now() });
    state.months = list;
    return list;
  },

  emptyData(month) {
    const configured = api.isConfigured(state.settings);
    const categories = configured ? FALLBACK_CATEGORIES.slice() : [];
    return {
      missing: true,
      month: month,
      categories: categories,
      summary: categories.map((name) => ({ name: name, amount: 0 })),
      totals: { earn: 0, spend: 0, profit: 0 },
      earnings: []
    };
  },

  async loadMonth(month, options = {}) {
    const force = !!options.force;
    const maxAge = options.maxAge === undefined ? 20000 : options.maxAge;
    const target = month || state.currentMonth;
    let cached = null;
    try {
      cached = await db.getMonth(target);
    } catch (err) {
      cached = null;
    }

    if (!force && cached) {
      if (Date.now() - (cached.fetchedAt || 0) < maxAge) return cached.data;
      // Show the cached month immediately and update it in the background.
      ctx.refreshMonth(target);
      return cached.data;
    }

    if (!api.isConfigured(state.settings) || !state.online) {
      return cached ? cached.data : ctx.emptyData(target);
    }

    let monthPending = false;
    try {
      const outbox = await db.getOutbox();
      monthPending = outbox.some(
        (entry) =>
          entry.status === 'pending' &&
          entry.payload &&
          entry.payload.month === target
      );
    } catch (err) {
      monthPending = false;
    }
    if (monthPending) {
      return cached ? cached.data : ctx.emptyData(target);
    }

    try {
      const data = await ctx.cacheMonth(target, await api.getMonth(state.settings, target));
      state.lastSyncError = '';
      return data;
    } catch (err) {
      state.lastSyncError = ctx.errorText(err);
      return cached ? cached.data : ctx.emptyData(target);
    }
  },

  async refreshMonth(month) {
    if (state.refreshing[month]) return;
    if (!api.isConfigured(state.settings) || !state.online) return;
    state.refreshing[month] = true;
    try {
      // Do not overwrite optimistic values while writes for this month are
      // still queued or waiting to be retried.
      const outbox = await db.getOutbox();
      const hasLocalWrites = outbox.some(
        (entry) =>
          entry.payload &&
          entry.payload.month === month &&
          (entry.status === 'pending' || entry.status === 'error')
      );
      if (hasLocalWrites) return;
      const data = await api.getMonth(state.settings, month);
      await ctx.cacheMonth(month, data);
      state.lastSyncError = '';
      if (
        window.scrollY < 40 &&
        ((state.route === 'home' && month === state.currentMonth) ||
          (state.route === 'details' && month === state.detailsMonth) ||
          (state.route === 'graph' && month === state.graphMonth))
      ) {
        render();
      }
    } catch (err) {
      state.lastSyncError = ctx.errorText(err);
    } finally {
      delete state.refreshing[month];
    }
  },

  categoryKey(month, category) {
    return month + '|' + category;
  },

  async loadCategory(month, category) {
    const key = ctx.categoryKey(month, category);
    const cached = await db.getCategoryItems(key);
    if (cached) {
      if (Date.now() - (cached.fetchedAt || 0) > 20000) {
        ctx.refreshCategory(month, category);
      }
      return cached.data;
    }
    if (!api.isConfigured(state.settings) || !state.online) {
      return {
        missing: false,
        month: month,
        category: category,
        items: [],
        total: 0,
        count: 0,
        incomplete: true
      };
    }
    try {
      const data = await api.getCategory(state.settings, month, category);
      await db.putCategoryItems(key, data, Date.now());
      state.lastSyncError = '';
      return data;
    } catch (err) {
      state.lastSyncError = ctx.errorText(err);
      return {
        missing: false,
        month: month,
        category: category,
        items: [],
        total: 0,
        count: 0,
        incomplete: true,
        error: err
      };
    }
  },

  async refreshCategory(month, category) {
    const key = ctx.categoryKey(month, category);
    if (state.refreshing[key]) return;
    if (!api.isConfigured(state.settings) || !state.online) return;
    state.refreshing[key] = true;
    try {
      const outbox = await db.getOutbox();
      const hasLocalWrites = outbox.some(
        (entry) =>
          entry.payload &&
          entry.payload.month === month &&
          entry.status !== 'synced' &&
          (entry.payload.category === category ||
            (entry.action === 'appendSpending' &&
              (entry.payload.items || []).some((item) => item.category === category)))
      );
      if (hasLocalWrites) return;

      const data = await api.getCategory(state.settings, month, category);
      await db.putCategoryItems(key, data, Date.now());
      state.lastSyncError = '';
      if (
        state.route === 'category' &&
        state.categoryMonth === month &&
        state.categoryName === category &&
        window.scrollY < 80
      ) {
        render();
      }
    } catch (err) {
      state.lastSyncError = ctx.errorText(err);
    } finally {
      delete state.refreshing[key];
    }
  },

  async pendingCategoryItems(month, category) {
    const all = await db.getOutbox();
    const out = [];
    for (const entry of all) {
      if (entry.action !== 'appendSpending' || entry.status !== 'pending') continue;
      if (!entry.payload || entry.payload.month !== month) continue;
      for (const item of entry.payload.items || []) {
        if (item.category === category) {
          out.push({
            row: 0,
            amount: round2(item.amount),
            pending: true,
            opId: item.opId
          });
        }
      }
    }
    return out;
  },

  async adjustMonthCategory(month, category, delta) {
    const cached = await db.getMonth(month);
    if (!cached) return null;
    const data = clone(cached.data);
    if (!data.summary) data.summary = [];
    let row = data.summary.find((item) => item.name === category);
    if (!row) {
      row = { name: category, amount: 0 };
      data.summary.push(row);
    }
    row.amount = round2(row.amount + delta);
    data.totals = data.totals || { earn: 0, spend: 0, profit: 0 };
    data.totals.spend = round2((data.totals.spend || 0) + delta);
    data.totals.profit = round2((data.totals.earn || 0) - data.totals.spend);
    await db.putMonth(month, data, Date.now());
    return data;
  },

  async applyCategoryItemEdit(month, category, row, oldAmount, newAmount) {
    const key = ctx.categoryKey(month, category);
    const cached = await db.getCategoryItems(key);
    if (cached) {
      const data = clone(cached.data);
      const item = (data.items || []).find((entry) => entry.row === row);
      if (item) item.amount = round2(newAmount);
      data.total = round2(
        (data.items || []).reduce((sum, entry) => sum + entry.amount, 0)
      );
      data.count = (data.items || []).length;
      await db.putCategoryItems(key, data, Date.now());
    }
    await ctx.adjustMonthCategory(month, category, newAmount - oldAmount);
  },

  async applyCategoryItemDelete(month, category, row, amount) {
    const key = ctx.categoryKey(month, category);
    const cached = await db.getCategoryItems(key);
    if (cached) {
      const data = clone(cached.data);
      data.items = (data.items || []).filter((entry) => entry.row !== row);
      data.total = round2(
        data.items.reduce((sum, entry) => sum + entry.amount, 0)
      );
      data.count = data.items.length;
      await db.putCategoryItems(key, data, Date.now());
    }
    await ctx.adjustMonthCategory(month, category, -amount);
  },

  async updatePendingCategoryItem(itemOpId, month, category, newAmount) {
    const all = await db.getOutbox();
    for (const entry of all) {
      if (entry.action !== 'appendSpending' || entry.status !== 'pending') continue;
      if (!entry.payload || entry.payload.month !== month) continue;
      const items = (entry.payload.items || []).slice();
      const index = items.findIndex((item) => item.opId === itemOpId);
      if (index < 0) continue;
      const oldAmount = Number(items[index].amount);
      items[index] = { ...items[index], amount: round2(newAmount) };
      await db.putOutbox({ ...entry, payload: { ...entry.payload, items: items } });
      await ctx.adjustMonthCategory(month, category, newAmount - oldAmount);
      return true;
    }
    return false;
  },

  async deletePendingCategoryItem(itemOpId, month, category) {
    const all = await db.getOutbox();
    for (const entry of all) {
      if (entry.action !== 'appendSpending' || entry.status !== 'pending') continue;
      if (!entry.payload || entry.payload.month !== month) continue;
      const items = entry.payload.items || [];
      const index = items.findIndex((item) => item.opId === itemOpId);
      if (index < 0) continue;
      const amount = Number(items[index].amount);
      const next = items.filter((item) => item.opId !== itemOpId);
      if (next.length) {
        await db.putOutbox({ ...entry, payload: { ...entry.payload, items: next } });
      } else {
        await db.deleteOutbox(entry.opId);
      }
      await ctx.adjustMonthCategory(month, category, -amount);
      await ctx.refreshPending();
      return true;
    }
    return false;
  },

  async applySpending(month, entries) {
    const cached = await db.getMonth(month);
    const base = cached ? clone(cached.data) : ctx.emptyData(month);
    let added = 0;
    for (const entry of entries) {
      let summary = base.summary.find((row) => row.name === entry.category);
      if (!summary) {
        summary = { name: entry.category, amount: 0 };
        base.summary.push(summary);
      }
      summary.amount = round2(summary.amount + entry.amount);
      if (base.categories.indexOf(entry.category) < 0) base.categories.push(entry.category);
      added += entry.amount;
    }
    base.totals.spend = round2(base.totals.spend + added);
    base.totals.profit = round2(base.totals.earn - base.totals.spend);
    await db.putMonth(month, base, Date.now());
    return base;
  },

  async applyEarning(month, date, amount, mode) {
    const cached = await db.getMonth(month);
    const base = cached ? clone(cached.data) : ctx.emptyData(month);
    const existing = base.earnings.find((row) => row.date === date);
    if (existing) {
      existing.amount = mode === 'sum' ? round2(existing.amount + amount) : amount;
    } else {
      base.earnings.push({ date: date, amount: amount });
    }
    base.earnings.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    base.totals.earn = round2(base.earnings.reduce((sum, row) => sum + Number(row.amount || 0), 0));
    base.totals.profit = round2(base.totals.earn - base.totals.spend);
    await db.putMonth(month, base, Date.now());
    return base;
  },

  // Failed entries are safe to retry: every operation carries an opId and the
  // server ignores ones it already applied. Retrying once on app open clears
  // entries that succeeded on the server but looked failed on the phone.
  async retryFailedEntries() {
    try {
      const all = await db.getOutbox();
      const failed = all.filter((entry) => entry.status === 'error');
      if (!failed.length) return false;
      for (const entry of failed) {
        let payload = entry.payload || {};
        // Older queued sums did not record the "before" amount. Derive it from
        // the cached month so retrying one that already reached the Sheet is a
        // no-op instead of adding it again.
        if (
          entry.action === 'upsertEarning' &&
          payload.mode === 'sum' &&
          payload.before === undefined
        ) {
          try {
            const cached = await db.getMonth(payload.month);
            const row =
              cached &&
              cached.data &&
              (cached.data.earnings || []).find((item) => item.date === payload.date);
            if (row) {
              payload = {
                ...payload,
                before: Math.max(0, round2(Number(row.amount) - Number(payload.amount)))
              };
            }
          } catch (err) {
            // leave it unchanged
          }
        }
        await db.putOutbox({
          ...entry,
          payload: payload,
          status: 'pending',
          attempts: Math.max(1, entry.attempts || 0),
          error: ''
        });
      }
      await ctx.refreshPending();
      return true;
    } catch (err) {
      return false;
    }
  },

  async enqueue(action, payload, opId) {
    await db.putOutbox({
      opId: opId || api.newOpId(),
      action: action,
      payload: payload,
      status: 'pending',
      createdAt: Date.now(),
      attempts: 0,
      error: ''
    });
    await ctx.refreshPending();
  },

  flushOutbox() {
    if (state.flushing) return state.flushing;
    state.flushing = (async () => {
      try {
        if (!api.isConfigured(state.settings)) {
          return { ok: false, reason: 'not-configured' };
        }
        if (!state.online) {
          await ctx.refreshPending();
          return { ok: false, reason: 'offline' };
        }

        let entries = [];
        try {
          entries = await db.getOutbox();
        } catch (err) {
          return { ok: false, reason: 'db' };
        }
        entries = entries
          .filter((entry) => entry.status === 'pending')
          .sort((a, b) => a.createdAt - b.createdAt);

        if (!entries.length) {
          await ctx.refreshPending();
          return { ok: true, synced: 0 };
        }

        const touchedMonths = new Set();
        const snapshots = new Map();
        let synced = 0;
        let failure = null;

        for (const entry of entries) {
          try {
            const outgoing = {
              ...(entry.payload || {}),
              retry: (entry.attempts || 0) > 0
            };
            const result = await api.call(state.settings, entry.action, outgoing);
            await db.deleteOutbox(entry.opId);
            if (entry.payload && entry.payload.month) {
              touchedMonths.add(entry.payload.month);
              if (result && result.snapshot) {
                snapshots.set(entry.payload.month, result.snapshot);
              }
            }
            synced++;
            state.lastSyncError = '';
          } catch (err) {
            failure = err;
            state.lastSyncError = ctx.errorText(err);
            const code = err && err.code ? String(err.code) : '';
            const transient = code === 'NETWORK' || code === 'TIMEOUT';
            const attempts = (entry.attempts || 0) + 1;
            if (code === 'ROW_CHANGED') {
              // The row no longer holds the amount we expected (the Sheet was
              // edited elsewhere). Drop the stale edit and reload the data.
              await db.deleteOutbox(entry.opId);
              if (entry.payload && entry.payload.month) {
                touchedMonths.delete(entry.payload.month);
                await db.deleteMonth(entry.payload.month);
                if (entry.payload.category) {
                  await db.deleteCategoryItems(
                    ctx.categoryKey(entry.payload.month, entry.payload.category)
                  );
                }
              }
            } else if (!transient) {
              await db.putOutbox({
                ...entry,
                attempts: attempts,
                status: 'error',
                error: code || String(err)
              });
            } else {
              await db.putOutbox({ ...entry, attempts: attempts });
            }
            break;
          }
        }

        await ctx.refreshPending();

        if (touchedMonths.size) {
          // A successful write may have created a new month tab. Merge it into
          // the cached list instead of invalidating, so the next screen render
          // does not need a listMonths round trip.
          await ctx.rememberMonths(Array.from(touchedMonths));
        }
        for (const month of touchedMonths) {
          if (snapshots.has(month)) {
            await ctx.cacheMonth(month, snapshots.get(month));
          } else {
            // Older deployments do not return a snapshot.
            await ctx.loadMonth(month, { force: true, maxAge: 0 });
          }
          // Category rows may have changed; fetch them again when opened.
          await db.clearCategoryItemsForMonth(month);
        }

        if (failure) {
          showToast(ctx.errorText(failure), 'error');
          if (
            failure.code === 'ROW_CHANGED' &&
            ['category', 'details', 'home'].indexOf(state.route) >= 0
          ) {
            render();
          }
          return { ok: false, error: failure, synced: synced };
        }
        if (
          state.route === 'category' &&
          touchedMonths.has(state.categoryMonth) &&
          window.scrollY < 80
        ) {
          render();
        }
        return { ok: true, synced: synced };
      } finally {
        state.flushing = null;
      }
    })();
    return state.flushing;
  },

  errorText(err) {
    if (!err) return ctx.t('error');
    const code = String(err.code || err.message || '');
    const zh = ctx.lang !== 'en';
    const map = {
      SYNC_NOT_CONFIGURED: ctx.t('syncNotConfigured'),
      TEMPLATE_MISSING: ctx.t('templateMissing'),
      FUTURE_DATE: ctx.t('futureDate'),
      INVALID_DATE: ctx.t('invalidDate'),
      INVALID_AMOUNT: ctx.t('invalidAmount'),
      NETWORK: zh ? '网络连接失败' : 'Network connection failed',
      TIMEOUT: zh ? '连接超时，请稍后重试' : 'Connection timed out',
      UNAUTHORIZED: zh ? '同步密码不正确' : 'The sync token is not correct',
      SYNC_TOKEN_NOT_SET: zh ? 'Apps Script 还没有设置同步密码' : 'The Apps Script token has not been set',
      CATEGORY_EXISTS: ctx.t('categoryExists'),
      CATEGORY_NOT_FOUND: zh ? '表格中找不到这个类别' : 'Category not found in the Sheet',
      RESERVED_CATEGORY: zh ? '这个名称不能用作类别' : 'That name cannot be used for a category',
      MISSING_CATEGORY: ctx.t('nameRequired'),
      CATEGORY_TOO_LONG: zh ? '类别名称太长' : 'Category name is too long',
      INVALID_CATEGORY_NAME: zh
        ? '类别名称不能以 = + - @ 开头，也不能包含换行'
        : 'A category name cannot start with = + - @ or contain line breaks',
      MONTH_NOT_FOUND: zh ? '找不到这个月份' : 'Month not found',
      MONTH_MISMATCH: zh ? '日期与月份不一致' : 'The date does not match the month',
      SUMMARY_NOT_FOUND: zh ? '表格布局不完整（找不到 ITEM | AMT）' : 'The Sheet layout is missing the ITEM | AMT summary',
      SUMMARY_ROW_NOT_FOUND: zh ? '类别行与汇总行不一致，请检查表格' : 'The category row and summary row do not match; check the Sheet',
      INVALID_MONTH: zh ? '月份格式不正确' : 'Invalid month',
      INVALID_ROW: zh ? '这笔记录的位置无效' : 'That entry is no longer valid',
      ROW_CHANGED: zh
        ? '表格里的数据已改变，请刷新后重试'
        : 'The Sheet changed; refresh and try again',
      INVALID_ITEM: ctx.t('invalidAmount'),
      MISSING_OP_ID: zh ? '同步数据不完整，请重试' : 'The sync payload is incomplete; try again',
      NO_ITEMS: ctx.t('nothingToSubmit')
    };
    return map[code] || (code ? code : ctx.t('error'));
  }
};

function round2(value) {
  const n = Number(value);
  return isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function applyLanguage() {
  const lang = state.settings.language === 'en' ? 'en' : 'zh';
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  document.title = translate(lang, 'appName');
}

function parseHash() {
  const raw = String(location.hash || '').replace(/^#\/?/, '');
  const split = raw.indexOf('?');
  const name = (split >= 0 ? raw.slice(0, split) : raw).trim();
  return {
    route: SCREENS[name] ? name : 'home',
    params: new URLSearchParams(split >= 0 ? raw.slice(split + 1) : '')
  };
}

function routeFromHash() {
  return parseHash().route;
}

let renderToken = 0;

async function render() {
  const token = ++renderToken;
  const route = routeFromHash();
  state.route = route;
  state.currentMonth = currentMonthKey();
  // The spending screen may be switched to a past month. Do not let that
  // choice leak into the next visit: always start on the current month.
  if (route !== 'spend') state.spendMonth = '';
  if (route === 'category') {
    const params = parseHash().params;
    const month = params.get('month');
    const category = params.get('name');
    if (month) state.categoryMonth = month;
    if (category) state.categoryName = category;
  }
  const root = document.getElementById('app');
  root.replaceChildren(loadingScreen());
  try {
    const node = await SCREENS[route](ctx);
    if (token !== renderToken) return;
    root.replaceChildren(node);
    window.scrollTo(0, 0);
  } catch (err) {
    if (token !== renderToken) return;
    console.error(err);
    root.replaceChildren(errorScreen(err));
  }
}

function loadingScreen() {
  return h(
    'div',
    { class: 'screen loading-screen' },
    h('div', { class: 'spinner', 'aria-hidden': 'true' }),
    h('div', { class: 'loading-text' }, ctx.t('loading'))
  );
}

function errorScreen(err) {
  return h(
    'div',
    { class: 'screen' },
    h('div', { class: 'error-box' },
      h('h1', null, ctx.t('error')),
      h('p', null, ctx.errorText(err)),
      h('button', { class: 'btn primary', type: 'button', onclick: () => ctx.navigate('home') },
        ctx.t('homeBack'))
    )
  );
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', {
        updateViaCache: 'none'
      });
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading || !hadController) return;
        reloading = true;
        location.reload();
      });
      const activate = (worker) => {
        if (!worker) return;
        showToast(ctx.t('updateReady'), 'info');
        worker.postMessage({ type: 'SKIP_WAITING' });
      };
      // A version may already be waiting if the app was closed mid-update.
      if (reg.waiting && navigator.serviceWorker.controller) activate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            activate(worker);
          }
        });
      });
    } catch (err) {
      console.warn('Service worker registration failed', err);
    }
  });
}

async function boot() {
  try {
    const saved = await db.allSettings();
    state.settings = { ...DEFAULTS, ...saved };
  } catch (err) {
    console.error('Could not read IndexedDB settings', err);
    state.settings = { ...DEFAULTS };
  }
  if (state.settings.language !== 'en') state.settings.language = 'zh';
  applyLanguage();

  await ctx.refreshPending();

  if (!location.hash) {
    history.replaceState(null, '', '#/home');
  }
  await render();

  window.addEventListener('hashchange', render);
  const refreshAfterSync = (result) => {
    if (['home', 'details', 'graph'].indexOf(state.route) >= 0) render();
  };

  window.addEventListener('online', async () => {
    state.online = true;
    if (state.failed > 0) await ctx.retryFailedEntries();
    const result = await ctx.flushOutbox();
    refreshAfterSync(result);
  });
  window.addEventListener('offline', () => {
    state.online = false;
    if (['home', 'details', 'graph'].indexOf(state.route) >= 0) render();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.online) {
      ctx.flushOutbox().then(refreshAfterSync);
    }
  });

  registerServiceWorker();

  if (state.online && api.isConfigured(state.settings)) {
    if (state.failed > 0) await ctx.retryFailedEntries();
    ctx.flushOutbox().then((result) => {
      if (
        result &&
        result.ok &&
        result.synced > 0 &&
        ['home', 'details', 'graph'].indexOf(state.route) >= 0
      ) {
        render();
      }
    });
  }
}

boot();
