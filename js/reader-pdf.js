(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});

  const PDFJS_WORKER_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
  const WORD_REGEX = /[A-Za-z]+(?:['’][A-Za-z]+)*(?:-[A-Za-z]+)*/g;

  function ensurePdfJs() {
    if (!global.pdfjsLib || typeof global.pdfjsLib.getDocument !== 'function') {
      throw new Error('Chưa tải được thư viện PDF.js. Hãy kiểm tra kết nối mạng và tải lại trang.');
    }
    if (!global.pdfjsLib.GlobalWorkerOptions.workerSrc) {
      global.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
    }
    return global.pdfjsLib;
  }

  function blobToUint8Array(blob) {
    if (blob instanceof Uint8Array) return Promise.resolve(blob);
    if (blob instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(blob));
    if (typeof blob.arrayBuffer === 'function') {
      return blob.arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
    }
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function () { resolve(new Uint8Array(reader.result)); };
      reader.onerror = function () { reject(reader.error || new Error('Không đọc được file PDF.')); };
      reader.readAsArrayBuffer(blob);
    });
  }

  function resolveOutline(pdf, outlineItems, depth, outList) {
    if (!Array.isArray(outlineItems) || outlineItems.length === 0) {
      return Promise.resolve(outList);
    }
    return outlineItems.reduce(function (chain, item) {
      return chain.then(function () {
        const title = String(item.title || '').replace(/\s+/g, ' ').trim();
        let destPromise = Promise.resolve(null);
        if (typeof item.dest === 'string') {
          destPromise = pdf.getDestination(item.dest).catch(function () { return null; });
        } else if (Array.isArray(item.dest)) {
          destPromise = Promise.resolve(item.dest);
        }

        return destPromise
          .then(function (dest) {
            if (!dest || !dest[0]) return -1;
            return pdf.getPageIndex(dest[0]).catch(function () { return -1; });
          })
          .then(function (pageIdx) {
            if (title && pageIdx >= 0) {
              outList.push({
                label: title,
                pageNumber: pageIdx + 1,
                depth: depth
              });
            }
            if (Array.isArray(item.items) && item.items.length > 0 && outList.length < 250) {
              return resolveOutline(pdf, item.items, depth + 1, outList);
            }
          });
      });
    }, Promise.resolve()).then(function () { return outList; });
  }

  function renderCoverThumbnail(pdf) {
    return pdf
      .getPage(1)
      .then(function (page) {
        const baseVp = page.getViewport({ scale: 1 });
        const scale = Math.min(1, 280 / Math.max(1, baseVp.width));
        const vp = page.getViewport({ scale: scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        return page
          .render({ canvasContext: ctx, viewport: vp })
          .promise.then(function () {
            return canvas.toDataURL('image/jpeg', 0.75);
          });
      })
      .catch(function () { return ''; });
  }

  /**
   * Nạp file PDF, trích xuất metadata, mục lục và ảnh bìa trang 1.
   */
  function loadPdf(fileOrBlob, fallbackTitle, options) {
    const opts = options || {};
    let pdfjsLib;
    try {
      pdfjsLib = ensurePdfJs();
    } catch (e) {
      return Promise.reject(e);
    }

    return blobToUint8Array(fileOrBlob).then(function (u8) {
      const loadingTask = pdfjsLib.getDocument({ data: u8 });
      return loadingTask.promise.then(function (pdf) {
        const metaPromise = pdf.getMetadata().catch(function () { return {}; });
        const outlinePromise = opts.skipOutline
          ? Promise.resolve([])
          : pdf
              .getOutline()
              .then(function (outline) { return resolveOutline(pdf, outline, 0, []); })
              .catch(function () { return []; });
        const coverPromise = opts.skipCover ? Promise.resolve('') : renderCoverThumbnail(pdf);

        return Promise.all([metaPromise, outlinePromise, coverPromise]).then(function (res) {
          const metaInfo = (res[0] && res[0].info) || {};
          const toc = res[1] || [];
          const coverDataUrl = res[2] || '';
          const title = String(metaInfo.Title || '').trim() || fallbackTitle || 'Tài liệu PDF';
          const author = String(metaInfo.Author || '').trim();

          return {
            format: 'pdf',
            title: title,
            author: author,
            coverDataUrl: coverDataUrl,
            totalUnits: pdf.numPages || 1,
            numPages: pdf.numPages || 1,
            toc: toc,
            pdf: pdf,
            activeRenderTask: null,
            destroy: function () {
              if (this.activeRenderTask) {
                try { this.activeRenderTask.cancel(); } catch (e) { /* ignore */ }
                this.activeRenderTask = null;
              }
              try { pdf.destroy(); } catch (e) { /* ignore */ }
            }
          };
        });
      });
    });
  }

  /**
   * Tách chuỗi chữ của 1 text item PDF thành các span từ bấm được (<span class="rw">).
   */
  function appendTokenizedWords(targetEl, text, savedWordsSet, lineSentence) {
    WORD_REGEX.lastIndex = 0;
    let match;
    let lastIndex = 0;
    while ((match = WORD_REGEX.exec(text)) !== null) {
      if (match.index > lastIndex) {
        targetEl.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      const word = match[0];
      const span = document.createElement('span');
      span.className = 'rw' + (savedWordsSet && savedWordsSet.has(word.toLowerCase()) ? ' is-saved-vocab' : '');
      span.setAttribute('data-w', word);
      if (lineSentence) {
        span.setAttribute('data-ctx', lineSentence);
      }
      span.textContent = word;
      targetEl.appendChild(span);
      lastIndex = match.index + word.length;
    }
    if (lastIndex < text.length) {
      targetEl.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }

  /**
   * Gom các text items theo dòng gần nhau để lấy ngữ cảnh câu chính xác khi chạm 1 từ trên trang PDF gốc.
   */
  function groupItemsIntoLines(items) {
    const lines = [];
    let currentLine = null;
    items.forEach(function (item) {
      const str = String(item.str || '');
      if (!str.trim()) return;
      const y = item.transform ? item.transform[5] : 0;
      const h = item.height || Math.abs((item.transform && item.transform[3]) || 12);
      if (!currentLine || Math.abs(currentLine.y - y) > Math.max(4, h * 0.6)) {
        currentLine = { y: y, h: h, texts: [], items: [] };
        lines.push(currentLine);
      }
      currentLine.texts.push(str);
      currentLine.items.push(item);
    });
    return lines;
  }

  function buildLineContextMap(lines) {
    const map = new WeakMap();
    for (let i = 0; i < lines.length; i++) {
      const prev = i > 0 ? lines[i - 1].texts.join(' ') : '';
      const curr = lines[i].texts.join(' ');
      const next = i + 1 < lines.length ? lines[i + 1].texts.join(' ') : '';
      const combined = [prev, curr, next].join(' ').replace(/-\s+/g, '').replace(/\s+/g, ' ').trim();
      const ctx = combined.slice(0, 360);
      lines[i].items.forEach(function (it) {
        map.set(it, ctx);
      });
    }
    return map;
  }

  /**
   * Chế độ 1: Render trang PDF gốc (Canvas sắc nét + Lớp chữ trong suốt tách từ bấm được).
   */
  function renderPdfPageCanvas(pdfDoc, pageNumber, containerEl, options) {
    const opts = options || {};
    const safePage = Math.max(1, Math.min(pdfDoc.numPages, Number(pageNumber) || 1));
    const zoom = typeof opts.zoom === 'number' ? Math.max(0.75, Math.min(2.4, opts.zoom)) : 1;
    const savedWordsSet = opts.savedWordsSet || null;

    if (pdfDoc.activeRenderTask) {
      try { pdfDoc.activeRenderTask.cancel(); } catch (e) { /* ignore */ }
      pdfDoc.activeRenderTask = null;
    }

    return pdfDoc.pdf.getPage(safePage).then(function (page) {
      const baseViewport = page.getViewport({ scale: 1 });
      const availWidth = Math.max(280, (containerEl.clientWidth || global.innerWidth || 360) - 16);
      const fitScale = availWidth / baseViewport.width;
      const finalScale = Math.max(0.4, Math.min(3.0, fitScale * zoom));
      const viewport = page.getViewport({ scale: finalScale });
      const dpr = Math.min(global.devicePixelRatio || 1, 2);

      const stage = document.createElement('div');
      stage.className = 'pdf-page-stage';
      stage.style.width = Math.round(viewport.width) + 'px';
      stage.style.height = Math.round(viewport.height) + 'px';

      const canvas = document.createElement('canvas');
      canvas.className = 'pdf-page-canvas';
      canvas.width = Math.round(viewport.width * dpr);
      canvas.height = Math.round(viewport.height * dpr);
      canvas.style.width = Math.round(viewport.width) + 'px';
      canvas.style.height = Math.round(viewport.height) + 'px';

      const textLayer = document.createElement('div');
      textLayer.className = 'pdf-text-layer';
      textLayer.style.width = Math.round(viewport.width) + 'px';
      textLayer.style.height = Math.round(viewport.height) + 'px';

      stage.appendChild(canvas);
      stage.appendChild(textLayer);

      containerEl.innerHTML = '';
      containerEl.appendChild(stage);

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const renderTask = page.render({ canvasContext: ctx, viewport: viewport });
      pdfDoc.activeRenderTask = renderTask;

      const textPromise = page.getTextContent().catch(function () { return { items: [] }; });

      return Promise.all([renderTask.promise, textPromise])
        .then(function (res) {
          pdfDoc.activeRenderTask = null;
          const textContent = res[1] || { items: [] };
          const items = (textContent.items || []).filter(function (it) {
            return it && typeof it.str === 'string' && it.str.trim().length > 0;
          });

          if (items.length === 0) {
            const notice = document.createElement('div');
            notice.className = 'pdf-scan-notice';
            notice.textContent =
              'Trang PDF này không có lớp văn bản (có thể là ảnh scan), nên không thể chạm tra từ trực tiếp.';
            containerEl.insertBefore(notice, stage);
            return { pageNumber: safePage, hasText: false };
          }

          const lines = groupItemsIntoLines(items);
          const ctxMap = buildLineContextMap(lines);
          const pdfjsLib = ensurePdfJs();

          const frag = document.createDocumentFragment();
          items.forEach(function (item) {
            const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
            const fontHeight = Math.hypot(tx[2], tx[3]) || (item.height * finalScale) || 12;
            const angle = Math.atan2(tx[1], tx[0]);

            const box = document.createElement('span');
            box.className = 'pdf-text-run';
            box.style.left = tx[4].toFixed(1) + 'px';
            box.style.top = (tx[5] - fontHeight * 0.88).toFixed(1) + 'px';
            box.style.fontSize = Math.max(6, fontHeight).toFixed(1) + 'px';
            box.style.lineHeight = '1.05';

            if (item.width && item.width > 0) {
              const targetW = item.width * finalScale;
              if (targetW > 4) {
                box.style.minWidth = targetW.toFixed(1) + 'px';
              }
            }
            if (Math.abs(angle) > 0.02) {
              box.style.transform = 'rotate(' + angle.toFixed(4) + 'rad)';
            }

            appendTokenizedWords(box, item.str, savedWordsSet, ctxMap.get(item) || item.str);
            frag.appendChild(box);
          });

          textLayer.appendChild(frag);
          return { pageNumber: safePage, hasText: true };
        })
        .catch(function (err) {
          if (err && err.name === 'RenderingCancelledException') {
            return { pageNumber: safePage, cancelled: true };
          }
          throw err;
        });
    });
  }

  /**
   * Chế độ 2: Reflow văn bản PDF cho điện thoại (gom dòng thành đoạn văn sạch, chữ lớn, đổi theme thoải mái).
   */
  function renderPdfPageReflow(pdfDoc, pageNumber, containerEl, options) {
    const opts = options || {};
    const safePage = Math.max(1, Math.min(pdfDoc.numPages, Number(pageNumber) || 1));
    const savedWordsSet = opts.savedWordsSet || null;

    return pdfDoc.pdf.getPage(safePage).then(function (page) {
      return page.getTextContent().then(function (textContent) {
        const items = (textContent.items || []).filter(function (it) {
          return it && typeof it.str === 'string' && it.str.trim().length > 0;
        });

        containerEl.innerHTML = '';

        if (items.length === 0) {
          containerEl.innerHTML =
            '<div class="pdf-scan-notice">Trang ' +
            safePage +
            ' không có lớp chữ để chuyển sang chế độ Đọc chữ (có thể là ảnh scan hoặc trang hình). Hãy chuyển về chế độ <strong>Trang gốc</strong> để xem.</div>';
          return { pageNumber: safePage, hasText: false };
        }

        const lines = groupItemsIntoLines(items);
        const paragraphs = [];
        let buf = '';

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const text = line.texts.join(' ').replace(/\s+/g, ' ').trim();
          if (!text) continue;

          if (!buf) {
            buf = text;
          } else {
            const prev = lines[i - 1];
            const yGap = Math.abs(prev.y - line.y);
            const avgH = Math.max(10, (prev.h + line.h) / 2);
            const isParagraphBreak = yGap > avgH * 1.65 || (/[.!?]["”’)]?$/.test(buf) && yGap > avgH * 1.28);

            if (isParagraphBreak) {
              paragraphs.push(buf);
              buf = text;
            } else if (buf.endsWith('-') && /^[a-z]/.test(text)) {
              // Nối từ bị gạch nối xuống dòng trong PDF
              buf = buf.slice(0, -1) + text;
            } else {
              buf += ' ' + text;
            }
          }
        }
        if (buf) paragraphs.push(buf);

        const article = document.createElement('article');
        article.className = 'epub-chapter-article pdf-reflow-article';

        paragraphs.forEach(function (pText, idx) {
          const p = document.createElement('p');
          p.className = 'pdf-reflow-p';
          p.setAttribute('data-p-idx', String(idx));
          p.textContent = pText;
          article.appendChild(p);
        });

        if (MyVocab.ReaderEpub && typeof MyVocab.ReaderEpub.tokenizeElementWords === 'function') {
          MyVocab.ReaderEpub.tokenizeElementWords(article, savedWordsSet);
        }

        containerEl.appendChild(article);
        return { pageNumber: safePage, hasText: true };
      });
    });
  }

  function renderPage(pdfDoc, pageNumber, containerEl, options) {
    const opts = options || {};
    if (opts.viewMode === 'reflow') {
      return renderPdfPageReflow(pdfDoc, pageNumber, containerEl, opts);
    }
    return renderPdfPageCanvas(pdfDoc, pageNumber, containerEl, opts);
  }

  MyVocab.ReaderPdf = {
    loadPdf: loadPdf,
    renderPage: renderPage
  };
})(window);
