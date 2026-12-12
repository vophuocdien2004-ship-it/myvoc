(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});

  function shuffleArray(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function createStudyController(hooks) {
    // hooks: { getState, saveState, onDataChanged, showToast, isStudyActive, isModalOpen }
    const session = {
      mode: 'flashcard', // 'flashcard' | 'typing' | 'quiz'
      scope: 'due-all',  // 'due-all' | 'due-deck' | 'all-deck'
      deckId: null,
      queue: [],
      index: 0,
      totalInitial: 0,
      // Flashcard state
      isFlipped: false,
      lastAutoSpokenFrontKey: null,
      flashCounts: { again: 0, hard: 0, good: 0, easy: 0 },
      reviewedUniqueIds: new Set(),
      flashHistory: [],
      skippedIds: new Set(),
      // Active Recall (typing) state
      typingStage: 'prompt', // 'prompt' | 'correct' | 'wrong-retype' | 'retyped-ok'
      typingLastInput: '',
      typingRetypeError: '',
      typingCorrectCount: 0,
      typingMissedIds: new Set(),
      // Quiz state
      quizOptions: [],
      quizSelectedId: null,
      quizAnswered: false,
      quizCorrectCount: 0,
      quizMissedIds: new Set(),
      quizTimer: null
    };

    function clearQuizTimer() {
      if (session.quizTimer) {
        clearTimeout(session.quizTimer);
        session.quizTimer = null;
      }
    }

    function stopAudio() {
      if (MyVocab.Audio) {
        MyVocab.Audio.stop();
      }
    }

    function playCardAudio(card) {
      if (!card || !MyVocab.Audio) return;
      const state = hooks.getState();
      MyVocab.Audio.speakCard(card, {
        audioSource: state.settings.audioSource || 'auto'
      });
    }

    function autoPlayCardAudio(card) {
      const state = hooks.getState();
      if (state.settings.autoPlayAudio === false) return;
      playCardAudio(card);
    }

    function prefetchCardAudio(card) {
      if (!card || !MyVocab.Audio) return;
      const state = hooks.getState();
      MyVocab.Audio.prefetch(card, state.settings.audioSource || 'auto');
    }

    function prefetchExampleTranslation(card) {
      if (!card || !MyVocab.Audio || typeof MyVocab.Audio.translateEnToVi !== 'function') return;
      const example = MyVocab.Data.getEnglishExample(card);
      if (example.savedVi || example.isFallback) return;
      MyVocab.Audio.translateEnToVi(example.raw);
    }

    function getImmediateExampleVi(card, example) {
      if (example.savedVi) return { text: example.savedVi, pending: false };
      if (example.isFallback && example.fallbackVi) return { text: example.fallbackVi, pending: false };
      if (MyVocab.Audio && typeof MyVocab.Audio.getCachedTranslation === 'function') {
        const cached = MyVocab.Audio.getCachedTranslation(example.raw);
        if (cached) return { text: cached, pending: false };
      }
      return { text: '', pending: true };
    }

    function buildExampleBoxHtml(card, example, isFullWidth) {
      const esc = MyVocab.Data.escapeHtml;
      const viState = getImmediateExampleVi(card, example);
      const fallbackSimple = `Dịch nghĩa từ "${card.term}": ${card.meaning}`;
      const viDisplay = viState.text || (viState.pending ? 'Đang dịch câu ví dụ...' : fallbackSimple);
      const styleAttr = isFullWidth ? ' style="margin: 0; max-width: none; background: #ffffff;"' : '';

      return `
        <div class="example-callout"${styleAttr}>
          <p class="example-callout-text">${example.html}</p>
          <p class="example-translation" data-example-vi-for="${esc(card.id)}">${esc(viDisplay)}</p>
          ${
            example.extraExampleHtml
              ? `<p class="muted" style="margin: 6px 0 0;">Ví dụ bổ sung: ${example.extraExampleHtml}</p>`
              : ''
          }
        </div>
      `;
    }

    function hydrateExampleTranslation(stageEl, card, example) {
      const viState = getImmediateExampleVi(card, example);
      if (!viState.pending) return;

      const fallbackSimple = `Dịch nghĩa từ "${card.term}": ${card.meaning}`;
      if (!MyVocab.Audio || typeof MyVocab.Audio.translateEnToVi !== 'function') {
        stageEl.querySelectorAll('[data-example-vi-for="' + card.id + '"]').forEach(function (el) {
          el.textContent = fallbackSimple;
        });
        return;
      }

      MyVocab.Audio.translateEnToVi(example.raw).then(function (translated) {
        const finalText = translated || fallbackSimple;
        stageEl.querySelectorAll('[data-example-vi-for="' + card.id + '"]').forEach(function (el) {
          el.textContent = finalText;
        });
      });
    }

    function buildAudioActionsHtml(card, labelText) {
      const esc = MyVocab.Data.escapeHtml;
      const oxfordUrl = MyVocab.Audio ? MyVocab.Audio.getOxfordUrl(card.term) : 'https://www.oxfordlearnersdictionaries.com/';
      return `
        <span class="audio-inline-group">
          <button type="button" class="btn-audio" data-play-audio="current" title="Phát âm tiếng Anh giọng Anh–Mỹ (US)">
            <span aria-hidden="true">&#128266;</span> ${esc(labelText || 'Nghe (US)')}
          </button>
          <a class="oxford-link" href="${esc(oxfordUrl)}" target="_blank" rel="noopener noreferrer" title="Tra từ này trên Oxford Learner's Dictionaries">
            Oxford &#8599;
          </a>
        </span>
      `;
    }

    function buildSynonymsHtml(card, isFullWidth) {
      const esc = MyVocab.Data.escapeHtml;
      const syn = String((card && card.synonyms) || '').trim();
      const cls = isFullWidth ? 'synonym-line synonym-line--full' : 'synonym-line';
      return `
        <div class="${cls}">
          <span class="synonym-label">Từ đồng nghĩa:</span>
          ${syn ? `<span>${esc(syn)}</span>` : '<span class="synonym-empty">Chưa có</span>'}
        </div>
      `;
    }

    function bindAudioActions(container, card) {
      container.querySelectorAll('[data-play-audio="current"]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          playCardAudio(card);
        });
      });
      container.querySelectorAll('.oxford-link').forEach(function (link) {
        link.addEventListener('click', function (e) {
          e.stopPropagation();
        });
      });
    }

    function getDeckName(deckId) {
      const state = hooks.getState();
      const deck = state.decks.find(function (d) { return d.id === deckId; });
      return deck ? deck.name : 'Không xác định';
    }

    function getCardById(cardId) {
      const state = hooks.getState();
      return state.cards.find(function (c) { return c.id === cardId; }) || null;
    }

    function getCandidateCards() {
      const state = hooks.getState();
      let cards = state.cards.slice();

      if (session.scope === 'due-all') {
        cards = cards.filter(function (c) {
          return MyVocab.SRS.isDueToday(c);
        });
      } else if (session.scope === 'due-deck') {
        cards = cards.filter(function (c) {
          return c.deckId === session.deckId && MyVocab.SRS.isDueToday(c);
        });
      } else {
        cards = cards.filter(function (c) {
          return c.deckId === session.deckId;
        });
      }

      return cards;
    }

    function startSession(customCardIds) {
      clearQuizTimer();
      stopAudio();
      let cards;
      if (Array.isArray(customCardIds) && customCardIds.length > 0) {
        cards = customCardIds
          .map(getCardById)
          .filter(Boolean);
      } else {
        cards = getCandidateCards();
      }

      // Ưu tiên từ quá hạn/đang học trước, sau đó xáo trộn nhẹ để tự nhiên hơn
      if (session.mode === 'flashcard') {
        const learningDue = shuffleArray(cards.filter(function (c) { return c.srs.status !== 'new'; }));
        const newCards = shuffleArray(cards.filter(function (c) { return c.srs.status === 'new'; }));
        session.queue = learningDue.concat(newCards).map(function (c) { return c.id; });
      } else {
        session.queue = shuffleArray(cards).map(function (c) { return c.id; });
      }

      session.index = 0;
      session.totalInitial = session.queue.length;
      session.isFlipped = false;
      session.lastAutoSpokenFrontKey = null;
      session.flashCounts = { again: 0, hard: 0, good: 0, easy: 0 };
      session.reviewedUniqueIds = new Set();
      session.flashHistory = [];
      session.skippedIds = new Set();

      session.typingStage = 'prompt';
      session.typingLastInput = '';
      session.typingRetypeError = '';
      session.typingCorrectCount = 0;
      session.typingMissedIds = new Set();

      session.quizOptions = [];
      session.quizSelectedId = null;
      session.quizAnswered = false;
      session.quizCorrectCount = 0;
      session.quizMissedIds = new Set();

      if (session.mode === 'quiz' && session.queue.length > 0) {
        prepareQuizOptions();
      }

      render();
    }

    function configure(options) {
      if (options.mode) session.mode = options.mode;
      if (options.scope) session.scope = options.scope;
      if (options.deckId !== undefined) session.deckId = options.deckId;
      startSession(options.customCardIds);
    }

    function getCurrentCard() {
      if (session.index < 0 || session.index >= session.queue.length) return null;
      return getCardById(session.queue[session.index]);
    }

    function prepareQuizOptions() {
      const current = getCurrentCard();
      if (!current) {
        session.quizOptions = [];
        return;
      }

      const state = hooks.getState();
      const sameDeckOthers = state.cards.filter(function (c) {
        return c.id !== current.id && c.deckId === current.deckId;
      });
      const otherDeckCards = state.cards.filter(function (c) {
        return c.id !== current.id && c.deckId !== current.deckId;
      });

      const pool = shuffleArray(sameDeckOthers).concat(shuffleArray(otherDeckCards));
      const distractors = [];
      const seenValues = new Set();
      const dir = state.settings.quizDirection || 'term-to-meaning';
      const currentAnswerKey = MyVocab.Data.normalizeAnswer(
        dir === 'meaning-to-term' ? current.term : current.meaning
      );
      seenValues.add(currentAnswerKey);

      for (let i = 0; i < pool.length && distractors.length < 3; i++) {
        const candidate = pool[i];
        const ansKey = MyVocab.Data.normalizeAnswer(
          dir === 'meaning-to-term' ? candidate.term : candidate.meaning
        );
        if (!seenValues.has(ansKey)) {
          seenValues.add(ansKey);
          distractors.push(candidate);
        }
      }

      session.quizOptions = shuffleArray([current].concat(distractors));
      session.quizSelectedId = null;
      session.quizAnswered = false;
    }

    /* ==================== FLASHCARD ACTIONS ==================== */

    function flipFlashcard() {
      const card = getCurrentCard();
      if (session.mode !== 'flashcard' || !card) return;
      session.isFlipped = !session.isFlipped;
      if (session.isFlipped) {
        autoPlayCardAudio(card);
      }
      render();
    }

    function rateFlashcard(rating) {
      if (session.mode !== 'flashcard') return;
      const card = getCurrentCard();
      if (!card) return;

      stopAudio();

      const prevSrs = Object.assign({}, card.srs);
      const prevUpdatedAt = card.updatedAt;
      const prevIndex = session.index;
      const wasFlipped = session.isFlipped;
      const addedToReviewedUnique = !session.reviewedUniqueIds.has(card.id);

      const result = MyVocab.SRS.applyRating(card, rating);
      session.flashCounts[rating] = (session.flashCounts[rating] || 0) + 1;
      session.reviewedUniqueIds.add(card.id);

      let requeuedIndex = null;
      if (result.requeueInSession) {
        // Ôn lại ngay trong phiên: chèn lại thẻ sau 2 thẻ tiếp theo (hoặc cuối hàng đợi)
        const insertPos = Math.min(session.queue.length, session.index + 3);
        session.queue.splice(insertPos, 0, card.id);
        requeuedIndex = insertPos;
        hooks.showToast('Đã đặt lại tiến độ — thẻ sẽ xuất hiện lại trong phiên này.', 'info');
      }

      session.flashHistory.push({
        type: 'rated',
        cardId: card.id,
        prevIndex: prevIndex,
        prevSrs: prevSrs,
        prevUpdatedAt: prevUpdatedAt,
        rating: rating,
        requeuedIndex: requeuedIndex,
        wasFlipped: wasFlipped,
        addedToReviewedUnique: addedToReviewedUnique
      });

      hooks.saveState();
      hooks.onDataChanged();

      session.index++;
      session.isFlipped = false;
      session.lastAutoSpokenFrontKey = null;
      render();
    }

    function skipFlashcard() {
      if (session.mode !== 'flashcard') return;
      const card = getCurrentCard();
      if (!card) return;

      stopAudio();

      const addedToSkipped = !session.skippedIds.has(card.id);
      session.skippedIds.add(card.id);
      session.flashHistory.push({
        type: 'skipped',
        cardId: card.id,
        prevIndex: session.index,
        wasFlipped: session.isFlipped,
        addedToSkipped: addedToSkipped
      });

      session.index++;
      session.isFlipped = false;
      session.lastAutoSpokenFrontKey = null;
      render();
    }

    function goBackFlashcard() {
      if (session.mode !== 'flashcard' || session.flashHistory.length === 0) return;

      stopAudio();
      const entry = session.flashHistory.pop();

      if (entry.type === 'rated') {
        const card = getCardById(entry.cardId);
        if (card) {
          card.srs = Object.assign(MyVocab.Data.createInitialSrs(), entry.prevSrs);
          card.updatedAt = entry.prevUpdatedAt;
        }
        session.flashCounts[entry.rating] = Math.max(0, (session.flashCounts[entry.rating] || 0) - 1);
        if (entry.addedToReviewedUnique) {
          session.reviewedUniqueIds.delete(entry.cardId);
        }
        if (
          entry.requeuedIndex !== null &&
          entry.requeuedIndex >= 0 &&
          session.queue[entry.requeuedIndex] === entry.cardId
        ) {
          session.queue.splice(entry.requeuedIndex, 1);
        }
        hooks.saveState();
        hooks.onDataChanged();
      } else if (entry.type === 'skipped') {
        if (entry.addedToSkipped) {
          session.skippedIds.delete(entry.cardId);
        }
      }

      session.index = entry.prevIndex;
      session.isFlipped = Boolean(entry.wasFlipped);
      // Nếu quay lại thẻ đã lật mặt sau thì không tự đọc lại mặt trước; nếu mặt trước thì cho phép đọc
      session.lastAutoSpokenFrontKey = entry.wasFlipped ? session.index + ':' + entry.cardId : null;
      render();
    }

    /* ==================== ACTIVE RECALL ACTIONS ==================== */

    function submitTypingAnswer(rawInput) {
      const card = getCurrentCard();
      if (!card || session.typingStage !== 'prompt') return;

      const normalizedInput = MyVocab.Data.normalizeAnswer(rawInput);
      const normalizedTarget = MyVocab.Data.normalizeAnswer(card.term);
      session.typingLastInput = String(rawInput || '').trim();

      const state = hooks.getState();

      if (normalizedInput && normalizedInput === normalizedTarget) {
        session.typingStage = 'correct';
        session.typingCorrectCount++;
        if (state.settings.updateSrsOutsideFlashcard) {
          MyVocab.SRS.applyRating(card, 'good');
          hooks.saveState();
          hooks.onDataChanged();
        }
      } else {
        session.typingStage = 'wrong-retype';
        session.typingRetypeError = '';
        session.typingMissedIds.add(card.id);
        if (state.settings.updateSrsOutsideFlashcard) {
          MyVocab.SRS.applyRating(card, 'again');
          hooks.saveState();
          hooks.onDataChanged();
        }
      }

      render();
      autoPlayCardAudio(card);
      focusAppropriateInput();
    }

    function revealTypingAnswer() {
      submitTypingAnswer('');
    }

    function submitRetype(rawInput) {
      const card = getCurrentCard();
      if (!card || session.typingStage !== 'wrong-retype') return;

      const normalizedInput = MyVocab.Data.normalizeAnswer(rawInput);
      const normalizedTarget = MyVocab.Data.normalizeAnswer(card.term);

      if (normalizedInput === normalizedTarget) {
        session.typingStage = 'retyped-ok';
        session.typingRetypeError = '';
        render();
        focusNextButton();
      } else {
        session.typingRetypeError = 'Chưa trùng khớp. Hãy gõ chính xác đáp án màu xanh bên trên (không phân biệt hoa thường).';
        render();
        focusAppropriateInput();
      }
    }

    function nextTypingCard() {
      if (session.typingStage !== 'correct' && session.typingStage !== 'retyped-ok') return;
      stopAudio();
      session.index++;
      session.typingStage = 'prompt';
      session.typingLastInput = '';
      session.typingRetypeError = '';
      render();
      focusAppropriateInput();
    }

    /* ==================== QUIZ ACTIONS ==================== */

    function selectQuizOption(selectedCardId) {
      if (session.mode !== 'quiz' || session.quizAnswered) return;
      const current = getCurrentCard();
      if (!current) return;

      session.quizSelectedId = selectedCardId;
      session.quizAnswered = true;

      const isCorrect = selectedCardId === current.id;
      const state = hooks.getState();

      if (isCorrect) {
        session.quizCorrectCount++;
        if (state.settings.updateSrsOutsideFlashcard) {
          MyVocab.SRS.applyRating(current, 'good');
          hooks.saveState();
          hooks.onDataChanged();
        }
      } else {
        session.quizMissedIds.add(current.id);
        if (state.settings.updateSrsOutsideFlashcard) {
          MyVocab.SRS.applyRating(current, 'again');
          hooks.saveState();
          hooks.onDataChanged();
        }
      }

      render();
      autoPlayCardAudio(current);

      clearQuizTimer();
      session.quizTimer = setTimeout(function () {
        advanceQuizCard();
      }, isCorrect ? 1400 : 2000);
    }

    function advanceQuizCard() {
      clearQuizTimer();
      stopAudio();
      if (session.mode !== 'quiz') return;
      session.index++;
      if (session.index < session.queue.length) {
        prepareQuizOptions();
      }
      render();
    }

    /* ==================== FOCUS HELPERS ==================== */

    function focusAppropriateInput() {
      setTimeout(function () {
        const input =
          document.getElementById('typingAnswerInput') ||
          document.getElementById('typingRetypeInput');
        if (input) input.focus();
      }, 20);
    }

    function focusNextButton() {
      setTimeout(function () {
        const btn = document.getElementById('btnTypingNext');
        if (btn) btn.focus();
      }, 20);
    }

    /* ==================== RENDERING ==================== */

    function renderEmptyQueue(stageEl) {
      const state = hooks.getState();
      const hasAnyCards = state.cards.length > 0;
      const isDueScope = session.scope === 'due-all' || session.scope === 'due-deck';

      stageEl.innerHTML = `
        <div class="empty-state">
          <h3>${hasAnyCards && isDueScope ? 'Tuyệt vời! Hôm nay không còn từ nào đến hạn' : 'Chưa có từ vựng để học'}</h3>
          <p>
            ${
              hasAnyCards && isDueScope
                ? 'Bạn đã hoàn thành toàn bộ từ cần ôn hôm nay trong phạm vi này. Bạn vẫn có thể luyện tập thêm bằng cách chuyển sang phạm vi "Tất cả từ trong bộ đã chọn".'
                : 'Hãy thêm thẻ từ mới hoặc nhập danh sách từ từ file CSV trong mục Bộ từ để bắt đầu.'
            }
          </p>
          <div class="summary-actions">
            ${
              hasAnyCards && isDueScope
                ? '<button type="button" class="btn btn-primary" id="btnSwitchAllDeck">Luyện tập tất cả từ trong bộ</button>'
                : '<button type="button" class="btn btn-primary" id="btnGoToDecks">Mở quản lý Bộ từ</button>'
            }
          </div>
        </div>
      `;

      const switchBtn = document.getElementById('btnSwitchAllDeck');
      if (switchBtn) {
        switchBtn.addEventListener('click', function () {
          const deckId = session.deckId || (state.decks[0] ? state.decks[0].id : null);
          hooks.requestScopeChange('all-deck', deckId);
        });
      }

      const goDecksBtn = document.getElementById('btnGoToDecks');
      if (goDecksBtn) {
        goDecksBtn.addEventListener('click', function () {
          hooks.navigateTo('decks');
        });
      }
    }

    function renderSessionSummary(stageEl) {
      const esc = MyVocab.Data.escapeHtml;

      if (session.mode === 'flashcard') {
        const c = session.flashCounts;
        const totalActions = c.again + c.hard + c.good + c.easy;
        const skippedIds = Array.from(session.skippedIds);
        const canGoBack = session.flashHistory.length > 0;
        stageEl.innerHTML = `
          <div class="summary-panel">
            <h2>Hoàn thành phiên Flashcard (SRS)</h2>
            <p>
              Bạn đã đánh giá ${session.reviewedUniqueIds.size} từ vựng với ${totalActions} lượt chấm điểm${
                skippedIds.length > 0 ? ` và bỏ qua ${skippedIds.length} từ` : ''
              }. Lịch ôn tập tiếp theo đã được cập nhật tự động.
            </p>
            <div class="summary-stats">
              <div class="summary-chip"><strong>${c.again}</strong><span>Quên</span></div>
              <div class="summary-chip"><strong>${c.hard}</strong><span>Khó (1 ngày)</span></div>
              <div class="summary-chip"><strong>${c.good}</strong><span>Nhớ</span></div>
              <div class="summary-chip"><strong>${c.easy}</strong><span>Dễ</span></div>
              ${skippedIds.length > 0 ? `<div class="summary-chip"><strong>${skippedIds.length}</strong><span>Bỏ qua</span></div>` : ''}
            </div>
            <div class="summary-actions">
              ${
                skippedIds.length > 0
                  ? '<button type="button" class="btn btn-primary" id="btnRetrySkipped">Ôn lại các từ đã bỏ qua</button>'
                  : ''
              }
              <button type="button" class="btn ${skippedIds.length > 0 ? 'btn-outline' : 'btn-primary'}" id="btnSummaryDashboard">Về trang Tổng quan</button>
              <button type="button" class="btn btn-outline" id="btnSummaryToTyping">Chuyển sang Gõ đáp án</button>
              <button type="button" class="btn btn-outline" id="btnSummaryRestart">Học lại phạm vi này</button>
              ${
                canGoBack
                  ? '<button type="button" class="btn btn-ghost" id="btnSummaryBackLast"><span class="kbd">←</span> Quay lại thẻ cuối</button>'
                  : ''
              }
            </div>
          </div>
        `;

        const retrySkippedBtn = document.getElementById('btnRetrySkipped');
        if (retrySkippedBtn) {
          retrySkippedBtn.addEventListener('click', function () {
            startSession(skippedIds);
          });
        }

        const backLastBtn = document.getElementById('btnSummaryBackLast');
        if (backLastBtn) {
          backLastBtn.addEventListener('click', goBackFlashcard);
        }
      } else {
        const isTyping = session.mode === 'typing';
        const correct = isTyping ? session.typingCorrectCount : session.quizCorrectCount;
        const total = session.totalInitial;
        const percent = total > 0 ? Math.round((correct / total) * 100) : 0;
        const missedIds = Array.from(isTyping ? session.typingMissedIds : session.quizMissedIds);
        const missedCards = missedIds.map(getCardById).filter(Boolean);

        const missedHtml = missedCards.length
          ? `
            <div class="missed-list">
              <h4>Các từ cần ôn lại (${missedCards.length})</h4>
              <ul>
                ${missedCards
                  .map(function (card) {
                    return `<li><strong>${esc(card.term)}</strong> — ${esc(card.meaning)}</li>`;
                  })
                  .join('')}
              </ul>
            </div>
          `
          : '';

        stageEl.innerHTML = `
          <div class="summary-panel">
            <h2>Hoàn thành ${isTyping ? 'Gõ đáp án (Active Recall)' : 'Trắc nghiệm nhanh'}</h2>
            <p>Bạn trả lời đúng ngay từ lần đầu ${correct}/${total} câu (${percent}%).</p>
            <div class="summary-stats">
              <div class="summary-chip"><strong>${correct}</strong><span>Đúng ngay</span></div>
              <div class="summary-chip"><strong>${missedCards.length}</strong><span>Cần ôn thêm</span></div>
              <div class="summary-chip"><strong>${percent}%</strong><span>Độ chính xác</span></div>
            </div>
            ${missedHtml}
            <div class="summary-actions">
              ${
                missedCards.length > 0
                  ? '<button type="button" class="btn btn-primary" id="btnRetryMissed">Ôn lại các từ sai</button>'
                  : ''
              }
              <button type="button" class="btn ${missedCards.length ? 'btn-outline' : 'btn-primary'}" id="btnSummaryRestart">Làm lượt mới</button>
              <button type="button" class="btn btn-outline" id="btnSummaryDashboard">Về Tổng quan</button>
            </div>
          </div>
        `;

        const retryBtn = document.getElementById('btnRetryMissed');
        if (retryBtn) {
          retryBtn.addEventListener('click', function () {
            startSession(missedIds);
          });
        }
      }

      const dashBtn = document.getElementById('btnSummaryDashboard');
      if (dashBtn) {
        dashBtn.addEventListener('click', function () {
          hooks.navigateTo('dashboard');
        });
      }

      const restartBtn = document.getElementById('btnSummaryRestart');
      if (restartBtn) {
        restartBtn.addEventListener('click', function () {
          startSession();
        });
      }

      const toTypingBtn = document.getElementById('btnSummaryToTyping');
      if (toTypingBtn) {
        toTypingBtn.addEventListener('click', function () {
          hooks.requestModeChange('typing');
        });
      }
    }

    function renderFlashcard(stageEl, card) {
      const state = hooks.getState();
      const esc = MyVocab.Data.escapeHtml;
      const showPhonetic = Boolean(state.settings.showPhonetic);
      const autoPlayAudio = state.settings.autoPlayAudio !== false;
      const statusMeta = MyVocab.SRS.getStatusMeta(card.srs.status);
      const deckName = getDeckName(card.deckId);
      const example = MyVocab.Data.getEnglishExample(card);
      const ratings = MyVocab.SRS.previewRatings(card);
      const posInfo = MyVocab.Data.parseNoteAndPos(card.note);

      prefetchCardAudio(card);
      prefetchExampleTranslation(card);

      // Tự động phát âm tiếng Anh ngay khi hiển thị mặt trước của thẻ mới
      if (!session.isFlipped) {
        const frontKey = session.index + ':' + card.id;
        if (session.lastAutoSpokenFrontKey !== frontKey) {
          session.lastAutoSpokenFrontKey = frontKey;
          autoPlayCardAudio(card);
        }
      }

      const remaining = session.queue.length - session.index;
      const done = session.index;
      const progressPercent = session.queue.length > 0 ? Math.round((done / session.queue.length) * 100) : 0;

      const showPhoneticNow = Boolean(card.phonetic && (showPhonetic || session.isFlipped));
      const phoneticHtml = showPhoneticNow
        ? `<span class="flashcard-phonetic">${esc(card.phonetic)}</span>`
        : '';
      const posBadgeHtml = posInfo.posLabel
        ? `<span class="pos-badge ${esc(posInfo.posClass)}">${esc(posInfo.posLabel)}</span>`
        : '';
      const phoneticRowHtml =
        card.phonetic || posInfo.posLabel
          ? `<div class="flashcard-phonetic-row">${phoneticHtml}${posBadgeHtml}${!showPhoneticNow && !posInfo.posLabel ? '&nbsp;' : ''}</div>`
          : '';

      const backContent = session.isFlipped
        ? `
          <div class="flashcard-divider"></div>
          <div class="flashcard-meaning">${esc(card.meaning)}</div>
          ${buildExampleBoxHtml(card, example, false)}
          ${buildSynonymsHtml(card, false)}
          ${
            posInfo.extraNote
              ? `<div class="flashcard-note">Ghi chú: ${esc(posInfo.extraNote)}</div>`
              : ''
          }
        `
        : '';

      stageEl.innerHTML = `
        <div class="session-topbar">
          <span class="session-progress-text">Thẻ ${session.index + 1} / ${session.queue.length} (còn ${remaining} thẻ)</span>
          <div class="session-options">
            <label class="toggle-label">
              <input type="checkbox" id="toggleAutoAudioFlash" ${autoPlayAudio ? 'checked' : ''} />
              <span>Tự động phát âm (Anh–Mỹ)</span>
            </label>
            <label class="toggle-label">
              <input type="checkbox" id="toggleShowPhonetic" ${showPhonetic ? 'checked' : ''} />
              <span>Hiện phiên âm ở mặt trước</span>
            </label>
          </div>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${progressPercent}%"></div></div>

        <div class="flashcard-wrap">
          <div class="flashcard ${session.isFlipped ? 'is-flipped' : ''}" id="flashcardSurface" role="button" tabindex="0" aria-label="Bấm hoặc nhấn Space để lật thẻ">
            <div class="flashcard-header">
              <span class="tag tag-neutral">${esc(deckName)}</span>
              <span class="tag ${statusMeta.className}">${statusMeta.label}</span>
            </div>

            <div class="flashcard-body">
              <div class="flashcard-term">${esc(card.term)}</div>
              ${phoneticRowHtml}
              <div style="margin-top: 8px;">${buildAudioActionsHtml(card, 'Nghe phát âm (US)')}</div>
              ${backContent}
            </div>

            <div class="flashcard-footer-hint">
              ${
                session.isFlipped
                  ? 'Chọn mức độ nhớ (<span class="kbd">1</span>–<span class="kbd">4</span>) · Nhấn <span class="kbd">R</span> để nghe lại'
                  : 'Bấm vào thẻ hoặc nhấn <span class="kbd">Space</span> để lật xem nghĩa · Nhấn <span class="kbd">1</span>–<span class="kbd">4</span> để qua từ mới ngay · <span class="kbd">R</span> nghe lại'
              }
            </div>
          </div>
        </div>

        <div class="srs-rating-grid">
          <button type="button" class="srs-btn srs-btn--again" data-rate="again">
            <span class="srs-btn-title"><span class="kbd">1</span> Quên</span>
            <span class="srs-btn-time">${ratings.again.label} · Ôn lại ngay</span>
          </button>
          <button type="button" class="srs-btn srs-btn--hard" data-rate="hard">
            <span class="srs-btn-title"><span class="kbd">2</span> Khó</span>
            <span class="srs-btn-time">${ratings.hard.label}</span>
          </button>
          <button type="button" class="srs-btn srs-btn--good" data-rate="good">
            <span class="srs-btn-title"><span class="kbd">3</span> Nhớ</span>
            <span class="srs-btn-time">${ratings.good.label}</span>
          </button>
          <button type="button" class="srs-btn srs-btn--easy" data-rate="easy">
            <span class="srs-btn-title"><span class="kbd">4</span> Dễ</span>
            <span class="srs-btn-time">${ratings.easy.label}</span>
          </button>
        </div>

        <div class="flashcard-nav-row">
          <button type="button" class="btn btn-ghost btn-sm" id="btnFlashBack" ${session.flashHistory.length === 0 ? 'disabled' : ''} title="Quay lại thẻ trước đó và hoàn tác đánh giá (Phím ←)">
            <span class="kbd">←</span> Quay lại thẻ trước
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="btnFlashSkip" title="Bỏ qua từ này không đổi lịch ôn SRS (Phím →)">
            Bỏ qua từ này <span class="kbd">→</span>
          </button>
        </div>
      `;

      const toggleAutoAudio = document.getElementById('toggleAutoAudioFlash');
      if (toggleAutoAudio) {
        toggleAutoAudio.addEventListener('change', function (e) {
          state.settings.autoPlayAudio = e.target.checked;
          hooks.saveState();
        });
      }

      const togglePhonetic = document.getElementById('toggleShowPhonetic');
      if (togglePhonetic) {
        togglePhonetic.addEventListener('change', function (e) {
          state.settings.showPhonetic = e.target.checked;
          hooks.saveState();
          render();
        });
      }

      bindAudioActions(stageEl, card);
      if (session.isFlipped) {
        hydrateExampleTranslation(stageEl, card, example);
      }

      const cardSurface = document.getElementById('flashcardSurface');
      if (cardSurface) {
        cardSurface.addEventListener('click', flipFlashcard);
      }

      const flipBtn = document.getElementById('btnFlipCard');
      if (flipBtn) {
        flipBtn.addEventListener('click', flipFlashcard);
      }

      stageEl.querySelectorAll('[data-rate]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          rateFlashcard(btn.getAttribute('data-rate'));
        });
      });

      const backBtn = document.getElementById('btnFlashBack');
      if (backBtn) {
        backBtn.addEventListener('click', goBackFlashcard);
      }

      const skipBtn = document.getElementById('btnFlashSkip');
      if (skipBtn) {
        skipBtn.addEventListener('click', skipFlashcard);
      }
    }

    function renderTyping(stageEl, card) {
      const state = hooks.getState();
      const esc = MyVocab.Data.escapeHtml;
      const deckName = getDeckName(card.deckId);
      const clozeHtml = MyVocab.Data.getClozeExampleHtml(card);
      const example = MyVocab.Data.getEnglishExample(card);
      const autoPlayAudio = state.settings.autoPlayAudio !== false;
      const progressPercent = session.queue.length > 0 ? Math.round((session.index / session.queue.length) * 100) : 0;

      prefetchCardAudio(card);
      prefetchExampleTranslation(card);

      let interactionHtml = '';

      if (session.typingStage === 'prompt') {
        interactionHtml = `
          <form id="typingForm" class="recall-form" autocomplete="off">
            <input
              type="text"
              id="typingAnswerInput"
              class="recall-input"
              placeholder="Gõ từ hoặc cụm từ tương ứng..."
              autocomplete="off"
              spellcheck="false"
            />
            <button type="submit" class="btn btn-primary btn-lg">Kiểm tra</button>
          </form>
          <div class="recall-actions-row">
            <span class="muted">Không phân biệt hoa thường, bỏ qua khoảng trắng thừa · Nhấn <span class="kbd">Alt</span>+<span class="kbd">R</span> để nghe gợi ý phát âm.</span>
            <span style="display:inline-flex;align-items:center;gap:8px;">
              <button type="button" class="btn-audio" data-play-audio="current" title="Nghe phát âm tiếng Anh giọng Anh–Mỹ (Alt+R)">
                <span aria-hidden="true">&#128266;</span> Nghe (US)
              </button>
              <button type="button" class="btn btn-ghost btn-sm" id="btnRevealAnswer">Không nhớ, xem đáp án</button>
            </span>
          </div>
        `;
      } else if (session.typingStage === 'correct') {
        interactionHtml = `
          <div class="feedback-box feedback-box--correct">
            <div class="feedback-title">Chính xác!</div>
            <div style="margin-bottom: 10px; display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
              <strong>${esc(card.term)}</strong>
              ${card.phonetic ? `<span class="vocab-phonetic">${esc(card.phonetic)}</span>` : ''}
              ${buildAudioActionsHtml(card, 'Nghe lại (R)')}
            </div>
            ${buildExampleBoxHtml(card, example, true)}
            ${buildSynonymsHtml(card, true)}
            ${card.note ? `<p class="muted" style="margin: 10px 0 0;">Loại từ / Ghi chú: ${esc(card.note)}</p>` : ''}
          </div>
          <div class="recall-actions-row">
            <span class="muted">Nhấn <span class="kbd">R</span> để phát lại âm thanh · Nhấn <span class="kbd">Enter</span> để sang câu tiếp theo</span>
            <button type="button" class="btn btn-primary" id="btnTypingNext">Câu tiếp theo →</button>
          </div>
        `;
      } else if (session.typingStage === 'wrong-retype' || session.typingStage === 'retyped-ok') {
        const isDoneRetype = session.typingStage === 'retyped-ok';
        interactionHtml = `
          <div class="feedback-box feedback-box--wrong">
            <div class="feedback-title">${isDoneRetype ? 'Đã gõ lại chính xác để ghi nhớ!' : 'Chưa chính xác'}</div>
            <div class="answer-diff">
              <div>
                Bạn đã gõ:
                <span class="diff-wrong">${session.typingLastInput ? esc(session.typingLastInput) : '(Bỏ trống)'}</span>
              </div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <span>Đáp án đúng:</span>
                <span class="diff-correct">${esc(card.term)}</span>
                ${card.phonetic ? `<span class="vocab-phonetic">${esc(card.phonetic)}</span>` : ''}
                ${buildAudioActionsHtml(card, 'Nghe lại (R)')}
              </div>
            </div>

            ${buildExampleBoxHtml(card, example, true)}
            ${buildSynonymsHtml(card, true)}
            ${card.note ? `<p class="muted" style="margin: 10px 0 0;">Loại từ / Ghi chú: ${esc(card.note)}</p>` : ''}

            ${
              !isDoneRetype
                ? `
                  <div class="retype-box">
                    <label for="typingRetypeInput" class="retype-label">
                      Hãy gõ lại đáp án đúng 1 lần để ghi nhớ trước khi tiếp tục (nhấn <span class="kbd">Alt</span>+<span class="kbd">R</span> để nghe lại):
                    </label>
                    <form id="typingRetypeForm" class="recall-form" autocomplete="off">
                      <input
                        type="text"
                        id="typingRetypeInput"
                        class="recall-input ${session.typingRetypeError ? 'is-wrong' : ''}"
                        placeholder="Gõ lại: ${esc(card.term)}"
                        autocomplete="off"
                        spellcheck="false"
                      />
                      <button type="submit" class="btn btn-primary">Xác nhận</button>
                    </form>
                    ${
                      session.typingRetypeError
                        ? `<p style="color:var(--danger);font-size:13px;margin:8px 0 0;">${esc(session.typingRetypeError)}</p>`
                        : ''
                    }
                  </div>
                `
                : ''
            }
          </div>
          ${
            isDoneRetype
              ? `
                <div class="recall-actions-row">
                  <span class="muted">Nhấn <span class="kbd">R</span> để nghe lại · Nhấn <span class="kbd">Enter</span> để sang từ tiếp theo.</span>
                  <button type="button" class="btn btn-primary" id="btnTypingNext">Câu tiếp theo →</button>
                </div>
              `
              : ''
          }
        `;
      }

      stageEl.innerHTML = `
        <div class="session-topbar">
          <span class="session-progress-text">Câu ${session.index + 1} / ${session.queue.length}</span>
          <div class="session-options">
            <label class="toggle-label">
              <input type="checkbox" id="toggleAutoAudioTyping" ${autoPlayAudio ? 'checked' : ''} />
              <span>Tự động phát âm (Anh–Mỹ)</span>
            </label>
            <label class="toggle-label">
              <input type="checkbox" id="toggleUpdateSrsTyping" ${state.settings.updateSrsOutsideFlashcard ? 'checked' : ''} />
              <span>Tự động cập nhật lịch ôn SRS</span>
            </label>
          </div>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${progressPercent}%"></div></div>

        <div class="study-card-panel">
          <div class="flashcard-header" style="margin-bottom: 14px;">
            <span class="tag tag-neutral">${esc(deckName)}</span>
            <span class="tag tag-amber">Gõ đáp án</span>
          </div>

          <div class="recall-prompt-label">Nghĩa tiếng Việt</div>
          <div class="recall-meaning">${esc(card.meaning)}</div>

          ${
            clozeHtml && session.typingStage === 'prompt'
              ? `<div class="recall-cloze"><strong>Gợi ý ngữ cảnh:</strong> ${clozeHtml}</div>`
              : ''
          }

          ${interactionHtml}
        </div>
      `;

      const toggleAutoAudioTyping = document.getElementById('toggleAutoAudioTyping');
      if (toggleAutoAudioTyping) {
        toggleAutoAudioTyping.addEventListener('change', function (e) {
          state.settings.autoPlayAudio = e.target.checked;
          hooks.saveState();
        });
      }

      const srsToggle = document.getElementById('toggleUpdateSrsTyping');
      if (srsToggle) {
        srsToggle.addEventListener('change', function (e) {
          state.settings.updateSrsOutsideFlashcard = e.target.checked;
          hooks.saveState();
        });
      }

      bindAudioActions(stageEl, card);

      const typingForm = document.getElementById('typingForm');
      if (typingForm) {
        typingForm.addEventListener('submit', function (e) {
          e.preventDefault();
          const input = document.getElementById('typingAnswerInput');
          submitTypingAnswer(input ? input.value : '');
        });
      }

      const revealBtn = document.getElementById('btnRevealAnswer');
      if (revealBtn) {
        revealBtn.addEventListener('click', revealTypingAnswer);
      }

      const retypeForm = document.getElementById('typingRetypeForm');
      if (retypeForm) {
        retypeForm.addEventListener('submit', function (e) {
          e.preventDefault();
          const input = document.getElementById('typingRetypeInput');
          submitRetype(input ? input.value : '');
        });
      }

      const nextBtn = document.getElementById('btnTypingNext');
      if (nextBtn) {
        nextBtn.addEventListener('click', nextTypingCard);
      }

      if (session.typingStage !== 'prompt') {
        hydrateExampleTranslation(stageEl, card, example);
      }

      if (session.typingStage === 'prompt' || session.typingStage === 'wrong-retype') {
        focusAppropriateInput();
      } else {
        focusNextButton();
      }
    }

    function renderQuiz(stageEl, card) {
      const state = hooks.getState();
      const esc = MyVocab.Data.escapeHtml;
      const dir = state.settings.quizDirection || 'term-to-meaning';
      const autoPlayAudio = state.settings.autoPlayAudio !== false;
      const deckName = getDeckName(card.deckId);
      const progressPercent = session.queue.length > 0 ? Math.round((session.index / session.queue.length) * 100) : 0;
      const example = MyVocab.Data.getEnglishExample(card);

      prefetchCardAudio(card);

      const promptTitle = dir === 'meaning-to-term' ? card.meaning : card.term;
      const promptLabel = dir === 'meaning-to-term' ? 'Chọn từ vựng tương ứng với nghĩa' : 'Chọn nghĩa tiếng Việt đúng';
      const showPhoneticPrompt = dir === 'term-to-meaning' && card.phonetic && state.settings.showPhonetic;

      const optionsHtml = session.quizOptions
        .map(function (opt, idx) {
          let cls = 'quiz-option';
          if (session.quizAnswered) {
            if (opt.id === card.id) {
              cls += ' is-correct';
            } else if (opt.id === session.quizSelectedId) {
              cls += ' is-wrong';
            }
          }
          const labelText = dir === 'meaning-to-term' ? opt.term : opt.meaning;
          return `
            <button type="button" class="${cls}" data-quiz-id="${esc(opt.id)}" ${session.quizAnswered ? 'disabled' : ''}>
              <span class="quiz-option-index">${idx + 1}</span>
              <span>${esc(labelText)}</span>
            </button>
          `;
        })
        .join('');

      const isCorrect = session.quizAnswered && session.quizSelectedId === card.id;

      stageEl.innerHTML = `
        <div class="session-topbar">
          <span class="session-progress-text">Câu ${session.index + 1} / ${session.queue.length}</span>
          <div class="session-options">
            <label class="toggle-label">
              <input type="checkbox" id="toggleAutoAudioQuiz" ${autoPlayAudio ? 'checked' : ''} />
              <span>Tự động phát âm (Anh–Mỹ)</span>
            </label>
            <label class="toggle-label">
              <span>Chiều hỏi:</span>
              <select id="quizDirectionSelect" style="padding:4px 8px;border:1px solid var(--border-strong);border-radius:6px;background:#fff;font-size:13px;">
                <option value="term-to-meaning" ${dir === 'term-to-meaning' ? 'selected' : ''}>Từ → Nghĩa</option>
                <option value="meaning-to-term" ${dir === 'meaning-to-term' ? 'selected' : ''}>Nghĩa → Từ</option>
              </select>
            </label>
          </div>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${progressPercent}%"></div></div>

        <div class="study-card-panel">
          <div class="flashcard-header" style="margin-bottom: 14px;">
            <span class="tag tag-neutral">${esc(deckName)}</span>
            <span class="tag tag-green">Trắc nghiệm nhanh</span>
          </div>

          <div class="recall-prompt-label">${promptLabel}</div>
          <div class="quiz-prompt-term">${esc(promptTitle)}</div>
          ${showPhoneticPrompt ? `<div class="vocab-phonetic">${esc(card.phonetic)}</div>` : ''}

          <div class="quiz-options">
            ${optionsHtml}
          </div>

          ${
            session.quizAnswered
              ? `
                <div class="feedback-box ${isCorrect ? 'feedback-box--correct' : 'feedback-box--wrong'}">
                  <div class="quiz-feedback-bar" style="margin-top:0;">
                    <span class="feedback-title" style="margin:0;">
                      ${isCorrect ? 'Chính xác! Đang chuyển câu tiếp theo...' : `Chưa đúng — Đáp án đúng là: ${esc(dir === 'meaning-to-term' ? card.term : card.meaning)}`}
                    </span>
                    <span style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;">
                      ${buildAudioActionsHtml(card, 'Nghe (US)')}
                      <button type="button" class="btn btn-outline btn-xs" id="btnQuizNextNow">Câu tiếp ngay →</button>
                    </span>
                  </div>
                  <p class="example-callout-text" style="margin-top:8px;font-size:14px;">
                    <strong>Ví dụ:</strong> ${example.html}
                  </p>
                  ${buildSynonymsHtml(card, true)}
                </div>
              `
              : `<p class="muted" style="margin:14px 0 0;">Mẹo: bạn có thể nhấn phím <span class="kbd">1</span>–<span class="kbd">4</span> để chọn nhanh đáp án.</p>`
          }
        </div>
      `;

      const toggleAutoAudioQuiz = document.getElementById('toggleAutoAudioQuiz');
      if (toggleAutoAudioQuiz) {
        toggleAutoAudioQuiz.addEventListener('change', function (e) {
          state.settings.autoPlayAudio = e.target.checked;
          hooks.saveState();
        });
      }

      const dirSelect = document.getElementById('quizDirectionSelect');
      if (dirSelect) {
        dirSelect.addEventListener('change', function (e) {
          state.settings.quizDirection = e.target.value;
          hooks.saveState();
          prepareQuizOptions();
          render();
        });
      }

      bindAudioActions(stageEl, card);

      stageEl.querySelectorAll('[data-quiz-id]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          selectQuizOption(btn.getAttribute('data-quiz-id'));
        });
      });

      const nextNowBtn = document.getElementById('btnQuizNextNow');
      if (nextNowBtn) {
        nextNowBtn.addEventListener('click', advanceQuizCard);
      }
    }

    function render() {
      const stageEl = document.getElementById('studyStage');
      if (!stageEl) return;

      if (session.queue.length === 0) {
        renderEmptyQueue(stageEl);
        return;
      }

      if (session.index >= session.queue.length) {
        renderSessionSummary(stageEl);
        return;
      }

      const card = getCurrentCard();
      if (!card) {
        session.index++;
        render();
        return;
      }

      if (session.mode === 'flashcard') {
        renderFlashcard(stageEl, card);
      } else if (session.mode === 'typing') {
        renderTyping(stageEl, card);
      } else if (session.mode === 'quiz') {
        if (session.quizOptions.length === 0) {
          prepareQuizOptions();
        }
        renderQuiz(stageEl, card);
      }
    }

    /* ==================== KEYBOARD SHORTCUTS ==================== */

    function handleKeydown(e) {
      if (!hooks.isStudyActive() || hooks.isModalOpen()) return;

      const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
      const isInputFocused = tag === 'input' || tag === 'textarea' || tag === 'select';

      if (session.mode === 'flashcard') {
        if (isInputFocused) return;

        if (e.key === 'ArrowLeft') {
          if (session.flashHistory.length > 0) {
            e.preventDefault();
            goBackFlashcard();
          }
          return;
        }

        const card = getCurrentCard();
        if (!card) return;

        if (e.key === 'ArrowRight') {
          e.preventDefault();
          skipFlashcard();
          return;
        }

        if (e.code === 'Space') {
          e.preventDefault();
          flipFlashcard();
          return;
        }

        if (e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          playCardAudio(card);
          return;
        }

        if (e.key === '1') { e.preventDefault(); rateFlashcard('again'); }
        else if (e.key === '2') { e.preventDefault(); rateFlashcard('hard'); }
        else if (e.key === '3') { e.preventDefault(); rateFlashcard('good'); }
        else if (e.key === '4') { e.preventDefault(); rateFlashcard('easy'); }
      } else if (session.mode === 'typing') {
        const card = getCurrentCard();
        if (card && (e.key === 'r' || e.key === 'R') && (!isInputFocused || e.altKey)) {
          e.preventDefault();
          playCardAudio(card);
          return;
        }
        if (e.key === 'Enter' && !isInputFocused) {
          if (session.typingStage === 'correct' || session.typingStage === 'retyped-ok') {
            e.preventDefault();
            nextTypingCard();
          }
        }
      } else if (session.mode === 'quiz') {
        if (isInputFocused || session.quizAnswered) return;
        const idx = parseInt(e.key, 10) - 1;
        if (idx >= 0 && idx < session.quizOptions.length) {
          e.preventDefault();
          selectQuizOption(session.quizOptions[idx].id);
        }
      }
    }

    document.addEventListener('keydown', handleKeydown);

    return {
      configure: configure,
      startSession: startSession,
      render: render,
      stop: function () {
        clearQuizTimer();
        stopAudio();
      },
      getSessionInfo: function () {
        return {
          mode: session.mode,
          scope: session.scope,
          deckId: session.deckId
        };
      }
    };
  }

  MyVocab.Study = {
    createStudyController: createStudyController
  };
})(window);
