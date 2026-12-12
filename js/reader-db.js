(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});

  const DB_NAME = 'myvocab_reader_db_v1';
  const DB_VERSION = 1;
  const STORE_BOOKS = 'books';
  const STORE_DICT = 'dict_cache';
  const MAX_DICT_CACHE_ENTRIES = 2000;

  let dbPromise = null;

  function isSupported() {
    return typeof global.indexedDB !== 'undefined';
  }

  function open() {
    if (!isSupported()) {
      return Promise.reject(new Error('Trình duyệt không hỗ trợ IndexedDB để lưu file sách.'));
    }
    if (dbPromise) return dbPromise;

    dbPromise = new Promise(function (resolve, reject) {
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = function (event) {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_BOOKS)) {
          const bookStore = db.createObjectStore(STORE_BOOKS, { keyPath: 'id' });
          bookStore.createIndex('lastOpenedAt', 'lastOpenedAt', { unique: false });
          bookStore.createIndex('addedAt', 'addedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_DICT)) {
          const dictStore = db.createObjectStore(STORE_DICT, { keyPath: 'key' });
          dictStore.createIndex('cachedAt', 'cachedAt', { unique: false });
        }
      };

      req.onsuccess = function () {
        const db = req.result;
        db.onversionchange = function () {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      req.onerror = function () {
        dbPromise = null;
        reject(req.error || new Error('Không thể mở cơ sở dữ liệu IndexedDB.'));
      };
    });

    return dbPromise;
  }

  /**
   * Hash nhanh FNV-1a 64-bit dạng hex (luôn chạy được cả trên HTTP thường trên mạng LAN điện thoại).
   */
  function fnv1aHex(bytes) {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < bytes.length; i++) {
      h1 ^= bytes[i];
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= bytes[i] ^ (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
    const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
    return p1 + p2;
  }

  function readBlobSliceBytes(blob, start, end) {
    return new Promise(function (resolve, reject) {
      const slice = blob.slice(start, end);
      if (typeof slice.arrayBuffer === 'function') {
        slice.arrayBuffer().then(function (buf) {
          resolve(new Uint8Array(buf));
        }, reject);
        return;
      }
      const reader = new FileReader();
      reader.onload = function () {
        resolve(new Uint8Array(reader.result));
      };
      reader.onerror = function () {
        reject(reader.error || new Error('Không thể đọc dữ liệu file.'));
      };
      reader.readAsArrayBuffer(slice);
    });
  }

  /**
   * Sinh bookId ổn định theo nội dung file (kích thước + 64KB đầu + 16KB cuối)
   * để tiến độ đọc khớp nhau giữa máy tính và điện thoại khi mở cùng 1 file sách.
   */
  function computeBookId(file) {
    const size = file.size || 0;
    const headEnd = Math.min(size, 65536);
    const tailStart = Math.max(headEnd, size - 16384);

    return Promise.all([
      readBlobSliceBytes(file, 0, headEnd),
      tailStart < size ? readBlobSliceBytes(file, tailStart, size) : Promise.resolve(new Uint8Array(0))
    ]).then(function (parts) {
      const head = parts[0];
      const tail = parts[1];
      const combined = new Uint8Array(head.length + tail.length);
      combined.set(head, 0);
      combined.set(tail, head.length);

      if (global.crypto && global.crypto.subtle && typeof global.crypto.subtle.digest === 'function') {
        return global.crypto.subtle
          .digest('SHA-256', combined)
          .then(function (hashBuf) {
            const arr = Array.from(new Uint8Array(hashBuf)).slice(0, 10);
            const hex = arr.map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
            return 'book_' + size + '_' + hex;
          })
          .catch(function () {
            return 'book_' + size + '_' + fnv1aHex(combined);
          });
      }

      return 'book_' + size + '_' + fnv1aHex(combined);
    });
  }

  function saveBook(record) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE_BOOKS, 'readwrite');
        const store = tx.objectStore(STORE_BOOKS);
        store.put(record);
        tx.oncomplete = function () { resolve(record); };
        tx.onerror = function () { reject(tx.error || new Error('Không thể lưu file sách vào bộ nhớ máy.')); };
      });
    });
  }

  /**
   * Trả về danh sách metadata sách (không nạp fileBlob nặng vào RAM).
   */
  function listBooks() {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE_BOOKS, 'readonly');
        const store = tx.objectStore(STORE_BOOKS);
        const items = [];
        const req = store.openCursor();

        req.onsuccess = function (e) {
          const cursor = e.target.result;
          if (!cursor) {
            items.sort(function (a, b) {
              const ta = new Date(a.lastOpenedAt || a.addedAt || 0).getTime();
              const tb = new Date(b.lastOpenedAt || b.addedAt || 0).getTime();
              return tb - ta;
            });
            resolve(items);
            return;
          }
          const val = cursor.value;
          items.push({
            id: val.id,
            title: val.title || val.fileName || 'Không tiêu đề',
            author: val.author || '',
            format: val.format || 'epub',
            fileName: val.fileName || '',
            fileSize: val.fileSize || 0,
            coverDataUrl: val.coverDataUrl || '',
            totalUnits: val.totalUnits || 1,
            addedAt: val.addedAt || null,
            lastOpenedAt: val.lastOpenedAt || null
          });
          cursor.continue();
        };

        req.onerror = function () {
          reject(req.error || new Error('Không thể tải danh sách sách.'));
        };
      });
    });
  }

  function getBook(id) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE_BOOKS, 'readonly');
        const req = tx.objectStore(STORE_BOOKS).get(id);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error || new Error('Không thể mở sách từ bộ nhớ.')); };
      });
    });
  }

  function updateBookMeta(id, patch) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE_BOOKS, 'readwrite');
        const store = tx.objectStore(STORE_BOOKS);
        const req = store.get(id);
        req.onsuccess = function () {
          const existing = req.result;
          if (!existing) {
            resolve(null);
            return;
          }
          const updated = Object.assign({}, existing, patch);
          store.put(updated);
          tx.oncomplete = function () { resolve(updated); };
        };
        req.onerror = function () { reject(req.error); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function deleteBook(id) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE_BOOKS, 'readwrite');
        tx.objectStore(STORE_BOOKS).delete(id);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error || new Error('Không thể xóa sách.')); };
      });
    });
  }

  function getDictCache(key) {
    if (!isSupported()) return Promise.resolve(null);
    return open()
      .then(function (db) {
        return new Promise(function (resolve) {
          const tx = db.transaction(STORE_DICT, 'readonly');
          const req = tx.objectStore(STORE_DICT).get(key);
          req.onsuccess = function () {
            resolve(req.result ? req.result.data : null);
          };
          req.onerror = function () { resolve(null); };
        });
      })
      .catch(function () { return null; });
  }

  function setDictCache(key, data) {
    if (!isSupported() || !key || !data) return Promise.resolve(false);
    return open()
      .then(function (db) {
        return new Promise(function (resolve) {
          const tx = db.transaction(STORE_DICT, 'readwrite');
          const store = tx.objectStore(STORE_DICT);
          store.put({
            key: key,
            data: data,
            cachedAt: Date.now()
          });
          tx.oncomplete = function () {
            pruneDictCache(db);
            resolve(true);
          };
          tx.onerror = function () { resolve(false); };
        });
      })
      .catch(function () { return false; });
  }

  function pruneDictCache(db) {
    try {
      const tx = db.transaction(STORE_DICT, 'readwrite');
      const store = tx.objectStore(STORE_DICT);
      const countReq = store.count();
      countReq.onsuccess = function () {
        const total = countReq.result || 0;
        if (total <= MAX_DICT_CACHE_ENTRIES) return;
        let toDelete = total - MAX_DICT_CACHE_ENTRIES + 100;
        const idx = store.index('cachedAt');
        const curReq = idx.openCursor();
        curReq.onsuccess = function (e) {
          const cursor = e.target.result;
          if (!cursor || toDelete <= 0) return;
          cursor.delete();
          toDelete--;
          cursor.continue();
        };
      };
    } catch (e) {
      // ignore
    }
  }

  function clearDictCache() {
    if (!isSupported()) return Promise.resolve(false);
    return open()
      .then(function (db) {
        return new Promise(function (resolve) {
          const tx = db.transaction(STORE_DICT, 'readwrite');
          tx.objectStore(STORE_DICT).clear();
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        });
      })
      .catch(function () { return false; });
  }

  MyVocab.ReaderDB = {
    isSupported: isSupported,
    open: open,
    computeBookId: computeBookId,
    saveBook: saveBook,
    listBooks: listBooks,
    getBook: getBook,
    updateBookMeta: updateBookMeta,
    deleteBook: deleteBook,
    getDictCache: getDictCache,
    setDictCache: setDictCache,
    clearDictCache: clearDictCache
  };
})(window);
