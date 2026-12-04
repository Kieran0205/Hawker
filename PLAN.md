# 账本 — Hawker Expense PWA Plan

**App name:** 账本
**Users:** Two users (the owner's parents), iPhone only
**Purpose:** Track daily earnings and monthly operational spending for a hawker stall
**Cost target:** $0 — no Apple Developer Program, no Mac, no paid backend

---

## 1. Constraints and core decisions

| Decision | Choice |
|---|---|
| Platform | Installable PWA (Safari → Add to Home Screen) |
| Frontend | Plain HTML / CSS / JavaScript, no build step |
| Local data | IndexedDB (small built-in wrapper, no library) |
| Offline | Service worker caches app shell; writes queue locally |
| Backend | Google Apps Script web app bound to the workbook |
| Database | The existing Google Sheet, one tab per month |
| Hosting | GitHub Pages, serving the `docs/` folder (free) |
| Apple Developer Program | Not used |
| Default language | Simplified Chinese (简体中文) |
| English option | For the builder only; toggled in Set Up |
| Currency | SGD, displayed as `S$`; Sheet stores plain numbers |
| Date display | `DD/MM`; app internally uses ISO dates |
| Future earnings dates | Blocked (client + server validation) |

---

## 2. Language

- The app defaults to **简体中文** for every label, button, message, and empty state.
- Set Up has a **中文 / English** toggle. The choice is remembered per device.
- English affects **UI chrome only**. Sheet content, tab names, and category names stay Chinese.
- Optional convenience: known categories get English labels when English is selected; custom categories fall back to their Chinese name. The Sheet is never translated.
- New earnings table headers are Chinese: **日期 | 金额**.

---

## 3. Screen specification

### 3.1 主页 / Home

Reads the **current month** tab.

- Three summary cards:
  - **做** — total earnings this month
  - **用** — total spending this month
  - **赚** — profit (`做 − 用`)
- Action buttons:
  - **收入** → Earnings page
  - **支出** → Spending page
  - **详情** → Details page
  - **设置** → Set Up page
  - **图表** → Graph page
- **每日收入** table:
  - One row per date that has earnings
  - Columns: `日期 | 金额`
  - Scrollable
  - Rows are display-only; tapping does not navigate
  - Empty state: `还没有收入记录`
- Day boxes from the original mock-up are the rows of this table.
- If the current month tab does not exist yet, show zeros and an empty table. The tab is created on the first write.
- The original line-graph idea is removed. The only chart is on the Graph page.

### 3.2 支出 / Spending

- Defaults to the current month. A month picker at the top also lists existing
  `MM/YY` tabs so a past month can be corrected; the choice resets to the
  current month on the next visit.
- No date picker per row (spending has no date; only the month matters).
- The selected month is shown next to `月份`, with a `本月` chip when it is the
  current month.
- Category list is read from the selected month's header row (fallback: `_Template`).
- Each category row:
  - Category name
  - Amount input (`inputmode="decimal"`)
  - **+** button that inserts another amount input **directly below** the current one, for the same category
- **提交**:
  - Each non-empty amount becomes its own new row in that category's column.
  - Blank inputs are skipped.
  - After submit → **详情** page.
- No date, receipt number, or note is stored.

### 3.3 收入 / Earnings

- Date picker with **today as default**.
- Future dates are not selectable (`max = today`), and Apps Script rejects future dates too.
- Any past date is allowed, including dates in other months.
- The **target month** is derived from the selected date (`MM/YY`) and shown on screen.
- Amount input.
- **累加 / 替换** toggle on this page:
  - **替换** (default): overwrite that date's amount.
  - **累加**: add to that date's existing amount.
- **提交**:
  - Ensure the target month tab exists (create from `_Template` if needed).
  - Upsert one row in that tab's earnings table.
  - If the target month is not the current month, show a toast like `已保存到 07/26`.
  - Return Home.
- Home always reflects the current month only.

### 3.4 详情 / Details

- Month dropdown listing existing `MM/YY` tabs, newest first.
- Shows only the category spending table: `类别 | 金额`.
- Tapping a category opens **类别明细 / Category entries** for that month:
  - Numbered list of the individual amounts in that category's Sheet column.
  - Header shows the category, month, entry count and total.
  - Tap an entry to edit its amount or delete it. Delete clears only that
    category's cell, because a Sheet row is shared by all categories.
  - Edits/deletes are queued like appends, update the cached totals
    optimistically, and are verified against the expected amount on the server
    (`ROW_CHANGED` if the Sheet was changed elsewhere).
- **No** 做 / 用 / 赚 totals on the Details page.
- Past month tabs are never modified by viewing.
- Home button; the category page returns to Details with the same month.

### 3.5 图表 / Graph

- Bar chart of **earnings per day** for the selected month.
- Values labelled on top of each bar.
- Month dropdown, same list as Details.
- Landscape prompt: “请横放手机” when in portrait.
- iOS Safari cannot force orientation reliably, so the prompt is informational.
- Home button.

### 3.6 设置 / Set Up

- **语言**: 中文 / English.
- **表格链接**:
  - Text field to paste the Google Sheet URL.
  - Once saved, it becomes a tappable hyperlink.
  - Helper text: paste the link to the Google Sheet.
- **Template reminder**:
  - Small instruction text reminding the user to create a hidden tab named `_Template` with the month layout, summary, formulas, formatting, and earnings table.
- **Category list**:
  - Read from the current month's Sheet header row.
  - **+** adds a category.
  - **−** removes a category.
- **Add category flow**:
  - Enter name.
  - Choose scope: **仅本月** or **本月及以后**.
  - Appended after the current last category (其他).
- **Remove category flow**:
  - Confirmation warning: current-month values in that category will be deleted.
  - Choose scope: **仅本月** or **本月及以后**.
  - Past tabs are never touched.
- **Advanced sync settings**:
  - Apps Script URL + token, entered once by the builder.
  - Hidden behind a small “高级” section.
- Home button.

---

## 4. Google Sheet model

### 4.1 Workbook tabs

| Tab | Purpose |
|---|---|
| `MM/YY` (e.g. `08/26`) | One tab per month |
| `_Template` | Hidden blank template copied for each new month |
| `_Log` | Hidden idempotency log for queued operations |

Tab name format is exact: two-digit month, slash, two-digit year. **No spaces.**
Examples: `08/26`, `12/26`, `01/27`.

### 4.2 Existing month layout

```
A      B       C       ...     Z         [gap]   AA      AB          [gap]   AD      AE
ITEM   洗碗    租金    ...     其他              ITEM    AMT                日期    金额
                                                 洗碗    =SUM(B2:B)         02/08   120
                                                 租金    =SUM(C2:C)         03/08    95
                                                 ...                        ...
                                                 其他    =SUM(Z2:Z)

                                                 做      =SUM(AE2:AE)
                                                 用      =SUM(AB2:AB26)
                                                 赚      =做 − 用
```

- **Main grid**
  - Row 1: `ITEM` in column A, then the category headers.
  - Column A is always blank for data rows.
  - Each row is one receipt/purchase.
  - Rows are **not aligned** across categories. Row 12 in 鱼丸 is unrelated to row 12 in 租金.
  - Each amount is appended to the next empty row of its own category column.
- **Summary block**
  - `ITEM | AMT`, one row per category.
  - Each AMT cell is a `SUM` of that category's entire column.
- **做 / 用 / 赚 block**
  - Blue block below the summary, matching the current sheet.
  - **做** = total earnings = sum of the earnings 金额 column.
  - **用** = total spending = sum of the category AMT cells.
  - **赚** = `做 − 用`.
  - These are formulas, not values.
- **Earnings table** (new)
  - Placed to the right of the summary block, separated by one blank column.
  - Headers: `日期 | 金额`.
  - One row per date.
  - Dates are stored as real date values, formatted `DD/MM`.
- Exact column letters depend on category count; the app detects the layout dynamically.

### 4.3 Current category list

> 洗碗, 租金, 工钱, 鱼丸, 怡辉, 菜, 豆腐面, 水电, 煤气, 鱿鱼, 纸袋, 猪肉, 杂货, 辣椒, 甜酱, 米, 买菜, 豆皮, 味精, 麦（工钱）, 唐山, 鸡蛋, 娜, 洗碗剂, 其他

Categories are editable from Set Up. 其他 is currently last; new categories are appended after it.

### 4.4 Write rules

- Column A is never written by the app.
- Spending:
  - Find the category column by header.
  - Scan down that column for the last non-empty cell.
  - Write the amount in the next row.
  - The app never assumes row alignment across categories.
- Earnings:
  - Find the row in the earnings table with the matching date.
  - `替换`: overwrite the amount.
  - `累加`: add to the existing amount.
  - If no row exists, append one, keeping dates sorted.
- Summary and totals stay as Sheet formulas so manual edits in the Sheet remain correct.

### 4.5 Category management

- **Add**
  - Validate: non-empty, unique, not a reserved name (`ITEM`, `AMT`, `日期`, `金额`, `做`, `用`, `赚`).
  - Insert a new column immediately after the current last category.
  - Copy formatting from the adjacent category column.
  - Add a new summary row below the last category row.
  - Expand the **用** formula to include the new row.
  - If scope is `本月及以后`, apply the same change to `_Template`.
  - Past month tabs are untouched.
- **Remove**
  - Confirm on the client.
  - Delete the category column from the current month.
  - Delete the matching summary row.
  - Shrink the **用** formula.
  - If scope is `本月及以后`, delete from `_Template` too.
  - Past month tabs are untouched.
  - Current-month values in that category are deleted.
- Existing future tabs (if any) are not rewritten; only the current tab and `_Template` are changed.

### 4.6 Month creation

- `ensureMonth(MM/YY)`:
  - If the tab exists, use it.
  - If not, copy `_Template`, rename to `MM/YY`, unhide it.
  - If `_Template` is missing, return a clear error; the app shows the Setup instruction.
- Triggered on the first spending or earning write of a month.
- Home does not create a tab just by being viewed.

---

## 5. Sync architecture

```
iPhone PWA
  ├─ IndexedDB cache (settings, months, outbox)
  ├─ Service worker (app shell offline)
  └─ HTTPS JSONP GET (token + action + JSON payload)
        ▼
Google Apps Script web app (runs as the Sheet owner)
  ├─ Month tab / _Template / _Log
  └─ LockService for concurrent writes
        ▼
Google Sheet
```

- The Sheet is the source of truth.
- The PWA caches current and viewed months for offline display.
- Writes are queued in an IndexedDB `outbox` with client-generated UUIDs.
- The queue flushes on app open, on reconnect, and after each save.
- No background sync while the PWA is fully closed (iOS limitation).
- Offline state is shown as `离线，稍后同步`; successful sync as `已同步`.

### 5.1 Idempotency

- Every queued operation has an `opId`.
- Apps Script checks `_Log` before applying an operation.
- Processed IDs are recorded so retries never duplicate a receipt.
- `LockService` prevents two simultaneous writes from interleaving.

### 5.2 Apps Script endpoints

A single token-protected router, called by the PWA over **JSONP GET**:

| Action | Input | Result |
|---|---|---|
| `listMonths` | — | Visible tabs matching `MM/YY` |
| `ensureMonth` | `month` | Existing or newly copied month tab |
| `getMonth` | `month` | Categories, summary, totals, earnings rows |
| `appendSpending` | `month`, `items[]` (`opId`, `category`, `amount`) | Appended rows |
| `getCategory` | `month`, `category` | Numbered individual amounts (`row`, `amount`), total, count |
| `updateSpending` | `month`, `category`, `row`, `amount`, `expected`, `opId` | Updated cell; `ROW_CHANGED` if `expected` no longer matches |
| `deleteSpending` | `month`, `category`, `row`, `expected`, `opId` | Cleared cell (rows are shared by categories) |
| `upsertEarning` | `month`, `opId`, `date`, `amount`, `mode`, `before` (optional) | Updated/inserted earnings row; a retry whose amount already landed is a no-op |
| `addCategory` | `month`, `opId`, `name`, `scope` | New column + summary row |
| `removeCategory` | `month`, `opId`, `name`, `scope` | Deleted column + summary row |

- Token stored in Script Properties.
- Deployment: **Execute as: me**, **Who has access: anyone**.
- The Sheet itself stays private.
- JSONP is used because a plain browser `fetch` to Apps Script is blocked by
  CORS and the opaque redirect. `doPost` still exists for manual testing, but
  the PWA only calls `doGet` with a callback.
- Callback names are validated to a JavaScript-identifier pattern.
- All returned payloads are JSON (wrapped in the callback for JSONP).

### 5.3 Security

- The script URL + token are entered once by the builder and stored in IndexedDB.
- Do not commit the token to a public repository.
- The Sheet is never published publicly.
- The token is a bearer secret; acceptable for family use.

---

## 6. PWA structure

```
Hawker/
  PLAN.md
  README.md
  docs/                    ← published by GitHub Pages
    index.html
    app.css
    manifest.webmanifest
    sw.js
    js/
      app.js
      api.js
      db.js
      i18n.js
      ui.js
      screens/
        home.js
        spending.js
        earnings.js
        details.js
        graph.js
        setup.js
    icons/
      icon-180.png
      icon-192.png
      icon-512.png
  apps-script/
    Code.gs
    appsscript.json
  scripts/                 ← local mock/e2e test tooling (not published)
```

- `manifest.webmanifest`: name 账本, `display: standalone`, theme/background colours, icons.
- Apple meta tags: `apple-mobile-web-app-capable`, status bar style, `apple-touch-icon`.
- Safe areas: `viewport-fit=cover`, `env(safe-area-inset-*)`.
- System font stack; no external fonts.
- Touch targets at least 44 px.
- Service worker: cache-first app shell, versioned cache, update prompt on new version.
- Charts: plain SVG/CSS bars, no chart library.
- Local testing: `python -m http.server 8123` inside `docs/`.
- Deploy: push to GitHub and enable Pages with **main / docs**.

---

## 7. Local data model

IndexedDB stores (small built-in wrapper, no library):

| Store | Key | Fields |
|---|---|---|
| `settings` | `key` | `key`, `value` |
| `months` | `month` | `month`, `data` (categories, summary, totals, earnings), `fetchedAt` |
| `categoryItems` | `"MM/YY\|category"` | `key`, `data` (items, total, count), `fetchedAt` |
| `outbox` | `opId` | `opId`, `action`, `payload`, `status`, `createdAt`, `error` |

- Settings include `language`, `sheetUrl`, `syncUrl`, `syncToken`, and the
  cached month list.
- Optimistic spending/earning updates are written into the `months` cache.
- Failed permanent operations stay in `outbox` with `status: "error"` until
  retried from Set Up.

- `month` is `MM/YY`.
- `date` is ISO `YYYY-MM-DD`; display as `DD/MM`.
- Amounts are stored as numbers.
- Cache is refreshed after a successful sync.

---

## 8. Build plan

### Phase 0 — Sheet preparation (manual)

- Create a hidden `_Template` tab in the workbook.
- Copy the existing month layout into it:
  - `ITEM | 洗碗 … 其他`
  - `ITEM | AMT` summary with formulas
  - `做 / 用 / 赚` block
  - empty `日期 | 金额` earnings table to the right
  - formatting and column widths
- Create the Apps Script project bound to this workbook.
- Add a hidden `_Log` tab.

### Phase 1 — Apps Script backend

- Token in Script Properties.
- `doGet` JSONP router (plus an unused `doPost` for manual tests).
- `_Log` idempotency checks.
- `LockService` around writes.
- Dynamic layout detection:
  - category header range
  - summary block
  - 做/用/赚 cells
  - earnings table
- Endpoints: `listMonths`, `ensureMonth`, `getMonth`, `appendSpending`, `upsertEarning`, `addCategory`, `removeCategory`.
- Test every endpoint from a local HTML page before building the UI.

### Phase 2 — PWA shell

- Static files and routing.
- Manifest, icons, service worker.
- Chinese-first i18n dictionary with English toggle.
- Install instructions for iOS Safari.
- Deploy to a free host early so it can be tested on the actual iPhones.

### Phase 3 — Data + sync layer

- IndexedDB schema.
- JSONP API client with token.
- Outbox queue, retry, online/offline events.
- Optimistic UI updates and cache refresh.
- Idempotency via `opId`.

### Phase 4 — Screens

- Home: summary cards, buttons, daily earnings table.
- Spending: category list, repeated amount inputs, submit.
- Earnings: unrestricted past date picker, target month display, amount, 累加/替换, submit.
- Details: month dropdown, category table, tap a category to edit or delete its entries.
- Graph: month dropdown, bar chart, labels, landscape prompt.
- Set Up: language, Sheet link, template reminder, category +/−, advanced sync settings.

### Phase 5 — Category management

- Add/remove flows with scope choice.
- Validation and confirmations.
- Refresh categories and formulas after structural changes.
- Test that past tabs remain untouched.

### Phase 6 — iPhone testing and deployment

- Deploy to the free host.
- Add to Home Screen in Safari.
- Test:
  - first run and install
  - spending append
  - earnings replace and sum
  - earnings in another month (tab creation)
  - month rollover
  - category add/remove (current only and current + future)
  - formulas after category changes
  - offline queue and retry
  - duplicate prevention via `_Log`
  - Details for past months
  - Graph month selector and landscape
  - language toggle
  - Sheet link hyperlink
  - template-missing error
- Confirm the Sheet is the backup; no separate export is required.

---

## 9. Out of scope (v1)

- Native iOS app / App Store distribution
- Apple Developer Program
- User accounts or login
- Receipt photos
- Multi-device real-time sync beyond the Sheet
- Push notifications or reminders
- Background sync while the PWA is closed
- Editing past month tabs
- Editing the Sheet directly and expecting the app to pick it up (Sheet is authoritative on refresh, but app-editing conflicts are not handled)
- Automatic category translation in the Sheet
- Cloud providers other than Google Sheets + Apps Script

---

## 10. Decisions log

| Topic | Decision |
|---|---|
| App name | 账本 |
| Platform | PWA, iPhone, Add to Home Screen |
| Cost | $0 |
| Language | Simplified Chinese default; English toggle for builder |
| Currency | SGD (`S$`) |
| Date format | `DD/MM` |
| Spending time model | No dates; month picker defaults to the current month, past months selectable |
| Spending row model | One receipt per row; categories append independently |
| Column A | Always blank |
| Earnings model | One row per date; any past date, any month |
| Duplicate dates | Toggle on Earnings page: 替换 (default) / 累加 |
| Future earnings | Blocked |
| 做 / 用 / 赚 | Bar totals above; Home's three cards |
| Details | Category totals; tap a category for editable entries |
| Graph | Daily earnings bars, month selector, landscape |
| Earnings table | `日期 | 金额`, right of summary |
| Categories | Editable in Set Up; add after 其他; remove with confirmation |
| Category scope | 仅本月 or 本月及以后 |
| Past tabs | Never modified |
| Month creation | App copies hidden `_Template` |
| Tab naming | `MM/YY`, no spaces |
| Sheet writing | Direct via Apps Script |
| Offline | Queue in IndexedDB; flush when open/online |
| Template | Hidden `_Template`, manual creation, app copies |
| Sync credentials | Advanced section in Set Up, entered once |
