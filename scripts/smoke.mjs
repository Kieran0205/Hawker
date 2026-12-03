// Headless Chrome smoke test using the DevTools protocol.
// Usage: node scripts/smoke.mjs http://127.0.0.1:8123/

import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const base = process.argv[2] || 'http://127.0.0.1:8123/';
const chrome = process.argv[3] || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9333;

const profile = await mkdtemp(path.join(tmpdir(), 'zhangben-chrome-'));
const outDir = path.resolve('scripts/out');
await mkdir(outDir, { recursive: true });

const child = spawn(chrome, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--remote-debugging-port=' + port,
  '--user-data-dir=' + profile,
  '--window-size=390,844',
  base
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await response.json();
      const page = list.find((item) => item.type === 'page');
      if (page) return page;
    } catch (err) {
      // Chrome is still starting.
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
    throw new Error(result.exceptionDetails.text || 'evaluate failed');
  }
  return result.result.value;
}

async function shot(name) {
  const result = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(outDir, name + '.png'), Buffer.from(result.data, 'base64'));
}

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');

async function waitFor(expression, timeout = 20000) {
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

await waitFor("!!document.querySelector('.screen.home')");
await sleep(300);

const routes = [
  ['home', '#/home'],
  ['spend', '#/spend'],
  ['earn', '#/earn'],
  ['details', '#/details'],
  ['graph', '#/graph'],
  ['setup', '#/setup']
];

const results = {};
const screenClasses = {
  home: 'home',
  spend: 'spending',
  earn: 'earnings',
  details: 'details',
  graph: 'graph',
  setup: 'setup'
};

for (const [name, hash] of routes) {
  await evaluate(`location.hash = ${JSON.stringify(hash)}`);
  await waitFor(`!!document.querySelector('.screen.${screenClasses[name]}')`);
  await sleep(300);
  results[name] = {
    hash: await evaluate('location.hash'),
    heading: await evaluate('document.querySelector("h1")?.textContent || ""'),
    text: await evaluate('document.body.innerText.slice(0, 900)'),
    buttons: await evaluate('document.querySelectorAll("button").length')
  };
  await shot(name);
}

await evaluate('location.hash = "#/home"');
await sleep(500);
await shot('home-final');

ws.close();
child.kill();
await sleep(500);

console.log(JSON.stringify({ results, errors, logs }, null, 2));
process.exit(errors.length ? 1 : 0);
