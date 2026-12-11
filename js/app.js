(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});

  let state = MyVocab.Storage.loadState();
  let activeView = 'dashboard';
  let activeDeckId = state.decks[0] ? state.decks[0].id : null;
  let searchQuery = '';
  let statusFilter = 'all';
  let csvColumnMapping = MyVocab.Storage.COLUMN_PRESETS.default.slice();
  let csvUserCustomizedColumns = false;

  let studyController = null;
  let syncConfig = MyVocab.Sync ? MyVocab.Sync.loadConfig() : { token: '', gistId: '', autoSync: true, lastSyncedAt: null };
  let syncDebounceTimer = null;
  let isSyncBusy = false;
  let lastSyncError = '';

  /* ==================== TOAST & MODALS ==================== */

  function showToast(message, type) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'success' ? ' toast--success' : type === 'error' ? ' toast--error' : '');
    el.textContent = message;
    container.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3200);
  }

  function openModal(modalId) {
    const el = document.getElementById(modalId);
    if (!el) return;
    el.hidden = false;
    const firstInput = el.querySelector('input:not([type="hidden"]), textarea, select');
    if (firstInput) {
      setTimeout(function () { firstInput.focus(); }, 20);
    }
  }

  function closeModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.hidden = true;
  }

  function isAnyModalOpen() {
    return Array.from(document.querySelectorAll('.modal-backdrop')).some(function (m) {
      return !m.hidden;
    });
  }

  /* ==================== HELPERS ==================== */

  function persist(skipAutoSync) {
    if (!skipAutoSync) {
      state.lastModifiedAt = new Date().toISOString();
    }
    MyVocab.Storage.saveState(state);
    if (!skipAutoSync) {
      scheduleAutoPush();
    }
  }

  function ensureActiveDeck() {
    if (state.decks.length === 0) {
      activeDeckId = null;
      return;
    }
    const exists = state.decks.some(function (d) { return d.id === activeDeckId; });
    if (!exists) {
      activeDeckId = state.decks[0].id;
    }
  }

  function getDeckCards(deckId) {
    return state.cards.filter(function (c) { return c.deckId === deckId; });
  }

  function getGlobalStats() {
    const total = state.cards.length;
    let dueToday = 0;
    let newCount = 0;
    let dueReviewCount = 0;
    let mastered = 0;

    state.cards.forEach(function (card) {
      const isDue = MyVocab.SRS.isDueToday(card);
      if (isDue) {
        dueToday++;
        if (card.srs.status === 'new') newCount++;
        else dueReviewCount++;
      }
      if (card.srs.status === 'mastered') {
        mastered++;
      }
    });

    return {
      total: total,
      decksCount: state.decks.length,
      dueToday: dueToday,
      newCount: newCount,
      dueReviewCount: dueReviewCount,
      mastered: mastered,
      masteredPercent: total > 0 ? Math.round((mastered / total) * 100) : 0
    };
  }

  /* ==================== NAVIGATION ==================== */

  function setActiveView(viewName) {
    if (activeView === 'study' && viewName !== 'study' && studyController) {
      studyController.stop();
    }
    activeView = viewName;

    document.querySelectorAll('.view').forEach(function (sec) {
      sec.classList.toggle('is-active', sec.id === 'view-' + viewName);
    });

    document.querySelectorAll('.nav-btn').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-view') === viewName);
    });

    if (viewName === 'dashboard') {
      renderDashboard();
    } else if (viewName === 'decks') {
      renderDecksView();
    } else if (viewName === 'study') {
      syncStudyControls();
    }
  }

  function launchStudy(options) {
    ensureActiveDeck();
    const scope = options.scope || 'due-all';
    const mode = options.mode || 'flashcard';
    const deckId = options.deckId !== undefined ? options.deckId : activeDeckId;

    setActiveView('study');
    const scopeSelect = document.getElementById('studyScopeSelect');
    const deckSelect = document.getElementById('studyDeckSelect');

    syncStudyDeckOptions(deckId);
    if (scopeSelect) scopeSelect.value = scope;
    if (deckSelect && deckId) deckSelect.value = deckId;
    toggleDeckSelectVisibility(scope);
    highlightStudyModeTab(mode);

    studyController.configure({
      mode: mode,
      scope: scope,
      deckId: deckId
    });
  }

  /* ==================== RENDER: DASHBOARD ==================== */

  function renderDashboard() {
    const stats = getGlobalStats();
    const esc = MyVocab.Data.escapeHtml;

    document.getElementById('statTotalWords').textContent = stats.total;
    document.getElementById('statTotalDecks').textContent = `${stats.decksCount} bộ từ`;
    document.getElementById('statDueToday').textContent = stats.dueToday;
    document.getElementById('statDueBreakdown').textContent = `${stats.newCount} chưa học · ${stats.dueReviewCount} đến hạn ôn`;
    document.getElementById('statMastered').textContent = stats.mastered;
    document.getElementById('statMasteredPercent').textContent = `${stats.masteredPercent}% tổng số từ`;
    document.getElementById('btnDueCountBadge').textContent = stats.dueToday;

    const listEl = document.getElementById('dashboardDeckList');
    if (state.decks.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state" style="padding: 24px 16px;">
          <h3>Chưa có bộ từ nào</h3>
          <p>Tạo bộ từ mới để bắt đầu quản lý từ vựng của bạn.</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = state.decks
      .map(function (deck) {
        const cards = getDeckCards(deck.id);
        const due = cards.filter(function (c) { return MyVocab.SRS.isDueToday(c); }).length;
        const mastered = cards.filter(function (c) { return c.srs.status === 'mastered'; }).length;

        return `
          <div class="deck-summary-item">
            <div class="deck-summary-info">
              <strong>${esc(deck.name)}</strong>
              <div class="deck-summary-meta">
                <span>${cards.length} từ</span>
                <span>·</span>
                <span style="color:${due > 0 ? 'var(--primary)' : 'inherit'};font-weight:${due > 0 ? '600' : '400'};">
                  ${due} cần ôn hôm nay
                </span>
                <span>·</span>
                <span>${mastered} đã thuộc</span>
              </div>
            </div>
            <div class="deck-summary-actions">
              <button type="button" class="btn btn-ghost btn-sm" data-open-deck="${esc(deck.id)}">Mở bộ</button>
              <button type="button" class="btn btn-primary btn-sm" data-study-deck="${esc(deck.id)}" ${cards.length === 0 ? 'disabled' : ''}>
                Ôn tập
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-open-deck]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeDeckId = btn.getAttribute('data-open-deck');
        setActiveView('decks');
      });
    });

    listEl.querySelectorAll('[data-study-deck]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const deckId = btn.getAttribute('data-study-deck');
        const deckCards = getDeckCards(deckId);
        const hasDue = deckCards.some(function (c) { return MyVocab.SRS.isDueToday(c); });
        launchStudy({
          mode: 'flashcard',
          scope: hasDue ? 'due-deck' : 'all-deck',
          deckId: deckId
        });
      });
    });
  }

  /* ==================== RENDER: DECKS & CARDS ==================== */

  function renderDecksView() {
    ensureActiveDeck();
    const esc = MyVocab.Data.escapeHtml;

    // 1. Danh sách bộ từ cột trái
    const deckListEl = document.getElementById('deckList');
    if (state.decks.length === 0) {
      deckListEl.innerHTML = `<p class="muted" style="padding: 8px 4px;">Chưa có bộ từ nào.</p>`;
      document.getElementById('deckDetailEmpty').hidden = false;
      document.getElementById('deckDetailContent').hidden = true;
      return;
    }

    document.getElementById('deckDetailEmpty').hidden = true;
    document.getElementById('deckDetailContent').hidden = false;

    deckListEl.innerHTML = state.decks
      .map(function (deck) {
        const cards = getDeckCards(deck.id);
        const due = cards.filter(function (c) { return MyVocab.SRS.isDueToday(c); }).length;
        const isActive = deck.id === activeDeckId;

        return `
          <button type="button" class="deck-nav-item ${isActive ? 'is-active' : ''}" data-select-deck="${esc(deck.id)}" role="listitem">
            <div class="deck-nav-top">
              <span class="deck-nav-name">${esc(deck.name)}</span>
              <span class="tag ${due > 0 ? 'tag-blue' : 'tag-neutral'}">${due}</span>
            </div>
            <div class="deck-nav-sub">
              <span>${cards.length} từ</span>
              <span>${due} cần ôn</span>
            </div>
          </button>
        `;
      })
      .join('');

    deckListEl.querySelectorAll('[data-select-deck]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeDeckId = btn.getAttribute('data-select-deck');
        renderDecksView();
      });
    });

    // 2. Chi tiết bộ từ đang chọn
    const activeDeck = state.decks.find(function (d) { return d.id === activeDeckId; });
    if (!activeDeck) return;

    const allDeckCards = getDeckCards(activeDeck.id);
    const dueDeckCount = allDeckCards.filter(function (c) { return MyVocab.SRS.isDueToday(c); }).length;

    document.getElementById('activeDeckName').textContent = activeDeck.name;
    document.getElementById('activeDeckDesc').textContent = activeDeck.description || 'Không có mô tả.';
    document.getElementById('activeDeckStats').textContent = `${allDeckCards.length} từ · ${dueDeckCount} cần ôn`;

    const studyBtn = document.getElementById('btnStudyCurrentDeck');
    if (studyBtn) studyBtn.disabled = allDeckCards.length === 0;

    // Cập nhật bộ lọc trạng thái kèm số lượng
    const statusCounts = {
      all: allDeckCards.length,
      new: allDeckCards.filter(function (c) { return c.srs.status === 'new'; }).length,
      learning: allDeckCards.filter(function (c) { return c.srs.status === 'learning'; }).length,
      mastered: allDeckCards.filter(function (c) { return c.srs.status === 'mastered'; }).length
    };
    const statusLabels = {
      all: 'Tất cả',
      new: 'Chưa học',
      learning: 'Đang học',
      mastered: 'Đã thuộc'
    };
    document.querySelectorAll('.filter-pill').forEach(function (pill) {
      const key = pill.getAttribute('data-status-filter');
      pill.classList.toggle('is-active', key === statusFilter);
      if (statusLabels[key]) {
        pill.textContent = `${statusLabels[key]} (${statusCounts[key]})`;
      }
    });

    // 3. Lọc và tìm kiếm thẻ
    const q = searchQuery.trim().toLowerCase();
    const filteredCards = allDeckCards.filter(function (card) {
      if (statusFilter !== 'all' && card.srs.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [card.term, card.phonetic, card.meaning, card.example, card.exampleVi, card.note, card.synonyms]
        .join(' ')
        .toLowerCase();
      return haystack.indexOf(q) !== -1;
    });

    const cardListEl = document.getElementById('cardList');
    if (allDeckCards.length === 0) {
      cardListEl.innerHTML = `
        <div class="empty-state" style="padding: 30px 18px;">
          <h3>Bộ từ này chưa có thẻ nào</h3>
          <p>Bấm "+ Thêm từ" để thêm từng từ vựng, hoặc "Nhập CSV" để nhập hàng loạt từ Excel/Google Sheets.</p>
          <div class="summary-actions">
            <button type="button" class="btn btn-primary btn-sm" id="btnEmptyAddCard">+ Thêm từ đầu tiên</button>
            <button type="button" class="btn btn-outline btn-sm" id="btnEmptyImportCsv">Nhập CSV</button>
          </div>
        </div>
      `;
      const addFirst = document.getElementById('btnEmptyAddCard');
      if (addFirst) addFirst.addEventListener('click', function () { openCardModal(null); });
      const impCsv = document.getElementById('btnEmptyImportCsv');
      if (impCsv) impCsv.addEventListener('click', function () { openCsvModal(activeDeck.id); });
      return;
    }

    if (filteredCards.length === 0) {
      cardListEl.innerHTML = `
        <div class="empty-state" style="padding: 26px 18px;">
          <h3>Không tìm thấy từ phù hợp</h3>
          <p>Thử đổi từ khóa tìm kiếm hoặc chọn lại bộ lọc trạng thái "Tất cả".</p>
        </div>
      `;
      return;
    }

    cardListEl.innerHTML = filteredCards
      .map(function (card) {
        const statusMeta = MyVocab.SRS.getStatusMeta(card.srs.status);
        const nextReviewText = MyVocab.SRS.formatNextReviewLabel(card);
        const posInfo = MyVocab.Data.parseNoteAndPos(card.note);
        const oxfordUrl = MyVocab.Audio
          ? MyVocab.Audio.getOxfordUrl(card.term)
          : 'https://www.oxfordlearnersdictionaries.com/';
        const exampleHtml = card.example
          ? `<div class="vocab-example">${MyVocab.Data.highlightTermInText(card.example, card.term)}${
              card.exampleVi ? `<div class="muted" style="margin-top:3px;">${esc(card.exampleVi)}</div>` : ''
            }</div>`
          : '';
        const synonymsHtml = card.synonyms
          ? `<div class="vocab-synonyms"><strong>Từ đồng nghĩa:</strong> ${esc(card.synonyms)}</div>`
          : '';

        return `
          <article class="vocab-item">
            <div class="vocab-item-main">
              <div class="vocab-item-head">
                <span class="vocab-term">${esc(card.term)}</span>
                ${card.phonetic ? `<span class="vocab-phonetic">${esc(card.phonetic)}</span>` : ''}
                ${posInfo.posLabel ? `<span class="pos-badge ${esc(posInfo.posClass)}">${esc(posInfo.posLabel)}</span>` : ''}
                <span class="tag ${statusMeta.className}">${statusMeta.label}</span>
                <button type="button" class="btn-audio" data-speak-card="${esc(card.id)}" title="Phát âm tiếng Anh giọng Anh–Mỹ (US)">
                  <span aria-hidden="true">&#128266;</span> US
                </button>
                <a class="oxford-link" href="${esc(oxfordUrl)}" target="_blank" rel="noopener noreferrer" title="Tra từ trên Oxford Learner's Dictionaries">
                  Oxford &#8599;
                </a>
              </div>
              <div class="vocab-meaning">${esc(card.meaning)}</div>
              ${exampleHtml}
              ${synonymsHtml}
              <div class="vocab-meta-row">
                <span>Lịch ôn: <strong>${esc(nextReviewText)}</strong></span>
                ${posInfo.extraNote ? `<span>·</span><span>Ghi chú: ${esc(posInfo.extraNote)}</span>` : ''}
              </div>
            </div>
            <div class="vocab-item-actions">
              <button type="button" class="btn btn-ghost btn-xs" data-edit-card="${esc(card.id)}">Sửa</button>
              <button type="button" class="btn btn-danger-ghost btn-xs" data-delete-card="${esc(card.id)}">Xóa</button>
            </div>
          </article>
        `;
      })
      .join('');

    cardListEl.querySelectorAll('[data-speak-card]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const id = btn.getAttribute('data-speak-card');
        const card = state.cards.find(function (c) { return c.id === id; });
        if (card && MyVocab.Audio) {
          MyVocab.Audio.speakCard(card, {
            audioSource: state.settings.audioSource || 'auto'
          });
        }
      });
    });

    cardListEl.querySelectorAll('[data-edit-card]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openCardModal(btn.getAttribute('data-edit-card'));
      });
    });

    cardListEl.querySelectorAll('[data-delete-card]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        deleteCard(btn.getAttribute('data-delete-card'));
      });
    });
  }

  /* ==================== STUDY VIEW CONTROLS ==================== */

  function syncStudyDeckOptions(preferredDeckId) {
    const select = document.getElementById('studyDeckSelect');
    if (!select) return;

    if (state.decks.length === 0) {
      select.innerHTML = '<option value="">(Chưa có bộ từ)</option>';
      return;
    }

    const esc = MyVocab.Data.escapeHtml;
    select.innerHTML = state.decks
      .map(function (d) {
        const count = getDeckCards(d.id).length;
        return `<option value="${esc(d.id)}">${esc(d.name)} (${count} từ)</option>`;
      })
      .join('');

    const targetId =
      preferredDeckId && state.decks.some(function (d) { return d.id === preferredDeckId; })
        ? preferredDeckId
        : state.decks[0].id;
    select.value = targetId;
  }

  function toggleDeckSelectVisibility(scope) {
    const wrap = document.getElementById('studyDeckSelectWrap');
    if (!wrap) return;
    wrap.hidden = scope === 'due-all';
  }

  function highlightStudyModeTab(mode) {
    document.querySelectorAll('.mode-tab').forEach(function (tab) {
      tab.classList.toggle('is-active', tab.getAttribute('data-study-mode') === mode);
    });
  }

  function syncStudyControls() {
    ensureActiveDeck();
    const info = studyController.getSessionInfo();
    const deckId = info.deckId || activeDeckId;
    syncStudyDeckOptions(deckId);
    const scopeSelect = document.getElementById('studyScopeSelect');
    if (scopeSelect) scopeSelect.value = info.scope;
    toggleDeckSelectVisibility(info.scope);
    highlightStudyModeTab(info.mode);
    studyController.configure({
      mode: info.mode,
      scope: info.scope,
      deckId: deckId
    });
  }

  /* ==================== DECK CRUD ==================== */

  function openDeckModal(deckId) {
    const titleEl = document.getElementById('deckModalTitle');
    const idInput = document.getElementById('deckIdInput');
    const nameInput = document.getElementById('deckNameInput');
    const descInput = document.getElementById('deckDescInput');

    if (deckId) {
      const deck = state.decks.find(function (d) { return d.id === deckId; });
      if (!deck) return;
      titleEl.textContent = 'Đổi tên / Sửa bộ từ';
      idInput.value = deck.id;
      nameInput.value = deck.name;
      descInput.value = deck.description || '';
    } else {
      titleEl.textContent = 'Tạo bộ từ mới';
      idInput.value = '';
      nameInput.value = '';
      descInput.value = '';
    }

    openModal('deckModal');
  }

  function handleDeckFormSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('deckIdInput').value.trim();
    const name = document.getElementById('deckNameInput').value.trim();
    const description = document.getElementById('deckDescInput').value.trim();

    if (!name) {
      showToast('Vui lòng nhập tên bộ từ.', 'error');
      return;
    }

    if (id) {
      const deck = state.decks.find(function (d) { return d.id === id; });
      if (deck) {
        deck.name = name;
        deck.description = description;
        deck.updatedAt = new Date().toISOString();
        persist();
        showToast('Đã cập nhật bộ từ.', 'success');
      }
    } else {
      const newDeck = MyVocab.Data.createDeck({ name: name, description: description });
      state.decks.push(newDeck);
      activeDeckId = newDeck.id;
      persist();
      showToast(`Đã tạo bộ từ "${name}".`, 'success');
    }

    closeModal('deckModal');
    renderDashboard();
    renderDecksView();
  }

  function deleteActiveDeck() {
    const deck = state.decks.find(function (d) { return d.id === activeDeckId; });
    if (!deck) return;
    const count = getDeckCards(deck.id).length;
    const ok = global.confirm(
      `Bạn có chắc chắn muốn xóa bộ từ "${deck.name}"` +
      (count > 0 ? ` cùng toàn bộ ${count} từ vựng bên trong` : '') +
      '? Hành động này không thể hoàn tác.'
    );
    if (!ok) return;

    state.decks = state.decks.filter(function (d) { return d.id !== deck.id; });
    state.cards = state.cards.filter(function (c) { return c.deckId !== deck.id; });
    ensureActiveDeck();
    persist();
    showToast(`Đã xóa bộ từ "${deck.name}".`, 'success');
    renderDashboard();
    renderDecksView();
  }

  /* ==================== CARD CRUD ==================== */

  function openCardModal(cardId) {
    ensureActiveDeck();
    if (!activeDeckId) {
      showToast('Hãy tạo ít nhất 1 bộ từ trước khi thêm từ vựng.', 'error');
      return;
    }

    const titleEl = document.getElementById('cardModalTitle');
    const idInput = document.getElementById('cardIdInput');
    const termInput = document.getElementById('cardTermInput');
    const phoneticInput = document.getElementById('cardPhoneticInput');
    const meaningInput = document.getElementById('cardMeaningInput');
    const exampleInput = document.getElementById('cardExampleInput');
    const exampleViInput = document.getElementById('cardExampleViInput');
    const synonymsInput = document.getElementById('cardSynonymsInput');
    const noteInput = document.getElementById('cardNoteInput');
    const audioUrlInput = document.getElementById('cardAudioUrlInput');

    if (cardId) {
      const card = state.cards.find(function (c) { return c.id === cardId; });
      if (!card) return;
      titleEl.textContent = 'Chỉnh sửa thẻ từ';
      idInput.value = card.id;
      termInput.value = card.term;
      phoneticInput.value = card.phonetic || '';
      meaningInput.value = card.meaning;
      exampleInput.value = card.example || '';
      if (exampleViInput) exampleViInput.value = card.exampleVi || '';
      if (synonymsInput) synonymsInput.value = card.synonyms || '';
      noteInput.value = card.note || '';
      if (audioUrlInput) audioUrlInput.value = card.audioUrl || '';
    } else {
      titleEl.textContent = 'Thêm từ mới';
      idInput.value = '';
      termInput.value = '';
      phoneticInput.value = '';
      meaningInput.value = '';
      exampleInput.value = '';
      if (exampleViInput) exampleViInput.value = '';
      if (synonymsInput) synonymsInput.value = '';
      noteInput.value = '';
      if (audioUrlInput) audioUrlInput.value = '';
    }

    openModal('cardModal');
  }

  function handleCardFormSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('cardIdInput').value.trim();
    const term = document.getElementById('cardTermInput').value.trim();
    const phonetic = document.getElementById('cardPhoneticInput').value.trim();
    const meaning = document.getElementById('cardMeaningInput').value.trim();
    const example = document.getElementById('cardExampleInput').value.trim();
    const exampleViEl = document.getElementById('cardExampleViInput');
    const exampleVi = exampleViEl ? exampleViEl.value.trim() : '';
    const synonymsEl = document.getElementById('cardSynonymsInput');
    const synonyms = synonymsEl ? synonymsEl.value.trim() : '';
    const note = document.getElementById('cardNoteInput').value.trim();
    const audioUrlEl = document.getElementById('cardAudioUrlInput');
    const audioUrl = audioUrlEl ? audioUrlEl.value.trim() : '';

    if (!term || !meaning) {
      showToast('Vui lòng nhập đầy đủ Từ/Cụm từ và Nghĩa tiếng Việt.', 'error');
      return;
    }

    if (id) {
      const card = state.cards.find(function (c) { return c.id === id; });
      if (card) {
        card.term = term;
        card.phonetic = phonetic;
        card.meaning = meaning;
        card.example = example;
        card.exampleVi = exampleVi;
        card.synonyms = synonyms;
        card.note = note;
        card.audioUrl = audioUrl;
        card.updatedAt = new Date().toISOString();
        persist();
        showToast(`Đã cập nhật từ "${term}".`, 'success');
      }
    } else {
      const newCard = MyVocab.Data.createCard({
        deckId: activeDeckId,
        term: term,
        phonetic: phonetic,
        meaning: meaning,
        example: example,
        exampleVi: exampleVi,
        synonyms: synonyms,
        note: note,
        audioUrl: audioUrl
      });
      state.cards.unshift(newCard);
      persist();
      showToast(`Đã thêm từ "${term}".`, 'success');
    }

    closeModal('cardModal');
    renderDashboard();
    renderDecksView();
  }

  function deleteCard(cardId) {
    const card = state.cards.find(function (c) { return c.id === cardId; });
    if (!card) return;
    if (!global.confirm(`Xóa từ "${card.term}" khỏi bộ từ này?`)) return;

    state.cards = state.cards.filter(function (c) { return c.id !== cardId; });
    persist();
    showToast(`Đã xóa từ "${card.term}".`, 'success');
    renderDashboard();
    renderDecksView();
  }

  /* ==================== JSON BACKUP & RESTORE ==================== */

  function handleExportJson() {
    MyVocab.Storage.exportJson(state);
    showToast('Đã xuất file sao lưu JSON thành công.', 'success');
  }

  function triggerImportJson() {
    const input = document.getElementById('jsonFileInput');
    if (input) {
      input.value = '';
      input.click();
    }
  }

  function handleJsonFileSelected(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function () {
      const result = MyVocab.Storage.parseImportedJson(String(reader.result || ''));
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }

      const incoming = result.state;
      const ok = global.confirm(
        `Khôi phục dữ liệu từ "${file.name}"?\n` +
        `File chứa ${incoming.decks.length} bộ từ và ${incoming.cards.length} từ vựng.\n` +
        `Dữ liệu hiện tại trên trình duyệt sẽ được thay thế bằng bản sao lưu này.`
      );
      if (!ok) return;

      state = incoming;
      ensureActiveDeck();
      persist();
      showToast(`Đã khôi phục ${state.decks.length} bộ từ và ${state.cards.length} từ vựng.`, 'success');
      renderDashboard();
      renderDecksView();
      if (activeView === 'study') {
        syncStudyControls();
      }
    };
    reader.onerror = function () {
      showToast('Không thể đọc file JSON đã chọn.', 'error');
    };
    reader.readAsText(file, 'utf-8');
  }

  /* ==================== BULK IMPORT (EXCEL / TAB / CSV + CUSTOM COLUMNS) ==================== */

  function getDelimiterLabel(mode) {
    switch (mode) {
      case 'tab': return 'Tab (Excel / Google Sheets)';
      case 'spaces': return 'Nhiều khoảng trắng';
      case 'semicolon': return 'Dấu chấm phẩy (;)';
      case 'comma': return 'Dấu phẩy (,)';
      default: return mode;
    }
  }

  function renderCsvColumnMapper() {
    const container = document.getElementById('csvColumnMapper');
    if (!container) return;

    const fieldOptions = MyVocab.Storage.COLUMN_FIELD_OPTIONS;
    const esc = MyVocab.Data.escapeHtml;

    container.innerHTML = csvColumnMapping
      .map(function (selectedField, idx) {
        const optsHtml = fieldOptions
          .map(function (opt) {
            return `<option value="${esc(opt.value)}" ${opt.value === selectedField ? 'selected' : ''}>${esc(opt.label)}</option>`;
          })
          .join('');
        return `
          <div class="col-map-item">
            <label for="csvColMap_${idx}">Cột ${idx + 1}</label>
            <select id="csvColMap_${idx}" data-col-index="${idx}">
              ${optsHtml}
            </select>
          </div>
        `;
      })
      .join('');

    container.querySelectorAll('select[data-col-index]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        const idx = parseInt(sel.getAttribute('data-col-index'), 10);
        csvColumnMapping[idx] = sel.value;
        csvUserCustomizedColumns = true;
        updateCsvPreview(false);
      });
    });

    const removeBtn = document.getElementById('btnColRemove');
    if (removeBtn) removeBtn.disabled = csvColumnMapping.length <= 2;
  }

  function openCsvModal(preferredDeckId) {
    if (state.decks.length === 0) {
      const defaultDeck = MyVocab.Data.createDeck({
        name: 'Bộ từ mới',
        description: 'Tạo tự động để nhập danh sách từ'
      });
      state.decks.push(defaultDeck);
      activeDeckId = defaultDeck.id;
      persist();
    }

    const select = document.getElementById('csvTargetDeckSelect');
    const esc = MyVocab.Data.escapeHtml;
    select.innerHTML = state.decks
      .map(function (d) {
        return `<option value="${esc(d.id)}">${esc(d.name)}</option>`;
      })
      .join('');
    select.value = preferredDeckId || activeDeckId || state.decks[0].id;

    document.getElementById('csvDelimiterSelect').value = 'auto';
    document.getElementById('csvFileInput').value = '';
    document.getElementById('csvTextArea').value = '';
    document.getElementById('csvHasHeader').checked = false;
    csvColumnMapping = MyVocab.Storage.COLUMN_PRESETS.default.slice();
    csvUserCustomizedColumns = false;
    renderCsvColumnMapper();

    const preview = document.getElementById('csvPreviewInfo');
    preview.hidden = true;
    preview.innerHTML = '';

    openModal('csvModal');
  }

  function updateCsvPreview(allowAutoDetect) {
    const raw = document.getElementById('csvTextArea').value;
    const delimiter = document.getElementById('csvDelimiterSelect').value;
    const headerCheckbox = document.getElementById('csvHasHeader');
    const preview = document.getElementById('csvPreviewInfo');
    const esc = MyVocab.Data.escapeHtml;

    if (!raw.trim()) {
      preview.hidden = true;
      preview.innerHTML = '';
      return;
    }

    if (allowAutoDetect) {
      const probe = MyVocab.Storage.parseBulkCards(raw, {
        delimiter: delimiter,
        hasHeader: 'auto'
      });
      headerCheckbox.checked = Boolean(probe.detectedHeader);

      if (!csvUserCustomizedColumns) {
        if (probe.detectedHeader && Array.isArray(probe.detectedColumnMapping)) {
          csvColumnMapping = probe.detectedColumnMapping.slice();
          renderCsvColumnMapper();
        } else if (probe.maxColumns > csvColumnMapping.length) {
          while (csvColumnMapping.length < probe.maxColumns) {
            csvColumnMapping.push('ignore');
          }
          renderCsvColumnMapper();
        }
      }
    }

    const parsed = MyVocab.Storage.parseBulkCards(raw, {
      delimiter: delimiter,
      columnMapping: csvColumnMapping,
      hasHeader: headerCheckbox.checked
    });

    const missingRequiredMap =
      !csvColumnMapping.includes('term') || !csvColumnMapping.includes('meaning');

    const summaryLine =
      `Phân cách: <strong>${esc(getDelimiterLabel(parsed.detectedDelimiter))}</strong> · ` +
      `Hợp lệ: <strong>${parsed.validRows.length} từ</strong>` +
      (parsed.invalidCount > 0 ? ` (${parsed.invalidCount} dòng thiếu Từ hoặc Nghĩa sẽ bị bỏ qua)` : '') +
      (missingRequiredMap
        ? ' · <span style="color:var(--danger);font-weight:700;">Cần chọn ít nhất 1 cột "Từ / Cụm từ" và 1 cột "Nghĩa / Định nghĩa".</span>'
        : '');

    let tableHtml = '';
    if (parsed.validRows.length > 0) {
      const sampleRows = parsed.validRows.slice(0, 3);
      tableHtml = `
        <div class="preview-table-wrap">
          <table class="preview-table">
            <thead>
              <tr>
                <th>Từ</th>
                <th>Phát âm</th>
                <th>Nghĩa</th>
                <th>Ví dụ</th>
                <th>Loại từ / Ghi chú</th>
                <th>Từ đồng nghĩa</th>
              </tr>
            </thead>
            <tbody>
              ${sampleRows
                .map(function (r) {
                  return `
                    <tr>
                      <td><strong>${esc(r.term)}</strong></td>
                      <td>${esc(r.phonetic || '—')}</td>
                      <td>${esc(r.meaning)}</td>
                      <td>${esc(r.example || '—')}</td>
                      <td>${esc(r.note || '—')}</td>
                      <td>${esc(r.synonyms || '—')}</td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    preview.hidden = false;
    preview.innerHTML = `<div>${summaryLine}</div>${tableHtml}`;
  }

  function handleCsvFileSelected(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function () {
      document.getElementById('csvTextArea').value = String(reader.result || '');
      csvUserCustomizedColumns = false;
      updateCsvPreview(true);
    };
    reader.onerror = function () {
      showToast('Không thể đọc file đã chọn.', 'error');
    };
    reader.readAsText(file, 'utf-8');
  }

  function handleCsvFormSubmit(e) {
    e.preventDefault();
    const targetDeckId = document.getElementById('csvTargetDeckSelect').value;
    const delimiter = document.getElementById('csvDelimiterSelect').value;
    const hasHeader = document.getElementById('csvHasHeader').checked;
    const rawText = document.getElementById('csvTextArea').value;
    const skipDuplicate = document.getElementById('csvSkipDuplicate').checked;

    if (!targetDeckId) {
      showToast('Vui lòng chọn bộ từ đích.', 'error');
      return;
    }
    if (!rawText.trim()) {
      showToast('Vui lòng chọn file hoặc dán danh sách từ vào ô nhập.', 'error');
      return;
    }
    if (!csvColumnMapping.includes('term') || !csvColumnMapping.includes('meaning')) {
      showToast('Vui lòng chọn ít nhất 1 cột "Từ / Cụm từ" và 1 cột "Nghĩa / Định nghĩa".', 'error');
      return;
    }

    const parsed = MyVocab.Storage.parseBulkCards(rawText, {
      delimiter: delimiter,
      columnMapping: csvColumnMapping,
      hasHeader: hasHeader
    });
    if (parsed.validRows.length === 0) {
      showToast('Không có dòng từ vựng hợp lệ nào. Hãy kiểm tra lại Dấu phân cách và Thứ tự cột.', 'error');
      return;
    }

    const existingTerms = new Set(
      getDeckCards(targetDeckId).map(function (c) {
        return MyVocab.Data.normalizeAnswer(c.term);
      })
    );

    let addedCount = 0;
    let duplicateCount = 0;

    parsed.validRows.forEach(function (row) {
      const norm = MyVocab.Data.normalizeAnswer(row.term);
      if (skipDuplicate && existingTerms.has(norm)) {
        duplicateCount++;
        return;
      }
      existingTerms.add(norm);
      state.cards.unshift(
        MyVocab.Data.createCard({
          deckId: targetDeckId,
          term: row.term,
          phonetic: row.phonetic,
          meaning: row.meaning,
          example: row.example,
          exampleVi: row.exampleVi,
          note: row.note,
          synonyms: row.synonyms
        })
      );
      addedCount++;
    });

    activeDeckId = targetDeckId;
    persist();
    closeModal('csvModal');
    renderDashboard();
    renderDecksView();
    if (activeView === 'study') {
      syncStudyControls();
    }

    const parts = [`Đã nhập ${addedCount} từ`];
    if (duplicateCount > 0) parts.push(`bỏ qua ${duplicateCount} từ trùng`);
    if (parsed.invalidCount > 0) parts.push(`bỏ qua ${parsed.invalidCount} dòng thiếu dữ liệu`);
    showToast(parts.join(', ') + '.', addedCount > 0 ? 'success' : 'info');
  }

  /* ==================== GITHUB PRIVATE GIST SYNC ==================== */

  function formatSyncTime(isoStr) {
    if (!isoStr) return 'chưa đồng bộ';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return 'chưa đồng bộ';
    return d.toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }

  function updateSyncUiState() {
    const dot = document.getElementById('syncStatusDot');
    const label = document.getElementById('syncBtnLabel');
    const connected = Boolean(MyVocab.Sync && MyVocab.Sync.isConnected(syncConfig));

    if (dot) {
      dot.className = 'sync-dot';
      if (isSyncBusy) {
        dot.classList.add('sync-dot--syncing');
      } else if (lastSyncError) {
        dot.classList.add('sync-dot--error');
      } else if (connected) {
        dot.classList.add('sync-dot--connected');
      }
    }

    if (label) {
      if (isSyncBusy) label.textContent = 'Đang đồng bộ...';
      else if (connected) label.textContent = 'Đã đồng bộ';
      else label.textContent = 'Đồng bộ';
    }

    const banner = document.getElementById('syncStatusBanner');
    const connectedActions = document.getElementById('syncConnectedActions');
    const connectSubmitBtn = document.getElementById('btnSyncConnectSubmit');
    const gistLink = document.getElementById('syncGistLink');
    const gistInput = document.getElementById('syncGistIdInput');

    if (banner) {
      banner.className = 'sync-banner';
      if (isSyncBusy) {
        banner.textContent = 'Đang kết nối tới GitHub Private Gist...';
      } else if (lastSyncError) {
        banner.classList.add('sync-banner--error');
        banner.textContent = lastSyncError;
      } else if (connected) {
        banner.classList.add('sync-banner--ok');
        banner.textContent = `Đã kết nối kho riêng tư · Lần đồng bộ gần nhất: ${formatSyncTime(syncConfig.lastSyncedAt)}`;
      } else {
        banner.textContent = 'Chưa kết nối đồng bộ đám mây. Dữ liệu hiện chỉ lưu trên trình duyệt này.';
      }
    }

    if (connectedActions) connectedActions.hidden = !connected;
    if (connectSubmitBtn) {
      connectSubmitBtn.disabled = isSyncBusy;
      connectSubmitBtn.textContent = connected ? 'Cập nhật cấu hình' : 'Kết nối & Đồng bộ';
    }
    if (gistLink) {
      if (connected && syncConfig.gistId) {
        gistLink.hidden = false;
        gistLink.href = 'https://gist.github.com/' + encodeURIComponent(syncConfig.gistId);
      } else {
        gistLink.hidden = true;
      }
    }
    if (gistInput && connected && !gistInput.value) {
      gistInput.value = syncConfig.gistId;
    }

    ['btnSyncNow', 'btnSyncPush', 'btnSyncPull', 'btnSyncDisconnect'].forEach(function (id) {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = isSyncBusy;
    });
  }

  function applyRemoteState(remoteState) {
    state = remoteState;
    ensureActiveDeck();
    persist(true);
    renderDashboard();
    renderDecksView();
    if (activeView === 'study') {
      syncStudyControls();
    }
  }

  function openSyncModal() {
    const tokenInput = document.getElementById('syncTokenInput');
    const gistInput = document.getElementById('syncGistIdInput');
    const autoToggle = document.getElementById('syncAutoToggle');

    if (tokenInput) {
      tokenInput.type = 'password';
      tokenInput.value = syncConfig.token || '';
    }
    const toggleVisBtn = document.getElementById('btnToggleTokenVis');
    if (toggleVisBtn) toggleVisBtn.textContent = 'Hiện';
    if (gistInput) gistInput.value = syncConfig.gistId || '';
    if (autoToggle) autoToggle.checked = syncConfig.autoSync !== false;

    updateSyncUiState();
    openModal('syncModal');
  }

  function scheduleAutoPush() {
    if (!MyVocab.Sync || !MyVocab.Sync.isConnected(syncConfig) || !syncConfig.autoSync) return;
    if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(function () {
      syncDebounceTimer = null;
      runBackgroundPush();
    }, 2200);
  }

  function runBackgroundPush() {
    if (isSyncBusy || !MyVocab.Sync || !MyVocab.Sync.isConnected(syncConfig)) return;
    isSyncBusy = true;
    lastSyncError = '';
    updateSyncUiState();

    MyVocab.Sync.pushToGist(syncConfig.token, syncConfig.gistId, state)
      .then(function () {
        syncConfig.lastSyncedAt = new Date().toISOString();
        syncConfig = MyVocab.Sync.saveConfig(syncConfig);
      })
      .catch(function (err) {
        lastSyncError = err.message || 'Không thể tự động đẩy dữ liệu lên GitHub Gist.';
      })
      .finally(function () {
        isSyncBusy = false;
        updateSyncUiState();
      });
  }

  function runStartupAutoSync() {
    if (!MyVocab.Sync || !MyVocab.Sync.isConnected(syncConfig) || !syncConfig.autoSync) return;
    isSyncBusy = true;
    lastSyncError = '';
    updateSyncUiState();

    MyVocab.Sync.smartSync(syncConfig.token, syncConfig.gistId, state)
      .then(function (res) {
        syncConfig.lastSyncedAt = res.syncedAt || new Date().toISOString();
        syncConfig = MyVocab.Sync.saveConfig(syncConfig);
        if (res.action === 'pull' && res.state) {
          applyRemoteState(res.state);
          showToast(`Đã tải dữ liệu mới nhất từ GitHub Gist (${state.cards.length} từ).`, 'success');
        }
      })
      .catch(function (err) {
        lastSyncError = err.message || 'Không thể đồng bộ khi khởi động (đang dùng bản lưu cục bộ).';
      })
      .finally(function () {
        isSyncBusy = false;
        updateSyncUiState();
      });
  }

  function handleSyncFormSubmit(e) {
    e.preventDefault();
    if (isSyncBusy) return;
    if (!MyVocab.Sync) {
      showToast('Chưa tải được file js/sync.js. Hãy kiểm tra bạn đã upload đủ thư mục js/ lên GitHub chưa.', 'error');
      return;
    }

    const token = document.getElementById('syncTokenInput').value.trim();
    const gistId = document.getElementById('syncGistIdInput').value.trim();
    const autoSync = document.getElementById('syncAutoToggle').checked;

    if (!token) {
      showToast('Vui lòng nhập GitHub Personal Access Token.', 'error');
      return;
    }

    isSyncBusy = true;
    lastSyncError = '';
    updateSyncUiState();

    MyVocab.Sync.connectAndDiscover(token, gistId, state)
      .then(function (res) {
        syncConfig = MyVocab.Sync.saveConfig({
          token: token,
          gistId: res.gistId,
          autoSync: autoSync,
          lastSyncedAt: new Date().toISOString()
        });
        document.getElementById('syncGistIdInput').value = res.gistId;

        if (res.mode === 'created') {
          showToast('Đã tạo kho đồng bộ riêng tư trên GitHub Gist và tải dữ liệu lên thành công!', 'success');
        } else if (res.mode === 'found-remote' && res.remoteState) {
          const rDecks = res.remoteState.decks.length;
          const rCards = res.remoteState.cards.length;
          const ok = global.confirm(
            `Đã tìm thấy kho đồng bộ riêng tư của bạn trên GitHub (${rDecks} bộ từ, ${rCards} từ).\n\n` +
            `• Bấm OK để TẢI dữ liệu từ Cloud về máy này.\n` +
            `• Bấm Cancel để giữ dữ liệu máy này (sau đó bạn có thể bấm "Đẩy máy này → Cloud").`
          );
          if (ok) {
            applyRemoteState(res.remoteState);
            showToast(`Đã đồng bộ ${rCards} từ vựng từ GitHub Gist về máy này.`, 'success');
          } else {
            showToast('Đã kết nối Gist. Bạn có thể bấm "Đẩy máy này → Cloud" nếu muốn ghi đè Cloud.', 'info');
          }
        }
      })
      .catch(function (err) {
        lastSyncError = err.message || 'Kết nối GitHub Gist thất bại.';
        showToast(lastSyncError, 'error');
      })
      .finally(function () {
        isSyncBusy = false;
        updateSyncUiState();
      });
  }

  function handleManualSmartSync() {
    if (isSyncBusy || !MyVocab.Sync || !MyVocab.Sync.isConnected(syncConfig)) return;
    isSyncBusy = true;
    lastSyncError = '';
    updateSyncUiState();

    MyVocab.Sync.smartSync(syncConfig.token, syncConfig.gistId, state)
      .then(function (res) {
        syncConfig.lastSyncedAt = res.syncedAt || new Date().toISOString();
        syncConfig = MyVocab.Sync.saveConfig(syncConfig);
        if (res.action === 'pull' && res.state) {
          applyRemoteState(res.state);
          showToast(`Đã tải bản mới hơn từ Cloud (${state.cards.length} từ).`, 'success');
        } else if (res.action === 'push') {
          showToast('Đã đẩy dữ liệu mới nhất từ máy này lên GitHub Gist.', 'success');
        } else {
          showToast('Dữ liệu máy này và Cloud đã đồng nhất.', 'success');
        }
      })
      .catch(function (err) {
        lastSyncError = err.message || 'Đồng bộ thất bại.';
        showToast(lastSyncError, 'error');
      })
      .finally(function () {
        isSyncBusy = false;
        updateSyncUiState();
      });
  }

  function handleForcePush() {
    if (isSyncBusy || !MyVocab.Sync || !MyVocab.Sync.isConnected(syncConfig)) return;
    if (!global.confirm(`Đẩy toàn bộ ${state.cards.length} từ trên máy này lên ghi đè bản trên Cloud?`)) {
      return;
    }
    state.lastModifiedAt = new Date().toISOString();
    MyVocab.Storage.saveState(state);

    isSyncBusy = true;
    lastSyncError = '';
    updateSyncUiState();

    MyVocab.Sync.pushToGist(syncConfig.token, syncConfig.gistId, state)
      .then(function () {
        syncConfig.lastSyncedAt = new Date().toISOString();
        syncConfig = MyVocab.Sync.saveConfig(syncConfig);
        showToast(`Đã đẩy ${state.cards.length} từ lên GitHub Gist thành công.`, 'success');
      })
      .catch(function (err) {
        lastSyncError = err.message || 'Không thể đẩy dữ liệu lên Cloud.';
        showToast(lastSyncError, 'error');
      })
      .finally(function () {
        isSyncBusy = false;
        updateSyncUiState();
      });
  }

  function handleForcePull() {
    if (isSyncBusy || !MyVocab.Sync || !MyVocab.Sync.isConnected(syncConfig)) return;
    if (!global.confirm('Tải dữ liệu từ GitHub Gist về và thay thế dữ liệu hiện tại trên máy này?')) {
      return;
    }

    isSyncBusy = true;
    lastSyncError = '';
    updateSyncUiState();

    MyVocab.Sync.pullFromGist(syncConfig.token, syncConfig.gistId)
      .then(function (res) {
        syncConfig.lastSyncedAt = new Date().toISOString();
        syncConfig = MyVocab.Sync.saveConfig(syncConfig);
        applyRemoteState(res.state);
        showToast(`Đã tải ${state.cards.length} từ từ GitHub Gist về máy này.`, 'success');
      })
      .catch(function (err) {
        lastSyncError = err.message || 'Không thể tải dữ liệu từ Cloud.';
        showToast(lastSyncError, 'error');
      })
      .finally(function () {
        isSyncBusy = false;
        updateSyncUiState();
      });
  }

  function handleSyncDisconnect() {
    if (!global.confirm('Ngắt kết nối đồng bộ trên trình duyệt này? (Dữ liệu từ vựng trên máy và trên GitHub Gist vẫn được giữ nguyên.)')) {
      return;
    }
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    syncConfig = MyVocab.Sync.clearConfig();
    lastSyncError = '';
    document.getElementById('syncTokenInput').value = '';
    document.getElementById('syncGistIdInput').value = '';
    updateSyncUiState();
    showToast('Đã ngắt kết nối GitHub Gist trên trình duyệt này.', 'info');
  }

  /* ==================== MOBILE AUTO-HIDE TOPBAR ==================== */

  function initMobileAutoHideTopbar() {
    const topbar = document.getElementById('appTopbar');
    const handle = document.getElementById('mobileTopbarHandle');
    if (!topbar || !handle) return;

    const AUTO_HIDE_MS = 3000;
    const mobileQuery = global.matchMedia('(max-width: 768px)');
    let hideTimer = null;
    let lastScrollY = global.scrollY || 0;
    let touchStartY = null;

    function clearHideTimer() {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    }

    function isMobile() {
      return mobileQuery.matches;
    }

    function hideTopbar() {
      if (!isMobile() || isAnyModalOpen()) return;
      topbar.classList.add('topbar--hidden');
      handle.classList.add('is-visible');
    }

    function scheduleAutoHide() {
      clearHideTimer();
      if (!isMobile()) return;
      hideTimer = setTimeout(function () {
        hideTopbar();
      }, AUTO_HIDE_MS);
    }

    function showTopbar(autoHideAfter) {
      topbar.classList.remove('topbar--hidden');
      handle.classList.remove('is-visible');
      if (autoHideAfter !== false && isMobile()) {
        scheduleAutoHide();
      } else {
        clearHideTimer();
      }
    }

    function onViewportChange() {
      if (isMobile()) {
        lastScrollY = global.scrollY || 0;
        showTopbar(true);
      } else {
        clearHideTimer();
        topbar.classList.remove('topbar--hidden');
        handle.classList.remove('is-visible');
      }
    }

    global.addEventListener('scroll', function () {
      if (!isMobile()) return;
      const currentY = global.scrollY || 0;
      const delta = currentY - lastScrollY;

      if (delta < -8) {
        // Người dùng đang lướt lên -> hiện thanh bar và hẹn giờ tự ẩn lại sau 3 giây
        showTopbar(true);
      } else if (delta > 12 && currentY > 40) {
        // Lướt xuống -> ẩn ngay cho rộng màn hình
        clearHideTimer();
        hideTopbar();
      }

      lastScrollY = currentY;
    }, { passive: true });

    // Hỗ trợ kéo nhẹ xuống khi đang ở đỉnh trang (scrollY === 0, ví dụ màn hình Flashcard ngắn)
    global.addEventListener('touchstart', function (e) {
      if (!isMobile() || !e.touches || e.touches.length !== 1) return;
      touchStartY = e.touches[0].clientY;
    }, { passive: true });

    global.addEventListener('touchmove', function (e) {
      if (!isMobile() || touchStartY === null || !e.touches || e.touches.length !== 1) return;
      const currentTouchY = e.touches[0].clientY;
      const diffY = currentTouchY - touchStartY;
      // Kéo ngón tay xuống (lướt lên đỉnh trang) hơn 26px -> hiện thanh bar
      if (diffY > 26 && (global.scrollY || 0) <= 10 && topbar.classList.contains('topbar--hidden')) {
        showTopbar(true);
        touchStartY = currentTouchY;
      }
    }, { passive: true });

    global.addEventListener('touchend', function () {
      touchStartY = null;
    }, { passive: true });

    // Chạm vào nút trên thanh bar -> gia hạn bộ đếm tự ẩn
    topbar.addEventListener('pointerdown', function () {
      if (isMobile()) scheduleAutoHide();
    });
    topbar.addEventListener('click', function () {
      if (isMobile()) scheduleAutoHide();
    });

    // Chạm vào thanh nhỏ ở mép trên -> hiện thanh bar ngay
    handle.addEventListener('click', function () {
      showTopbar(true);
    });

    if (typeof mobileQuery.addEventListener === 'function') {
      mobileQuery.addEventListener('change', onViewportChange);
    } else if (typeof mobileQuery.addListener === 'function') {
      mobileQuery.addListener(onViewportChange);
    }

    onViewportChange();
  }

  /* ==================== INIT & EVENT BINDING ==================== */

  function init() {
    studyController = MyVocab.Study.createStudyController({
      getState: function () { return state; },
      saveState: persist,
      onDataChanged: function () {
        renderDashboard();
        if (activeView === 'decks') renderDecksView();
      },
      showToast: showToast,
      isStudyActive: function () { return activeView === 'study'; },
      isModalOpen: isAnyModalOpen,
      navigateTo: setActiveView,
      requestScopeChange: function (newScope, deckId) {
        const info = studyController.getSessionInfo();
        launchStudy({ mode: info.mode, scope: newScope, deckId: deckId });
      },
      requestModeChange: function (newMode) {
        const info = studyController.getSessionInfo();
        launchStudy({ mode: newMode, scope: info.scope, deckId: info.deckId });
      }
    });

    // Navigation
    document.getElementById('brandHomeBtn').addEventListener('click', function () {
      setActiveView('dashboard');
    });

    document.querySelectorAll('.nav-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setActiveView(btn.getAttribute('data-view'));
      });
    });

    // Dashboard actions
    document.getElementById('btnReviewDueNow').addEventListener('click', function () {
      const stats = getGlobalStats();
      if (stats.dueToday > 0) {
        launchStudy({ mode: 'flashcard', scope: 'due-all' });
      } else {
        launchStudy({ mode: 'flashcard', scope: 'all-deck', deckId: activeDeckId });
      }
    });

    document.getElementById('btnDashboardNewDeck').addEventListener('click', function () {
      openDeckModal(null);
    });

    document.querySelectorAll('[data-quick-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const mode = btn.getAttribute('data-quick-mode');
        const stats = getGlobalStats();
        const scope = mode === 'flashcard' && stats.dueToday > 0 ? 'due-all' : 'all-deck';
        launchStudy({ mode: mode, scope: scope, deckId: activeDeckId });
      });
    });

    // Data JSON, CSV & GitHub Gist Sync actions
    document.getElementById('btnOpenSyncModal').addEventListener('click', openSyncModal);
    document.getElementById('btnDashSync').addEventListener('click', openSyncModal);
    document.getElementById('btnToggleTokenVis').addEventListener('click', function () {
      const input = document.getElementById('syncTokenInput');
      const btn = document.getElementById('btnToggleTokenVis');
      if (!input || !btn) return;
      if (input.type === 'password') {
        input.type = 'text';
        btn.textContent = 'Ẩn';
      } else {
        input.type = 'password';
        btn.textContent = 'Hiện';
      }
    });
    document.getElementById('syncAutoToggle').addEventListener('change', function (e) {
      syncConfig.autoSync = e.target.checked;
      if (MyVocab.Sync && MyVocab.Sync.isConnected(syncConfig)) {
        syncConfig = MyVocab.Sync.saveConfig(syncConfig);
      }
    });
    document.getElementById('syncForm').addEventListener('submit', handleSyncFormSubmit);
    document.getElementById('btnSyncNow').addEventListener('click', handleManualSmartSync);
    document.getElementById('btnSyncPush').addEventListener('click', handleForcePush);
    document.getElementById('btnSyncPull').addEventListener('click', handleForcePull);
    document.getElementById('btnSyncDisconnect').addEventListener('click', handleSyncDisconnect);

    document.getElementById('btnExportJson').addEventListener('click', handleExportJson);
    document.getElementById('btnDashExportJson').addEventListener('click', handleExportJson);
    document.getElementById('btnImportJsonTrigger').addEventListener('click', triggerImportJson);
    document.getElementById('btnDashImportJson').addEventListener('click', triggerImportJson);
    document.getElementById('jsonFileInput').addEventListener('change', handleJsonFileSelected);

    document.getElementById('btnOpenCsvModal').addEventListener('click', function () { openCsvModal(activeDeckId); });
    document.getElementById('btnDashCsv').addEventListener('click', function () { openCsvModal(activeDeckId); });
    document.getElementById('btnDeckImportCsv').addEventListener('click', function () { openCsvModal(activeDeckId); });
    document.getElementById('btnDownloadCsvTemplate').addEventListener('click', MyVocab.Storage.downloadCsvTemplate);
    document.getElementById('csvFileInput').addEventListener('change', handleCsvFileSelected);
    document.getElementById('csvTextArea').addEventListener('input', function () {
      updateCsvPreview(true);
    });
    document.getElementById('csvDelimiterSelect').addEventListener('change', function () {
      updateCsvPreview(true);
    });
    document.getElementById('csvHasHeader').addEventListener('change', function () {
      updateCsvPreview(false);
    });
    document.getElementById('btnColAdd').addEventListener('click', function () {
      csvColumnMapping.push('ignore');
      csvUserCustomizedColumns = true;
      renderCsvColumnMapper();
      updateCsvPreview(false);
    });
    document.getElementById('btnColRemove').addEventListener('click', function () {
      if (csvColumnMapping.length > 2) {
        csvColumnMapping.pop();
        csvUserCustomizedColumns = true;
        renderCsvColumnMapper();
        updateCsvPreview(false);
      }
    });
    document.querySelectorAll('[data-col-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const key = btn.getAttribute('data-col-preset');
        const preset = MyVocab.Storage.COLUMN_PRESETS[key];
        if (preset) {
          csvColumnMapping = preset.slice();
          csvUserCustomizedColumns = true;
          renderCsvColumnMapper();
          updateCsvPreview(false);
        }
      });
    });
    document.getElementById('csvForm').addEventListener('submit', handleCsvFormSubmit);

    // Decks & Cards actions
    document.getElementById('btnCreateDeck').addEventListener('click', function () { openDeckModal(null); });
    document.getElementById('btnEmptyCreateDeck').addEventListener('click', function () { openDeckModal(null); });
    document.getElementById('btnRenameDeck').addEventListener('click', function () { openDeckModal(activeDeckId); });
    document.getElementById('btnDeleteDeck').addEventListener('click', deleteActiveDeck);
    document.getElementById('btnAddCard').addEventListener('click', function () { openCardModal(null); });
    document.getElementById('btnStudyCurrentDeck').addEventListener('click', function () {
      const deckCards = getDeckCards(activeDeckId);
      const hasDue = deckCards.some(function (c) { return MyVocab.SRS.isDueToday(c); });
      launchStudy({ mode: 'flashcard', scope: hasDue ? 'due-deck' : 'all-deck', deckId: activeDeckId });
    });

    document.getElementById('deckForm').addEventListener('submit', handleDeckFormSubmit);
    document.getElementById('cardForm').addEventListener('submit', handleCardFormSubmit);

    document.getElementById('cardSearchInput').addEventListener('input', function (e) {
      searchQuery = e.target.value;
      renderDecksView();
    });

    document.querySelectorAll('.filter-pill').forEach(function (pill) {
      pill.addEventListener('click', function () {
        statusFilter = pill.getAttribute('data-status-filter');
        renderDecksView();
      });
    });

    // Study controls
    document.getElementById('studyScopeSelect').addEventListener('change', function (e) {
      const scope = e.target.value;
      toggleDeckSelectVisibility(scope);
      const deckId = document.getElementById('studyDeckSelect').value || activeDeckId;
      const info = studyController.getSessionInfo();
      studyController.configure({ mode: info.mode, scope: scope, deckId: deckId });
    });

    document.getElementById('studyDeckSelect').addEventListener('change', function (e) {
      const deckId = e.target.value;
      activeDeckId = deckId;
      const info = studyController.getSessionInfo();
      studyController.configure({ mode: info.mode, scope: info.scope, deckId: deckId });
    });

    document.querySelectorAll('.mode-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        const mode = tab.getAttribute('data-study-mode');
        highlightStudyModeTab(mode);
        const info = studyController.getSessionInfo();
        studyController.configure({ mode: mode, scope: info.scope, deckId: info.deckId });
      });
    });

    // Modal closing (buttons, backdrop click, Escape key)
    document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        closeModal(btn.getAttribute('data-close-modal'));
      });
    });

    document.querySelectorAll('.modal-backdrop').forEach(function (backdrop) {
      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop) {
          backdrop.hidden = true;
        }
      });
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isAnyModalOpen()) {
        document.querySelectorAll('.modal-backdrop').forEach(function (m) {
          m.hidden = true;
        });
      }
    });

    renderDashboard();
    renderDecksView();
    updateSyncUiState();
    initMobileAutoHideTopbar();
    runStartupAutoSync();
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
