(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});

  const audioUrlCache = new Map(); // normalizedTerm -> string | null
  const inflightLookups = new Map(); // normalizedTerm -> Promise<string | null>
  const translationCache = new Map(); // normalizedText -> string | null
  const inflightTranslations = new Map(); // normalizedText -> Promise<string | null>

  let activeAudioEl = null;
  let cachedUsVoice = null;
  let cachedUkVoice = null;
  const ukAudioUrlCache = new Map(); // normalizedTerm -> string | null

  function normalizeTermKey(term) {
    return String(term || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function getOxfordUrl(term) {
    const cleaned = String(term || '').trim();
    if (!cleaned) return 'https://www.oxfordlearnersdictionaries.com/';
    return 'https://www.oxfordlearnersdictionaries.com/search/english/?q=' + encodeURIComponent(cleaned);
  }

  function stop() {
    if (activeAudioEl) {
      try {
        activeAudioEl.pause();
        activeAudioEl.currentTime = 0;
      } catch (e) {
        // ignore
      }
      activeAudioEl = null;
    }
    if (global.speechSynthesis && typeof global.speechSynthesis.cancel === 'function') {
      try {
        global.speechSynthesis.cancel();
      } catch (e) {
        // ignore
      }
    }
  }

  function pickBestVoice(accent) {
    const isUk = String(accent || 'us').toLowerCase() === 'uk';
    if (!global.speechSynthesis || typeof global.speechSynthesis.getVoices !== 'function') {
      return null;
    }
    const voices = global.speechSynthesis.getVoices() || [];
    if (voices.length === 0) return isUk ? cachedUkVoice : cachedUsVoice;

    const langRegex = isUk ? /^en[-_]gb$/i : /^en[-_]us$/i;
    const regionVoices = voices.filter(function (v) {
      return langRegex.test(String(v.lang || ''));
    });

    const preferredPatterns = isUk
      ? [
          /google\s*uk\s*english/i,
          /microsoft\s*(libby|sonia|ryan).*online.*natural/i,
          /natural/i,
          /daniel|martha|serena|kate/i,
          /microsoft\s*(hazel|george|susan)/i
        ]
      : [
          /google\s*us\s*english/i,
          /microsoft\s*(aria|jenny|guy|ana).*online.*natural/i,
          /natural/i,
          /samantha/i,
          /microsoft\s*(zira|david|mark)/i
        ];

    for (let i = 0; i < preferredPatterns.length; i++) {
      const match = regionVoices.find(function (v) {
        return preferredPatterns[i].test(v.name || '');
      });
      if (match) {
        if (isUk) cachedUkVoice = match;
        else cachedUsVoice = match;
        return match;
      }
    }

    if (regionVoices.length > 0) {
      if (isUk) cachedUkVoice = regionVoices[0];
      else cachedUsVoice = regionVoices[0];
      return regionVoices[0];
    }

    const anyEn = voices.find(function (v) {
      return /^en/i.test(String(v.lang || ''));
    });
    if (anyEn) {
      if (isUk) cachedUkVoice = anyEn;
      else cachedUsVoice = anyEn;
      return anyEn;
    }

    return null;
  }

  function speakWithBrowser(text, options) {
    const cleaned = String(text || '').trim();
    if (!cleaned) return false;
    if (!global.speechSynthesis || typeof global.SpeechSynthesisUtterance !== 'function') {
      return false;
    }

    const opts = options || {};
    const accent = String(opts.accent || 'us').toLowerCase() === 'uk' ? 'uk' : 'us';
    const rate = typeof opts.rate === 'number' && opts.rate > 0 ? Math.max(0.5, Math.min(1.5, opts.rate)) : 0.94;

    try {
      stop();
      const utter = new global.SpeechSynthesisUtterance(cleaned);
      utter.lang = accent === 'uk' ? 'en-GB' : 'en-US';
      utter.rate = rate;
      utter.pitch = 1.0;

      const voice = pickBestVoice(accent);
      if (voice) {
        utter.voice = voice;
        utter.lang = voice.lang || utter.lang;
      }

      global.speechSynthesis.speak(utter);
      return true;
    } catch (err) {
      console.warn('Không thể phát âm bằng SpeechSynthesis:', err);
      return false;
    }
  }

  function pickBestUsVoice() {
    if (!global.speechSynthesis || typeof global.speechSynthesis.getVoices !== 'function') {
      return null;
    }
    const voices = global.speechSynthesis.getVoices() || [];
    if (voices.length === 0) return cachedUsVoice;

    const enUsVoices = voices.filter(function (v) {
      return /^en[-_]us$/i.test(String(v.lang || ''));
    });

    const preferredPatterns = [
      /google\s*us\s*english/i,
      /microsoft\s*(aria|jenny|guy|ana).*online.*natural/i,
      /natural/i,
      /samantha/i,
      /microsoft\s*(zira|david|mark)/i
    ];

    for (let i = 0; i < preferredPatterns.length; i++) {
      const match = enUsVoices.find(function (v) {
        return preferredPatterns[i].test(v.name || '');
      });
      if (match) {
        cachedUsVoice = match;
        return match;
      }
    }

    if (enUsVoices.length > 0) {
      cachedUsVoice = enUsVoices[0];
      return cachedUsVoice;
    }

    const anyEn = voices.find(function (v) {
      return /^en/i.test(String(v.lang || ''));
    });
    if (anyEn) {
      cachedUsVoice = anyEn;
      return cachedUsVoice;
    }

    return null;
  }

  if (global.speechSynthesis && 'onvoiceschanged' in global.speechSynthesis) {
    global.speechSynthesis.onvoiceschanged = function () {
      pickBestUsVoice();
    };
  }

  function speakWithBrowserUs(term) {
    const cleaned = String(term || '').trim();
    if (!cleaned) return false;
    if (!global.speechSynthesis || typeof global.SpeechSynthesisUtterance !== 'function') {
      return false;
    }

    try {
      stop();
      const utter = new global.SpeechSynthesisUtterance(cleaned);
      utter.lang = 'en-US';
      utter.rate = 0.94;
      utter.pitch = 1.0;

      const voice = pickBestUsVoice();
      if (voice) {
        utter.voice = voice;
        utter.lang = voice.lang || 'en-US';
      }

      global.speechSynthesis.speak(utter);
      return true;
    } catch (err) {
      console.warn('Không thể phát âm bằng SpeechSynthesis:', err);
      return false;
    }
  }

  function extractAudioUrlsFromDictionaryApi(entries) {
    const result = { us: null, uk: null };
    if (!Array.isArray(entries)) return result;
    const candidates = [];

    entries.forEach(function (entry) {
      const phonetics = Array.isArray(entry && entry.phonetics) ? entry.phonetics : [];
      phonetics.forEach(function (p) {
        const audio = String((p && p.audio) || '').trim();
        if (audio) {
          candidates.push(audio);
        }
      });
    });

    if (candidates.length === 0) return result;

    const usMatch = candidates.find(function (url) {
      return /[-_]us[-_.]/i.test(url) || /\/us\//i.test(url);
    });
    const ukMatch = candidates.find(function (url) {
      return /[-_]uk[-_.]/i.test(url) || /[-_]gb[-_.]/i.test(url) || /\/uk\//i.test(url);
    });
    const nonUk = candidates.find(function (url) {
      return !/[-_]uk[-_.]/i.test(url) && !/[-_]au[-_.]/i.test(url);
    });

    result.us = usMatch || nonUk || null;
    result.uk = ukMatch || null;
    return result;
  }

  function extractUsAudioUrlFromDictionaryApi(entries) {
    return extractAudioUrlsFromDictionaryApi(entries).us;
  }

  function lookupOnlineUsAudio(term) {
    const key = normalizeTermKey(term);
    if (!key) return Promise.resolve(null);

    if (audioUrlCache.has(key)) {
      return Promise.resolve(audioUrlCache.get(key));
    }

    // Cụm nhiều từ hoặc không phải chữ cái tiếng Anh -> dùng trực tiếp giọng đọc en-US của trình duyệt
    if (/\s/.test(key) || !/^[a-z0-9'-]+$/i.test(key)) {
      audioUrlCache.set(key, null);
      return Promise.resolve(null);
    }

    if (typeof global.fetch !== 'function') {
      return Promise.resolve(null);
    }

    if (inflightLookups.has(key)) {
      return inflightLookups.get(key);
    }

    const endpoint = 'https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(key);

    const controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
    const timer = controller
      ? setTimeout(function () {
          try { controller.abort(); } catch (e) { /* ignore */ }
        }, 2200)
      : null;

    const promise = global
      .fetch(endpoint, controller ? { signal: controller.signal } : undefined)
      .then(function (res) {
        if (!res.ok) return null;
        return res.json();
      })
      .then(function (data) {
        const urls = extractAudioUrlsFromDictionaryApi(data);
        audioUrlCache.set(key, urls.us);
        ukAudioUrlCache.set(key, urls.uk);
        return urls.us;
      })
      .catch(function () {
        return null;
      })
      .finally(function () {
        if (timer) clearTimeout(timer);
        inflightLookups.delete(key);
      });

    inflightLookups.set(key, promise);
    return promise;
  }

  function playAudioUrl(url, playbackRate) {
    return new Promise(function (resolve) {
      if (!url) {
        resolve(false);
        return;
      }

      stop();
      const audio = new global.Audio();
      activeAudioEl = audio;
      let settled = false;

      function done(ok) {
        if (settled) return;
        settled = true;
        if (!ok && activeAudioEl === audio) {
          activeAudioEl = null;
        }
        resolve(ok);
      }

      audio.preload = 'auto';
      audio.src = url;
      if (typeof playbackRate === 'number' && playbackRate > 0) {
        try {
          audio.playbackRate = Math.max(0.5, Math.min(1.5, playbackRate));
        } catch (e) { /* ignore */ }
      }
      audio.onended = function () {
        if (activeAudioEl === audio) activeAudioEl = null;
      };
      audio.onerror = function () {
        done(false);
      };

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(function () {
            done(true);
          })
          .catch(function () {
            done(false);
          });
      } else {
        done(true);
      }
    });
  }

  function speakPronunciation(text, options) {
    const cleaned = String(text || '').trim();
    if (!cleaned) return Promise.resolve(false);

    const opts = options || {};
    const accent = String(opts.accent || 'us').toLowerCase() === 'uk' ? 'uk' : 'us';
    const rate = typeof opts.rate === 'number' && opts.rate > 0 ? opts.rate : 1.0;
    const browserRate = rate < 0.9 ? rate : 0.94;
    const explicitUrl = String(opts.audioUrl || '').trim();

    if (/\s/.test(cleaned) || !/^[a-z0-9'-]+$/i.test(cleaned)) {
      return Promise.resolve(speakWithBrowser(cleaned, { accent: accent, rate: browserRate }));
    }

    if (explicitUrl) {
      return playAudioUrl(explicitUrl, rate).then(function (ok) {
        if (ok) return true;
        return speakWithBrowser(cleaned, { accent: accent, rate: browserRate });
      });
    }

    const key = normalizeTermKey(cleaned);
    const cacheMap = accent === 'uk' ? ukAudioUrlCache : audioUrlCache;
    if (cacheMap.has(key)) {
      const cached = cacheMap.get(key);
      if (cached) {
        return playAudioUrl(cached, rate).then(function (ok) {
          if (ok) return true;
          return speakWithBrowser(cleaned, { accent: accent, rate: browserRate });
        });
      }
      return Promise.resolve(speakWithBrowser(cleaned, { accent: accent, rate: browserRate }));
    }

    return lookupOnlineUsAudio(cleaned).then(function () {
      const url = cacheMap.get(key);
      if (url) {
        return playAudioUrl(url, rate).then(function (ok) {
          if (ok) return true;
          return speakWithBrowser(cleaned, { accent: accent, rate: browserRate });
        });
      }
      return speakWithBrowser(cleaned, { accent: accent, rate: browserRate });
    });
  }

  function speakSentence(sentence, options) {
    const cleaned = String(sentence || '').trim();
    if (!cleaned) return false;
    const opts = options || {};
    return speakWithBrowser(cleaned, {
      accent: opts.accent || 'us',
      rate: typeof opts.rate === 'number' ? opts.rate : 0.92
    });
  }

  /**
   * Tải trước link âm thanh giọng Anh-Mỹ cho từ sắp phát để khi lật thẻ / trả lời phát tức thì.
   */
  function prefetch(card, audioSource) {
    if (!card || !card.term) return;
    if (audioSource === 'browser') return;
    if (card.audioUrl && String(card.audioUrl).trim()) return;
    lookupOnlineUsAudio(card.term);
  }

  /**
   * Phát âm tiếng Anh giọng Anh-Mỹ (en-US):
   * 1. Nếu thẻ có link MP3 riêng (ví dụ link từ Oxford) -> phát trực tiếp.
   * 2. Nếu nguồn là 'auto' -> ưu tiên file giọng người thật Anh-Mỹ online (đã cache hoặc tra nhanh).
   * 3. Tự động dự phòng sang giọng đọc en-US tích hợp sẵn trên trình duyệt (chạy được cả offline & cụm từ).
   */
  function speakCard(cardOrTerm, options) {
    const opts = options || {};
    const term = typeof cardOrTerm === 'string' ? cardOrTerm : (cardOrTerm && cardOrTerm.term) || '';
    const customUrl =
      typeof cardOrTerm === 'object' && cardOrTerm && cardOrTerm.audioUrl
        ? String(cardOrTerm.audioUrl).trim()
        : '';
    const source = opts.audioSource || 'auto';

    if (!String(term).trim()) return Promise.resolve(false);

    if (customUrl) {
      return playAudioUrl(customUrl).then(function (ok) {
        if (ok) return true;
        return speakWithBrowserUs(term);
      });
    }

    if (source === 'browser') {
      return Promise.resolve(speakWithBrowserUs(term));
    }

    const key = normalizeTermKey(term);
    if (audioUrlCache.has(key)) {
      const cachedUrl = audioUrlCache.get(key);
      if (cachedUrl) {
        return playAudioUrl(cachedUrl).then(function (ok) {
          if (ok) return true;
          return speakWithBrowserUs(term);
        });
      }
      return Promise.resolve(speakWithBrowserUs(term));
    }

    return lookupOnlineUsAudio(term).then(function (url) {
      if (url) {
        return playAudioUrl(url).then(function (ok) {
          if (ok) return true;
          return speakWithBrowserUs(term);
        });
      }
      return speakWithBrowserUs(term);
    });
  }

  function getCachedTranslation(englishText) {
    const key = String(englishText || '').trim();
    if (!key) return null;
    return translationCache.has(key) ? translationCache.get(key) : null;
  }

  /**
   * Dịch nhanh câu ví dụ tiếng Anh sang tiếng Việt (có cache trong phiên) khi thẻ chưa tự nhập câu dịch.
   */
  function translateEnToVi(englishText) {
    const key = String(englishText || '').trim();
    if (!key) return Promise.resolve(null);
    if (translationCache.has(key)) {
      return Promise.resolve(translationCache.get(key));
    }
    if (typeof global.fetch !== 'function') {
      return Promise.resolve(null);
    }
    if (inflightTranslations.has(key)) {
      return inflightTranslations.get(key);
    }

    const endpoint =
      'https://api.mymemory.translated.net/get?q=' +
      encodeURIComponent(key) +
      '&langpair=en|vi';

    const controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
    const timer = controller
      ? setTimeout(function () {
          try { controller.abort(); } catch (e) { /* ignore */ }
        }, 3000)
      : null;

    const promise = global
      .fetch(endpoint, controller ? { signal: controller.signal } : undefined)
      .then(function (res) {
        if (!res.ok) return null;
        return res.json();
      })
      .then(function (data) {
        const translated =
          data && data.responseData && typeof data.responseData.translatedText === 'string'
            ? data.responseData.translatedText.trim()
            : '';
        if (translated && translated.toLowerCase() !== key.toLowerCase()) {
          translationCache.set(key, translated);
          return translated;
        }
        translationCache.set(key, null);
        return null;
      })
      .catch(function () {
        return null;
      })
      .finally(function () {
        if (timer) clearTimeout(timer);
        inflightTranslations.delete(key);
      });

    inflightTranslations.set(key, promise);
    return promise;
  }

  MyVocab.Audio = {
    prefetch: prefetch,
    speakCard: speakCard,
    speakPronunciation: speakPronunciation,
    speakSentence: speakSentence,
    stop: stop,
    getOxfordUrl: getOxfordUrl,
    getCachedTranslation: getCachedTranslation,
    translateEnToVi: translateEnToVi
  };
})(window);
