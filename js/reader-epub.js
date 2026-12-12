(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});

  const WORD_REGEX = /[A-Za-z]+(?:['’][A-Za-z]+)*(?:-[A-Za-z]+)*/g;
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'CODE', 'PRE']);
  const REMOVE_TAGS = ['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form', 'noscript'];

  function normalizeZipPath(path) {
    const clean = String(path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = clean.split('/');
    const stack = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p || p === '.') continue;
      if (p === '..') {
        if (stack.length > 0) stack.pop();
      } else {
        stack.push(p);
      }
    }
    return stack.join('/');
  }

  function resolveRelativePath(baseDir, relHref) {
    const cleanHref = String(relHref || '').split('#')[0].split('?')[0].trim();
    if (!cleanHref) return '';
    let decoded = cleanHref;
    try {
      decoded = decodeURIComponent(cleanHref);
    } catch (e) { /* ignore */ }
    if (/^[a-z]+:/i.test(decoded)) return '';
    const joined = baseDir ? baseDir.replace(/\/+$/, '') + '/' + decoded : decoded;
    return normalizeZipPath(joined);
  }

  function getDirname(path) {
    const idx = String(path || '').lastIndexOf('/');
    return idx === -1 ? '' : path.slice(0, idx);
  }

  function getZipFileCaseInsensitive(zip, targetPath) {
    if (!targetPath) return null;
    const direct = zip.file(targetPath);
    if (direct) return direct;
    const lower = targetPath.toLowerCase();
    const keys = Object.keys(zip.files);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) {
        return zip.files[keys[i]];
      }
    }
    return null;
  }

  function guessImageMime(path) {
    const lower = String(path || '').toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.svg')) return 'image/svg+xml';
    return 'image/jpeg';
  }

  function blobToResizedCoverDataUrl(blob) {
    return new Promise(function (resolve) {
      try {
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = function () {
          try {
            const maxW = 300;
            const scale = img.width > maxW ? maxW / img.width : 1;
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
            URL.revokeObjectURL(url);
            resolve(dataUrl);
          } catch (e) {
            URL.revokeObjectURL(url);
            resolve('');
          }
        };
        img.onerror = function () {
          URL.revokeObjectURL(url);
          resolve('');
        };
        img.src = url;
      } catch (e) {
        resolve('');
      }
    });
  }

  function parseXml(xmlText) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    if (doc.querySelector('parsererror')) {
      return parser.parseFromString(xmlText, 'text/html');
    }
    return doc;
  }

  function extractTextByLocalName(root, localName) {
    if (!root) return '';
    const els = root.getElementsByTagName('*');
    const lower = localName.toLowerCase();
    for (let i = 0; i < els.length; i++) {
      const tag = (els[i].localName || els[i].nodeName || '').toLowerCase();
      if (tag === lower || tag.endsWith(':' + lower)) {
        const txt = String(els[i].textContent || '').trim();
        if (txt) return txt;
      }
    }
    return '';
  }

  function parseTocNcx(ncxText, ncxDir, spinePathToIndex) {
    const doc = parseXml(ncxText);
    const items = [];

    function walkNavPoints(parent, depth) {
      const children = Array.from(parent.children || []);
      children.forEach(function (el) {
        const tag = (el.localName || el.nodeName || '').toLowerCase();
        if (tag === 'navpoint') {
          let label = '';
          let src = '';
          Array.from(el.children || []).forEach(function (ch) {
            const ctag = (ch.localName || ch.nodeName || '').toLowerCase();
            if (ctag === 'navlabel') {
              label = String(ch.textContent || '').replace(/\s+/g, ' ').trim();
            } else if (ctag === 'content') {
              src = ch.getAttribute('src') || '';
            }
          });
          const fullPath = resolveRelativePath(ncxDir, src);
          const chapterIndex = spinePathToIndex.has(fullPath.toLowerCase())
            ? spinePathToIndex.get(fullPath.toLowerCase())
            : -1;
          if (label && chapterIndex >= 0) {
            items.push({
              label: label,
              href: fullPath,
              chapterIndex: chapterIndex,
              depth: depth
            });
          }
          walkNavPoints(el, depth + 1);
        }
      });
    }

    const navMap = doc.getElementsByTagName('navMap')[0] || doc.querySelector('navMap');
    if (navMap) {
      walkNavPoints(navMap, 0);
    }
    return items;
  }

  function parseTocNavXhtml(navText, navDir, spinePathToIndex) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(navText, 'text/html');
    const navs = Array.from(doc.querySelectorAll('nav'));
    let tocNav = navs.find(function (n) {
      const t = (n.getAttribute('epub:type') || n.getAttribute('type') || n.getAttribute('role') || '').toLowerCase();
      return t.indexOf('toc') !== -1;
    });
    if (!tocNav) tocNav = navs[0] || doc.body;

    const items = [];
    function walkList(olEl, depth) {
      if (!olEl) return;
      Array.from(olEl.children || []).forEach(function (li) {
        if (li.tagName !== 'LI') return;
        const a = li.querySelector(':scope > a, :scope > span > a');
        if (a) {
          const label = String(a.textContent || '').replace(/\s+/g, ' ').trim();
          const href = a.getAttribute('href') || '';
          const fullPath = resolveRelativePath(navDir, href);
          const chapterIndex = spinePathToIndex.has(fullPath.toLowerCase())
            ? spinePathToIndex.get(fullPath.toLowerCase())
            : -1;
          if (label && chapterIndex >= 0) {
            items.push({
              label: label,
              href: fullPath,
              chapterIndex: chapterIndex,
              depth: depth
            });
          }
        }
        const subList = li.querySelector(':scope > ol, :scope > ul');
        if (subList) walkList(subList, depth + 1);
      });
    }

    const rootList = tocNav ? tocNav.querySelector('ol, ul') : null;
    if (rootList) walkList(rootList, 0);
    return items;
  }

  /**
   * Giải nén và đọc cấu trúc file EPUB (không tạo iframe).
   */
  function parseEpub(fileOrBlob, fallbackTitle) {
    if (typeof global.JSZip !== 'function') {
      return Promise.reject(new Error('Chưa tải được thư viện JSZip. Hãy kiểm tra kết nối mạng và tải lại trang.'));
    }

    return global.JSZip.loadAsync(fileOrBlob).then(function (zip) {
      const containerEntry = getZipFileCaseInsensitive(zip, 'META-INF/container.xml');
      if (!containerEntry) {
        throw new Error('File EPUB không hợp lệ (thiếu META-INF/container.xml).');
      }

      return containerEntry.async('string').then(function (containerXml) {
        const containerDoc = parseXml(containerXml);
        const rootfileEl =
          containerDoc.querySelector('rootfile') ||
          containerDoc.getElementsByTagName('rootfile')[0];
        const opfPath = rootfileEl ? normalizeZipPath(rootfileEl.getAttribute('full-path') || '') : '';
        const opfEntry = getZipFileCaseInsensitive(zip, opfPath);
        if (!opfEntry) {
          throw new Error('Không tìm thấy file cấu trúc OPF trong EPUB.');
        }

        const opfDir = getDirname(opfPath);

        return opfEntry.async('string').then(function (opfXml) {
          const opfDoc = parseXml(opfXml);
          const title = extractTextByLocalName(opfDoc, 'title') || fallbackTitle || 'Sách EPUB';
          const author = extractTextByLocalName(opfDoc, 'creator') || '';

          const manifestById = new Map();
          let navItemPath = '';
          let ncxItemPath = '';
          let coverItemPath = '';
          let coverMetaId = '';

          const metaEls = opfDoc.getElementsByTagName('meta');
          for (let i = 0; i < metaEls.length; i++) {
            const name = (metaEls[i].getAttribute('name') || '').toLowerCase();
            if (name === 'cover') {
              coverMetaId = metaEls[i].getAttribute('content') || '';
              break;
            }
          }

          const itemEls = opfDoc.getElementsByTagName('item');
          for (let i = 0; i < itemEls.length; i++) {
            const it = itemEls[i];
            const id = it.getAttribute('id') || '';
            const href = it.getAttribute('href') || '';
            const mediaType = (it.getAttribute('media-type') || '').toLowerCase();
            const props = (it.getAttribute('properties') || '').toLowerCase();
            const fullPath = resolveRelativePath(opfDir, href);

            manifestById.set(id, { id: id, href: href, path: fullPath, mediaType: mediaType, props: props });

            if (props.indexOf('nav') !== -1 && !navItemPath) {
              navItemPath = fullPath;
            }
            if (mediaType === 'application/x-dtbncx+xml' && !ncxItemPath) {
              ncxItemPath = fullPath;
            }
            if (props.indexOf('cover-image') !== -1 && !coverItemPath) {
              coverItemPath = fullPath;
            }
          }

          if (!coverItemPath && coverMetaId && manifestById.has(coverMetaId)) {
            coverItemPath = manifestById.get(coverMetaId).path;
          }
          if (!coverItemPath) {
            manifestById.forEach(function (m) {
              if (!coverItemPath && m.mediaType.indexOf('image/') === 0 && /cover/i.test(m.id + ' ' + m.href)) {
                coverItemPath = m.path;
              }
            });
          }

          const spineEl = opfDoc.getElementsByTagName('spine')[0];
          const tocAttrId = spineEl ? spineEl.getAttribute('toc') : '';
          if (!ncxItemPath && tocAttrId && manifestById.has(tocAttrId)) {
            ncxItemPath = manifestById.get(tocAttrId).path;
          }

          const spine = [];
          const spinePathToIndex = new Map();
          const itemrefs = opfDoc.getElementsByTagName('itemref');
          for (let i = 0; i < itemrefs.length; i++) {
            const idref = itemrefs[i].getAttribute('idref') || '';
            const m = manifestById.get(idref);
            if (!m || !m.path) continue;
            const idx = spine.length;
            spine.push({
              index: idx,
              id: m.id,
              path: m.path,
              dir: getDirname(m.path),
              title: 'Phần ' + (idx + 1)
            });
            spinePathToIndex.set(m.path.toLowerCase(), idx);
          }

          if (spine.length === 0) {
            throw new Error('EPUB này không có chương nội dung nào đọc được.');
          }

          const coverPromise = coverItemPath
            ? (function () {
                const entry = getZipFileCaseInsensitive(zip, coverItemPath);
                if (!entry) return Promise.resolve('');
                return entry
                  .async('uint8array')
                  .then(function (u8) {
                    const blob = new Blob([u8], { type: guessImageMime(coverItemPath) });
                    return blobToResizedCoverDataUrl(blob);
                  })
                  .catch(function () { return ''; });
              })()
            : Promise.resolve('');

          const tocPromise = (function () {
            if (navItemPath) {
              const navEntry = getZipFileCaseInsensitive(zip, navItemPath);
              if (navEntry) {
                return navEntry.async('string').then(function (txt) {
                  const parsed = parseTocNavXhtml(txt, getDirname(navItemPath), spinePathToIndex);
                  if (parsed.length > 0) return parsed;
                  return null;
                }).catch(function () { return null; });
              }
            }
            return Promise.resolve(null);
          })().then(function (navToc) {
            if (navToc && navToc.length > 0) return navToc;
            if (ncxItemPath) {
              const ncxEntry = getZipFileCaseInsensitive(zip, ncxItemPath);
              if (ncxEntry) {
                return ncxEntry.async('string').then(function (txt) {
                  return parseTocNcx(txt, getDirname(ncxItemPath), spinePathToIndex);
                }).catch(function () { return []; });
              }
            }
            return [];
          });

          return Promise.all([coverPromise, tocPromise]).then(function (res) {
            const coverDataUrl = res[0] || '';
            let toc = res[1] || [];

            // Gán tiêu đề chương từ TOC vào spine
            toc.forEach(function (t) {
              if (spine[t.chapterIndex] && spine[t.chapterIndex].title.indexOf('Phần ') === 0) {
                spine[t.chapterIndex].title = t.label;
              }
            });

            if (toc.length === 0) {
              toc = spine.map(function (s) {
                return { label: s.title, href: s.path, chapterIndex: s.index, depth: 0 };
              });
            }

            const objectUrls = [];

            return {
              format: 'epub',
              title: title,
              author: author,
              coverDataUrl: coverDataUrl,
              totalUnits: spine.length,
              spine: spine,
              toc: toc,
              zip: zip,
              objectUrls: objectUrls,
              destroy: function () {
                objectUrls.forEach(function (u) {
                  try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ }
                });
                objectUrls.length = 0;
              }
            };
          });
        });
      });
    });
  }

  /**
   * Tách các từ tiếng Anh trong 1 nhánh DOM thành <span class="rw" data-w="...">
   * để chạm 1 lần trên điện thoại là tra từ ngay lập tức.
   */
  function tokenizeElementWords(rootEl, savedWordsSet) {
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue || !/[A-Za-z]/.test(node.nodeValue)) {
          return NodeFilter.FILTER_REJECT;
        }
        const parent = node.parentElement;
        if (!parent || SKIP_TAGS.has(parent.tagName) || parent.classList.contains('rw')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    const textNodes = [];
    let current;
    while ((current = walker.nextNode())) {
      textNodes.push(current);
    }

    textNodes.forEach(function (textNode) {
      const text = textNode.nodeValue;
      WORD_REGEX.lastIndex = 0;
      let match;
      let lastIndex = 0;
      const frag = document.createDocumentFragment();
      let replaced = false;

      while ((match = WORD_REGEX.exec(text)) !== null) {
        if (match.index > lastIndex) {
          frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
        }
        const word = match[0];
        const lower = word.toLowerCase();
        const span = document.createElement('span');
        span.className = 'rw' + (savedWordsSet && savedWordsSet.has(lower) ? ' is-saved-vocab' : '');
        span.setAttribute('data-w', word);
        span.textContent = word;
        frag.appendChild(span);
        lastIndex = match.index + word.length;
        replaced = true;
      }

      if (!replaced) return;
      if (lastIndex < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex)));
      }
      if (textNode.parentNode) {
        textNode.parentNode.replaceChild(frag, textNode);
      }
    });
  }

  /**
   * Render 1 chương EPUB trực tiếp vào container DOM, nạp ảnh từ ZIP và tách từ bấm được.
   */
  function renderChapter(epubDoc, chapterIndex, containerEl, options) {
    const opts = options || {};
    const safeIdx = Math.max(0, Math.min(epubDoc.spine.length - 1, Number(chapterIndex) || 0));
    const chapter = epubDoc.spine[safeIdx];
    const entry = getZipFileCaseInsensitive(epubDoc.zip, chapter.path);

    if (!entry) {
      containerEl.innerHTML = '<p class="reader-empty-note">Không đọc được nội dung chương này.</p>';
      return Promise.resolve({ chapterIndex: safeIdx, title: chapter.title, paragraphCount: 0 });
    }

    return entry.async('string').then(function (xhtmlText) {
      const parser = new DOMParser();
      const doc = parser.parseFromString(xhtmlText, 'text/html');
      const body = doc.body || doc.documentElement;

      // Dọn dẹp các thẻ nguy hiểm và thuộc tính sự kiện inline
      REMOVE_TAGS.forEach(function (tag) {
        Array.from(body.querySelectorAll(tag)).forEach(function (el) {
          if (el.parentNode) el.parentNode.removeChild(el);
        });
      });

      Array.from(body.querySelectorAll('*')).forEach(function (el) {
        Array.from(el.attributes || []).forEach(function (attr) {
          const name = attr.name.toLowerCase();
          if (name.indexOf('on') === 0 || name === 'style' || name === 'width' || name === 'height') {
            el.removeAttribute(attr.name);
          }
        });
      });

      // Chuẩn hóa link nội bộ trong chương
      Array.from(body.querySelectorAll('a[href]')).forEach(function (a) {
        const href = a.getAttribute('href') || '';
        if (/^https?:\/\//i.test(href)) {
          a.setAttribute('target', '_blank');
          a.setAttribute('rel', 'noopener noreferrer');
        } else {
          a.setAttribute('data-epub-href', resolveRelativePath(chapter.dir, href));
          a.removeAttribute('href');
          a.classList.add('epub-internal-link');
        }
      });

      // Nạp ảnh nhúng trong chương
      const imgEls = Array.from(body.querySelectorAll('img[src], image[href], image[*|href]'));
      const imgPromises = imgEls.map(function (img) {
        const rawSrc =
          img.getAttribute('src') ||
          img.getAttribute('href') ||
          img.getAttribute('xlink:href') ||
          '';
        if (!rawSrc || /^data:/i.test(rawSrc) || /^https?:\/\//i.test(rawSrc)) {
          return Promise.resolve();
        }
        const imgPath = resolveRelativePath(chapter.dir, rawSrc);
        const imgEntry = getZipFileCaseInsensitive(epubDoc.zip, imgPath);
        if (!imgEntry) return Promise.resolve();

        return imgEntry
          .async('uint8array')
          .then(function (u8) {
            const blob = new Blob([u8], { type: guessImageMime(imgPath) });
            const url = URL.createObjectURL(blob);
            epubDoc.objectUrls.push(url);
            if (img.tagName.toLowerCase() === 'img') {
              img.setAttribute('src', url);
            } else {
              img.setAttribute('href', url);
            }
          })
          .catch(function () { /* ignore */ });
      });

      return Promise.all(imgPromises).then(function () {
        const wrapper = document.createElement('article');
        wrapper.className = 'epub-chapter-article';
        wrapper.innerHTML = body.innerHTML;

        // Gắn chỉ số đoạn văn để khôi phục chính xác vị trí đọc
        const blocks = wrapper.querySelectorAll('p, h1, h2, h3, h4, h5, li, blockquote, pre, figure');
        let pIdx = 0;
        blocks.forEach(function (b) {
          if (b.textContent && b.textContent.trim().length > 0) {
            b.setAttribute('data-p-idx', String(pIdx++));
          }
        });

        tokenizeElementWords(wrapper, opts.savedWordsSet || null);

        // Cập nhật tên chương nếu tiêu đề gốc vẫn là "Phần X" và trong chương có thẻ heading
        let detectedTitle = chapter.title;
        if (detectedTitle.indexOf('Phần ') === 0) {
          const heading = wrapper.querySelector('h1, h2, h3');
          if (heading) {
            const hText = String(heading.textContent || '').replace(/\s+/g, ' ').trim();
            if (hText && hText.length <= 90) {
              detectedTitle = hText;
              chapter.title = hText;
            }
          }
        }

        containerEl.innerHTML = '';
        containerEl.appendChild(wrapper);

        return {
          chapterIndex: safeIdx,
          title: detectedTitle,
          paragraphCount: pIdx
        };
      });
    });
  }

  /**
   * Trích xuất câu tiếng Anh chứa từ vừa chạm để dịch ngữ cảnh / gửi Gemini.
   */
  function extractContextSentence(wordSpan) {
    if (!wordSpan) return '';
    const block = wordSpan.closest('[data-p-idx], p, li, blockquote, h1, h2, h3, h4, .pdf-reflow-p') || wordSpan.parentElement;
    if (!block) return wordSpan.textContent || '';

    const fullText = String(block.textContent || '').replace(/\s+/g, ' ').trim();
    if (!fullText) return '';
    if (fullText.length <= 240) return fullText;

    // Tính vị trí gần đúng của từ được chạm trong đoạn văn
    let offset = 0;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null);
    let node;
    let found = false;
    while ((node = walker.nextNode())) {
      if (wordSpan.contains(node)) {
        found = true;
        break;
      }
      offset += (node.nodeValue || '').length;
    }

    if (!found) {
      return fullText.slice(0, 260);
    }

    // Tách câu theo dấu kết thúc câu (. ! ?)
    const sentences = fullText.match(/[^.!?]+(?:[.!?]+["”’)]*|$)/g) || [fullText];
    let acc = 0;
    for (let i = 0; i < sentences.length; i++) {
      const s = sentences[i];
      if (offset <= acc + s.length + 10) {
        return s.trim().slice(0, 380);
      }
      acc += s.length;
    }
    return sentences[0].trim().slice(0, 380);
  }

  function findTopVisibleParagraphIndex(containerEl, scrollEl) {
    const blocks = containerEl.querySelectorAll('[data-p-idx]');
    if (!blocks || blocks.length === 0) return 0;
    const scrollRect = scrollEl.getBoundingClientRect();
    const anchorY = scrollRect.top + 36;

    for (let i = 0; i < blocks.length; i++) {
      const rect = blocks[i].getBoundingClientRect();
      if (rect.bottom >= anchorY) {
        return Number(blocks[i].getAttribute('data-p-idx')) || 0;
      }
    }
    return Math.max(0, blocks.length - 1);
  }

  function scrollToParagraph(containerEl, scrollEl, paragraphIndex, fallbackRatio) {
    if (paragraphIndex > 0) {
      const target = containerEl.querySelector('[data-p-idx="' + paragraphIndex + '"]');
      if (target) {
        const containerRect = scrollEl.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const nextTop = scrollEl.scrollTop + (targetRect.top - containerRect.top) - 18;
        scrollEl.scrollTop = Math.max(0, nextTop);
        return;
      }
    }
    if (typeof fallbackRatio === 'number' && fallbackRatio > 0) {
      const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
      scrollEl.scrollTop = Math.round(maxScroll * Math.min(1, fallbackRatio));
    } else {
      scrollEl.scrollTop = 0;
    }
  }

  MyVocab.ReaderEpub = {
    parseEpub: parseEpub,
    renderChapter: renderChapter,
    tokenizeElementWords: tokenizeElementWords,
    extractContextSentence: extractContextSentence,
    findTopVisibleParagraphIndex: findTopVisibleParagraphIndex,
    scrollToParagraph: scrollToParagraph
  };
})(window);
