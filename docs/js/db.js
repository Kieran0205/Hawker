// Minimal IndexedDB wrapper. Stores:
//   settings      { key, value }
//   months        { month, data, fetchedAt }
//   categoryItems { key, data, fetchedAt }   key = "MM/YY|category"
//   outbox        { opId, action, payload, status, createdAt, error }

const DB_NAME = 'zhangben';
const DB_VERSION = 2;
const STORES = ['settings', 'months', 'categoryItems', 'outbox'];

let openPromise = null;

function openDB() {
  if (openPromise) return openPromise;
  openPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('INDEXEDDB_UNAVAILABLE'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          const keyPath =
            name === 'settings' || name === 'categoryItems'
              ? 'key'
              : name === 'months'
                ? 'month'
                : 'opId';
          db.createObjectStore(name, { keyPath });
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('INDEXEDDB_BLOCKED'));
  });
  return openPromise;
}

function run(storeName, mode, operation) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let result;
        try {
          result = operation(store);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('TX_ABORTED'));
      })
  );
}

function requestValue(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export const db = {
  async allSettings() {
    const rows = await run('settings', 'readonly', (store) => store.getAll());
    const out = {};
    for (const row of rows) out[row.key] = row.value;
    return out;
  },

  async getSetting(key) {
    const row = await run('settings', 'readonly', (store) => store.get(key));
    return row ? row.value : undefined;
  },

  async setSetting(key, value) {
    await run('settings', 'readwrite', (store) => store.put({ key, value }));
  },

  async setSettings(values) {
    await run('settings', 'readwrite', (store) => {
      for (const key of Object.keys(values)) store.put({ key, value: values[key] });
    });
  },

  async getMonth(month) {
    return run('months', 'readonly', (store) => store.get(month));
  },

  async putMonth(month, data, fetchedAt = Date.now()) {
    await run('months', 'readwrite', (store) => store.put({ month, data, fetchedAt }));
  },

  async deleteMonth(month) {
    await run('months', 'readwrite', (store) => store.delete(month));
  },

  async clearMonths() {
    await run('months', 'readwrite', (store) => store.clear());
  },

  async getCategoryItems(key) {
    return run('categoryItems', 'readonly', (store) => store.get(key));
  },

  async putCategoryItems(key, data, fetchedAt = Date.now()) {
    await run('categoryItems', 'readwrite', (store) =>
      store.put({ key, data, fetchedAt })
    );
  },

  async deleteCategoryItems(key) {
    await run('categoryItems', 'readwrite', (store) => store.delete(key));
  },

  async clearCategoryItemsForMonth(month) {
    const prefix = month + '|';
    await run('categoryItems', 'readwrite', (store) => {
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        if (String(cursor.key).indexOf(prefix) === 0) cursor.delete();
        cursor.continue();
      };
    });
  },

  async getOutbox() {
    return run('outbox', 'readonly', (store) => store.getAll());
  },

  async getOutboxEntry(opId) {
    return run('outbox', 'readonly', (store) => store.get(opId));
  },

  async putOutbox(entry) {
    await run('outbox', 'readwrite', (store) => store.put(entry));
  },

  async deleteOutbox(opId) {
    await run('outbox', 'readwrite', (store) => store.delete(opId));
  },

  async clearOutbox() {
    await run('outbox', 'readwrite', (store) => store.clear());
  }
};

export { requestValue };
