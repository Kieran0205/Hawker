// Unit checks for the pure helpers in apps-script/Code.gs.
// Run: node scripts/unit.mjs

import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile('apps-script/Code.gs', 'utf8');

function formatInZone(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const pick = (type) => parts.find((part) => part.type === type).value;
  return pick('year') + '-' + pick('month') + '-' + pick('day');
}

const context = vm.createContext({
  console,
  Date,
  Math,
  Number,
  String,
  RegExp,
  JSON,
  isFinite,
  Session: {
    getScriptTimeZone: () => 'Asia/Singapore'
  },
  Utilities: {
    formatDate: (date, timeZone) => formatInZone(date, timeZone)
  }
});

vm.runInContext(
  source +
    '\n;globalThis.__test = {' +
    ' monthSortKey_, dateKey_, parseIsoDate_, columnLetter_, safeCallback_,' +
    ' validateCategoryName_, validateMonth_, earningNext_' +
    ' };',
  context,
  { filename: 'Code.gs' }
);

const api = context.__test;
const results = [];

function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, error: err && err.message });
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function expectThrow(fn, message) {
  let threw = false;
  try {
    fn();
  } catch (err) {
    threw = true;
  }
  assert(threw, message);
}

check('month sort order', () => {
  assert(api.monthSortKey_('12/26') > api.monthSortKey_('11/26'), 'December after November');
  assert(api.monthSortKey_('01/27') > api.monthSortKey_('12/26'), 'January after December');
  assert(api.monthSortKey_('10/26') > api.monthSortKey_('09/26'), 'two-digit month');
});

check('month validation', () => {
  api.validateMonth_('12/26');
  api.validateMonth_('01/27');
  expectThrow(() => api.validateMonth_('2026-12'), 'reject ISO month');
  expectThrow(() => api.validateMonth_('13/26'), 'reject non-two-digit');
  expectThrow(() => api.validateMonth_(''), 'reject empty');
});

check('earning retry reconciliation', () => {
  let r = api.earningNext_('sum', 0, 600, 0);
  assert(!r.skip && r.next === 600, 'first sum adds');

  r = api.earningNext_('sum', 600, 600, 0);
  assert(r.skip, 'retry of an applied sum is skipped');

  r = api.earningNext_('sum', 600, 600, 600);
  assert(!r.skip && r.next === 1200, 'a second legitimate sum still adds');

  r = api.earningNext_('sum', 700, 600, 0);
  assert(!r.skip && r.next === 1300, 'adds on top of another write');

  r = api.earningNext_('replace', 600, 600, null);
  assert(r.skip, 'replace retry of the same amount is skipped');

  r = api.earningNext_('replace', 500, 600, null);
  assert(!r.skip && r.next === 600, 'replace sets the new amount');
});

check('column letters', () => {
  assert(api.columnLetter_(1) === 'A', 'A');
  assert(api.columnLetter_(2) === 'B', 'B');
  assert(api.columnLetter_(26) === 'Z', 'Z');
  assert(api.columnLetter_(27) === 'AA', 'AA');
  assert(api.columnLetter_(28) === 'AB', 'AB');
  assert(api.columnLetter_(31) === 'AE', 'AE');
});

check('JSONP callback validation', () => {
  assert(api.safeCallback_('__zhangben_cb_1') === '__zhangben_cb_1', 'accept identifier');
  assert(api.safeCallback_('alert(1)') === '', 'reject call expression');
  assert(api.safeCallback_('1abc') === '', 'reject leading digit');
  assert(api.safeCallback_('') === '', 'reject empty');
});

check('ISO date parsing', () => {
  const date = api.parseIsoDate_('2024-02-29');
  assert(date.getFullYear() === 2024 && date.getDate() === 29, 'leap day');
  expectThrow(() => api.parseIsoDate_('2026-02-29'), 'reject non-leap day');
  expectThrow(() => api.parseIsoDate_('2026-13-01'), 'reject month 13');
  expectThrow(() => api.parseIsoDate_('03/12'), 'reject DD/MM string');
});

check('sheet date keys', () => {
  assert(api.dateKey_(new Date(2026, 11, 3)) === '2026-12-03', 'Date object');
  assert(api.dateKey_(46310) === '2026-10-15', 'serial date');
  assert(api.dateKey_('03/12') === '2026-12-03', 'DD/MM uses current year');
  assert(api.dateKey_('2026-12-03') === '2026-12-03', 'ISO string');
});

check('category name validation', () => {
  api.validateCategoryName_('测试');
  api.validateCategoryName_('麦（工钱）');
  expectThrow(() => api.validateCategoryName_('=SUM(A1)'), 'reject formula');
  expectThrow(() => api.validateCategoryName_('+1'), 'reject plus');
  expectThrow(() => api.validateCategoryName_('a\nb'), 'reject newline');
  expectThrow(() => api.validateCategoryName_('做'), 'reject reserved');
  expectThrow(() => api.validateCategoryName_(''), 'reject empty');
});

const failed = results.filter((item) => !item.ok);
console.log(JSON.stringify({ results, failed: failed.length }, null, 2));
process.exit(failed.length ? 1 : 0);
