// End-to-end browser test against scripts/mock-server.mjs.
// Run: node scripts/e2e.mjs

import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const appBase = process.argv[2] || 'http://127.0.0.1:8123/';
const chrome = process.argv[3] || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9334;
const mockPort = 8125;
const mockUrl = `http://127.0.0.1:${mockPort}/exec`;

const profile = await mkdtemp(path.join(tmpdir(), 'zhangben-e2e-'));
const outDir = path.resolve('scripts/out');
await mkdir(outDir, { recursive: true });

const mock = spawn(process.execPath, ['scripts/mock-server.mjs', String(mockPort)], {
  cwd: process.cwd(),
  stdio: 'ignore'
});
process.on('exit', () => {
  try {
    mock.kill();
  } catch (err) {
    // already gone
  }
});

for (let i = 0; i < 60; i++) {
  try {
    const response = await fetch(
      `${mockUrl}?token=test-token-1234&action=ping&callback=cb`
    );
    if (response.ok) break;
  } catch (err) {
    // not ready yet
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
}

const child = spawn(chrome, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--remote-debugging-port=' + port,
  '--user-data-dir=' + profile,
  '--window-size=390,844',
  appBase + '#/setup'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await response.json();
      const page = list.find(
        (item) => item.type === 'page' && item.url && item.url.indexOf('127.0.0.1') >= 0
      );
      if (page) return page;
    } catch (err) {
      // still starting
    }
    await sleep(250);
  }
  throw new Error('Chrome DevTools endpoint not available');
}

const target = await getTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve);
  ws.addEventListener('error', reject);
});

let id = 0;
const pending = new Map();
const errors = [];
const logs = [];

ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
    return;
  }
  if (message.method === 'Runtime.exceptionThrown') {
    const detail = message.params.exceptionDetails;
    errors.push(detail.exception?.description || detail.text || 'exception');
  }
  if (message.method === 'Log.entryAdded') {
    const entry = message.params.entry;
    if (entry.level === 'error') errors.push(entry.text);
    else logs.push(entry.level + ': ' + entry.text);
  }
  if (message.method === 'Runtime.consoleAPICalled') {
    const text = message.params.args
      .map((arg) => arg.value ?? arg.description ?? '')
      .join(' ');
    logs.push(message.params.type + ': ' + text);
    if (message.params.type === 'error') errors.push(text);
  }
});

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const messageId = ++id;
    pending.set(messageId, { resolve, reject });
    ws.send(JSON.stringify({ id: messageId, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(
      (result.exceptionDetails.text || 'evaluate failed') + ' :: ' + expression
    );
  }
  return result.result.value;
}

async function waitFor(expression, timeout = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      if (await evaluate(expression)) return true;
    } catch (err) {
      // keep waiting
    }
    await sleep(200);
  }
  throw new Error('Timed out waiting for: ' + expression);
}

async function text() {
  return evaluate('document.body.innerText');
}

async function setInput(selector, value) {
  await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('missing input: ' + ${JSON.stringify(selector)});
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function click(selector) {
  await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('missing click target: ' + ${JSON.stringify(selector)});
    el.click();
  })()`);
}

async function goto(hash) {
  await evaluate(`location.hash = ${JSON.stringify(hash)}`);
  await sleep(700);
}

async function callCount(action) {
  return await evaluate(
    `performance.getEntriesByType('resource').filter((entry) => entry.name.indexOf('action=${action}') >= 0).length`
  );
}

async function shot(name) {
  const result = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(outDir, name + '.png'), Buffer.from(result.data, 'base64'));
}

function assert(condition, message) {
  if (!condition) throw new Error('ASSERT: ' + message);
}

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await send('Network.enable');

await sleep(600);

const steps = {};

try {
  await waitFor("!!document.querySelector('#app .screen')", 15000);
  await waitFor("!!document.querySelector('details.advanced')", 12000);

  // ---------- configure sync ----------
  await evaluate("document.querySelector('details.advanced').open = true");
  await setInput('input[aria-label="表格链接"]', 'https://docs.google.com/spreadsheets/d/mock/edit');
  await setInput('input[aria-label="Apps Script 链接"]', mockUrl);
  await setInput('input[aria-label="同步密码"]', 'test-token-1234');
  await click('.submit-bar .submit-btn');
  await sleep(2200);
  const setupText = await text();
  assert(setupText.includes('洗碗'), 'categories load after saving sync settings');
  assert(!setupText.includes('同步失败'), 'no sync failure after saving');
  steps.config = 'ok';
  await shot('e2e-setup-configured');

  // ---------- home ----------
  await goto('#/home');
  await sleep(900);
  const homeText = await text();
  assert(homeText.includes('已同步'), 'home shows synced');
  assert(homeText.includes('S$0.00'), 'home starts at zero');
  assert(/版本 v\d+ · \d{2}\/\d{2}\/\d{4}/.test(homeText), 'home shows the app version');
  steps.home = 'ok';
  await shot('e2e-home');

  // ---------- spending ----------
  await goto('#/spend');
  await sleep(700);
  const spendRows = await evaluate('document.querySelectorAll(".spend-row").length');
  assert(spendRows === 25, '25 spending categories, got ' + spendRows);
  await setInput('.spend-row:first-child input.amount-input', '12.50');
  await shot('e2e-spend');
  await evaluate('window.scrollTo(0, document.body.scrollHeight)');
  await sleep(500);
  await shot('e2e-spend-bottom');
  await evaluate('window.scrollTo(0, 0)');
  await sleep(300);
  const beforeAppend = await callCount('appendSpending');
  const beforeGetMonth = await callCount('getMonth');
  const beforeListMonths = await callCount('listMonths');
  await click('.submit-bar .submit-btn');
  await sleep(2400);
  assert((await evaluate('location.hash')) === '#/details', 'spending navigates to details');
  const detailText = await text();
  assert(detailText.includes('S$12.50'), 'details shows the new spending');
  assert(
    (await callCount('appendSpending')) - beforeAppend === 1,
    'one appendSpending round trip'
  );
  assert(
    (await callCount('getMonth')) - beforeGetMonth <= 1,
    'at most one background getMonth refresh'
  );
  assert(
    (await callCount('listMonths')) - beforeListMonths <= 1,
    'at most one background listMonths refresh'
  );
  steps.spending = 'ok';
  await shot('e2e-details-spending');

  // ---------- earnings ----------
  await goto('#/earn');
  await sleep(700);
  const earnFormText = await text();
  assert(
    /已选 \d{2}\/\d{2}\/\d{4}/.test(earnFormText),
    'earnings shows a DD/MM/YYYY date preview'
  );
  await setInput('input[aria-label="金额"]', '88');
  await click('.form-card .submit-btn');
  await sleep(2600);
  assert((await evaluate('location.hash')) === '#/home', 'earnings navigates home');
  const homeAfter = await text();
  assert(homeAfter.includes('S$88.00'), 'home earn total is 88');
  assert(homeAfter.includes('S$12.50'), 'home spend total is 12.50');
  assert(homeAfter.includes('S$75.50'), 'home profit is 75.50');
  assert(homeAfter.includes('03/12'), 'daily earnings date shown as 03/12');
  steps.earnings = 'ok';
  await shot('e2e-home-earnings');

  // ---------- graph ----------
  await goto('#/graph');
  await sleep(900);
  const bars = await evaluate('document.querySelectorAll(".chart-col").length');
  assert(bars === 31, 'December chart has 31 days, got ' + bars);
  const graphText = await text();
  assert(graphText.includes('S$88.00'), 'graph total is 88');
  steps.graph = 'ok';
  await shot('e2e-graph');

  // ---------- back-dated earnings create a past month ----------
  await goto('#/earn');
  await sleep(700);
  await setInput('input.date-input', '2026-11-15');
  await setInput('input[aria-label="金额"]', '50');
  await click('.form-card .submit-btn');
  await sleep(2800);
  assert((await evaluate('location.hash')) === '#/home', 'back-dated earnings navigate home');
  const homeAfterBackdate = await text();
  assert(homeAfterBackdate.includes('S$88.00'), 'current month earnings stay 88');
  assert(homeAfterBackdate.includes('S$75.50'), 'current month profit stays 75.50');

  await goto('#/graph');
  await sleep(1200);
  const hasPastMonth = await evaluate(
    "[...document.querySelectorAll('.month-select option')].some((o) => o.value === '11/26')"
  );
  assert(hasPastMonth, 'month selector lists the new 11/26 tab');
  await evaluate(
    "(() => { const s = document.querySelector('.month-select'); s.value = '11/26'; s.dispatchEvent(new Event('change')); })()"
  );
  await sleep(1600);
  const pastGraph = await text();
  assert(pastGraph.includes('S$50.00'), 'past month graph total is 50');
  const pastBars = await evaluate('document.querySelectorAll(".chart-col").length');
  assert(pastBars === 30, 'November chart has 30 days, got ' + pastBars);
  steps.backdatedEarnings = 'ok';
  await shot('e2e-graph-past-month');

  // ---------- spending into a past month ----------
  await goto('#/spend');
  await sleep(900);
  await setInput('.month-select', '11/26');
  await sleep(1600);
  const pastSpendRows = await evaluate('document.querySelectorAll(".spend-row").length');
  assert(pastSpendRows > 0, 'past month has categories, got ' + pastSpendRows);
  await setInput('.spend-row:first-child input.amount-input', '7.25');
  await click('.submit-bar .submit-btn');
  await sleep(2500);
  assert(
    (await evaluate('location.hash')) === '#/details',
    'past month spending navigates to details'
  );
  const pastDetail = await text();
  assert(pastDetail.includes('11/26'), 'details stays on the selected past month');
  assert(pastDetail.includes('S$7.25'), 'past month spending is recorded');
  steps.pastMonthSpending = 'ok';
  await shot('e2e-details-past-month');

  // ---------- language toggle ----------
  await goto('#/setup');
  await sleep(1400);
  await evaluate("document.querySelectorAll('.segmented .segment')[1].click()");
  await sleep(1400);
  const englishText = await text();
  assert(englishText.includes('Set Up'), 'English toggle renders English');
  await evaluate("document.querySelectorAll('.segmented .segment')[0].click()");
  await sleep(1400);
  const chineseText = await text();
  assert(chineseText.includes('设置'), 'Chinese toggle renders Chinese');
  steps.languageToggle = 'ok';

  // ---------- categories ----------
  await goto('#/setup');
  await sleep(1500);
  await click('.section-head .round-btn');
  await sleep(350);
  await setInput('.dialog-input', '测试类别');
  await click('.modal-actions .btn');
  await sleep(2200);
  const setupAfterAdd = await text();
  assert(setupAfterAdd.includes('测试类别'), 'added category appears');
  steps.addCategory = 'ok';

  const hasRow = await evaluate(`(() => {
    const items = [...document.querySelectorAll('.category-item')];
    const row = items.find((item) => item.textContent.includes('测试类别'));
    if (!row) return false;
    row.querySelector('.round-btn.danger').click();
    return true;
  })()`);
  assert(hasRow, 'found the new category row to remove');
  await sleep(350);
  await click('.modal-actions .btn');
  await sleep(2200);
  const setupAfterRemove = await text();
  assert(!setupAfterRemove.includes('测试类别'), 'removed category disappears');
  steps.removeCategory = 'ok';
  await shot('e2e-setup-after-categories');

  // ---------- offline spending queue ----------
  await goto('#/spend');
  await sleep(700);
  await send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1
  });
  await evaluate("window.dispatchEvent(new Event('offline'))");
  await sleep(500);
  await setInput('.spend-row:first-child input.amount-input', '3.00');
  await click('.submit-bar .submit-btn');
  await sleep(1400);
  const offlineDetail = await text();
  assert(offlineDetail.includes('S$15.50'), 'offline optimistic total 15.50, got: ' + offlineDetail);
  const pendingCount = await evaluate(`(async () => {
    const request = indexedDB.open('zhangben');
    return await new Promise((resolve) => {
      request.onsuccess = () => {
        const tx = request.result.transaction('outbox', 'readonly');
        const count = tx.objectStore('outbox').count();
        count.onsuccess = () => resolve(count.result);
      };
    });
  })()`);
  assert(pendingCount === 1, 'one queued operation while offline, got ' + pendingCount);
  steps.offlineQueue = 'ok';
  await shot('e2e-offline-details');

  await click('.detail-table tbody tr.detail-link');
  await sleep(1200);
  const pendingCategory = await text();
  assert(pendingCategory.includes('待同步'), 'pending entry is marked in the category page');
  assert(pendingCategory.includes('S$3.00'), 'pending entry is listed');
  assert(pendingCategory.includes('离线'), 'incomplete offline list is explained');
  steps.categoryPending = 'ok';
  await shot('e2e-category-pending');
  await evaluate("document.querySelector('.screen-header .icon-btn').click()");
  await sleep(800);

  await send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1
  });
  await evaluate("window.dispatchEvent(new Event('online'))");
  await sleep(3200);
  const onlineDetail = await text();
  assert(onlineDetail.includes('S$15.50'), 'online flush keeps total 15.50');
  const pendingAfter = await evaluate(`(async () => {
    const request = indexedDB.open('zhangben');
    return await new Promise((resolve) => {
      request.onsuccess = () => {
        const tx = request.result.transaction('outbox', 'readonly');
        const count = tx.objectStore('outbox').count();
        count.onsuccess = () => resolve(count.result);
      };
    });
  })()`);
  assert(pendingAfter === 0, 'outbox empty after reconnect, got ' + pendingAfter);
  steps.onlineFlush = 'ok';
  await shot('e2e-online-details');

  // ---------- split a large receipt list into JSONP-sized chunks ----------
  await goto('#/spend');
  await sleep(800);
  await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.spend-row')].slice(0, 16);
    for (const row of rows) {
      const input = row.querySelector('input.amount-input');
      input.value = '1.00';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);
  await click('.submit-bar .submit-btn');
  await sleep(4200);
  const chunkDetail = await text();
  const oneDollarRows = (chunkDetail.match(/S\$1\.00/g) || []).length;
  assert(
    chunkDetail.includes('S$16.50') && oneDollarRows === 15,
    '16 chunked receipts all landed (16.50 + 15 x 1.00), got: ' + chunkDetail
  );
  const pendingChunks = await evaluate(`(async () => {
    const request = indexedDB.open('zhangben');
    return await new Promise((resolve) => {
      request.onsuccess = () => {
        const tx = request.result.transaction('outbox', 'readonly');
        const count = tx.objectStore('outbox').count();
        count.onsuccess = () => resolve(count.result);
      };
    });
  })()`);
  assert(pendingChunks === 0, 'chunked outbox empty, got ' + pendingChunks);
  steps.chunkedSpending = 'ok';
  await shot('e2e-details-chunked');

  // ---------- a failed entry self-heals on the next app open ----------
  await evaluate(`(async () => {
    const open = indexedDB.open('zhangben');
    const db = await new Promise((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    await new Promise((resolve) => {
      const tx = db.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').put({
        opId: 'e2e-failed-entry',
        action: 'upsertEarning',
        payload: { month: '12/26', opId: 'e2e-failed-entry', date: '2026-12-02', amount: 1, mode: 'sum' },
        status: 'error',
        createdAt: Date.now(),
        error: 'TIMEOUT'
      });
      tx.oncomplete = resolve;
    });
  })()`);
  await send('Page.reload');
  await sleep(1500);
  await waitFor("!!document.querySelector('#app .screen')", 15000);
  let retried = -1;
  for (let i = 0; i < 40; i++) {
    retried = await evaluate(`(async () => {
      const request = indexedDB.open('zhangben');
      return await new Promise((resolve) => {
        request.onsuccess = () => {
          const tx = request.result.transaction('outbox', 'readonly');
          const count = tx.objectStore('outbox').count();
          count.onsuccess = () => resolve(count.result);
        };
      });
    })()`);
    if (retried === 0) break;
    await sleep(250);
  }
  assert(retried === 0, 'failed entry cleared after app reopen, got ' + retried);
  steps.failedEntryRetry = 'ok';

  // ---------- landscape keeps the total inside its bar ----------
  await send('Emulation.setDeviceMetricsOverride', {
    width: 844,
    height: 390,
    deviceScaleFactor: 2,
    mobile: true,
    screenOrientation: { type: 'landscapePrimary', angle: 90 }
  });
  await goto('#/spend');
  await sleep(900);
  await evaluate('window.scrollTo(0, document.body.scrollHeight)');
  await sleep(400);
  const barMetrics = await evaluate(`(() => {
    const bar = document.querySelector('.submit-bar');
    const total = bar.querySelector('.submit-total');
    const b = bar.getBoundingClientRect();
    const t = total.getBoundingClientRect();
    return { barLeft: b.left, totalLeft: t.left };
  })()`);
  assert(
    barMetrics.totalLeft >= barMetrics.barLeft + 10,
    'total is inset inside the bar in landscape'
  );
  await shot('e2e-spend-landscape');
  await send('Emulation.clearDeviceMetricsOverride');
  steps.landscapeLayout = 'ok';

  // ---------- large amounts stay inside the cards and inputs ----------
  await goto('#/earn');
  await sleep(700);
  await setInput('input[aria-label="金额"]', '1234567.89');
  await sleep(300);
  await shot('e2e-earn-large-amount');
  await click('.form-card .submit-btn');
  await sleep(2600);
  const clipped = await evaluate(
    "[...document.querySelectorAll('.card-value')].some((el) => el.scrollWidth > el.clientWidth + 1)"
  );
  assert(!clipped, 'large summary values are not clipped');
  const largeHome = await text();
  assert(largeHome.includes('S$1,234,568.89'), 'large total is shown: ' + largeHome.slice(0, 200));
  steps.largeAmounts = 'ok';
  await shot('e2e-home-large-values');

  // ---------- category detail: edit and delete an entry ----------
  await goto('#/details');
  await sleep(900);
  await click('.detail-table tbody tr.detail-link');
  await sleep(1500);
  assert((await evaluate('location.hash')).indexOf('#/category') === 0, 'category route opened');
  const categoryBefore = await text();
  assert(categoryBefore.includes('洗碗'), 'category page shows the category');
  assert(categoryBefore.includes('3 笔'), 'category page shows the entry count');
  assert(categoryBefore.includes('S$16.50'), 'category page shows the total');
  assert(categoryBefore.includes('S$12.50'), 'category page lists the first entry');
  steps.categoryView = 'ok';
  await shot('e2e-category');

  await send('Page.reload');
  await sleep(1400);
  await waitFor("!!document.querySelector('.screen.category')", 15000);
  assert(
    (await evaluate('location.hash')).indexOf('#/category') === 0,
    'category deep link survives a reload'
  );
  assert((await text()).includes('S$16.50'), 'category reload shows the entries');
  steps.categoryReload = 'ok';

  await evaluate("document.querySelectorAll('.entry-main')[0].click()");
  await sleep(400);
  await setInput('.dialog-input', '20.00');
  await evaluate("document.querySelectorAll('.modal-actions .btn')[0].click()");
  await sleep(2600);
  const categoryEdited = await text();
  assert(categoryEdited.includes('S$24.00'), 'edit updates the category total');
  assert(categoryEdited.includes('S$20.00'), 'edit updates the entry amount');
  steps.categoryEdit = 'ok';
  await shot('e2e-category-edited');

  await evaluate("document.querySelectorAll('.entry-main')[1].click()");
  await sleep(400);
  await evaluate("document.querySelectorAll('.modal-actions .btn')[1].click()");
  await sleep(400);
  await evaluate("document.querySelectorAll('.modal-actions .btn')[0].click()");
  await sleep(2600);
  const categoryDeleted = await text();
  assert(categoryDeleted.includes('2 笔'), 'delete removes one entry');
  assert(categoryDeleted.includes('S$21.00'), 'delete updates the total');
  assert(!categoryDeleted.includes('S$3.00'), 'deleted amount is gone');
  steps.categoryDelete = 'ok';
  await shot('e2e-category-deleted');

  await evaluate("document.querySelector('.screen-header .icon-btn').click()");
  await sleep(1200);
  assert((await evaluate('location.hash')) === '#/details', 'back returns to details');
  const detailsAfterEdit = await text();
  assert(detailsAfterEdit.includes('S$21.00'), 'details shows the edited category total');
  steps.categoryBack = 'ok';

  // ---------- offline edit flushes when reconnected ----------
  await click('.detail-table tbody tr.detail-link');
  await sleep(1200);
  await send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1
  });
  await evaluate("window.dispatchEvent(new Event('offline'))");
  await sleep(300);
  await evaluate("document.querySelectorAll('.entry-main')[0].click()");
  await sleep(400);
  await setInput('.dialog-input', '25.00');
  await evaluate("document.querySelectorAll('.modal-actions .btn')[0].click()");
  await sleep(1200);
  const offlineCategory = await text();
  assert(offlineCategory.includes('S$26.00'), 'offline edit updates the category total');
  const offlinePending = await evaluate(`(async () => {
    const request = indexedDB.open('zhangben');
    return await new Promise((resolve) => {
      request.onsuccess = () => {
        const tx = request.result.transaction('outbox', 'readonly');
        const count = tx.objectStore('outbox').count();
        count.onsuccess = () => resolve(count.result);
      };
    });
  })()`);
  assert(offlinePending === 1, 'offline edit is queued, got ' + offlinePending);
  steps.categoryOfflineEdit = 'ok';

  await send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1
  });
  await evaluate("window.dispatchEvent(new Event('online'))");
  await sleep(3200);
  const onlineCategory = await text();
  assert(onlineCategory.includes('S$26.00'), 'offline edit syncs to the Sheet');
  const pendingAfterCategory = await evaluate(`(async () => {
    const request = indexedDB.open('zhangben');
    return await new Promise((resolve) => {
      request.onsuccess = () => {
        const tx = request.result.transaction('outbox', 'readonly');
        const count = tx.objectStore('outbox').count();
        count.onsuccess = () => resolve(count.result);
      };
    });
  })()`);
  assert(pendingAfterCategory === 0, 'offline edit is cleared after flush');
  steps.categoryOfflineFlush = 'ok';
  await shot('e2e-category-online');

  // ---------- retrying an applied sum does not add it twice ----------
  await goto('#/home');
  await sleep(900);
  const sumTotalBefore = await text();
  assert(sumTotalBefore.includes('S$1,234,568.89'), 'earnings total before retry');

  await evaluate(`(async () => {
    const open = indexedDB.open('zhangben');
    const db = await new Promise((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    await new Promise((resolve) => {
      const tx = db.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').put({
        opId: 'e2e-sum-retry',
        action: 'upsertEarning',
        payload: {
          month: '12/26',
          opId: 'e2e-sum-retry',
          date: '2026-12-02',
          amount: 1,
          mode: 'sum',
          before: 0
        },
        status: 'error',
        createdAt: Date.now(),
        error: 'INTERNAL'
      });
      tx.oncomplete = resolve;
    });
  })()`);

  await send('Page.reload');
  await sleep(1500);
  await waitFor("!!document.querySelector('#app .screen')", 15000);
  let sumRetryPending = -1;
  for (let i = 0; i < 40; i++) {
    sumRetryPending = await evaluate(`(async () => {
      const request = indexedDB.open('zhangben');
      return await new Promise((resolve) => {
        request.onsuccess = () => {
          const tx = request.result.transaction('outbox', 'readonly');
          const count = tx.objectStore('outbox').count();
          count.onsuccess = () => resolve(count.result);
        };
      });
    })()`);
    if (sumRetryPending === 0) break;
    await sleep(250);
  }
  assert(sumRetryPending === 0, 'applied sum retry is cleared');
  const sumTotalAfter = await text();
  assert(
    sumTotalAfter.includes('S$1,234,568.89'),
    'retried sum is not added twice: ' + sumTotalAfter.slice(0, 200)
  );
  steps.sumRetryIdempotent = 'ok';
} catch (err) {
  errors.push('TEST FAILED: ' + (err && err.stack ? err.stack : err));
}

console.log(JSON.stringify({ steps, errors, logs, finalText: await text() }, null, 2));

ws.close();
child.kill();
mock.kill();
await sleep(300);
process.exit(errors.length ? 1 : 0);
