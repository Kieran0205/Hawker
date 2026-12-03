import {
  h,
  icon,
  screenHeader,
  dialog,
  emptyState
} from '../ui.js';
import { normalizeSyncUrl } from '../api.js';
import { APP_VERSION, BUILD_DATE } from '../version.js';

export async function setupScreen(ctx) {
  const month = ctx.state.currentMonth;
  const configured = ctx.configured();
  const data = await ctx.loadMonth(month);
  const categories = data.categories || [];
  const settings = ctx.settings;

  let failedEntries = [];
  try {
    const outbox = await ctx.db.getOutbox();
    failedEntries = outbox.filter((entry) => entry.status === 'error');
  } catch (err) {
    failedEntries = [];
  }

  const root = h('div', { class: 'screen setup' });
  root.appendChild(screenHeader(ctx, ctx.t('setup')));

  /* ---------------- language ---------------- */
  const zhBtn = h('button', { class: 'segment', type: 'button' }, '中文');
  const enBtn = h('button', { class: 'segment', type: 'button' }, 'English');
  const paintLang = () => {
    const isZh = ctx.lang === 'zh';
    zhBtn.classList.toggle('active', isZh);
    enBtn.classList.toggle('active', !isZh);
    zhBtn.setAttribute('aria-pressed', isZh ? 'true' : 'false');
    enBtn.setAttribute('aria-pressed', isZh ? 'false' : 'true');
  };
  paintLang();
  zhBtn.addEventListener('click', async () => {
    if (ctx.lang === 'zh') return;
    await ctx.saveSettings({ language: 'zh' });
    ctx.render();
  });
  enBtn.addEventListener('click', async () => {
    if (ctx.lang === 'en') return;
    await ctx.saveSettings({ language: 'en' });
    ctx.render();
  });

  root.appendChild(
    h(
      'section',
      { class: 'settings-section' },
      h('h2', { class: 'section-title' }, ctx.t('language')),
      h('div', { class: 'segmented' }, zhBtn, enBtn),
      h('p', { class: 'section-hint' }, ctx.t('languageHint'))
    )
  );

  /* ---------------- sheet link ---------------- */
  const sheetInput = h('input', {
    class: 'text-input',
    type: 'url',
    inputmode: 'url',
    autocomplete: 'off',
    placeholder: 'https://docs.google.com/spreadsheets/d/…',
    value: settings.sheetUrl || '',
    'aria-label': ctx.t('sheetLink')
  });

  const openLink = makeSheetLink(settings.sheetUrl, ctx);
  const linkRow = h('div', { class: 'link-row' }, openLink || null);

  root.appendChild(
    h(
      'section',
      { class: 'settings-section' },
      h('h2', { class: 'section-title' }, ctx.t('sheetLink')),
      sheetInput,
      h('p', { class: 'section-hint' }, ctx.t('sheetLinkHint')),
      linkRow
    )
  );

  /* ---------------- template reminder ---------------- */
  root.appendChild(
    h(
      'section',
      { class: 'settings-section reminder' },
      h('div', { class: 'reminder-head' }, icon('alert'), h('h2', null, ctx.t('templateReminder'))),
      h('p', null, ctx.t('templateHint')),
      h('p', { class: 'muted' }, ctx.t('templateMissingHint'))
    )
  );

  /* ---------------- categories ---------------- */
  const addBtn = h(
    'button',
    { class: 'round-btn', type: 'button', 'aria-label': ctx.t('addCategory'), title: ctx.t('addCategory') },
    icon('plus')
  );
  addBtn.addEventListener('click', () => addCategoryFlow(ctx, addBtn, month, categories));

  const categoryList = h(
    'ul',
    { class: 'category-list' },
    categories.length
      ? categories.map((name) => categoryRow(ctx, name, month))
      : null
  );

  const categorySection = h(
    'section',
    { class: 'settings-section' },
    h(
      'div',
      { class: 'section-head' },
      h('h2', { class: 'section-title' }, ctx.t('categoryListTitle')),
      addBtn
    ),
    categories.length
      ? categoryList
      : emptyState(ctx.t('noCategories')),
    h('p', { class: 'section-hint' }, ctx.t('addCategoryHint'))
  );
  root.appendChild(categorySection);

  function categoryRow(ctx, name, month) {
    const removeBtn = h(
      'button',
      {
        class: 'round-btn danger',
        type: 'button',
        'aria-label': ctx.t('removeCategory') + ' ' + ctx.cat(name),
        title: ctx.t('removeCategory')
      },
      icon('minus')
    );
    removeBtn.addEventListener('click', () => removeCategoryFlow(ctx, removeBtn, month, name));
    return h(
      'li',
      { class: 'category-item' },
      h('span', { class: 'category-name' },
        ctx.cat(name),
        ctx.cat(name) !== name ? h('span', { class: 'category-sub' }, name) : null
      ),
      removeBtn
    );
  }

  /* ---------------- advanced sync ---------------- */
  const syncUrlInput = h('input', {
    class: 'text-input',
    type: 'url',
    inputmode: 'url',
    autocomplete: 'off',
    placeholder: 'https://script.google.com/macros/s/…/exec',
    value: settings.syncUrl || '',
    'aria-label': ctx.t('syncUrl')
  });

  const tokenInput = h('input', {
    class: 'text-input',
    type: 'password',
    autocomplete: 'off',
    autocapitalize: 'none',
    spellcheck: false,
    placeholder: ctx.t('syncToken'),
    value: settings.syncToken || '',
    'aria-label': ctx.t('syncToken')
  });

  const testBtn = h(
    'button',
    { class: 'btn ghost wide', type: 'button' },
    ctx.t('testConnection')
  );
  testBtn.addEventListener('click', async () => {
    const candidate = {
      ...ctx.settings,
      syncUrl: syncUrlInput.value.trim(),
      syncToken: tokenInput.value.trim()
    };
    if (!candidate.syncUrl || !candidate.syncToken) {
      ctx.toast(ctx.t('syncNotConfigured'), 'info');
      return;
    }
    if (!normalizeSyncUrl(candidate.syncUrl)) {
      ctx.toast(ctx.t('invalidSyncUrl'), 'error');
      return;
    }
    if (candidate.syncToken.length < 12) {
      ctx.toast(ctx.t('tokenTooShort'), 'error');
      return;
    }
    testBtn.disabled = true;
    testBtn.textContent = ctx.t('testing');
    try {
      await ctx.api.ping(candidate);
      ctx.toast(ctx.t('connectionOk'), 'ok');
    } catch (err) {
      ctx.toast(ctx.t('connectionFailed') + '：' + ctx.errorText(err), 'error');
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = ctx.t('testConnection');
    }
  });

  const advanced = h(
    'details',
    { class: 'settings-section advanced' },
    h('summary', null, ctx.t('syncAdvanced')),
    h('p', { class: 'section-hint' }, ctx.t('advancedHint')),
    h('label', { class: 'field-label' }, ctx.t('syncUrl')),
    syncUrlInput,
    h('label', { class: 'field-label spaced' }, ctx.t('syncToken')),
    tokenInput,
    h('div', { class: 'advanced-actions' }, testBtn)
  );
  root.appendChild(advanced);

  /* ---------------- sync queue ---------------- */
  if (ctx.state.pending > 0 || ctx.state.failed > 0) {
    const retryBtn = h(
      'button',
      { class: 'btn ghost wide', type: 'button' },
      ctx.t('retry')
    );
    retryBtn.addEventListener('click', async () => {
      retryBtn.disabled = true;
      await retryFailed(ctx);
      await ctx.flushOutbox();
      retryBtn.disabled = false;
      ctx.render();
    });

    const syncNowBtn = h(
      'button',
      { class: 'btn primary wide', type: 'button' },
      ctx.t('syncNow')
    );
    syncNowBtn.addEventListener('click', async () => {
      syncNowBtn.disabled = true;
      await ctx.flushOutbox();
      syncNowBtn.disabled = false;
      ctx.render();
    });

    root.appendChild(
      h(
        'section',
        { class: 'settings-section queue' },
        h('h2', { class: 'section-title' }, ctx.t('syncQueue')),
        h(
          'p',
          { class: 'section-hint' },
          ctx.t('pendingSync') + ' ' + ctx.state.pending + ' ' + ctx.t('pendingItems') +
            (ctx.state.failed ? ' · ' + ctx.t('syncFailed') + ' ' + ctx.state.failed : '')
        ),
        failedEntries.length
          ? h(
              'ul',
              { class: 'failed-list' },
              failedEntries.map((entry) =>
                h(
                  'li',
                  null,
                  actionLabel(ctx, entry.action) +
                    ' · ' +
                    ((entry.payload && entry.payload.month) || '') +
                    ' — ' +
                    ctx.errorText({ code: entry.error })
                )
              )
            )
          : null,
        h(
          'div',
          { class: 'advanced-actions' },
          syncNowBtn,
          ctx.state.failed ? retryBtn : null
        )
      )
    );
  }

  /* ---------------- save bar ---------------- */
  const saveBtn = h(
    'button',
    { class: 'btn primary wide submit-btn', type: 'button' },
    ctx.t('save')
  );
  saveBtn.addEventListener('click', async () => {
    const saved = await saveFields(ctx, sheetInput, syncUrlInput, tokenInput);
    if (!saved) return;
    ctx.toast(ctx.t('settingsSaved'), 'ok');
    if (ctx.configured() && ctx.state.online) {
      await ctx.flushOutbox();
    }
    ctx.render();
  });

  root.appendChild(
    h('div', { class: 'submit-bar single' }, saveBtn)
  );

  root.appendChild(
    h('footer', { class: 'home-footer' },
      ctx.t('version') + ' ' + APP_VERSION + ' · ' + BUILD_DATE,
      ctx.configured() ? h('div', null, ctx.t('dataSource')) : null
    )
  );

  return root;
}

function makeSheetLink(url, ctx) {
  const value = String(url || '').trim();
  if (!value) return null;
  let href = value;
  if (!/^https?:\/\//i.test(href)) href = 'https://' + href;
  try {
    // Validate the URL before turning it into a tappable link.
    // eslint-disable-next-line no-new
    new URL(href);
  } catch (err) {
    return null;
  }
  return h(
    'a',
    { class: 'btn ghost wide', href: href, target: '_blank', rel: 'noopener noreferrer' },
    ctx.t('openSheet')
  );
}

async function saveFields(ctx, sheetInput, syncUrlInput, tokenInput) {
  const sheetUrl = sheetInput.value.trim();
  const syncUrl = syncUrlInput.value.trim();
  const syncToken = tokenInput.value.trim();

  if (syncUrl && !normalizeSyncUrl(syncUrl)) {
    ctx.toast(ctx.t('invalidSyncUrl'), 'error');
    return false;
  }
  if (syncToken && syncToken.length < 12) {
    ctx.toast(ctx.t('tokenTooShort'), 'error');
    return false;
  }
  if (sheetUrl) {
    let test = sheetUrl;
    if (!/^https?:\/\//i.test(test)) test = 'https://' + test;
    try {
      // eslint-disable-next-line no-new
      new URL(test);
    } catch (err) {
      ctx.toast(ctx.t('invalidSheetUrl'), 'error');
      return false;
    }
  }

  await ctx.saveSettings({ sheetUrl: sheetUrl, syncUrl: syncUrl, syncToken: syncToken });
  return true;
}

async function addCategoryFlow(ctx, button, month, categories) {
  if (!ctx.configured()) {
    ctx.toast(ctx.t('syncNotConfigured'), 'info');
    ctx.navigate('setup');
    return;
  }
  if (!ctx.state.online) {
    ctx.toast(ctx.t('needOnline'), 'info');
    return;
  }

  const result = await dialog({
    title: ctx.t('addCategory'),
    message: ctx.t('categoryNameHint'),
    input: { placeholder: ctx.t('namePlaceholder'), value: '' },
    options: [
      { label: ctx.t('scopeCurrent'), value: 'current', primary: true },
      { label: ctx.t('scopeFuture'), value: 'future' }
    ],
    hint: ctx.t('addCategoryHint')
  });
  if (!result) return;

  const name = String(result.value || '').trim();
  if (!name) {
    ctx.toast(ctx.t('nameRequired'), 'error');
    return;
  }
  if (categories.indexOf(name) >= 0) {
    ctx.toast(ctx.t('categoryExists'), 'error');
    return;
  }

  button.disabled = true;
  try {
    const response = await ctx.api.addCategory(ctx.settings, {
      month: month,
      opId: ctx.api.newOpId(),
      name: name,
      scope: result.option
    });
    ctx.toast(ctx.t('categoryAdded'), 'ok');
    if (response && response.snapshot) {
      await ctx.cacheMonth(month, response.snapshot);
      await ctx.rememberMonths([month]);
    } else {
      await ctx.invalidateMonth(month);
      await ctx.invalidateMonths();
    }
    ctx.render();
  } catch (err) {
    ctx.toast(ctx.errorText(err), 'error');
    button.disabled = false;
  }
}

async function removeCategoryFlow(ctx, button, month, name) {
  if (!ctx.configured()) {
    ctx.toast(ctx.t('syncNotConfigured'), 'info');
    return;
  }
  if (!ctx.state.online) {
    ctx.toast(ctx.t('needOnline'), 'info');
    return;
  }

  const result = await dialog({
    title: ctx.t('removeCategory') + ' · ' + ctx.cat(name),
    message: ctx.t('removeWarning'),
    options: [
      { label: ctx.t('scopeCurrent'), value: 'current', primary: true },
      { label: ctx.t('scopeFuture'), value: 'future' }
    ],
    hint: ctx.t('removeCategoryHint'),
    danger: true
  });
  if (!result) return;

  button.disabled = true;
  await removeCategory(ctx, month, name, result.option);
  button.disabled = false;
}

async function removeCategory(ctx, month, name, scope) {
  try {
    const response = await ctx.api.removeCategory(ctx.settings, {
      month: month,
      opId: ctx.api.newOpId(),
      name: name,
      scope: scope
    });
    ctx.toast(ctx.t('categoryRemoved'), 'ok');
    if (response && response.snapshot) {
      await ctx.cacheMonth(month, response.snapshot);
      await ctx.rememberMonths([month]);
    } else {
      await ctx.invalidateMonth(month);
      await ctx.invalidateMonths();
    }
    ctx.render();
  } catch (err) {
    ctx.toast(ctx.errorText(err), 'error');
  }
}

function actionLabel(ctx, action) {
  if (action === 'appendSpending') return ctx.t('spending');
  if (action === 'upsertEarning') return ctx.t('earnings');
  if (action === 'addCategory' || action === 'removeCategory') return ctx.t('category');
  return action;
}

async function retryFailed(ctx) {
  try {
    const all = await ctx.db.getOutbox();
    for (const entry of all) {
      if (entry.status === 'error') {
        await ctx.db.putOutbox({ ...entry, status: 'pending', error: '' });
      }
    }
    await ctx.refreshPending();
  } catch (err) {
    // Ignore; the queue will simply stay as it was.
  }
}
