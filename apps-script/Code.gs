/**
 * 账本 — Google Apps Script backend
 * Bound to the hawker Google Sheet, deployed as a web app:
 *   Execute as: Me
 *   Who has access: Anyone
 *
 * First-time setup (run from the Apps Script editor):
 *   1. setupSync('a-long-random-secret-at-least-12-chars')
 *   2. Optional: installTemplateFromMonth('08/26')
 *   3. Deploy → New deployment → Web app
 *
 * App protocol:
 *   POST text/plain JSON  { token, action, payload }
 *   GET  JSONP            ?action=...&payload=...&token=...&callback=...
 */

const TEMPLATE_NAME = '_Template';
const LOG_NAME = '_Log';
const TOKEN_KEY = 'SYNC_TOKEN';
const RESERVED_NAMES = ['ITEM', 'AMT', '日期', '金额', '做', '用', '赚'];

/* ------------------------------------------------------------------ */
/* One-time setup helpers                                              */
/* ------------------------------------------------------------------ */

function setupSync(token) {
  const value = String(token || '').trim();
  if (value.length < 12) {
    throw new Error('Token must be at least 12 characters.');
  }
  PropertiesService.getScriptProperties().setProperty(TOKEN_KEY, value);
  ensureLogSheet_();
  try {
    SpreadsheetApp.getActive().toast('Sync token saved. Deploy as a web app next.');
  } catch (err) {
    // Toast is unavailable outside the Sheets UI.
  }
  return { ok: true };
}

/**
 * Optional: create a hidden _Template from an existing month tab.
 * Copies the layout, clears receipt data, keeps formulas, and adds the
 * 日期 | 金额 earnings table if missing.
 */
function installTemplateFromMonth(month) {
  const ss = SpreadsheetApp.getActive();
  if (ss.getSheetByName(TEMPLATE_NAME)) {
    throw new Error('_Template already exists. Delete it first if you want to rebuild it.');
  }
  const source = month ? ss.getSheetByName(month) : ss.getActiveSheet();
  if (!source) throw new Error('Source month not found: ' + month);

  const template = source.copyTo(ss);
  template.setName(TEMPLATE_NAME);
  template.showSheet();

  ensureEarningsTable_(template);
  const categories = readCategories_(template);
  const maxRows = template.getMaxRows();
  if (categories.length && maxRows > 1) {
    template.getRange(2, 2, maxRows - 1, categories.length).clearContent();
  }
  const earnings = findEarningsLayout_(template);
  if (earnings && maxRows > 1) {
    template.getRange(2, earnings.dateCol, maxRows - 1, 2).clearContent();
  }
  applyTotalsFormulas_(template);
  template.hideSheet();
  SpreadsheetApp.flush();
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Web app entry points                                               */
/* ------------------------------------------------------------------ */

function doGet(e) {
  const params = (e && e.parameter) || {};
  const callback = safeCallback_(params.callback);
  try {
    assertToken_(params.token);
    const action = params.action || 'ping';
    const payload = params.payload ? JSON.parse(params.payload) : {};
    return respond_({ ok: true, data: route_(action, payload) }, callback);
  } catch (err) {
    return respond_({ ok: false, error: errorMessage_(err) }, callback);
  }
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      throw new Error('EMPTY_BODY');
    }
    const req = JSON.parse(e.postData.contents);
    assertToken_(req.token);
    return respond_({ ok: true, data: route_(req.action, req.payload || {}) }, '');
  } catch (err) {
    return respond_({ ok: false, error: errorMessage_(err) }, '');
  }
}

function respond_(obj, callback) {
  const json = JSON.stringify(obj);
  if (callback) {
    return ContentService
      .createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService
    .createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

function route_(action, payload) {
  switch (action) {
    case 'ping': return { pong: true, now: new Date().toISOString() };
    case 'listMonths': return listMonths_();
    case 'ensureMonth': return ensureMonth_(payload.month);
    case 'getMonth': return getMonth_(payload.month);
    case 'appendSpending': return appendSpending_(payload);
    case 'getCategory': return getCategory_(payload.month, payload.category);
    case 'updateSpending': return updateSpending_(payload);
    case 'deleteSpending': return deleteSpending_(payload);
    case 'upsertEarning': return upsertEarning_(payload);
    case 'addCategory': return addCategory_(payload);
    case 'removeCategory': return removeCategory_(payload);
    default: throw new Error('UNKNOWN_ACTION: ' + action);
  }
}

function assertToken_(token) {
  const expected = PropertiesService.getScriptProperties().getProperty(TOKEN_KEY);
  if (!expected) throw new Error('SYNC_TOKEN_NOT_SET');
  if (String(token || '') !== expected) throw new Error('UNAUTHORIZED');
}

function safeCallback_(cb) {
  return /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(String(cb || '')) ? String(cb) : '';
}

function errorMessage_(err) {
  return (err && err.message) ? err.message : String(err);
}

function getSs_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

/* ------------------------------------------------------------------ */
/* Month tabs                                                         */
/* ------------------------------------------------------------------ */

function listMonths_() {
  const months = getSs_().getSheets()
    .map(function (sheet) { return sheet.getName(); })
    .filter(isValidMonth_)
    .sort(function (a, b) { return monthSortKey_(b) - monthSortKey_(a); });
  return { months: months };
}

function isValidMonth_(name) {
  const m = String(name || '').match(/^(\d{2})\/(\d{2})$/);
  if (!m) return false;
  const month = Number(m[1]);
  return month >= 1 && month <= 12;
}

function monthSortKey_(name) {
  const m = String(name).match(/^(\d{2})\/(\d{2})$/);
  return (2000 + Number(m[2])) * 100 + Number(m[1]);
}

function getMonth_(month) {
  validateMonth_(month);
  const sheet = getSs_().getSheetByName(month);
  if (!sheet) {
    const template = getSs_().getSheetByName(TEMPLATE_NAME);
    return {
      missing: true,
      month: month,
      categories: template ? readCategories_(template) : [],
      summary: template ? readSummary_(template) : [],
      totals: { earn: 0, spend: 0, profit: 0 },
      earnings: []
    };
  }
  return readMonth_(sheet);
}

function ensureMonth_(month) {
  validateMonth_(month);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const result = ensureMonthUnlocked_(month);
    SpreadsheetApp.flush();
    const sheet = getSs_().getSheetByName(month);
    result.snapshot = sheet ? readMonth_(sheet) : null;
    return result;
  } finally {
    lock.releaseLock();
  }
}

function ensureMonthUnlocked_(month) {
  const ss = getSs_();
  let sheet = ss.getSheetByName(month);
  let created = false;
  if (!sheet) {
    const template = ss.getSheetByName(TEMPLATE_NAME);
    if (!template) throw new Error('TEMPLATE_MISSING');
    sheet = template.copyTo(ss);
    sheet.setName(month);
    sheet.showSheet();
    created = true;
  }
  // ensureEarningsTable_ also rebuilds the totals formulas.
  ensureEarningsTable_(sheet);
  // Callers write first, then flush once before returning their snapshot.
  return { month: month, created: created };
}

function readMonth_(sheet) {
  return {
    missing: false,
    month: sheet.getName(),
    categories: readCategories_(sheet),
    summary: readSummary_(sheet),
    totals: readTotals_(sheet),
    earnings: readEarnings_(sheet)
  };
}

// A snapshot is only a convenience for the app. Never let a read problem turn
// a write that already succeeded into an error response.
function snapshot_(sheet) {
  try {
    return readMonth_(sheet);
  } catch (err) {
    return null;
  }
}

function validateMonth_(month) {
  if (!isValidMonth_(month)) {
    throw new Error('INVALID_MONTH');
  }
}

/* ------------------------------------------------------------------ */
/* Reading the sheet                                                  */
/* ------------------------------------------------------------------ */

function readCategories_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const values = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const categories = [];
  for (let i = 1; i < values.length; i++) {
    const value = String(values[i] || '').trim();
    if (!value) break;
    if (value === 'ITEM' || value === 'AMT' || value === '日期' || value === '金额') break;
    categories.push(value);
  }
  return categories;
}

function findSummaryLayout_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const values = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  for (let i = 1; i < values.length - 1; i++) {
    if (String(values[i] || '').trim() === 'ITEM' && String(values[i + 1] || '').trim() === 'AMT') {
      return { itemCol: i + 1, amtCol: i + 2 };
    }
  }
  return null;
}

function findEarningsLayout_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const values = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  for (let i = 0; i < values.length - 1; i++) {
    if (String(values[i] || '').trim() === '日期' && String(values[i + 1] || '').trim() === '金额') {
      return { dateCol: i + 1, amountCol: i + 2 };
    }
  }
  return null;
}

function readSummary_(sheet) {
  const layout = findSummaryLayout_(sheet);
  if (!layout) return [];
  const lastRow = Math.max(sheet.getLastRow(), 1);
  if (lastRow < 2) return [];
  const values = sheet.getRange(2, layout.itemCol, lastRow - 1, 2).getValues();
  const out = [];
  for (let i = 0; i < values.length; i++) {
    const name = String(values[i][0] || '').trim();
    if (!name) break;
    if (name === '做' || name === '用' || name === '赚') break;
    out.push({ name: name, amount: number_(values[i][1]) });
  }
  return out;
}

function readTotals_(sheet) {
  const layout = findSummaryLayout_(sheet);
  if (!layout) return { earn: 0, spend: 0, profit: 0 };
  const lastRow = Math.max(sheet.getLastRow(), 1);
  if (lastRow < 2) return { earn: 0, spend: 0, profit: 0 };
  const labels = sheet.getRange(2, layout.itemCol, lastRow - 1, 1).getValues();
  const amounts = sheet.getRange(2, layout.amtCol, lastRow - 1, 1).getValues();
  const map = {};
  for (let i = 0; i < labels.length; i++) {
    const label = String(labels[i][0] || '').trim();
    if (label === '做' || label === '用' || label === '赚') {
      map[label] = number_(amounts[i][0]);
    }
  }
  return {
    earn: map['做'] || 0,
    spend: map['用'] || 0,
    profit: map['赚'] || 0
  };
}

function readEarnings_(sheet) {
  const layout = findEarningsLayout_(sheet);
  if (!layout) return [];
  const lastRow = Math.max(sheet.getLastRow(), 1);
  if (lastRow < 2) return [];
  const values = sheet.getRange(2, layout.dateCol, lastRow - 1, 2).getValues();
  const out = [];
  for (let i = 0; i < values.length; i++) {
    const key = dateKey_(values[i][0]);
    if (!key) continue;
    out.push({ date: key, amount: number_(values[i][1]) });
  }
  out.sort(function (a, b) {
    return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
  });
  return out;
}

function number_(value) {
  const n = Number(value);
  return isFinite(n) ? n : 0;
}

function dateKey_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  if (typeof value === 'number' && isFinite(value)) {
    const ms = Math.round((value - 25569) * 86400 * 1000);
    return Utilities.formatDate(new Date(ms), 'UTC', 'yyyy-MM-dd');
  }
  const s = String(value || '').trim();
  if (!s) return '';
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    return year + '-' + pad2_(Number(m[2])) + '-' + pad2_(Number(m[1]));
  }
  m = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (m) {
    return new Date().getFullYear() + '-' + pad2_(Number(m[2])) + '-' + pad2_(Number(m[1]));
  }
  return '';
}

function parseIsoDate_(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error('INVALID_DATE');
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    throw new Error('INVALID_DATE');
  }
  return date;
}

function todayKey_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function pad2_(n) {
  return (n < 10 ? '0' : '') + n;
}

function columnLetter_(col) {
  let result = '';
  while (col > 0) {
    const mod = (col - 1) % 26;
    result = String.fromCharCode(65 + mod) + result;
    col = Math.floor((col - 1) / 26);
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Earnings table + totals                                            */
/* ------------------------------------------------------------------ */

function ensureEarningsTable_(sheet) {
  let layout = findEarningsLayout_(sheet);
  if (layout) {
    applyTotalsFormulas_(sheet);
    return layout;
  }
  const summary = findSummaryLayout_(sheet);
  if (!summary) throw new Error('SUMMARY_NOT_FOUND');

  const dateCol = summary.amtCol + 2;
  const amountCol = dateCol + 1;
  const maxCols = sheet.getMaxColumns();
  if (maxCols < amountCol) {
    sheet.insertColumnsAfter(maxCols, amountCol - maxCols);
  }
  const headers = sheet.getRange(1, dateCol, 1, 2);
  headers.setValues([['日期', '金额']]);
  headers.setFontWeight('bold');
  headers.setBackground('#fff2cc');
  headers.setHorizontalAlignment('center');
  if (sheet.getMaxRows() > 1) {
    sheet.getRange(2, dateCol, sheet.getMaxRows() - 1, 1).setNumberFormat('dd/mm');
  }
  sheet.setColumnWidth(dateCol, 90);
  sheet.setColumnWidth(amountCol, 90);

  layout = { dateCol: dateCol, amountCol: amountCol };
  applyTotalsFormulas_(sheet);
  return layout;
}

function applyTotalsFormulas_(sheet) {
  const summary = findSummaryLayout_(sheet);
  if (!summary) return;

  const lastRow = Math.max(sheet.getLastRow(), 2);
  const labels = sheet.getRange(2, summary.itemCol, lastRow - 1, 1).getValues();
  let lastCategoryRow = 1;
  const totalRows = {};

  for (let i = 0; i < labels.length; i++) {
    const label = String(labels[i][0] || '').trim();
    const row = i + 2;
    if (label === '做' || label === '用' || label === '赚') {
      totalRows[label] = row;
      continue;
    }
    if (label && lastCategoryRow === row - 1) {
      lastCategoryRow = row;
    }
  }

  const amtLetter = columnLetter_(summary.amtCol);
  if (lastCategoryRow >= 2 && totalRows['用']) {
    sheet.getRange(totalRows['用'], summary.amtCol).setFormula(
      '=SUM(' + amtLetter + '2:' + amtLetter + lastCategoryRow + ')'
    );
  }

  const earnings = findEarningsLayout_(sheet);
  if (totalRows['做'] && earnings) {
    const earnLetter = columnLetter_(earnings.amountCol);
    sheet.getRange(totalRows['做'], summary.amtCol).setFormula(
      '=SUM(' + earnLetter + '2:' + earnLetter + ')'
    );
  }

  if (totalRows['做'] && totalRows['用'] && totalRows['赚']) {
    const earnCell = sheet.getRange(totalRows['做'], summary.amtCol).getA1Notation();
    const spendCell = sheet.getRange(totalRows['用'], summary.amtCol).getA1Notation();
    sheet.getRange(totalRows['赚'], summary.amtCol).setFormula('=' + earnCell + '-' + spendCell);
  }
}

function normalizeEarningsTable_(sheet) {
  const layout = findEarningsLayout_(sheet);
  if (!layout) return;
  const entries = readEarnings_(sheet);
  const maxRows = sheet.getMaxRows();
  if (maxRows > 1) {
    sheet.getRange(2, layout.dateCol, maxRows - 1, 2).clearContent();
  }
  if (!entries.length) return;
  const values = entries.map(function (entry) {
    return [parseIsoDate_(entry.date), entry.amount];
  });
  ensureRow_(sheet, values.length + 1);
  sheet.getRange(2, layout.dateCol, values.length, 2).setValues(values);
  sheet.getRange(2, layout.dateCol, values.length, 1).setNumberFormat('dd/mm');
}

/* ------------------------------------------------------------------ */
/* Spending                                                           */
/* ------------------------------------------------------------------ */

function appendSpending_(payload) {
  const month = payload.month;
  const items = payload.items || [];
  validateMonth_(month);
  if (!items.length) throw new Error('NO_ITEMS');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    ensureMonthUnlocked_(month);
    const sheet = getSs_().getSheetByName(month);
    const log = ensureLogSheet_();
    const categories = readCategories_(sheet);

    // Validate the whole receipt before writing anything, so a bad item can
    // never leave a half-applied submit that later looks "failed".
    const pending = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const opId = String(item.opId || '');
      if (!opId) throw new Error('MISSING_OP_ID');
      if (isLogged_(log, opId)) continue;

      const category = String(item.category || '').trim();
      const amount = Number(item.amount);
      if (!category || !isFinite(amount) || amount <= 0) {
        throw new Error('INVALID_ITEM');
      }
      const index = categories.indexOf(category);
      if (index < 0) throw new Error('CATEGORY_NOT_FOUND: ' + category);
      pending.push({ opId: opId, category: category, amount: amount, col: index + 2 });
    }

    let appended = 0;
    for (let i = 0; i < pending.length; i++) {
      const item = pending[i];
      const row = nextEmptyRow_(sheet, item.col);
      ensureRow_(sheet, row);
      sheet.getRange(row, item.col).setValue(item.amount);
      logOp_(log, item.opId, 'appendSpending', month, item.category + '=' + item.amount);
      appended++;
    }

    // The totals formulas were installed by ensureMonthUnlocked_. Their SUMs
    // recalculate from the appended values, so one flush is enough; returning
    // a snapshot lets the app skip a follow-up getMonth round trip.
    SpreadsheetApp.flush();
    return { appended: appended, snapshot: snapshot_(sheet) };
  } finally {
    lock.releaseLock();
  }
}

function round2_(value) {
  return Math.round(Number(value) * 100) / 100;
}

function categoryColumn_(sheet, category) {
  const name = String(category || '').trim();
  const index = readCategories_(sheet).indexOf(name);
  if (index < 0) throw new Error('CATEGORY_NOT_FOUND');
  return index + 2;
}

function getCategory_(month, category) {
  validateMonth_(month);
  const name = String(category || '').trim();
  if (!name) throw new Error('MISSING_CATEGORY');

  const sheet = getSs_().getSheetByName(month);
  if (!sheet) {
    return {
      missing: true,
      month: month,
      category: name,
      items: [],
      total: 0,
      count: 0
    };
  }

  const col = categoryColumn_(sheet, name);
  const lastRow = Math.max(sheet.getLastRow(), 1);
  const items = [];
  if (lastRow >= 2) {
    const values = sheet.getRange(2, col, lastRow - 1, 1).getValues();
    for (let i = 0; i < values.length; i++) {
      const raw = values[i][0];
      if (raw === '' || raw === null || raw === undefined) continue;
      const amount = Number(raw);
      if (!isFinite(amount) || amount <= 0) continue;
      items.push({ row: i + 2, amount: round2_(amount) });
    }
  }

  const total = items.reduce(function (sum, item) { return sum + item.amount; }, 0);
  return {
    missing: false,
    month: month,
    category: name,
    items: items,
    total: round2_(total),
    count: items.length
  };
}

function updateSpending_(payload) {
  const month = payload.month;
  const category = String(payload.category || '').trim();
  const opId = String(payload.opId || '');
  const row = Number(payload.row);
  const amount = Number(payload.amount);
  const expected = Number(payload.expected);

  validateMonth_(month);
  if (!category) throw new Error('MISSING_CATEGORY');
  if (!opId) throw new Error('MISSING_OP_ID');
  if (!isFinite(row) || row < 2 || Math.floor(row) !== row) throw new Error('INVALID_ROW');
  if (!isFinite(amount) || amount <= 0) throw new Error('INVALID_AMOUNT');
  if (!isFinite(expected) || expected <= 0) throw new Error('INVALID_ROW');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    ensureMonthUnlocked_(month);
    const sheet = getSs_().getSheetByName(month);
    const log = ensureLogSheet_();
    if (isLogged_(log, opId)) return { skipped: true, snapshot: snapshot_(sheet) };

    const col = categoryColumn_(sheet, category);
    if (row > sheet.getMaxRows()) throw new Error('ROW_CHANGED');
    const current = Number(sheet.getRange(row, col).getValue());
    if (!isFinite(current) || Math.abs(round2_(current) - round2_(expected)) > 0.001) {
      throw new Error('ROW_CHANGED');
    }

    sheet.getRange(row, col).setValue(round2_(amount));
    logOp_(log, opId, 'updateSpending', month, category + '=' + row + ':' + expected + '->' + amount);
    SpreadsheetApp.flush();
    return {
      ok: true,
      month: month,
      category: category,
      row: row,
      amount: round2_(amount),
      snapshot: snapshot_(sheet)
    };
  } finally {
    lock.releaseLock();
  }
}

function deleteSpending_(payload) {
  const month = payload.month;
  const category = String(payload.category || '').trim();
  const opId = String(payload.opId || '');
  const row = Number(payload.row);
  const expected = Number(payload.expected);

  validateMonth_(month);
  if (!category) throw new Error('MISSING_CATEGORY');
  if (!opId) throw new Error('MISSING_OP_ID');
  if (!isFinite(row) || row < 2 || Math.floor(row) !== row) throw new Error('INVALID_ROW');
  if (!isFinite(expected) || expected <= 0) throw new Error('INVALID_ROW');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    ensureMonthUnlocked_(month);
    const sheet = getSs_().getSheetByName(month);
    const log = ensureLogSheet_();
    if (isLogged_(log, opId)) return { skipped: true, snapshot: snapshot_(sheet) };

    const col = categoryColumn_(sheet, category);
    if (row > sheet.getMaxRows()) throw new Error('ROW_CHANGED');
    const current = Number(sheet.getRange(row, col).getValue());
    if (!isFinite(current) || Math.abs(round2_(current) - round2_(expected)) > 0.001) {
      throw new Error('ROW_CHANGED');
    }

    sheet.getRange(row, col).clearContent();
    logOp_(log, opId, 'deleteSpending', month, category + '=' + row + ':' + expected);
    SpreadsheetApp.flush();
    return {
      ok: true,
      month: month,
      category: category,
      row: row,
      deleted: round2_(expected),
      snapshot: snapshot_(sheet)
    };
  } finally {
    lock.releaseLock();
  }
}

function nextEmptyRow_(sheet, col) {
  const maxRows = sheet.getMaxRows();
  if (maxRows < 2) return 2;
  const values = sheet.getRange(2, col, maxRows - 1, 1).getValues();
  let last = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i][0];
    if (value !== '' && value !== null && value !== undefined) {
      last = i + 1;
    }
  }
  return last + 2;
}

function ensureRow_(sheet, row) {
  const maxRows = sheet.getMaxRows();
  if (row > maxRows) {
    sheet.insertRowsAfter(maxRows, row - maxRows);
  }
}

/* ------------------------------------------------------------------ */
/* Earnings                                                           */
/* ------------------------------------------------------------------ */

function earningNext_(mode, existing, amount, before) {
  const eps = 0.005;
  if (mode === 'sum') {
    // A retry of a sum that already reached the Sheet has exactly
    // before + amount in the cell. Treat that as already applied.
    if (
      before !== null &&
      isFinite(before) &&
      Math.abs(existing - (before + amount)) < eps
    ) {
      return { skip: true, next: existing };
    }
    return { skip: false, next: existing + amount };
  }
  if (Math.abs(existing - amount) < eps) {
    return { skip: true, next: existing };
  }
  return { skip: false, next: amount };
}

function upsertEarning_(payload) {
  const month = payload.month;
  const opId = String(payload.opId || '');
  const date = String(payload.date || '');
  const amount = Number(payload.amount);
  const mode = payload.mode === 'sum' ? 'sum' : 'replace';
  let before = null;
  if (payload.before !== undefined && payload.before !== null && payload.before !== '') {
    before = Number(payload.before);
    if (!isFinite(before) || before < 0) before = null;
  }

  validateMonth_(month);
  if (!opId) throw new Error('MISSING_OP_ID');
  if (!isFinite(amount) || amount <= 0) throw new Error('INVALID_AMOUNT');

  const dateObj = parseIsoDate_(date);
  const dateMonth = pad2_(dateObj.getMonth() + 1) + '/' + String(dateObj.getFullYear()).slice(2);
  if (dateMonth !== month) throw new Error('MONTH_MISMATCH');

  const today = parseIsoDate_(todayKey_());
  if (dateObj.getTime() > today.getTime()) throw new Error('FUTURE_DATE');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    ensureMonthUnlocked_(month);
    const sheet = getSs_().getSheetByName(month);
    const log = ensureLogSheet_();
    if (isLogged_(log, opId)) {
      return { skipped: true, snapshot: snapshot_(sheet) };
    }

    const layout = findEarningsLayout_(sheet);
    if (!layout) throw new Error('EARNINGS_TABLE_MISSING');
    const lastRow = Math.max(sheet.getLastRow(), 1);
    let foundRow = 0;
    let existing = 0;

    if (lastRow >= 2) {
      const values = sheet.getRange(2, layout.dateCol, lastRow - 1, 2).getValues();
      for (let i = 0; i < values.length; i++) {
        if (dateKey_(values[i][0]) === date) {
          foundRow = i + 2;
          existing = number_(values[i][1]);
          break;
        }
      }
    }

    // Only a retry may use the "already applied" shortcut; a first attempt
    // must always honour the user's sum.
    const decision = earningNext_(
      mode,
      existing,
      amount,
      payload.retry === true ? before : null
    );
    if (decision.skip) {
      logOp_(log, opId, 'upsertEarning', month, date + '=' + amount + '/' + mode + ' (already applied)');
      SpreadsheetApp.flush();
      return {
        ok: true,
        skipped: true,
        date: date,
        mode: mode,
        snapshot: snapshot_(sheet)
      };
    }

    if (foundRow) {
      sheet.getRange(foundRow, layout.amountCol).setValue(decision.next);
    } else {
      const row = nextEmptyRow_(sheet, layout.dateCol);
      ensureRow_(sheet, row);
      sheet.getRange(row, layout.dateCol).setValue(dateObj).setNumberFormat('dd/mm');
      sheet.getRange(row, layout.amountCol).setValue(decision.next);
    }

    // Record the operation as soon as the cells are written, before the
    // cosmetic sort, so a retry can never add the amount a second time.
    logOp_(log, opId, 'upsertEarning', month, date + '=' + amount + '/' + mode);

    if (!foundRow) {
      try {
        const endRow = Math.max(sheet.getLastRow(), 2);
        if (endRow > 2) {
          sheet.getRange(2, layout.dateCol, endRow - 1, 2)
            .sort({ column: 1, ascending: true });
        }
      } catch (err) {
        // Sorting is cosmetic; the app sorts earnings when it reads them.
      }
    }

    SpreadsheetApp.flush();
    return { ok: true, date: date, mode: mode, snapshot: snapshot_(sheet) };
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ */
/* Categories                                                         */
/* ------------------------------------------------------------------ */

function addCategory_(payload) {
  const month = payload.month;
  const opId = String(payload.opId || '');
  const name = String(payload.name || '').trim();
  const scope = payload.scope === 'future' ? 'future' : 'current';

  validateMonth_(month);
  validateCategoryName_(name);
  if (!opId) throw new Error('MISSING_OP_ID');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const log = ensureLogSheet_();
    if (isLogged_(log, opId)) return { skipped: true };

    ensureMonthUnlocked_(month);
    const sheet = getSs_().getSheetByName(month);
    const currentCategories = readCategories_(sheet);
    if (currentCategories.indexOf(name) >= 0) throw new Error('CATEGORY_EXISTS');

    let template = null;
    if (scope === 'future') {
      template = getSs_().getSheetByName(TEMPLATE_NAME);
      if (!template) throw new Error('TEMPLATE_MISSING');
      if (readCategories_(template).indexOf(name) >= 0) throw new Error('CATEGORY_EXISTS');
    }

    applyAddCategory_(sheet, name);
    if (template) applyAddCategory_(template, name);

    logOp_(log, opId, 'addCategory', month, name + '/' + scope);
    SpreadsheetApp.flush();
    return { ok: true, name: name, scope: scope, snapshot: snapshot_(sheet) };
  } finally {
    lock.releaseLock();
  }
}

function applyAddCategory_(sheet, name) {
  const categories = readCategories_(sheet);
  if (categories.indexOf(name) >= 0) throw new Error('CATEGORY_EXISTS');

  const summary = findSummaryLayout_(sheet);
  if (!summary) throw new Error('SUMMARY_NOT_FOUND');

  const lastCategoryCol = 1 + categories.length;
  const newCol = lastCategoryCol + 1;
  sheet.insertColumnAfter(lastCategoryCol);

  const srcRange = sheet.getRange(1, lastCategoryCol, sheet.getMaxRows(), 1);
  const dstRange = sheet.getRange(1, newCol, sheet.getMaxRows(), 1);
  srcRange.copyTo(dstRange, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  sheet.getRange(1, newCol).setValue(name);
  sheet.setColumnWidth(newCol, sheet.getColumnWidth(lastCategoryCol));

  const summaryAfter = findSummaryLayout_(sheet);
  if (!summaryAfter) throw new Error('SUMMARY_NOT_FOUND');
  const lastRow = Math.max(sheet.getLastRow(), 2);
  const labels = sheet.getRange(2, summaryAfter.itemCol, lastRow - 1, 1).getValues();
  let lastCategorySummaryRow = 1;
  for (let i = 0; i < labels.length; i++) {
    const label = String(labels[i][0] || '').trim();
    if (label === '做' || label === '用' || label === '赚') continue;
    if (label && lastCategorySummaryRow === i + 1) {
      lastCategorySummaryRow = i + 2;
    }
  }

  const newSummaryRow = lastCategorySummaryRow + 1;
  sheet.insertRowAfter(lastCategorySummaryRow);
  const srcSummary = sheet.getRange(lastCategorySummaryRow, summaryAfter.itemCol, 1, 2);
  const dstSummary = sheet.getRange(newSummaryRow, summaryAfter.itemCol, 1, 2);
  srcSummary.copyTo(dstSummary, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  sheet.getRange(newSummaryRow, summaryAfter.itemCol).setValue(name);
  const colLetter = columnLetter_(newCol);
  sheet.getRange(newSummaryRow, summaryAfter.amtCol).setFormula(
    '=SUM(' + colLetter + '2:' + colLetter + ')'
  );

  normalizeEarningsTable_(sheet);
  applyTotalsFormulas_(sheet);
}

function removeCategory_(payload) {
  const month = payload.month;
  const opId = String(payload.opId || '');
  const name = String(payload.name || '').trim();
  const scope = payload.scope === 'future' ? 'future' : 'current';

  validateMonth_(month);
  if (!opId) throw new Error('MISSING_OP_ID');
  if (!name) throw new Error('MISSING_CATEGORY');

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const log = ensureLogSheet_();
    if (isLogged_(log, opId)) return { skipped: true };

    const sheet = getSs_().getSheetByName(month);
    let template = null;
    if (scope === 'future') {
      template = getSs_().getSheetByName(TEMPLATE_NAME);
      if (!template) throw new Error('TEMPLATE_MISSING');
    }

    if (sheet) {
      if (readCategories_(sheet).indexOf(name) < 0) throw new Error('CATEGORY_NOT_FOUND');
    } else if (scope !== 'future') {
      throw new Error('MONTH_NOT_FOUND');
    }

    if (template && readCategories_(template).indexOf(name) < 0) {
      throw new Error('CATEGORY_NOT_FOUND');
    }

    if (sheet) applyRemoveCategory_(sheet, name);
    if (template) applyRemoveCategory_(template, name);

    logOp_(log, opId, 'removeCategory', month, name + '/' + scope);
    SpreadsheetApp.flush();
    return { ok: true, name: name, scope: scope, snapshot: sheet ? snapshot_(sheet) : null };
  } finally {
    lock.releaseLock();
  }
}

function applyRemoveCategory_(sheet, name) {
  const categories = readCategories_(sheet);
  const index = categories.indexOf(name);
  if (index < 0) throw new Error('CATEGORY_NOT_FOUND');

  const col = index + 2;
  sheet.deleteColumn(col);

  const summary = findSummaryLayout_(sheet);
  if (!summary) throw new Error('SUMMARY_NOT_FOUND');
  const lastRow = Math.max(sheet.getLastRow(), 2);
  const labels = sheet.getRange(2, summary.itemCol, lastRow - 1, 1).getValues();
  let rowToDelete = 0;
  for (let i = 0; i < labels.length; i++) {
    if (String(labels[i][0] || '').trim() === name) {
      rowToDelete = i + 2;
      break;
    }
  }
  if (!rowToDelete) throw new Error('SUMMARY_ROW_NOT_FOUND');

  sheet.deleteRow(rowToDelete);
  normalizeEarningsTable_(sheet);
  applyTotalsFormulas_(sheet);
}

function validateCategoryName_(name) {
  if (!name) throw new Error('MISSING_CATEGORY');
  if (name.length > 30) throw new Error('CATEGORY_TOO_LONG');
  if (RESERVED_NAMES.indexOf(name) >= 0) throw new Error('RESERVED_CATEGORY');
  // Prevent a typed name from being interpreted as a spreadsheet formula
  // or from breaking the one-cell-per-column layout.
  if (/^[=+\-@]/.test(name) || /[\n\r\t]/.test(name)) {
    throw new Error('INVALID_CATEGORY_NAME');
  }
}

/* ------------------------------------------------------------------ */
/* Idempotency log                                                    */
/* ------------------------------------------------------------------ */

function ensureLogSheet_() {
  const ss = getSs_();
  let log = ss.getSheetByName(LOG_NAME);
  if (!log) {
    log = ss.insertSheet(LOG_NAME);
    log.getRange(1, 1, 1, 5).setValues([['opId', 'time', 'action', 'month', 'result']]);
    log.getRange(1, 1, 1, 5).setFontWeight('bold');
  }
  log.hideSheet();
  return log;
}

function isLogged_(log, opId) {
  return !!log.getRange('A:A').createTextFinder(opId).matchEntireCell(true).findNext();
}

function logOp_(log, opId, action, month, result) {
  log.appendRow([opId, new Date(), action, month, result]);
}



