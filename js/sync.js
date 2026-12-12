(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});

  const SYNC_CONFIG_KEY = 'myvocab_sync_config_v1';
  const GIST_FILENAME = 'myvocab-data.json';
  const GIST_DESCRIPTION = 'MyVocab Personal Vocabulary Sync (Private)';
  const GITHUB_API_BASE = 'https://api.github.com';

  function loadConfig() {
    try {
      const raw = global.localStorage.getItem(SYNC_CONFIG_KEY);
      if (!raw) {
        return {
          token: '',
          gistId: '',
          autoSync: true,
          lastSyncedAt: null
        };
      }
      const parsed = JSON.parse(raw);
      return {
        token: String((parsed && parsed.token) || '').trim(),
        gistId: String((parsed && parsed.gistId) || '').trim(),
        autoSync: parsed && parsed.autoSync !== undefined ? Boolean(parsed.autoSync) : true,
        lastSyncedAt: (parsed && parsed.lastSyncedAt) || null
      };
    } catch (e) {
      return {
        token: '',
        gistId: '',
        autoSync: true,
        lastSyncedAt: null
      };
    }
  }

  function saveConfig(cfg) {
    try {
      const clean = {
        token: String((cfg && cfg.token) || '').trim(),
        gistId: String((cfg && cfg.gistId) || '').trim(),
        autoSync: cfg && cfg.autoSync !== undefined ? Boolean(cfg.autoSync) : true,
        lastSyncedAt: (cfg && cfg.lastSyncedAt) || null
      };
      global.localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(clean));
      return clean;
    } catch (e) {
      console.error('Không thể lưu cấu hình đồng bộ:', e);
      return cfg;
    }
  }

  function clearConfig() {
    try {
      global.localStorage.removeItem(SYNC_CONFIG_KEY);
    } catch (e) {
      // ignore
    }
    return {
      token: '',
      gistId: '',
      autoSync: true,
      lastSyncedAt: null
    };
  }

  function buildHeaders(token) {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json'
    };
  }

  function parseGitHubError(status, body) {
    if (status === 401) {
      return 'Token GitHub không hợp lệ hoặc đã hết hạn. Vui lòng tạo lại Token (classic) có tích quyền "gist".';
    }
    if (status === 403) {
      return 'Token không có quyền "gist" (lưu ý: cần dùng Tokens (classic) bắt đầu bằng ghp_, KHÔNG dùng Fine-grained token).';
    }
    if (status === 404) {
      return 'Không tìm thấy Gist đã lưu. Hãy để trống Gist ID và kết nối lại để tự tìm/tạo mới.';
    }
    const msg = body && body.message ? body.message : '';
    return msg ? `Lỗi GitHub (${status}): ${msg}` : `Không thể kết nối GitHub (mã lỗi ${status}).`;
  }

  function apiRequest(path, method, token, bodyObj) {
    if (typeof global.fetch !== 'function') {
      return Promise.reject(new Error('Trình duyệt không hỗ trợ fetch API để đồng bộ.'));
    }

    const opts = {
      method: method || 'GET',
      headers: buildHeaders(token),
      cache: 'no-store'
    };
    if (bodyObj !== undefined) {
      opts.body = JSON.stringify(bodyObj);
    }

    return global
      .fetch(GITHUB_API_BASE + path, opts)
      .then(function (res) {
        return res
          .json()
          .catch(function () { return null; })
          .then(function (data) {
            if (!res.ok) {
              throw new Error(parseGitHubError(res.status, data));
            }
            return data;
          });
      });
  }

  function buildCloudPayload(state) {
    return {
      app: 'MyVocab',
      version: 1,
      lastModifiedAt: state.lastModifiedAt || new Date().toISOString(),
      settings: state.settings,
      readerSettings: state.readerSettings || {},
      readerProgress: state.readerProgress || {},
      decks: state.decks,
      cards: state.cards
    };
  }

  function findExistingMyVocabGist(token) {
    return apiRequest('/gists?per_page=100', 'GET', token).then(function (list) {
      if (!Array.isArray(list)) return null;
      const found = list.find(function (g) {
        return g && g.files && Object.prototype.hasOwnProperty.call(g.files, GIST_FILENAME);
      });
      return found ? found.id : null;
    });
  }

  function createPrivateGist(token, state) {
    const payload = buildCloudPayload(state);
    const files = {};
    files[GIST_FILENAME] = {
      content: JSON.stringify(payload, null, 2)
    };
    return apiRequest('/gists', 'POST', token, {
      description: GIST_DESCRIPTION,
      public: false,
      files: files
    }).then(function (gist) {
      return {
        gistId: gist.id,
        htmlUrl: gist.html_url || '',
        updatedAt: gist.updated_at || payload.lastModifiedAt
      };
    });
  }

  function pushToGist(token, gistId, state) {
    const payload = buildCloudPayload(state);
    const files = {};
    files[GIST_FILENAME] = {
      content: JSON.stringify(payload, null, 2)
    };
    return apiRequest('/gists/' + encodeURIComponent(gistId), 'PATCH', token, {
      description: GIST_DESCRIPTION,
      files: files
    }).then(function (gist) {
      return {
        gistId: gist.id,
        htmlUrl: gist.html_url || '',
        updatedAt: payload.lastModifiedAt
      };
    });
  }

  function pullFromGist(token, gistId) {
    return apiRequest('/gists/' + encodeURIComponent(gistId), 'GET', token).then(function (gist) {
      const fileObj = gist && gist.files && gist.files[GIST_FILENAME];
      if (!fileObj) {
        throw new Error(`Gist này không chứa file ${GIST_FILENAME}.`);
      }

      const loadContent =
        fileObj.truncated && fileObj.raw_url
          ? global.fetch(fileObj.raw_url, { cache: 'no-store' }).then(function (r) { return r.text(); })
          : Promise.resolve(fileObj.content || '');

      return loadContent.then(function (rawText) {
        const parsed = MyVocab.Storage.parseImportedJson(rawText);
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }
        let remoteRaw = null;
        try { remoteRaw = JSON.parse(rawText); } catch (e) { /* ignore */ }
        const remoteModifiedAt =
          (remoteRaw && remoteRaw.lastModifiedAt) ||
          (gist && gist.updated_at) ||
          new Date().toISOString();

        parsed.state.lastModifiedAt = remoteModifiedAt;
        return {
          gistId: gist.id,
          htmlUrl: gist.html_url || '',
          state: parsed.state,
          remoteModifiedAt: remoteModifiedAt
        };
      });
    });
  }

  /**
   * Kết nối lần đầu hoặc tìm kho đồng bộ đã có trên tài khoản GitHub:
   * - Nếu đã nhập gistId -> tải thử Gist đó.
   * - Nếu để trống -> tự quét danh sách Gist tìm file myvocab-data.json:
   *   + Nếu đã có (ví dụ mở trên điện thoại sau khi đã đồng bộ từ máy tính) -> trả về mode: 'found-remote' kèm dữ liệu Cloud.
   *   + Nếu chưa có (máy đầu tiên) -> tự tạo Secret Gist mới và đẩy dữ liệu hiện tại lên (mode: 'created').
   */
  function connectAndDiscover(token, optionalGistId, localState) {
    const cleanToken = String(token || '').trim();
    const cleanGistId = String(optionalGistId || '').trim();

    if (!cleanToken) {
      return Promise.reject(new Error('Vui lòng nhập GitHub Personal Access Token.'));
    }

    if (cleanGistId) {
      return pullFromGist(cleanToken, cleanGistId).then(function (res) {
        return {
          mode: 'found-remote',
          gistId: res.gistId,
          remoteState: res.state,
          remoteModifiedAt: res.remoteModifiedAt
        };
      });
    }

    return findExistingMyVocabGist(cleanToken).then(function (existingId) {
      if (existingId) {
        return pullFromGist(cleanToken, existingId).then(function (res) {
          return {
            mode: 'found-remote',
            gistId: res.gistId,
            remoteState: res.state,
            remoteModifiedAt: res.remoteModifiedAt
          };
        });
      }

      return createPrivateGist(cleanToken, localState).then(function (created) {
        return {
          mode: 'created',
          gistId: created.gistId,
          remoteModifiedAt: created.updatedAt
        };
      });
    });
  }

  /**
   * Đồng bộ thông minh theo mốc thời gian lastModifiedAt:
   * - Nếu Cloud mới hơn Local -> trả về action: 'pull' kèm state từ Cloud.
   * - Nếu Local mới hơn Cloud -> đẩy Local lên Cloud và trả về action: 'push'.
   * - Nếu ngang nhau -> trả về action: 'up-to-date'.
   */
  function smartSync(token, gistId, localState) {
    return pullFromGist(token, gistId).then(function (remote) {
      const localTs = localState.lastModifiedAt ? new Date(localState.lastModifiedAt).getTime() : 0;
      const remoteTs = remote.remoteModifiedAt ? new Date(remote.remoteModifiedAt).getTime() : 0;

      // Chênh lệch dưới 1.5 giây coi như đã đồng bộ
      if (Math.abs(remoteTs - localTs) <= 1500) {
        return {
          action: 'up-to-date',
          gistId: remote.gistId,
          syncedAt: new Date().toISOString()
        };
      }

      if (remoteTs > localTs) {
        return {
          action: 'pull',
          gistId: remote.gistId,
          state: remote.state,
          syncedAt: new Date().toISOString()
        };
      }

      return pushToGist(token, gistId, localState).then(function () {
        return {
          action: 'push',
          gistId: gistId,
          syncedAt: new Date().toISOString()
        };
      });
    });
  }

  function isConnected(cfg) {
    const c = cfg || loadConfig();
    return Boolean(c.token && c.gistId);
  }

  MyVocab.Sync = {
    GIST_FILENAME: GIST_FILENAME,
    loadConfig: loadConfig,
    saveConfig: saveConfig,
    clearConfig: clearConfig,
    isConnected: isConnected,
    connectAndDiscover: connectAndDiscover,
    smartSync: smartSync,
    pushToGist: pushToGist,
    pullFromGist: pullFromGist
  };
})(window);
