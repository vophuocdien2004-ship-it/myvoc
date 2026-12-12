(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});

  let bridge = null;
  let initialized = false;
  let booksList = [];

  // Trạng thái cuốn sách đang mở
  let currentBookRecord = null;
  let currentDoc = null; // epubDoc hoặc pdfDoc
  let currentChapterIndex = 0;
  let currentPageNumber = 1;
  let currentPdfZoom = 1.0;
  let currentPdfViewMode = 'page';

  // Trạng thái bảng tra từ
  let activeWordEl = null;
  let lookupSeq = 0;
  let lookupHistory = []; // stack để tra chéo từ đồng nghĩa và quay lại
  let currentLookupData = null;
  let selectedPhraseText = '';
  let selectedPhraseContext = '';
  let hoverTimer = null;

  // Debounce lưu tiến độ
  let progressSaveTimer = null;
  let drawerTab = 'toc'; // 'toc' | 'bookmarks'

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatFileSize(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function getSettings() {
    const state = bridge.getState();
    if (!state.readerSettings) {
      state.readerSettings = Object.assign({}, MyVocab.Storage.DEFAULT_READER_SETTINGS);
    }
    return state.readerSettings;
  }

  function getProgressMap() {
    const state = bridge.getState();
    if (!state.readerProgress) {
      state.readerProgress = {};
    }
    return state.readerProgress;
  }

  function getSavedWordsSet() {
    const state = bridge.getState();
    const set = new Set();
    (state.cards || []).forEach(function (c) {
      const t = String(c.term || '').trim().toLowerCase();
      if (t) set.add(t);
    });
    return set;
  }

  function findExistingMyVocabCard(word, lemma) {
    const state = bridge.getState();
    const w = String(word || '').trim().toLowerCase();
    const l = String(lemma || '').trim().toLowerCase();
    return (state.cards || []).find(function (c) {
      const t = String(c.term || '').trim().toLowerCase();
      return t === w || (l && t === l);
    }) || null;
  }

  function getDeckNameById(deckId) {
    const state = bridge.getState();
    const d = (state.decks || []).find(function (x) { return x.id === deckId; });
    return d ? d.name : '';
  }

  function updateAiStatusBadge() {
    const badge = document.getElementById('readerAiStatusPill');
    if (!badge) return;
    const hasKey = MyVocab.ReaderDict && MyVocab.ReaderDict.hasGeminiKey();
    const settings = getSettings();
    if (hasKey && settings.lookupMode !== 'free') {
      badge.className = 'reader-ai-pill is-ai-active';
      badge.textContent = 'AI Ngữ cảnh: Đang bật (Gemini)';
    } else {
      badge.className = 'reader-ai-pill';
      badge.textContent = 'Tra từ: Miễn phí (không cần key)';
    }
  }

  /* ==================== THƯ VIỆN SÁCH ==================== */

  function refreshLibrary() {
    if (!initialized || !MyVocab.ReaderDB) return Promise.resolve();
    updateAiStatusBadge();
    return MyVocab.ReaderDB.listBooks()
      .then(function (list) {
        booksList = list || [];
        renderLibrary();
      })
      .catch(function (err) {
        console.error(err);
        bridge.showToast('Không thể đọc thư viện sách: ' + (err.message || err), 'error');
      });
  }

  function renderLibrary() {
    const grid = document.getElementById('readerBookGrid');
    const emptyEl = document.getElementById('readerEmptyLibrary');
    const syncedSection = document.getElementById('readerSyncedSection');
    const syncedListEl = document.getElementById('readerSyncedList');
    if (!grid) return;

    const progressMap = getProgressMap();
    const localIds = new Set(booksList.map(function (b) { return b.id; }));

    if (booksList.length === 0) {
      grid.innerHTML = '';
      if (emptyEl) emptyEl.hidden = false;
    } else {
      if (emptyEl) emptyEl.hidden = true;
      grid.innerHTML = booksList
        .map(function (book) {
          const prog = progressMap[book.id];
          const pct = prog ? Math.round(prog.percent || 0) : 0;
          const totalUnits = book.totalUnits || (prog && prog.totalUnits) || 1;
          let posLabel = 'Chưa đọc';
          if (prog) {
            if (book.format === 'pdf') {
              posLabel = 'Trang ' + (prog.pageNumber || 1) + '/' + totalUnits;
            } else {
              posLabel = 'Phần ' + ((prog.chapterIndex || 0) + 1) + '/' + totalUnits;
            }
          }
          const isPdf = book.format === 'pdf';
          const coverHtml = book.coverDataUrl
            ? '<img src="' + escapeHtml(book.coverDataUrl) + '" alt="" loading="lazy" />'
            : '<span>' + escapeHtml((book.title || 'BOOK').slice(0, 26)) + '</span>';

          return (
            '<article class="book-card" data-book-id="' + escapeHtml(book.id) + '">' +
              '<div class="book-cover ' + (isPdf ? 'is-pdf' : '') + '" data-open-book="' + escapeHtml(book.id) + '">' +
                coverHtml +
                '<span class="book-format-badge">' + (isPdf ? 'PDF' : 'EPUB') + '</span>' +
              '</div>' +
              '<div class="book-info">' +
                '<div>' +
                  '<h3 class="book-title" data-open-book="' + escapeHtml(book.id) + '">' + escapeHtml(book.title) + '</h3>' +
                  '<div class="book-meta">' +
                    escapeHtml(book.author ? book.author + ' · ' : '') +
                    formatFileSize(book.fileSize) +
                  '</div>' +
                '</div>' +
                '<div class="book-progress-row">' +
                  '<div class="book-progress-track"><div class="book-progress-fill" style="width:' + pct + '%"></div></div>' +
                  '<span>' + pct + '%</span>' +
                '</div>' +
                '<div class="book-meta">' + escapeHtml(posLabel) + '</div>' +
                '<div class="book-card-actions">' +
                  '<button type="button" class="btn btn-primary btn-sm" data-open-book="' + escapeHtml(book.id) + '">' +
                    (pct > 0 ? 'Đọc tiếp' : 'Mở sách') +
                  '</button>' +
                  '<button type="button" class="btn btn-danger-ghost btn-sm" data-delete-book="' + escapeHtml(book.id) + '">Xóa</button>' +
                '</div>' +
              '</div>' +
            '</article>'
          );
        })
        .join('');
    }

    // Hiển thị các cuốn có tiến độ đồng bộ từ máy khác nhưng chưa nạp file lên máy này
    if (syncedSection && syncedListEl) {
      const remoteOnly = Object.keys(progressMap)
        .filter(function (id) { return !localIds.has(id); })
        .map(function (id) { return progressMap[id]; })
        .sort(function (a, b) {
          return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
        });

      if (remoteOnly.length === 0) {
        syncedSection.hidden = true;
      } else {
        syncedSection.hidden = false;
        syncedListEl.innerHTML = remoteOnly
          .map(function (p) {
            const unitTxt =
              p.format === 'pdf'
                ? 'Trang ' + (p.pageNumber || 1) + '/' + (p.totalUnits || 1)
                : 'Phần ' + ((p.chapterIndex || 0) + 1) + '/' + (p.totalUnits || 1);
            return (
              '<div class="reader-synced-item">' +
                '<strong>' + escapeHtml(p.title || 'Sách chưa có tên') + '</strong>' +
                '<div class="book-meta" style="margin-top:4px;">' +
                  escapeHtml((p.format || 'epub').toUpperCase()) + ' · ' + Math.round(p.percent || 0) + '% · ' + escapeHtml(unitTxt) +
                '</div>' +
                '<div class="muted" style="font-size:11.5px;margin-top:4px;">Tải lại đúng file này lên máy để đọc tiếp từ ' + Math.round(p.percent || 0) + '%.</div>' +
              '</div>'
            );
          })
          .join('');
      }
    }
  }

  function handleBookFilesSelected(fileList) {
    const files = Array.from(fileList || []).filter(function (f) {
      const name = String(f.name || '').toLowerCase();
      return name.endsWith('.epub') || name.endsWith('.pdf');
    });

    if (files.length === 0) {
      bridge.showToast('Vui lòng chọn file định dạng .EPUB hoặc .PDF.', 'error');
      return;
    }

    bridge.showToast('Đang nhập ' + files.length + ' file sách...', 'info');

    let addedCount = 0;
    let lastAddedId = null;

    files
      .reduce(function (chain, file) {
        return chain.then(function () {
          return importSingleBookFile(file).then(function (record) {
            if (record) {
              addedCount++;
              lastAddedId = record.id;
            }
          });
        });
      }, Promise.resolve())
      .then(function () {
        return refreshLibrary();
      })
      .then(function () {
        if (addedCount > 0) {
          const prog = lastAddedId ? getProgressMap()[lastAddedId] : null;
          if (addedCount === 1 && prog && prog.percent > 0) {
            bridge.showToast('Đã nhập sách & tự khớp tiến độ ' + Math.round(prog.percent) + '% từ đồng bộ!', 'success');
          } else {
            bridge.showToast('Đã thêm ' + addedCount + ' cuốn sách vào thư viện.', 'success');
          }
        }
      })
      .catch(function (err) {
        bridge.showToast('Lỗi nhập sách: ' + (err.message || err), 'error');
      });
  }

  function importSingleBookFile(file) {
    const lowerName = String(file.name || '').toLowerCase();
    const format = lowerName.endsWith('.pdf') ? 'pdf' : 'epub';
    const fallbackTitle = String(file.name || '').replace(/\.(epub|pdf)$/i, '').trim() || 'Sách không tiêu đề';

    return MyVocab.ReaderDB.computeBookId(file).then(function (bookId) {
      const parsePromise =
        format === 'epub'
          ? MyVocab.ReaderEpub.parseEpub(file, fallbackTitle)
          : MyVocab.ReaderPdf.loadPdf(file, fallbackTitle, { skipOutline: true });

      return parsePromise.then(function (doc) {
        const now = new Date().toISOString();
        const record = {
          id: bookId,
          title: doc.title || fallbackTitle,
          author: doc.author || '',
          format: format,
          fileName: file.name,
          fileSize: file.size,
          coverDataUrl: doc.coverDataUrl || '',
          totalUnits: doc.totalUnits || 1,
          addedAt: now,
          lastOpenedAt: now,
          fileBlob: file
        };
        try { doc.destroy(); } catch (e) { /* ignore */ }
        return MyVocab.ReaderDB.saveBook(record);
      });
    });
  }

  function handleDeleteBook(bookId) {
    const book = booksList.find(function (b) { return b.id === bookId; });
    if (!book) return;
    if (!global.confirm('Xóa file "' + book.title + '" khỏi thiết bị này?\n(Tiến độ đọc vẫn có thể giữ hoặc bạn có thể nhập lại file bất kỳ lúc nào.)')) {
      return;
    }
    MyVocab.ReaderDB.deleteBook(bookId)
      .then(function () {
        const progressMap = getProgressMap();
        if (progressMap[bookId]) {
          delete progressMap[bookId];
          bridge.persist();
        }
        bridge.showToast('Đã xóa sách khỏi thư viện máy này.', 'success');
        return refreshLibrary();
      })
      .catch(function (err) {
        bridge.showToast('Không thể xóa sách: ' + (err.message || err), 'error');
      });
  }

  /* ==================== MỞ & ĐIỀU KHIỂN TRÌNH ĐỌC ==================== */

  function applyReaderVisualSettings() {
    const stage = document.getElementById('readerStage');
    const contentHost = document.getElementById('readerContentHost');
    if (!stage || !contentHost) return;

    const settings = getSettings();
    stage.classList.remove('reader-theme-light', 'reader-theme-sepia', 'reader-theme-dark');
    stage.classList.add('reader-theme-' + (settings.theme || 'light'));

    contentHost.style.setProperty('--reader-font-size', (settings.fontSize || 18) + 'px');
    contentHost.style.setProperty('--reader-line-height', String(settings.lineHeight || 1.75));
    contentHost.classList.toggle('font-sans', settings.fontFamily === 'sans');
    contentHost.classList.toggle('font-serif', settings.fontFamily !== 'sans');
  }

  function openBook(bookId) {
    const stage = document.getElementById('readerStage');
    const contentHost = document.getElementById('readerContentHost');
    if (!stage || !contentHost) return;

    bridge.showToast('Đang mở sách...', 'info');

    MyVocab.ReaderDB.getBook(bookId)
      .then(function (record) {
        if (!record || !record.fileBlob) {
          throw new Error('Không tìm thấy dữ liệu file sách trên máy.');
        }

        closeCurrentDocOnly();
        currentBookRecord = record;

        const now = new Date().toISOString();
        MyVocab.ReaderDB.updateBookMeta(bookId, { lastOpenedAt: now });

        const loadPromise =
          record.format === 'epub'
            ? MyVocab.ReaderEpub.parseEpub(record.fileBlob, record.title)
            : MyVocab.ReaderPdf.loadPdf(record.fileBlob, record.title, { skipCover: true });

        return loadPromise.then(function (doc) {
          currentDoc = doc;
          const settings = getSettings();
          const savedProg = getProgressMap()[bookId];

          currentChapterIndex = savedProg ? Math.min(doc.totalUnits - 1, Math.max(0, savedProg.chapterIndex || 0)) : 0;
          currentPageNumber = savedProg ? Math.min(doc.totalUnits, Math.max(1, savedProg.pageNumber || 1)) : 1;
          currentPdfViewMode = (savedProg && savedProg.pdfViewMode) || settings.pdfViewMode || 'page';
          currentPdfZoom = 1.0;

          document.getElementById('readerTopTitle').textContent = record.title || doc.title;
          document.getElementById('readerTopSub').textContent = record.author || (record.format === 'pdf' ? 'Tài liệu PDF' : 'Sách EPUB');

          const pdfBar = document.getElementById('readerPdfBar');
          if (pdfBar) pdfBar.hidden = record.format !== 'pdf';

          stage.hidden = false;
          stage.classList.remove('is-chrome-hidden');
          document.body.classList.add('is-reading-mode');
          applyReaderVisualSettings();
          updatePdfBarUi();
          renderTocAndBookmarks();

          if (record.format === 'epub') {
            contentHost.classList.remove('is-pdf-canvas-mode');
            return renderEpubChapter(currentChapterIndex, {
              restoreParagraphIndex: savedProg ? savedProg.paragraphIndex : 0,
              restoreScrollRatio: savedProg ? savedProg.scrollRatio : 0
            });
          } else {
            return renderPdfPage(currentPageNumber, {
              restoreScrollRatio: savedProg ? savedProg.scrollRatio : 0
            });
          }
        });
      })
      .catch(function (err) {
        console.error(err);
        bridge.showToast('Không thể mở sách: ' + (err.message || err), 'error');
        closeReaderStage();
      });
  }

  function closeCurrentDocOnly() {
    if (progressSaveTimer) {
      clearTimeout(progressSaveTimer);
      progressSaveTimer = null;
    }
    if (currentDoc) {
      try { currentDoc.destroy(); } catch (e) { /* ignore */ }
      currentDoc = null;
    }
    currentBookRecord = null;
  }

  function closeReaderStage() {
    saveReadingProgressNow(false);
    closeLookupSheet();
    hidePhraseFab();
    closeDrawer();
    if (MyVocab.Audio) MyVocab.Audio.stop();
    closeCurrentDocOnly();

    const stage = document.getElementById('readerStage');
    if (stage) stage.hidden = true;
    document.body.classList.remove('is-reading-mode');
    refreshLibrary();
  }

  function renderEpubChapter(chapterIdx, options) {
    if (!currentDoc || currentDoc.format !== 'epub') return Promise.resolve();
    const opts = options || {};
    const contentHost = document.getElementById('readerContentHost');
    const scrollArea = document.getElementById('readerScrollArea');
    currentChapterIndex = Math.max(0, Math.min(currentDoc.spine.length - 1, Number(chapterIdx) || 0));

    closeLookupSheet();
    hidePhraseFab();
    contentHost.classList.remove('is-pdf-canvas-mode');

    return MyVocab.ReaderEpub.renderChapter(currentDoc, currentChapterIndex, contentHost, {
      savedWordsSet: getSavedWordsSet()
    }).then(function (info) {
      document.getElementById('readerTopSub').textContent =
        info.title + ' (' + (currentChapterIndex + 1) + '/' + currentDoc.spine.length + ')';

      MyVocab.ReaderEpub.scrollToParagraph(
        contentHost,
        scrollArea,
        opts.restoreParagraphIndex || 0,
        opts.restoreScrollRatio || 0
      );

      updateBottomProgressUi();
      renderTocAndBookmarks();
      saveReadingProgressNow(true);
    });
  }

  function renderPdfPage(pageNum, options) {
    if (!currentDoc || currentDoc.format !== 'pdf') return Promise.resolve();
    const opts = options || {};
    const contentHost = document.getElementById('readerContentHost');
    const scrollArea = document.getElementById('readerScrollArea');
    currentPageNumber = Math.max(1, Math.min(currentDoc.numPages, Number(pageNum) || 1));

    closeLookupSheet();
    hidePhraseFab();
    contentHost.classList.toggle('is-pdf-canvas-mode', currentPdfViewMode === 'page');
    updatePdfBarUi();

    return MyVocab.ReaderPdf.renderPage(currentDoc, currentPageNumber, contentHost, {
      viewMode: currentPdfViewMode,
      zoom: currentPdfZoom,
      savedWordsSet: getSavedWordsSet()
    }).then(function () {
      document.getElementById('readerTopSub').textContent =
        'Trang ' + currentPageNumber + ' / ' + currentDoc.numPages + (currentPdfViewMode === 'reflow' ? ' · Đọc chữ' : '');

      if (typeof opts.restoreScrollRatio === 'number' && opts.restoreScrollRatio > 0) {
        const maxScroll = Math.max(0, scrollArea.scrollHeight - scrollArea.clientHeight);
        scrollArea.scrollTop = Math.round(maxScroll * Math.min(1, opts.restoreScrollRatio));
      } else {
        scrollArea.scrollTop = 0;
      }

      updateBottomProgressUi();
      renderTocAndBookmarks();
      saveReadingProgressNow(true);
    });
  }

  function updatePdfBarUi() {
    document.querySelectorAll('.pdf-mode-btn').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-pdf-mode') === currentPdfViewMode);
    });
    const zoomGroup = document.getElementById('readerPdfZoomGroup');
    if (zoomGroup) zoomGroup.hidden = currentPdfViewMode !== 'page';
    const zoomLabel = document.getElementById('readerPdfZoomLabel');
    if (zoomLabel) zoomLabel.textContent = Math.round(currentPdfZoom * 100) + '%';
  }

  function computeCurrentProgressSnapshot() {
    if (!currentBookRecord || !currentDoc) return null;
    const scrollArea = document.getElementById('readerScrollArea');
    const contentHost = document.getElementById('readerContentHost');
    const maxScroll = Math.max(1, scrollArea.scrollHeight - scrollArea.clientHeight);
    const scrollRatio = scrollArea.scrollHeight > scrollArea.clientHeight
      ? Math.max(0, Math.min(1, scrollArea.scrollTop / maxScroll))
      : 0;

    let percent = 0;
    let paragraphIndex = 0;

    if (currentDoc.format === 'epub') {
      const total = Math.max(1, currentDoc.spine.length);
      paragraphIndex = MyVocab.ReaderEpub.findTopVisibleParagraphIndex(contentHost, scrollArea);
      percent = Math.min(100, Math.max(0, ((currentChapterIndex + scrollRatio) / total) * 100));
      if (currentChapterIndex === total - 1 && scrollRatio > 0.92) percent = 100;
    } else {
      const total = Math.max(1, currentDoc.numPages);
      percent = total === 1 ? 100 : Math.min(100, Math.max(0, ((currentPageNumber - 1 + scrollRatio) / total) * 100));
      if (currentPageNumber === total) percent = 100;
    }

    const existing = getProgressMap()[currentBookRecord.id];
    return {
      bookId: currentBookRecord.id,
      title: currentBookRecord.title || currentDoc.title,
      author: currentBookRecord.author || '',
      format: currentBookRecord.format,
      chapterIndex: currentChapterIndex,
      paragraphIndex: paragraphIndex,
      scrollRatio: Number(scrollRatio.toFixed(4)),
      pageNumber: currentPageNumber,
      totalUnits: currentDoc.totalUnits || 1,
      percent: Number(percent.toFixed(1)),
      pdfViewMode: currentPdfViewMode,
      bookmarks: existing && Array.isArray(existing.bookmarks) ? existing.bookmarks : [],
      updatedAt: new Date().toISOString()
    };
  }

  function updateBottomProgressUi() {
    if (!currentDoc) return;
    const slider = document.getElementById('readerProgressSlider');
    const posEl = document.getElementById('readerProgressPos');
    const pctEl = document.getElementById('readerProgressPct');
    const snap = computeCurrentProgressSnapshot();

    if (currentDoc.format === 'epub') {
      const total = currentDoc.spine.length;
      if (slider) {
        slider.min = '1';
        slider.max = String(total);
        slider.value = String(currentChapterIndex + 1);
      }
      if (posEl) posEl.textContent = 'Chương ' + (currentChapterIndex + 1) + ' / ' + total;
    } else {
      const total = currentDoc.numPages;
      if (slider) {
        slider.min = '1';
        slider.max = String(total);
        slider.value = String(currentPageNumber);
      }
      if (posEl) posEl.textContent = 'Trang ' + currentPageNumber + ' / ' + total;
    }
    if (pctEl && snap) pctEl.textContent = Math.round(snap.percent) + '%';
  }

  function saveReadingProgressNow(triggerSync) {
    const snap = computeCurrentProgressSnapshot();
    if (!snap) return;
    const progressMap = getProgressMap();
    progressMap[snap.bookId] = snap;
    bridge.persist(!triggerSync);
  }

  function scheduleProgressSave() {
    updateBottomProgressUi();
    if (progressSaveTimer) clearTimeout(progressSaveTimer);
    progressSaveTimer = setTimeout(function () {
      progressSaveTimer = null;
      saveReadingProgressNow(true);
    }, 800);
  }

  function goPrevUnit() {
    if (!currentDoc) return;
    if (currentDoc.format === 'epub') {
      if (currentChapterIndex > 0) renderEpubChapter(currentChapterIndex - 1);
      else bridge.showToast('Bạn đang ở đầu sách.', 'info');
    } else {
      if (currentPageNumber > 1) renderPdfPage(currentPageNumber - 1);
      else bridge.showToast('Bạn đang ở trang đầu tiên.', 'info');
    }
  }

  function goNextUnit() {
    if (!currentDoc) return;
    if (currentDoc.format === 'epub') {
      if (currentChapterIndex < currentDoc.spine.length - 1) renderEpubChapter(currentChapterIndex + 1);
      else bridge.showToast('Bạn đã đọc đến chương cuối.', 'info');
    } else {
      if (currentPageNumber < currentDoc.numPages) renderPdfPage(currentPageNumber + 1);
      else bridge.showToast('Bạn đã đọc đến trang cuối.', 'info');
    }
  }

  /* ==================== MỤC LỤC & BOOKMARK ==================== */

  function openDrawer(tab) {
    drawerTab = tab || 'toc';
    renderTocAndBookmarks();
    const backdrop = document.getElementById('readerDrawerBackdrop');
    if (backdrop) backdrop.hidden = false;
  }

  function closeDrawer() {
    const backdrop = document.getElementById('readerDrawerBackdrop');
    if (backdrop) backdrop.hidden = true;
  }

  function renderTocAndBookmarks() {
    const listEl = document.getElementById('readerDrawerList');
    if (!listEl || !currentDoc) return;

    document.querySelectorAll('.reader-drawer-tab').forEach(function (t) {
      t.classList.toggle('is-active', t.getAttribute('data-drawer-tab') === drawerTab);
    });

    if (drawerTab === 'toc') {
      const toc = currentDoc.toc || [];
      if (toc.length === 0) {
        listEl.innerHTML =
          '<p class="muted" style="padding:14px;text-align:center;">Tài liệu này không có mục lục nhúng. Bạn có thể kéo thanh tiến độ ở dưới để nhảy nhanh.</p>';
        return;
      }
      listEl.innerHTML = toc
        .map(function (item) {
          const isCurrent =
            currentDoc.format === 'epub'
              ? item.chapterIndex === currentChapterIndex
              : item.pageNumber === currentPageNumber;
          const pad = 12 + Math.min(3, item.depth || 0) * 14;
          const targetAttr =
            currentDoc.format === 'epub'
              ? 'data-toc-chapter="' + item.chapterIndex + '"'
              : 'data-toc-page="' + item.pageNumber + '"';
          const badge =
            currentDoc.format === 'epub'
              ? '#' + (item.chapterIndex + 1)
              : 'Tr.' + item.pageNumber;
          return (
            '<button type="button" class="reader-toc-item' + (isCurrent ? ' is-current' : '') + '" style="padding-left:' + pad + 'px" ' + targetAttr + '>' +
              '<span>' + escapeHtml(item.label) + '</span>' +
              '<small class="muted">' + badge + '</small>' +
            '</button>'
          );
        })
        .join('');
    } else {
      const prog = currentBookRecord ? getProgressMap()[currentBookRecord.id] : null;
      const bms = (prog && Array.isArray(prog.bookmarks)) ? prog.bookmarks : [];
      if (bms.length === 0) {
        listEl.innerHTML =
          '<p class="muted" style="padding:14px;text-align:center;">Chưa có dấu trang nào. Bấm biểu tượng Đánh dấu trên thanh công cụ để lưu vị trí đang đọc.</p>';
        return;
      }
      listEl.innerHTML = bms
        .map(function (bm) {
          return (
            '<div style="display:flex;align-items:center;gap:4px;">' +
              '<button type="button" class="reader-toc-item" data-jump-bm="' + escapeHtml(bm.id) + '" style="flex:1">' +
                '<span>' + escapeHtml(bm.label) + '</span>' +
                '<small class="muted">' + Math.round(bm.percent || 0) + '%</small>' +
              '</button>' +
              '<button type="button" class="btn btn-danger-ghost btn-sm" data-del-bm="' + escapeHtml(bm.id) + '" aria-label="Xóa dấu trang">&times;</button>' +
            '</div>'
          );
        })
        .join('');
    }
  }

  function addCurrentBookmark() {
    if (!currentBookRecord || !currentDoc) return;
    const snap = computeCurrentProgressSnapshot();
    if (!snap) return;

    const label =
      currentDoc.format === 'epub'
        ? (currentDoc.spine[currentChapterIndex].title || ('Chương ' + (currentChapterIndex + 1))) + ' · ' + Math.round(snap.percent) + '%'
        : 'Trang ' + currentPageNumber + ' / ' + currentDoc.numPages;

    snap.bookmarks.unshift({
      id: 'bm_' + Date.now().toString(36),
      label: label,
      chapterIndex: snap.chapterIndex,
      paragraphIndex: snap.paragraphIndex,
      pageNumber: snap.pageNumber,
      percent: snap.percent,
      createdAt: new Date().toISOString()
    });
    if (snap.bookmarks.length > 60) snap.bookmarks.length = 60;

    getProgressMap()[snap.bookId] = snap;
    bridge.persist(false);
    renderTocAndBookmarks();
    bridge.showToast('Đã đánh dấu: ' + label, 'success');
  }

  /* ==================== TRA TỪ & BẢNG TIẾNG VIỆT ==================== */

  function clearActiveWordHighlight() {
    if (activeWordEl) {
      activeWordEl.classList.remove('is-active-word');
      activeWordEl = null;
    }
  }

  function closeLookupSheet() {
    clearActiveWordHighlight();
    lookupHistory = [];
    currentLookupData = null;
    const sheet = document.getElementById('dictSheet');
    const backdrop = document.getElementById('dictSheetBackdrop');
    if (sheet) {
      sheet.hidden = true;
      sheet.classList.remove('is-expanded');
    }
    if (backdrop) backdrop.hidden = true;
  }

  function hidePhraseFab() {
    selectedPhraseText = '';
    selectedPhraseContext = '';
    const fab = document.getElementById('phraseTranslateFab');
    if (fab) fab.hidden = true;
  }

  function populateDeckSelect(selectEl) {
    if (!selectEl) return;
    const state = bridge.getState();
    const settings = getSettings();
    const decks = state.decks || [];
    if (decks.length === 0) {
      selectEl.innerHTML = '<option value="__auto__">+ Tự tạo bộ "Từ vựng Đọc sách"</option>';
      return;
    }
    selectEl.innerHTML = decks
      .map(function (d) {
        return '<option value="' + escapeHtml(d.id) + '">' + escapeHtml(d.name) + '</option>';
      })
      .join('');
    if (settings.defaultDeckId && decks.some(function (d) { return d.id === settings.defaultDeckId; })) {
      selectEl.value = settings.defaultDeckId;
    }
  }

  function openLookupForWord(word, contextSentence, options) {
    const opts = options || {};
    const cleaned = String(word || '').trim();
    if (!cleaned) return;

    hidePhraseFab();

    if (!opts.isBackNavigation && currentLookupData && opts.pushHistory) {
      lookupHistory.push({
        word: currentLookupData.word,
        contextSentence: currentLookupData.sentenceEn || ''
      });
    } else if (!opts.pushHistory && !opts.isBackNavigation) {
      lookupHistory = [];
    }

    const sheet = document.getElementById('dictSheet');
    const backdrop = document.getElementById('dictSheetBackdrop');
    const backBtn = document.getElementById('btnDictBack');
    const titleEl = document.getElementById('dictWordTitle');
    const lemmaEl = document.getElementById('dictWordLemma');
    const ipaRow = document.getElementById('dictPhoneticRow');
    const bodyEl = document.getElementById('dictSheetBody');
    const saveBtn = document.getElementById('btnDictSaveCard');
    const deckSelect = document.getElementById('dictDeckSelect');

    if (backBtn) backBtn.hidden = lookupHistory.length === 0;
    if (titleEl) titleEl.textContent = cleaned;
    if (lemmaEl) lemmaEl.textContent = '';
    if (ipaRow) {
      ipaRow.innerHTML =
        '<button type="button" class="dict-audio-btn" data-speak-word="' + escapeHtml(cleaned) + '" data-accent="us" data-rate="1">🔊 US</button>' +
        '<button type="button" class="dict-audio-btn" data-speak-word="' + escapeHtml(cleaned) + '" data-accent="uk" data-rate="1">🔊 UK</button>' +
        '<button type="button" class="dict-audio-btn" data-speak-word="' + escapeHtml(cleaned) + '" data-accent="us" data-rate="0.7">🐢 0.7x</button>';
    }

    populateDeckSelect(deckSelect);
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = '+ Lưu thẻ';
    }

    // Kiểm tra ngay xem từ đã có trong MyVocab chưa (hiện tức thì cả offline!)
    const existingCard = findExistingMyVocabCard(cleaned, '');
    const savedBannerHtml = existingCard
      ? '<div class="dict-saved-banner"><strong>Đã có trong MyVocab (' +
        escapeHtml(getDeckNameById(existingCard.deckId) || 'Bộ từ') +
        '):</strong> ' +
        escapeHtml(existingCard.meaning) +
        (existingCard.phonetic ? ' · <code>' + escapeHtml(existingCard.phonetic) + '</code>' : '') +
        '</div>'
      : '';

    bodyEl.innerHTML =
      savedBannerHtml +
      '<div class="dict-loading"><span class="dict-spinner"></span><span>Đang tra nghĩa tiếng Việt, phiên âm &amp; ví dụ...</span></div>';

    sheet.hidden = false;
    backdrop.hidden = false;

    const settings = getSettings();
    if (settings.autoSpeak && !opts.skipAutoSpeak && MyVocab.Audio) {
      MyVocab.Audio.speakPronunciation(cleaned, {
        accent: settings.defaultAccent || 'us',
        rate: 1.0
      });
    }

    const mySeq = ++lookupSeq;
    MyVocab.ReaderDict.lookup(cleaned, {
      contextSentence: contextSentence || '',
      mode: settings.lookupMode || 'auto'
    })
      .then(function (result) {
        if (mySeq !== lookupSeq) return;
        currentLookupData = result;
        renderLookupResult(result);
      })
      .catch(function (err) {
        if (mySeq !== lookupSeq) return;
        currentLookupData = null;
        bodyEl.innerHTML =
          savedBannerHtml +
          '<div class="pdf-scan-notice" style="margin:0;">' +
            escapeHtml(err.message || 'Không thể tra từ lúc này. Hãy kiểm tra kết nối mạng.') +
          '</div>';
      });
  }

  function renderLookupResult(data) {
    const titleEl = document.getElementById('dictWordTitle');
    const lemmaEl = document.getElementById('dictWordLemma');
    const ipaRow = document.getElementById('dictPhoneticRow');
    const bodyEl = document.getElementById('dictSheetBody');
    const saveBtn = document.getElementById('btnDictSaveCard');

    if (titleEl) titleEl.textContent = data.word;
    if (lemmaEl) {
      lemmaEl.textContent =
        data.lemma && data.lemma.toLowerCase() !== data.word.toLowerCase()
          ? '→ ' + data.lemma
          : '';
    }

    const speakTarget = data.lemma || data.word;
    const ipaParts = [];
    if (data.phonetic) {
      ipaParts.push('<span class="dict-ipa">' + escapeHtml(data.phonetic) + '</span>');
    }
    if (data.phoneticUk) {
      ipaParts.push('<span class="dict-ipa" title="Anh-Anh">UK ' + escapeHtml(data.phoneticUk) + '</span>');
    }
    ipaParts.push(
      '<button type="button" class="dict-audio-btn" data-speak-word="' + escapeHtml(speakTarget) + '" data-accent="us" data-rate="1" data-audio-url="' + escapeHtml(data.audioUs || '') + '">🔊 US</button>'
    );
    ipaParts.push(
      '<button type="button" class="dict-audio-btn" data-speak-word="' + escapeHtml(speakTarget) + '" data-accent="uk" data-rate="1" data-audio-url="' + escapeHtml(data.audioUk || '') + '">🔊 UK</button>'
    );
    ipaParts.push(
      '<button type="button" class="dict-audio-btn" data-speak-word="' + escapeHtml(speakTarget) + '" data-accent="us" data-rate="0.7" data-audio-url="' + escapeHtml(data.audioUs || '') + '">🐢 0.7x</button>'
    );
    ipaRow.innerHTML = ipaParts.join('');

    const parts = [];

    // 1. Thẻ đã lưu trong MyVocab
    const existingCard = findExistingMyVocabCard(data.word, data.lemma);
    if (existingCard) {
      parts.push(
        '<div class="dict-saved-banner">' +
          '<strong>✓ Đã có trong bộ "' + escapeHtml(getDeckNameById(existingCard.deckId) || 'MyVocab') + '":</strong> ' +
          escapeHtml(existingCard.meaning) +
        '</div>'
      );
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = '✓ Đã lưu (Lưu thêm)';
      }
    } else if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = '+ Lưu thẻ';
    }

    // 2. Nghĩa nổi bật (theo ngữ cảnh Gemini hoặc nghĩa chính tiếng Việt)
    if (data.contextMeaningVi || data.primaryMeaningVi) {
      parts.push(
        '<div class="dict-context-box">' +
          '<div class="dict-context-label">' +
            (data.contextMeaningVi ? 'Nghĩa theo ngữ cảnh câu (Gemini AI)' : 'Nghĩa tiếng Việt') +
          '</div>' +
          '<div class="dict-primary-vi">' + escapeHtml(data.contextMeaningVi || data.primaryMeaningVi) + '</div>' +
          (data.contextMeaningVi && data.primaryMeaningVi && data.primaryMeaningVi !== data.contextMeaningVi
            ? '<div class="muted" style="font-size:12.5px;margin-top:4px;">Nghĩa phổ biến: ' + escapeHtml(data.primaryMeaningVi) + '</div>'
            : '') +
        '</div>'
      );
    }

    // 3. Câu ngữ cảnh đang đọc trong sách + nút dịch câu & phát âm câu
    if (data.sentenceEn) {
      parts.push(
        '<div class="dict-sentence-card">' +
          '<p class="dict-sentence-en">“' + escapeHtml(data.sentenceEn) + '”</p>' +
          '<div class="dict-sentence-actions">' +
            '<button type="button" class="dict-audio-btn" data-speak-sentence="' + escapeHtml(data.sentenceEn) + '">🔊 Nghe câu</button>' +
            (!data.sentenceTranslationVi
              ? '<button type="button" class="dict-audio-btn" id="btnTranslateContextSentence">Dịch câu này</button>'
              : '') +
          '</div>' +
          '<p class="dict-sentence-vi" id="dictContextSentenceVi"' + (data.sentenceTranslationVi ? '' : ' hidden') + '>' +
            escapeHtml(data.sentenceTranslationVi || '') +
          '</p>' +
        '</div>'
      );
    }

    // 4. Chi tiết theo từng Từ loại + Câu ví dụ song ngữ
    if (Array.isArray(data.meanings) && data.meanings.length > 0) {
      data.meanings.forEach(function (m) {
        const posClass = 'pos-' + String(m.pos || '').replace(/\s+/g, '-');
        let secHtml =
          '<div class="dict-pos-section">' +
            '<div class="dict-pos-header">' +
              '<span class="dict-pos-badge ' + escapeHtml(posClass) + '">' + escapeHtml(m.posVi || m.pos) + '</span>' +
              (m.viSummary ? '<span class="dict-pos-summary">' + escapeHtml(m.viSummary) + '</span>' : '') +
            '</div>';

        if (Array.isArray(m.definitions) && m.definitions.length > 0) {
          secHtml += '<ol class="dict-def-list">';
          m.definitions.forEach(function (d) {
            secHtml += '<li>';
            if (d.vi) secHtml += '<div class="dict-def-vi">' + escapeHtml(d.vi) + '</div>';
            if (d.en) secHtml += '<div class="dict-def-en">' + escapeHtml(d.en) + '</div>';
            if (d.exampleEn) {
              secHtml +=
                '<div class="dict-example-box">' +
                  '<div class="dict-example-en-row">' +
                    '<span>' + escapeHtml(d.exampleEn) + '</span>' +
                    '<button type="button" class="dict-audio-btn" style="padding:2px 7px;flex-shrink:0;" data-speak-sentence="' + escapeHtml(d.exampleEn) + '" title="Nghe câu ví dụ">🔊</button>' +
                  '</div>' +
                  (d.exampleVi ? '<div class="dict-example-vi">→ ' + escapeHtml(d.exampleVi) + '</div>' : '') +
                '</div>';
            }
            secHtml += '</li>';
          });
          secHtml += '</ol>';
        }
        secHtml += '</div>';
        parts.push(secHtml);
      });
    }

    // 5. Ghi chú sắc thái / Collocation (từ Gemini)
    if (data.noteVi) {
      parts.push(
        '<div class="dict-sentence-card"><strong>Ghi chú:</strong> ' + escapeHtml(data.noteVi) + '</div>'
      );
    }

    // 6. Từ đồng nghĩa (chạm vào để tra tiếp!)
    if (Array.isArray(data.synonyms) && data.synonyms.length > 0) {
      parts.push(
        '<div class="dict-chips-section">' +
          '<div class="dict-chips-label">Từ đồng nghĩa (chạm để tra)</div>' +
          '<div class="dict-chips-wrap">' +
            data.synonyms
              .map(function (s) {
                return '<button type="button" class="dict-chip" data-lookup-chip="' + escapeHtml(s) + '">' + escapeHtml(s) + '</button>';
              })
              .join('') +
          '</div>' +
        '</div>'
      );
    }

    // 7. Từ trái nghĩa
    if (Array.isArray(data.antonyms) && data.antonyms.length > 0) {
      parts.push(
        '<div class="dict-chips-section">' +
          '<div class="dict-chips-label">Từ trái nghĩa</div>' +
          '<div class="dict-chips-wrap">' +
            data.antonyms
              .map(function (a) {
                return '<button type="button" class="dict-chip is-antonym" data-lookup-chip="' + escapeHtml(a) + '">' + escapeHtml(a) + '</button>';
              })
              .join('') +
          '</div>' +
        '</div>'
      );
    }

    // 8. Thông tin nguồn + link Oxford
    const oxfordUrl = MyVocab.Audio ? MyVocab.Audio.getOxfordUrl(speakTarget) : '#';
    parts.push(
      '<div class="dict-source-note">' +
        'Nguồn: ' + (data.source === 'gemini' ? 'Gemini AI (ngữ cảnh)' : 'Từ điển miễn phí') +
        ' · <a href="' + escapeHtml(oxfordUrl) + '" target="_blank" rel="noopener noreferrer" class="oxford-link">Tra thêm Oxford &#8599;</a>' +
        (data.fallbackNotice ? '<div style="margin-top:4px;color:var(--warning);">' + escapeHtml(data.fallbackNotice) + '</div>' : '') +
      '</div>'
    );

    bodyEl.innerHTML = parts.join('');
  }

  function handleSaveCurrentWordToMyVocab() {
    if (!currentLookupData) return;
    const deckSelect = document.getElementById('dictDeckSelect');
    const selectedDeckId = deckSelect ? deckSelect.value : '';
    const settings = getSettings();

    // Trích xuất ví dụ tốt nhất (ưu tiên ví dụ từ điển, nếu không có thì lấy câu trong sách)
    let bestExEn = '';
    let bestExVi = '';
    let bestPosVi = '';

    if (Array.isArray(currentLookupData.meanings)) {
      for (let i = 0; i < currentLookupData.meanings.length; i++) {
        const m = currentLookupData.meanings[i];
        if (!bestPosVi && m.posVi) bestPosVi = m.posVi;
        if (Array.isArray(m.definitions)) {
          for (let j = 0; j < m.definitions.length; j++) {
            if (m.definitions[j].exampleEn) {
              bestExEn = m.definitions[j].exampleEn;
              bestExVi = m.definitions[j].exampleVi || '';
              break;
            }
          }
        }
        if (bestExEn) break;
      }
    }

    if (!bestExEn && currentLookupData.sentenceEn) {
      bestExEn = currentLookupData.sentenceEn;
      bestExVi = currentLookupData.sentenceTranslationVi || '';
    }

    const meaningParts = [];
    if (currentLookupData.contextMeaningVi) meaningParts.push(currentLookupData.contextMeaningVi);
    if (
      currentLookupData.primaryMeaningVi &&
      currentLookupData.primaryMeaningVi !== currentLookupData.contextMeaningVi
    ) {
      meaningParts.push(currentLookupData.primaryMeaningVi);
    }
    const finalMeaning = meaningParts.join('; ') || currentLookupData.word;
    const bookTag = currentBookRecord ? 'Đọc sách: ' + currentBookRecord.title : 'Đọc sách';
    const note = [bestPosVi, bookTag].filter(Boolean).join(' · ');

    const cardFields = {
      term: currentLookupData.isPhrase ? currentLookupData.word : (currentLookupData.lemma || currentLookupData.word),
      phonetic: currentLookupData.phonetic || '',
      meaning: finalMeaning,
      example: bestExEn,
      exampleVi: bestExVi,
      note: note,
      synonyms: (currentLookupData.synonyms || []).slice(0, 6).join(', '),
      audioUrl: currentLookupData.audioUs || ''
    };

    const saved = bridge.addCardFromReader(selectedDeckId, cardFields);
    if (saved) {
      settings.defaultDeckId = saved.deckId;
      bridge.persist(false);
      populateDeckSelect(deckSelect);

      // Gạch chân các từ vừa lưu ngay trên trang đang đọc
      const savedLower = cardFields.term.toLowerCase();
      const surfaceLower = String(currentLookupData.word || '').toLowerCase();
      document.querySelectorAll('#readerContentHost .rw').forEach(function (el) {
        const w = (el.getAttribute('data-w') || '').toLowerCase();
        if (w === savedLower || w === surfaceLower) {
          el.classList.add('is-saved-vocab');
        }
      });

      const saveBtn = document.getElementById('btnDictSaveCard');
      if (saveBtn) saveBtn.textContent = '✓ Đã lưu vào MyVocab';
      bridge.showToast('Đã lưu "' + cardFields.term + '" vào bộ "' + saved.deckName + '".', 'success');
    }
  }

  /* ==================== CÀI ĐẶT ĐỌC SÁCH & GEMINI AI ==================== */

  function openReaderSettingsModal() {
    const settings = getSettings();
    const geminiCfg = MyVocab.ReaderDict.loadGeminiConfig();

    document.querySelectorAll('.theme-swatch-btn').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-theme') === (settings.theme || 'light'));
    });

    const fontSizeInput = document.getElementById('readerFontSizeRange');
    const fontSizeVal = document.getElementById('readerFontSizeVal');
    if (fontSizeInput) fontSizeInput.value = String(settings.fontSize || 18);
    if (fontSizeVal) fontSizeVal.textContent = (settings.fontSize || 18) + 'px';

    const lineHeightInput = document.getElementById('readerLineHeightRange');
    const lineHeightVal = document.getElementById('readerLineHeightVal');
    if (lineHeightInput) lineHeightInput.value = String(settings.lineHeight || 1.75);
    if (lineHeightVal) lineHeightVal.textContent = String(settings.lineHeight || 1.75);

    const fontSelect = document.getElementById('readerFontFamilySelect');
    if (fontSelect) fontSelect.value = settings.fontFamily || 'serif';

    const autoSpeakChk = document.getElementById('readerAutoSpeakToggle');
    if (autoSpeakChk) autoSpeakChk.checked = settings.autoSpeak !== false;

    const accentSelect = document.getElementById('readerDefaultAccentSelect');
    if (accentSelect) accentSelect.value = settings.defaultAccent || 'us';

    const hoverChk = document.getElementById('readerDesktopHoverToggle');
    if (hoverChk) hoverChk.checked = Boolean(settings.hoverOnDesktop);

    const lookupModeSelect = document.getElementById('readerLookupModeSelect');
    if (lookupModeSelect) lookupModeSelect.value = settings.lookupMode || 'auto';

    const keyInput = document.getElementById('readerGeminiKeyInput');
    const modelInput = document.getElementById('readerGeminiModelInput');
    if (keyInput) {
      keyInput.type = 'password';
      keyInput.value = geminiCfg.apiKey || '';
    }
    if (modelInput) {
      modelInput.value = geminiCfg.model || MyVocab.ReaderDict.DEFAULT_GEMINI_MODEL;
    }

    bridge.openModal('readerSettingsModal');
  }

  /* ==================== GẮN SỰ KIỆN ==================== */

  function bindEvents() {
    const fileInput = document.getElementById('readerFileInput');
    const uploadZone = document.getElementById('readerUploadZone');
    const btnAddBook = document.getElementById('btnReaderAddBook');

    if (btnAddBook && fileInput) {
      btnAddBook.addEventListener('click', function () {
        fileInput.value = '';
        fileInput.click();
      });
    }

    if (uploadZone && fileInput) {
      uploadZone.addEventListener('click', function () {
        fileInput.value = '';
        fileInput.click();
      });
      uploadZone.addEventListener('dragover', function (e) {
        e.preventDefault();
        uploadZone.classList.add('is-dragover');
      });
      uploadZone.addEventListener('dragleave', function () {
        uploadZone.classList.remove('is-dragover');
      });
      uploadZone.addEventListener('drop', function (e) {
        e.preventDefault();
        uploadZone.classList.remove('is-dragover');
        if (e.dataTransfer && e.dataTransfer.files) {
          handleBookFilesSelected(e.dataTransfer.files);
        }
      });
    }

    if (fileInput) {
      fileInput.addEventListener('change', function (e) {
        if (e.target.files && e.target.files.length > 0) {
          handleBookFilesSelected(e.target.files);
        }
      });
    }

    const bookGrid = document.getElementById('readerBookGrid');
    if (bookGrid) {
      bookGrid.addEventListener('click', function (e) {
        const delBtn = e.target.closest('[data-delete-book]');
        if (delBtn) {
          e.stopPropagation();
          handleDeleteBook(delBtn.getAttribute('data-delete-book'));
          return;
        }
        const openTrigger = e.target.closest('[data-open-book]');
        if (openTrigger) {
          openBook(openTrigger.getAttribute('data-open-book'));
        }
      });
    }

    // Nút mở cài đặt ở thư viện & trong trình đọc
    const btnLibSettings = document.getElementById('btnReaderLibSettings');
    if (btnLibSettings) btnLibSettings.addEventListener('click', openReaderSettingsModal);
    const btnStageSettings = document.getElementById('btnReaderSettings');
    if (btnStageSettings) btnStageSettings.addEventListener('click', openReaderSettingsModal);

    // Thanh điều hướng trình đọc
    const btnBack = document.getElementById('btnReaderBack');
    if (btnBack) btnBack.addEventListener('click', closeReaderStage);

    const btnToc = document.getElementById('btnReaderToc');
    if (btnToc) btnToc.addEventListener('click', function () { openDrawer('toc'); });

    const btnBookmark = document.getElementById('btnReaderBookmark');
    if (btnBookmark) btnBookmark.addEventListener('click', addCurrentBookmark);

    const btnPrev = document.getElementById('btnReaderPrev');
    if (btnPrev) btnPrev.addEventListener('click', goPrevUnit);

    const btnNext = document.getElementById('btnReaderNext');
    if (btnNext) btnNext.addEventListener('click', goNextUnit);

    const slider = document.getElementById('readerProgressSlider');
    if (slider) {
      slider.addEventListener('change', function (e) {
        const val = Number(e.target.value) || 1;
        if (!currentDoc) return;
        if (currentDoc.format === 'epub') renderEpubChapter(val - 1);
        else renderPdfPage(val);
      });
    }

    // Thanh PDF mode & zoom
    document.querySelectorAll('.pdf-mode-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const mode = btn.getAttribute('data-pdf-mode');
        if (mode === currentPdfViewMode) return;
        currentPdfViewMode = mode;
        getSettings().pdfViewMode = mode;
        bridge.persist(false);
        renderPdfPage(currentPageNumber);
      });
    });

    const btnZoomOut = document.getElementById('btnPdfZoomOut');
    const btnZoomIn = document.getElementById('btnPdfZoomIn');
    const btnZoomReset = document.getElementById('btnPdfZoomReset');
    if (btnZoomOut) {
      btnZoomOut.addEventListener('click', function () {
        currentPdfZoom = Math.max(0.75, Number((currentPdfZoom - 0.15).toFixed(2)));
        renderPdfPage(currentPageNumber);
      });
    }
    if (btnZoomIn) {
      btnZoomIn.addEventListener('click', function () {
        currentPdfZoom = Math.min(2.2, Number((currentPdfZoom + 0.15).toFixed(2)));
        renderPdfPage(currentPageNumber);
      });
    }
    if (btnZoomReset) {
      btnZoomReset.addEventListener('click', function () {
        currentPdfZoom = 1.0;
        renderPdfPage(currentPageNumber);
      });
    }

    // Cuộn vùng đọc -> lưu tiến độ debounce
    const scrollArea = document.getElementById('readerScrollArea');
    if (scrollArea) {
      scrollArea.addEventListener('scroll', scheduleProgressSave, { passive: true });
    }

    // Chạm từ tiếng Anh, link nội bộ EPUB, hoặc chạm khoảng trống để ẩn/hiện thanh công cụ
    const contentHost = document.getElementById('readerContentHost');
    if (contentHost) {
      contentHost.addEventListener('click', function (e) {
        // Nếu người dùng đang bôi đen cụm từ thì không kích hoạt tap đơn
        const sel = global.getSelection ? String(global.getSelection()).trim() : '';
        if (sel && /\s/.test(sel)) {
          return;
        }

        const internalLink = e.target.closest('.epub-internal-link');
        if (internalLink && currentDoc && currentDoc.format === 'epub') {
          const href = (internalLink.getAttribute('data-epub-href') || '').toLowerCase();
          const idx = currentDoc.spine.findIndex(function (s) { return s.path.toLowerCase() === href; });
          if (idx >= 0) {
            renderEpubChapter(idx);
            return;
          }
        }

        const wordEl = e.target.closest('.rw');
        if (wordEl) {
          e.stopPropagation();
          clearActiveWordHighlight();
          activeWordEl = wordEl;
          wordEl.classList.add('is-active-word');
          const word = wordEl.getAttribute('data-w') || wordEl.textContent || '';
          const ctx =
            wordEl.getAttribute('data-ctx') ||
            MyVocab.ReaderEpub.extractContextSentence(wordEl);
          openLookupForWord(word, ctx);
          return;
        }

        // Chạm vùng trống -> ẩn/hiện thanh công cụ đọc tập trung
        const stage = document.getElementById('readerStage');
        if (stage && document.getElementById('dictSheet').hidden) {
          stage.classList.toggle('is-chrome-hidden');
        }
      });

      // Tùy chọn hover tra từ nhanh trên máy tính (nếu người dùng bật trong Cài đặt)
      contentHost.addEventListener('mouseover', function (e) {
        if (!getSettings().hoverOnDesktop) return;
        const wordEl = e.target.closest('.rw');
        if (!wordEl || wordEl === activeWordEl) return;
        if (hoverTimer) clearTimeout(hoverTimer);
        hoverTimer = setTimeout(function () {
          clearActiveWordHighlight();
          activeWordEl = wordEl;
          wordEl.classList.add('is-active-word');
          const word = wordEl.getAttribute('data-w') || wordEl.textContent || '';
          const ctx = wordEl.getAttribute('data-ctx') || MyVocab.ReaderEpub.extractContextSentence(wordEl);
          openLookupForWord(word, ctx, { skipAutoSpeak: true });
        }, 420);
      });

      contentHost.addEventListener('mouseout', function (e) {
        if (e.target.closest('.rw') && hoverTimer) {
          clearTimeout(hoverTimer);
          hoverTimer = null;
        }
      });
    }

    // Phát hiện bôi đen nhiều từ -> hiện nút "Dịch cụm từ"
    document.addEventListener('selectionchange', function () {
      const stage = document.getElementById('readerStage');
      if (!stage || stage.hidden) return;
      const sel = global.getSelection ? global.getSelection() : null;
      const text = sel ? String(sel).replace(/\s+/g, ' ').trim() : '';
      const fab = document.getElementById('phraseTranslateFab');
      if (!fab) return;

      if (text && /\s/.test(text) && text.length >= 4 && text.length <= 140 && /[A-Za-z]/.test(text)) {
        const anchorNode = sel.anchorNode;
        const host = document.getElementById('readerContentHost');
        if (host && anchorNode && host.contains(anchorNode)) {
          selectedPhraseText = text;
          const anchorEl = anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement;
          selectedPhraseContext = anchorEl ? MyVocab.ReaderEpub.extractContextSentence(anchorEl) : '';
          fab.hidden = false;
          return;
        }
      }
      fab.hidden = true;
    });

    const phraseFab = document.getElementById('phraseTranslateFab');
    if (phraseFab) {
      phraseFab.addEventListener('click', function () {
        if (!selectedPhraseText) return;
        const phrase = selectedPhraseText;
        const ctx = selectedPhraseContext;
        if (global.getSelection) {
          try { global.getSelection().removeAllRanges(); } catch (e) { /* ignore */ }
        }
        hidePhraseFab();
        openLookupForWord(phrase, ctx);
      });
    }

    // Sự kiện bên trong Bottom Sheet tra từ
    const dictBackdrop = document.getElementById('dictSheetBackdrop');
    if (dictBackdrop) dictBackdrop.addEventListener('click', closeLookupSheet);

    const btnDictClose = document.getElementById('btnDictClose');
    if (btnDictClose) btnDictClose.addEventListener('click', closeLookupSheet);

    const handleRow = document.getElementById('dictSheetHandleRow');
    if (handleRow) {
      handleRow.addEventListener('click', function () {
        const sheet = document.getElementById('dictSheet');
        if (sheet) sheet.classList.toggle('is-expanded');
      });
    }

    const btnDictBack = document.getElementById('btnDictBack');
    if (btnDictBack) {
      btnDictBack.addEventListener('click', function () {
        if (lookupHistory.length === 0) return;
        const prev = lookupHistory.pop();
        openLookupForWord(prev.word, prev.contextSentence, { isBackNavigation: true });
      });
    }

    const dictSheet = document.getElementById('dictSheet');
    if (dictSheet) {
      dictSheet.addEventListener('click', function (e) {
        const speakWordBtn = e.target.closest('[data-speak-word]');
        if (speakWordBtn && MyVocab.Audio) {
          MyVocab.Audio.speakPronunciation(speakWordBtn.getAttribute('data-speak-word'), {
            accent: speakWordBtn.getAttribute('data-accent') || 'us',
            rate: Number(speakWordBtn.getAttribute('data-rate')) || 1.0,
            audioUrl: speakWordBtn.getAttribute('data-audio-url') || ''
          });
          return;
        }

        const speakSentBtn = e.target.closest('[data-speak-sentence]');
        if (speakSentBtn && MyVocab.Audio) {
          MyVocab.Audio.speakSentence(speakSentBtn.getAttribute('data-speak-sentence'), {
            accent: getSettings().defaultAccent || 'us'
          });
          return;
        }

        const chipBtn = e.target.closest('[data-lookup-chip]');
        if (chipBtn) {
          openLookupForWord(chipBtn.getAttribute('data-lookup-chip'), '', { pushHistory: true });
          return;
        }

        const transSentBtn = e.target.closest('#btnTranslateContextSentence');
        if (transSentBtn && currentLookupData && currentLookupData.sentenceEn) {
          transSentBtn.disabled = true;
          transSentBtn.textContent = 'Đang dịch...';
          MyVocab.ReaderDict.translateSentence(currentLookupData.sentenceEn).then(function (vi) {
            const viEl = document.getElementById('dictContextSentenceVi');
            if (viEl) {
              viEl.hidden = false;
              viEl.textContent = vi || 'Không dịch được câu này.';
            }
            if (vi) {
              currentLookupData.sentenceTranslationVi = vi;
              transSentBtn.hidden = true;
            } else {
              transSentBtn.disabled = false;
              transSentBtn.textContent = 'Thử dịch lại';
            }
          });
        }
      });
    }

    const btnSaveCard = document.getElementById('btnDictSaveCard');
    if (btnSaveCard) btnSaveCard.addEventListener('click', handleSaveCurrentWordToMyVocab);

    // Drawer Mục lục & Bookmark
    const drawerBackdrop = document.getElementById('readerDrawerBackdrop');
    if (drawerBackdrop) {
      drawerBackdrop.addEventListener('click', function (e) {
        if (e.target === drawerBackdrop) closeDrawer();
      });
    }
    const btnCloseDrawer = document.getElementById('btnCloseReaderDrawer');
    if (btnCloseDrawer) btnCloseDrawer.addEventListener('click', closeDrawer);

    document.querySelectorAll('.reader-drawer-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        drawerTab = tab.getAttribute('data-drawer-tab');
        renderTocAndBookmarks();
      });
    });

    const drawerList = document.getElementById('readerDrawerList');
    if (drawerList) {
      drawerList.addEventListener('click', function (e) {
        const chBtn = e.target.closest('[data-toc-chapter]');
        if (chBtn) {
          closeDrawer();
          renderEpubChapter(Number(chBtn.getAttribute('data-toc-chapter')));
          return;
        }
        const pgBtn = e.target.closest('[data-toc-page]');
        if (pgBtn) {
          closeDrawer();
          renderPdfPage(Number(pgBtn.getAttribute('data-toc-page')));
          return;
        }
        const jumpBm = e.target.closest('[data-jump-bm]');
        if (jumpBm && currentBookRecord) {
          const bmId = jumpBm.getAttribute('data-jump-bm');
          const prog = getProgressMap()[currentBookRecord.id];
          const bm = prog && (prog.bookmarks || []).find(function (b) { return b.id === bmId; });
          if (bm) {
            closeDrawer();
            if (currentDoc.format === 'epub') {
              renderEpubChapter(bm.chapterIndex, { restoreParagraphIndex: bm.paragraphIndex });
            } else {
              renderPdfPage(bm.pageNumber);
            }
          }
          return;
        }
        const delBm = e.target.closest('[data-del-bm]');
        if (delBm && currentBookRecord) {
          const bmId = delBm.getAttribute('data-del-bm');
          const prog = getProgressMap()[currentBookRecord.id];
          if (prog && Array.isArray(prog.bookmarks)) {
            prog.bookmarks = prog.bookmarks.filter(function (b) { return b.id !== bmId; });
            prog.updatedAt = new Date().toISOString();
            bridge.persist(false);
            renderTocAndBookmarks();
          }
        }
      });
    }

    // Modal cài đặt Đọc sách & Gemini AI
    document.querySelectorAll('.theme-swatch-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const theme = btn.getAttribute('data-theme');
        getSettings().theme = theme;
        document.querySelectorAll('.theme-swatch-btn').forEach(function (b) {
          b.classList.toggle('is-active', b === btn);
        });
        applyReaderVisualSettings();
        bridge.persist(false);
      });
    });

    const fontSizeRange = document.getElementById('readerFontSizeRange');
    if (fontSizeRange) {
      fontSizeRange.addEventListener('input', function (e) {
        const val = Number(e.target.value) || 18;
        getSettings().fontSize = val;
        const lbl = document.getElementById('readerFontSizeVal');
        if (lbl) lbl.textContent = val + 'px';
        applyReaderVisualSettings();
      });
      fontSizeRange.addEventListener('change', function () { bridge.persist(false); });
    }

    const lineHeightRange = document.getElementById('readerLineHeightRange');
    if (lineHeightRange) {
      lineHeightRange.addEventListener('input', function (e) {
        const val = Number(e.target.value) || 1.75;
        getSettings().lineHeight = val;
        const lbl = document.getElementById('readerLineHeightVal');
        if (lbl) lbl.textContent = String(val);
        applyReaderVisualSettings();
      });
      lineHeightRange.addEventListener('change', function () { bridge.persist(false); });
    }

    const fontFamilySel = document.getElementById('readerFontFamilySelect');
    if (fontFamilySel) {
      fontFamilySel.addEventListener('change', function (e) {
        getSettings().fontFamily = e.target.value;
        applyReaderVisualSettings();
        bridge.persist(false);
      });
    }

    const autoSpeakChk = document.getElementById('readerAutoSpeakToggle');
    if (autoSpeakChk) {
      autoSpeakChk.addEventListener('change', function (e) {
        getSettings().autoSpeak = e.target.checked;
        bridge.persist(false);
      });
    }

    const accentSel = document.getElementById('readerDefaultAccentSelect');
    if (accentSel) {
      accentSel.addEventListener('change', function (e) {
        getSettings().defaultAccent = e.target.value;
        bridge.persist(false);
      });
    }

    const hoverChk = document.getElementById('readerDesktopHoverToggle');
    if (hoverChk) {
      hoverChk.addEventListener('change', function (e) {
        getSettings().hoverOnDesktop = e.target.checked;
        bridge.persist(false);
      });
    }

    const lookupModeSel = document.getElementById('readerLookupModeSelect');
    if (lookupModeSel) {
      lookupModeSel.addEventListener('change', function (e) {
        getSettings().lookupMode = e.target.value;
        updateAiStatusBadge();
        bridge.persist(false);
      });
    }

    const btnSaveGemini = document.getElementById('btnSaveGeminiKey');
    if (btnSaveGemini) {
      btnSaveGemini.addEventListener('click', function () {
        const key = (document.getElementById('readerGeminiKeyInput').value || '').trim();
        const model = (document.getElementById('readerGeminiModelInput').value || '').trim() || MyVocab.ReaderDict.DEFAULT_GEMINI_MODEL;
        MyVocab.ReaderDict.saveGeminiConfig({ apiKey: key, model: model });
        updateAiStatusBadge();
        bridge.showToast(
          key ? 'Đã lưu Gemini API Key trên trình duyệt này.' : 'Đã xóa Gemini API Key (chuyển về chế độ miễn phí).',
          'success'
        );
      });
    }

    const btnTestGemini = document.getElementById('btnTestGeminiKey');
    if (btnTestGemini) {
      btnTestGemini.addEventListener('click', function () {
        const key = (document.getElementById('readerGeminiKeyInput').value || '').trim();
        const model = (document.getElementById('readerGeminiModelInput').value || '').trim() || MyVocab.ReaderDict.DEFAULT_GEMINI_MODEL;
        btnTestGemini.disabled = true;
        btnTestGemini.textContent = 'Đang kiểm tra...';
        MyVocab.ReaderDict.testGeminiKey(key, model)
          .then(function () {
            MyVocab.ReaderDict.saveGeminiConfig({ apiKey: key, model: model });
            updateAiStatusBadge();
            bridge.showToast('Kết nối Gemini API thành công!', 'success');
          })
          .catch(function (err) {
            bridge.showToast(err.message || 'Kiểm tra Gemini API thất bại.', 'error');
          })
          .finally(function () {
            btnTestGemini.disabled = false;
            btnTestGemini.textContent = 'Kiểm tra Key';
          });
      });
    }

    const btnClearCache = document.getElementById('btnClearDictCache');
    if (btnClearCache) {
      btnClearCache.addEventListener('click', function () {
        MyVocab.ReaderDB.clearDictCache().then(function () {
          bridge.showToast('Đã xóa bộ nhớ đệm từ điển trên máy.', 'success');
        });
      });
    }

    // Lưu tiến độ chắc chắn khi người dùng đóng app / chuyển tab trên điện thoại
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden' && currentDoc) {
        saveReadingProgressNow(false);
      }
    });
    global.addEventListener('pagehide', function () {
      if (currentDoc) saveReadingProgressNow(false);
    });

    // Phím tắt trên máy tính khi đang đọc sách
    document.addEventListener('keydown', function (e) {
      const stage = document.getElementById('readerStage');
      if (!stage || stage.hidden) return;
      if (bridge.isAnyModalOpen()) return;
      if (e.key === 'Escape') {
        if (!document.getElementById('dictSheet').hidden) {
          closeLookupSheet();
        } else if (!document.getElementById('readerDrawerBackdrop').hidden) {
          closeDrawer();
        }
      } else if (e.key === 'ArrowLeft') {
        goPrevUnit();
      } else if (e.key === 'ArrowRight') {
        goNextUnit();
      }
    });
  }

  function init(appBridge) {
    if (initialized) return;
    bridge = appBridge;
    initialized = true;
    bindEvents();
    refreshLibrary();
  }

  function onViewActivated() {
    refreshLibrary();
  }

  function onRemoteStateApplied() {
    if (!initialized) return;
    updateAiStatusBadge();
    renderLibrary();
  }

  MyVocab.Reader = {
    init: init,
    onViewActivated: onViewActivated,
    onRemoteStateApplied: onRemoteStateApplied,
    refreshLibrary: refreshLibrary,
    closeReaderStage: closeReaderStage
  };
})(window);
