# 账本 — Hawker Ledger

A tiny, zero-cost bookkeeping PWA for a hawker stall. The parents record daily
earnings and monthly spending on an iPhone; the app writes directly into the
existing Google Sheet.

- **App:** plain HTML/CSS/JavaScript PWA, installable from Safari
- **Language:** Simplified Chinese by default, English toggle for setup
- **Currency:** SGD (`S$`), dates shown as `DD/MM`
- **Storage:** the Google Sheet is the source of truth; IndexedDB caches data
  and queues writes while offline
- **Backend:** Google Apps Script bound to the workbook
- **Hosting:** GitHub Pages (the `docs/` folder)

---

## 1. Repository layout

```
Hawker/
  docs/                     ← the PWA (GitHub Pages serves this folder)
    index.html
    app.css
    manifest.webmanifest
    sw.js
    js/
      app.js                ← boot, routing, data/sync layer
      api.js                ← Apps Script JSONP client
      db.js                 ← IndexedDB wrapper
      i18n.js               ← Chinese/English strings
      ui.js                 ← DOM helpers, formatting, dialogs
      screens/
        home.js
        spending.js
        earnings.js
        details.js
        category.js
        graph.js
        setup.js
    icons/
  apps-script/
    Code.gs                 ← paste into the bound Apps Script project
    appsscript.json         ← optional manifest (Asia/Singapore, web app)
  scripts/                  ← local dev/test tooling only
    mock-server.mjs
    smoke.mjs
    unit.mjs
    e2e.mjs
  PLAN.md
```

> Only the `docs/` folder is published. The token is never committed; it is
> entered once on each phone and stored in that phone's IndexedDB.

---

## 2. Prepare the Google Sheet

The workbook needs one tab per month named exactly `MM/YY` (for example
`12/26`), plus a hidden `_Template` tab that new months are copied from.

### 2.1 Create `_Template`

The easiest way is the helper in `Code.gs`:

1. Open the workbook.
2. **Extensions → Apps Script**.
3. Replace the default `Code.gs` with the contents of
   `apps-script/Code.gs`.
4. Apps Script's **Run** button cannot pass arguments, so add a temporary
   wrapper at the bottom of the file, select it in the function dropdown, and
   click **Run**:

   ```js
   function runTemplateSetup() {
     installTemplateFromMonth('12/26');
   }
   ```

   Use an existing month tab as the source. Delete `runTemplateSetup` when it
   finishes. The helper:

   - copies the tab to `_Template`
   - clears all receipt amounts and earnings
   - keeps formatting, summary formulas and the `做 / 用 / 赚` block
   - adds the `日期 | 金额` earnings table if it is missing
   - hides `_Template`

   You can also create `_Template` manually: duplicate a month tab, clear its
   data, keep the formulas/formatting, add a `日期 | 金额` table to the right of
   the `ITEM | AMT` summary, and hide the tab.

### 2.2 Layout the app expects

```
A       B ... Z            AA      AB            AD      AE
ITEM    洗碗 ... 其他       ITEM    AMT           日期    金额
                           洗碗    =SUM(B2:B)    03/12   88
                           租金    =SUM(C2:C)            ...
                           ...
                           做      =SUM(AE2:AE)
                           用      =SUM(AB2:AB26)
                           赚      =做 − 用
```

The app detects the columns dynamically, so the exact letters can differ. It
only requires:

- category names in row 1 starting at column B
- an `ITEM | AMT` summary block somewhere to the right
- a `日期 | 金额` earnings table
- the summary block containing rows labelled `做`, `用` and `赚`
- the `用` total summing the category AMT cells, `做` summing the earnings
  amount column, and `赚 = 做 − 用`

`_Log` is created automatically the first time the script runs. Keep it hidden;
it prevents duplicate writes when a request is retried.

---

## 3. Deploy the Apps Script backend

1. In the Apps Script editor, open **Project Settings** and enable
   **Show "appsscript.json" manifest file in editor**. Paste the contents of
   `apps-script/appsscript.json` if needed. The important values are:

   ```json
   {
     "timeZone": "Asia/Singapore",
     "runtimeVersion": "V8",
     "webapp": {
       "executeAs": "USER_DEPLOYING",
       "access": "ANYONE_ANONYMOUS"
     }
   }
   ```

2. Run this once from the editor. Again, use a temporary wrapper, select it,
   and click **Run**:

   ```js
   function runSyncSetup() {
     setupSync('choose-a-long-random-secret-at-least-12-characters');
   }
   ```

   The first run asks for authorization. Pick your Google account, then
   **Advanced → Go to 账本 (unsafe) → Allow**. This is the normal warning for a
   personal script and only grants access to this workbook. The run stores the
   token in Script Properties and creates the hidden `_Log` tab. Keep the token
   somewhere safe; both phones need it. Delete `runSyncSetup` afterwards.

3. **Deploy → New deployment → Web app**:

   - Description: `账本`
   - Execute as: **Me**
   - Who has access: **Anyone**

   Copy the deployment URL ending in `/exec`.

4. After changing `Code.gs`, publish a new version: **Deploy → Manage
   deployments → ✏️ → Version: New version → Deploy**. The `/exec` URL stays the
   same.

The Sheet itself stays private. The script runs as the Sheet owner and only the
app's token can call it.

---

## 4. Publish the PWA with GitHub Pages

1. Push this repository to GitHub.
2. Open the repository on GitHub: **Settings → Pages**.
3. Under **Build and deployment**, choose:
   - Source: **Deploy from a branch**
   - Branch: **main**
   - Folder: **/docs**
4. Save. GitHub Pages will publish at:

   ```
   https://<your-user>.github.io/<repo>/
   ```

5. Open that URL once in a desktop browser to confirm it loads.

The service worker only runs over HTTPS (or `localhost`), which GitHub Pages
provides.

---

## 5. Install on the iPhones

On each phone:

1. Open the GitHub Pages URL in **Safari** (not Chrome).
2. Tap **Share → Add to Home Screen**.
3. Name it **账本**.
4. Open the new icon.
5. Go to **设置 → 高级同步设置**:
   - Paste the Apps Script `/exec` URL.
   - Paste the sync token.
   - Tap **测试连接**. You should see `连接成功`.
   - Tap **保存**.
6. In **设置 → 表格链接**, paste the Google Sheet URL and save. This only makes
   the “打开 Google 表格” button work; it does not perform syncing.
7. Repeat on the second phone. Settings are stored per device.

### First checks

- **支出**: enter an amount for a category and submit. The Sheet should get a
  new value in that category's column, and the app should show the Details page.
- **收入**: submit today's earnings. Home should update `做 / 用 / 赚`.
- **详情**: tap a category, then tap an entry to change or delete it. The Sheet
  cell and the month totals should update.
- **图表**: rotate the phone to landscape. In portrait the app shows
  `请横放手机查看图表`.
- **Offline**: turn on Airplane Mode, record an amount, and turn it back on.
  The app shows `离线，稍后同步`, then flushes the queue when online.

---

## 6. How month creation works

- Viewing a month never creates a tab.
- The first spending or earning write for a month copies the hidden
  `_Template` to a new visible tab named `MM/YY`.
- Earnings can be back-dated; the target month is derived from the chosen date.
  Future dates are blocked in the app and rejected by the script.
- Spending has no per-row date. The 支出 month picker defaults to the current
  month, but an existing past month can be selected for a correction.

---

## 7. Category management

In **设置 → 类别**:

- **+** adds a category after the current last category (`其他` by default), in
  the current month and optionally in `_Template` (`本月及以后`).
- **−** removes a category and its current-month values, with a confirmation.
  Choose `仅本月` or `本月及以后`.
- Past month tabs are never modified.

The server adds/removes the matching summary row and rebuilds the `用`/`做`/`赚`
formulas.

### 7.1 Individual entries

In **详情**, tap a category to open its entries for the selected month, numbered
in Sheet order. Tap an amount to change it, or use the trash icon to delete it
(with confirmation). Deleting clears only that category's cell — a Sheet row is
shared by all categories. Edits and deletes work offline and queue like any
other write.

---

## 8. Local development

Serve the `docs/` folder over HTTP:

```powershell
cd docs
python -m http.server 8123
```

Open <http://127.0.0.1:8123/>.

### Browser tests

The repository includes helper checks, a mock Apps Script server, and a
headless-Chrome end-to-end test. Run the pure helper checks first:

```powershell
node scripts/unit.mjs
```

The e2e test starts its own mock server, so it needs only the static server
running:

```powershell
node scripts/e2e.mjs
```

The e2e test configures the sync settings, records spending and earnings,
records a back-dated earning, records spending against a past month, checks
both months in the graph, opens a category and edits/deletes an entry, repeats
an edit offline, toggles the language, adds/removes a category, and exercises
the offline queue.
Screenshots land in `scripts/out/` (git-ignored).

You can also run the mock by hand:

```powershell
node scripts/mock-server.mjs 8124
```

`scripts/smoke.mjs` takes screenshots of every screen without configuring sync.

---

## 9. Security notes

- The sync token is a bearer secret. Anyone who has both the `/exec` URL and
  the token can write to the Sheet. Treat it like a password.
- Do not commit the token. It lives only in Script Properties and in each
  phone's IndexedDB.
- The Sheet itself is never published.
- If the token leaks, run `setupSync('new-long-secret')` again and update both
  phones.
- The Apps Script must be deployed with **Execute as: Me** and **Who has
  access: Anyone**; the token check is what protects the endpoint.

---

## 10. Troubleshooting

| Symptom | Fix |
|---|---|
| `连接失败：UNAUTHORIZED` | The token in the app does not match `setupSync(...)`. |
| `找不到 _Template 工作表` | Create/repair the hidden `_Template` tab, then retry. |
| `同步失败` with a layout error | The summary must contain `ITEM | AMT` and rows `做`, `用`, `赚`. |
| `Sync failed` stays after writes succeed | An earlier queued write was marked failed. The app retries failed entries on the next open; if the badge persists, 设置 → 同步队列 shows the action, month, and reason. |
| A 累加 earning was doubled by a retry | Fixed in v16: the operation is logged before the cosmetic sort, and a retry recognises an amount that already landed. If a date was doubled before v16, correct that one cell in the Sheet. |
| App shows old code after a deploy | Close and reopen the home-screen app; the service worker updates on the next load. |
| Changes to `Code.gs` do nothing | Publish a **New version** of the web app deployment. |
| Page is blank on GitHub Pages | Confirm Pages is serving the `/docs` folder and the URL ends with `/`. |
| Date input looks like `MM/DD/YYYY` | That is Safari's locale rendering; the app stores ISO dates and displays `DD/MM` in tables. |

---

## 11. What is intentionally out of scope

- User accounts or logins
- Receipt photos
- Push notifications
- Background sync while the app is fully closed (iOS limitation)
- Editing past month tabs
- Automatic translation of Sheet content
