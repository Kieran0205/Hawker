// Apps Script client. All calls use JSONP (a GET request with a callback),
// which avoids browser CORS restrictions on Apps Script web apps.

let callbackSeq = 0;

export class ApiError extends Error {
  constructor(code, detail) {
    super(detail ? code + ': ' + detail : code);
    this.name = 'ApiError';
    this.code = code;
  }
}

export function normalizeSyncUrl(url) {
  const value = String(url || '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.toString();
  } catch (err) {
    return '';
  }
}

function configured(settings) {
  return !!(settings && settings.syncUrl && settings.syncToken);
}

export function isConfigured(settings) {
  return configured(settings);
}

export function call(settings, action, payload = {}, timeout = 30000) {
  return new Promise((resolve, reject) => {
    if (!configured(settings)) {
      reject(new ApiError('SYNC_NOT_CONFIGURED'));
      return;
    }

    const cbName = '__zhangben_cb_' + Date.now().toString(36) + '_' + ++callbackSeq;
    const script = document.createElement('script');
    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      try {
        delete window[cbName];
      } catch (err) {
        window[cbName] = undefined;
      }
      if (script.parentNode) script.parentNode.removeChild(script);
    };

    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    window[cbName] = (response) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (response && response.ok) {
        resolve(response.data);
      } else {
        const raw = (response && response.error) || 'UNKNOWN_ERROR';
        const [code, ...rest] = String(raw).split(':');
        reject(new ApiError(code.trim() || 'UNKNOWN_ERROR', rest.join(':').trim()));
      }
    };

    script.onerror = () => fail(new ApiError('NETWORK'));
    script.async = true;

    const params = new URLSearchParams();
    params.set('action', action);
    params.set('token', settings.syncToken);
    params.set('payload', JSON.stringify(payload || {}));
    params.set('callback', cbName);
    params.set('_', String(Date.now()));

    const base = normalizeSyncUrl(settings.syncUrl) || String(settings.syncUrl).trim();
    script.src = base + (base.indexOf('?') >= 0 ? '&' : '?') + params.toString();

    timer = setTimeout(() => fail(new ApiError('TIMEOUT')), timeout);
    document.head.appendChild(script);
  });
}

export function ping(settings) {
  return call(settings, 'ping', {}, 20000);
}

export function listMonths(settings) {
  return call(settings, 'listMonths');
}

export function getMonth(settings, month) {
  return call(settings, 'getMonth', { month });
}

export function ensureMonth(settings, month) {
  return call(settings, 'ensureMonth', { month });
}

export function appendSpending(settings, payload) {
  return call(settings, 'appendSpending', payload);
}

export function getCategory(settings, month, category) {
  return call(settings, 'getCategory', { month, category });
}

export function updateSpending(settings, payload) {
  return call(settings, 'updateSpending', payload);
}

export function deleteSpending(settings, payload) {
  return call(settings, 'deleteSpending', payload);
}

export function upsertEarning(settings, payload) {
  return call(settings, 'upsertEarning', payload);
}

export function addCategory(settings, payload) {
  return call(settings, 'addCategory', payload);
}

export function removeCategory(settings, payload) {
  return call(settings, 'removeCategory', payload);
}

export function newOpId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  return (
    Date.now().toString(36) +
    '-' +
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 10)
  );
}
