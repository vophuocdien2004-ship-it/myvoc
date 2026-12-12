(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});

  const GEMINI_CONFIG_KEY = 'myvocab_reader_gemini_v1';
  const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

  const POS_VI_MAP = {
    noun: 'Danh từ',
    verb: 'Động từ',
    adjective: 'Tính từ',
    adverb: 'Trạng từ',
    preposition: 'Giới từ',
    conjunction: 'Liên từ',
    pronoun: 'Đại từ',
    interjection: 'Thán từ',
    exclamation: 'Thán từ',
    determiner: 'Từ hạn định',
    article: 'Mạo từ',
    abbreviation: 'Viết tắt',
    'phrasal verb': 'Cụm động từ',
    idiom: 'Thành ngữ',
    phrase: 'Cụm từ'
  };

  const IRREGULAR_LEMMAS = {
    am: 'be', is: 'be', are: 'be', was: 'be', were: 'be', been: 'be',
    had: 'have', has: 'have', did: 'do', done: 'do', does: 'do',
    went: 'go', gone: 'go', goes: 'go', came: 'come', saw: 'see', seen: 'see',
    took: 'take', taken: 'take', gave: 'give', given: 'give', made: 'make',
    knew: 'know', known: 'know', thought: 'think', got: 'get', gotten: 'get',
    found: 'find', told: 'tell', became: 'become', showed: 'show', shown: 'show',
    left: 'leave', felt: 'feel', put: 'put', brought: 'bring', began: 'begin',
    begun: 'begin', kept: 'keep', held: 'hold', wrote: 'write', written: 'write',
    stood: 'stand', heard: 'hear', let: 'let', meant: 'mean', set: 'set',
    met: 'meet', ran: 'run', paid: 'pay', sat: 'sit', spoke: 'speak',
    spoken: 'speak', lay: 'lie', lain: 'lie', led: 'lead', read: 'read',
    grew: 'grow', grown: 'grow', lost: 'lose', fell: 'fall', fallen: 'fall',
    sent: 'send', built: 'build', understood: 'understand', drew: 'draw',
    drawn: 'draw', broke: 'break', broken: 'break', spent: 'spend', cut: 'cut',
    rose: 'rise', risen: 'rise', drove: 'drive', driven: 'drive', bought: 'buy',
    wore: 'wear', worn: 'wear', chose: 'choose', chosen: 'choose', sought: 'seek',
    taught: 'teach', caught: 'catch', fought: 'fight', ate: 'eat', eaten: 'eat',
    drank: 'drink', drunk: 'drink', sang: 'sing', sung: 'sing', swam: 'swim',
    swum: 'swim', flew: 'fly', flown: 'fly', threw: 'throw', thrown: 'throw',
    blew: 'blow', blown: 'blow', forgot: 'forget', forgotten: 'forget',
    hid: 'hide', hidden: 'hide', bit: 'bite', bitten: 'bite', tore: 'tear',
    torn: 'tear', bore: 'bear', borne: 'bear', swore: 'swear', sworn: 'swear',
    slept: 'sleep', dealt: 'deal', fed: 'feed', fled: 'flee', sold: 'sell',
    said: 'say', children: 'child', men: 'man', women: 'woman', feet: 'foot',
    teeth: 'tooth', mice: 'mouse', people: 'person', better: 'good', best: 'good',
    worse: 'bad', worst: 'bad', further: 'far', furthest: 'far', mice: 'mouse'
  };

  const memoryCache = new Map();

  function loadGeminiConfig() {
    try {
      const raw = global.localStorage.getItem(GEMINI_CONFIG_KEY);
      if (!raw) return { apiKey: '', model: DEFAULT_GEMINI_MODEL };
      const parsed = JSON.parse(raw);
      return {
        apiKey: String((parsed && parsed.apiKey) || '').trim(),
        model: String((parsed && parsed.model) || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL
      };
    } catch (e) {
      return { apiKey: '', model: DEFAULT_GEMINI_MODEL };
    }
  }

  function saveGeminiConfig(cfg) {
    const clean = {
      apiKey: String((cfg && cfg.apiKey) || '').trim(),
      model: String((cfg && cfg.model) || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL
    };
    try {
      global.localStorage.setItem(GEMINI_CONFIG_KEY, JSON.stringify(clean));
    } catch (e) {
      // ignore
    }
    return clean;
  }

  function clearGeminiConfig() {
    try {
      global.localStorage.removeItem(GEMINI_CONFIG_KEY);
    } catch (e) {
      // ignore
    }
    return { apiKey: '', model: DEFAULT_GEMINI_MODEL };
  }

  function hasGeminiKey() {
    return Boolean(loadGeminiConfig().apiKey);
  }

  function translatePosLabel(pos) {
    const key = String(pos || '').trim().toLowerCase();
    return POS_VI_MAP[key] || (pos ? String(pos) : 'Khác');
  }

  function cleanWord(raw) {
    return String(raw || '')
      .replace(/[\u2018\u2019\u2032]/g, "'")
      .replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '')
      .trim();
  }

  function generateLemmaCandidates(word) {
    const w = cleanWord(word).toLowerCase();
    if (!w) return [];
    const list = [w];
    function add(cand) {
      if (cand && cand.length >= 2 && list.indexOf(cand) === -1) {
        list.push(cand);
      }
    }

    if (IRREGULAR_LEMMAS[w]) {
      add(IRREGULAR_LEMMAS[w]);
    }
    if (w.endsWith("'s") || w.endsWith("’s")) {
      add(w.slice(0, -2));
    }
    if (w.endsWith('ies') && w.length > 4) add(w.slice(0, -3) + 'y');
    if (w.endsWith('ves') && w.length > 4) {
      add(w.slice(0, -3) + 'f');
      add(w.slice(0, -3) + 'fe');
    }
    if (w.endsWith('es') && w.length > 3) add(w.slice(0, -2));
    if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) add(w.slice(0, -1));

    if (w.endsWith('ied') && w.length > 4) add(w.slice(0, -3) + 'y');
    if (w.endsWith('ed') && w.length > 4) {
      const stem = w.slice(0, -2);
      add(stem);
      add(stem + 'e');
      if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
        add(stem.slice(0, -1));
      }
    }
    if (w.endsWith('ing') && w.length > 5) {
      const stem = w.slice(0, -3);
      add(stem);
      add(stem + 'e');
      if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
        add(stem.slice(0, -1));
      }
    }
    if (w.endsWith('ier') && w.length > 4) add(w.slice(0, -3) + 'y');
    if (w.endsWith('iest') && w.length > 5) add(w.slice(0, -4) + 'y');
    if (w.endsWith('er') && w.length > 4) {
      add(w.slice(0, -2));
      add(w.slice(0, -1));
    }
    if (w.endsWith('est') && w.length > 5) {
      add(w.slice(0, -3));
      add(w.slice(0, -2));
    }
    return list;
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    const controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
    const timer = controller
      ? setTimeout(function () {
          try { controller.abort(); } catch (e) { /* ignore */ }
        }, timeoutMs || 6500)
      : null;

    const opts = Object.assign({}, options || {});
    if (controller) opts.signal = controller.signal;

    return global
      .fetch(url, opts)
      .finally(function () {
        if (timer) clearTimeout(timer);
      });
  }

  /**
   * Dịch Anh -> Việt miễn phí qua Google Translate gtx endpoint (có bảng từ loại dt=bd),
   * tự động fallback sang MyMemory API nếu cần.
   */
  function fetchGoogleTranslateEnVi(text, includeDict) {
    const cleaned = String(text || '').trim();
    if (!cleaned) return Promise.resolve({ text: '', dict: [] });

    const params = includeDict
      ? 'client=gtx&sl=en&tl=vi&dt=t&dt=bd&q='
      : 'client=gtx&sl=en&tl=vi&dt=t&q=';
    const url = 'https://translate.googleapis.com/translate_a/single?' + params + encodeURIComponent(cleaned);

    return fetchWithTimeout(url, { method: 'GET' }, 5000)
      .then(function (res) {
        if (!res.ok) throw new Error('GT HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        let translated = '';
        if (Array.isArray(data) && Array.isArray(data[0])) {
          translated = data[0]
            .map(function (seg) { return Array.isArray(seg) && seg[0] ? String(seg[0]) : ''; })
            .join('')
            .trim();
        }
        const dictGroups = [];
        if (includeDict && Array.isArray(data) && Array.isArray(data[1])) {
          data[1].forEach(function (group) {
            if (!Array.isArray(group) || !group[0]) return;
            const pos = String(group[0]).toLowerCase();
            const terms = Array.isArray(group[1]) ? group[1].map(String).filter(Boolean) : [];
            const reverseHints = [];
            if (Array.isArray(group[2])) {
              group[2].slice(0, 6).forEach(function (row) {
                if (Array.isArray(row) && row[0]) {
                  reverseHints.push({
                    vi: String(row[0]),
                    enSynonyms: Array.isArray(row[1]) ? row[1].map(String).slice(0, 4) : []
                  });
                }
              });
            }
            if (terms.length > 0) {
              dictGroups.push({
                pos: pos,
                posVi: translatePosLabel(pos),
                terms: terms.slice(0, 8),
                details: reverseHints
              });
            }
          });
        }
        return { text: translated, dict: dictGroups };
      })
      .catch(function () {
        if (MyVocab.Audio && typeof MyVocab.Audio.translateEnToVi === 'function') {
          return MyVocab.Audio.translateEnToVi(cleaned).then(function (vi) {
            return { text: vi || '', dict: [] };
          });
        }
        return { text: '', dict: [] };
      });
  }

  function batchTranslateEnToVi(texts) {
    const cleanList = texts.map(function (t) { return String(t || '').trim(); });
    const nonEmptyIndices = [];
    const payloadParts = [];
    cleanList.forEach(function (t, idx) {
      if (t) {
        nonEmptyIndices.push(idx);
        payloadParts.push(t.replace(/\n+/g, ' '));
      }
    });
    if (payloadParts.length === 0) {
      return Promise.resolve(cleanList.map(function () { return ''; }));
    }

    const joined = payloadParts.join('\n');
    return fetchGoogleTranslateEnVi(joined, false).then(function (res) {
      const out = cleanList.map(function () { return ''; });
      if (!res.text) return out;
      const lines = res.text.split(/\r?\n/);
      if (lines.length === payloadParts.length) {
        nonEmptyIndices.forEach(function (origIdx, i) {
          out[origIdx] = String(lines[i] || '').trim();
        });
        return out;
      }
      // Fallback: nếu số dòng lệch, dịch từng câu nhỏ (tối đa 4 câu)
      return Promise.all(
        nonEmptyIndices.slice(0, 4).map(function (origIdx) {
          return fetchGoogleTranslateEnVi(cleanList[origIdx], false).then(function (r) {
            out[origIdx] = r.text || '';
          });
        })
      ).then(function () { return out; });
    });
  }

  function fetchDictionaryApiRaw(word) {
    const candidates = generateLemmaCandidates(word);
    let idx = 0;

    function tryNext() {
      if (idx >= candidates.length) return Promise.resolve(null);
      const cand = candidates[idx++];
      const url = 'https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(cand);
      return fetchWithTimeout(url, { method: 'GET' }, 4500)
        .then(function (res) {
          if (!res.ok) return null;
          return res.json();
        })
        .then(function (json) {
          if (Array.isArray(json) && json.length > 0) {
            return { matchedWord: cand, entries: json };
          }
          return tryNext();
        })
        .catch(function () {
          return tryNext();
        });
    }

    return tryNext();
  }

  function fetchDatamuseSynonyms(word) {
    const w = cleanWord(word).toLowerCase();
    if (!w || /\s/.test(w)) return Promise.resolve([]);
    const url = 'https://api.datamuse.com/words?rel_syn=' + encodeURIComponent(w) + '&max=8';
    return fetchWithTimeout(url, { method: 'GET' }, 3500)
      .then(function (res) {
        if (!res.ok) return [];
        return res.json();
      })
      .then(function (arr) {
        if (!Array.isArray(arr)) return [];
        return arr
          .map(function (item) { return item && item.word ? String(item.word).trim() : ''; })
          .filter(Boolean)
          .slice(0, 8);
      })
      .catch(function () { return []; });
  }

  function parseDictionaryEntries(rawResult) {
    if (!rawResult || !Array.isArray(rawResult.entries)) return null;
    let phoneticUs = '';
    let phoneticUk = '';
    let phoneticFallback = '';
    let audioUs = '';
    let audioUk = '';

    const meaningsByPos = new Map();
    const synonymSet = new Set();
    const antonymSet = new Set();

    rawResult.entries.forEach(function (entry) {
      if (entry.phonetic && !phoneticFallback) {
        phoneticFallback = String(entry.phonetic).trim();
      }
      const phonetics = Array.isArray(entry.phonetics) ? entry.phonetics : [];
      phonetics.forEach(function (p) {
        const text = String((p && p.text) || '').trim();
        const audio = String((p && p.audio) || '').trim();
        if (text && !phoneticFallback) phoneticFallback = text;
        if (audio) {
          if (/[-_]us[-_.]/i.test(audio) || /\/us\//i.test(audio)) {
            if (!audioUs) audioUs = audio;
            if (text && !phoneticUs) phoneticUs = text;
          } else if (/[-_]uk[-_.]/i.test(audio) || /[-_]gb[-_.]/i.test(audio) || /\/uk\//i.test(audio)) {
            if (!audioUk) audioUk = audio;
            if (text && !phoneticUk) phoneticUk = text;
          } else if (!audioUs) {
            audioUs = audio;
          }
        }
      });

      const meanings = Array.isArray(entry.meanings) ? entry.meanings : [];
      meanings.forEach(function (m) {
        const pos = String(m.partOfSpeech || 'other').toLowerCase();
        if (!meaningsByPos.has(pos)) {
          meaningsByPos.set(pos, {
            pos: pos,
            posVi: translatePosLabel(pos),
            definitions: []
          });
        }
        const bucket = meaningsByPos.get(pos);

        if (Array.isArray(m.synonyms)) {
          m.synonyms.forEach(function (s) { if (s) synonymSet.add(String(s).trim()); });
        }
        if (Array.isArray(m.antonyms)) {
          m.antonyms.forEach(function (a) { if (a) antonymSet.add(String(a).trim()); });
        }

        const defs = Array.isArray(m.definitions) ? m.definitions : [];
        defs.forEach(function (d) {
          if (bucket.definitions.length >= 3) return;
          if (!d || !d.definition) return;
          bucket.definitions.push({
            en: String(d.definition).trim(),
            vi: '',
            exampleEn: d.example ? String(d.example).trim() : '',
            exampleVi: ''
          });
          if (Array.isArray(d.synonyms)) {
            d.synonyms.forEach(function (s) { if (s) synonymSet.add(String(s).trim()); });
          }
          if (Array.isArray(d.antonyms)) {
            d.antonyms.forEach(function (a) { if (a) antonymSet.add(String(a).trim()); });
          }
        });
      });
    });

    return {
      lemma: rawResult.matchedWord,
      phonetic: phoneticUs || phoneticFallback || phoneticUk || '',
      phoneticUk: phoneticUk && phoneticUk !== phoneticUs ? phoneticUk : '',
      audioUs: audioUs,
      audioUk: audioUk,
      meanings: Array.from(meaningsByPos.values()),
      synonyms: Array.from(synonymSet).slice(0, 10),
      antonyms: Array.from(antonymSet).slice(0, 8)
    };
  }

  /**
   * Tra từ miễn phí (không cần API key): DictionaryAPI + Google Translate (dt=bd) + Datamuse.
   */
  function lookupFree(word, contextSentence) {
    const surface = String(word || '').trim();
    const isPhrase = /\s/.test(surface);
    const lookupKey = isPhrase ? surface.toLowerCase() : cleanWord(surface).toLowerCase();

    if (!lookupKey) {
      return Promise.reject(new Error('Từ cần tra không hợp lệ.'));
    }

    const dictPromise = isPhrase ? Promise.resolve(null) : fetchDictionaryApiRaw(lookupKey);
    const gtPromise = fetchGoogleTranslateEnVi(surface, !isPhrase);

    return Promise.all([dictPromise, gtPromise]).then(function (results) {
      const parsedDict = parseDictionaryEntries(results[0]);
      const gt = results[1] || { text: '', dict: [] };
      const lemma = (parsedDict && parsedDict.lemma) || lookupKey;

      // Bổ sung từ đồng nghĩa từ bảng từ điển Google Translate + Datamuse nếu thiếu
      const synSet = new Set(parsedDict ? parsedDict.synonyms : []);
      gt.dict.forEach(function (g) {
        (g.details || []).forEach(function (d) {
          (d.enSynonyms || []).forEach(function (s) {
            if (s && s.toLowerCase() !== lemma.toLowerCase()) synSet.add(s);
          });
        });
      });

      const datamusePromise =
        !isPhrase && synSet.size < 4 ? fetchDatamuseSynonyms(lemma) : Promise.resolve([]);

      // Gộp các nhóm nghĩa theo từ loại
      const meanings = [];
      const gtByPos = new Map();
      gt.dict.forEach(function (g) {
        gtByPos.set(g.pos, g);
      });

      if (parsedDict && parsedDict.meanings.length > 0) {
        parsedDict.meanings.forEach(function (m) {
          const gtGroup = gtByPos.get(m.pos);
          meanings.push({
            pos: m.pos,
            posVi: m.posVi,
            viSummary: gtGroup ? gtGroup.terms.slice(0, 5).join(', ') : '',
            definitions: m.definitions
          });
          if (gtGroup) gtByPos.delete(m.pos);
        });
      }

      // Thêm các từ loại còn lại mà Google Translate có nhưng Dictionary API không có
      gtByPos.forEach(function (g) {
        meanings.push({
          pos: g.pos,
          posVi: g.posVi,
          viSummary: g.terms.slice(0, 6).join(', '),
          definitions: []
        });
      });

      // Dịch hàng loạt tối đa 4 định nghĩa tiếng Anh và 3 câu ví dụ sang tiếng Việt
      const textsToTranslate = [];
      const targets = [];

      meanings.forEach(function (m) {
        m.definitions.slice(0, 2).forEach(function (def) {
          if (textsToTranslate.length < 6 && def.en) {
            textsToTranslate.push(def.en);
            targets.push({ obj: def, field: 'vi' });
          }
          if (textsToTranslate.length < 9 && def.exampleEn) {
            textsToTranslate.push(def.exampleEn);
            targets.push({ obj: def, field: 'exampleVi' });
          }
        });
      });

      return Promise.all([
        datamusePromise,
        batchTranslateEnToVi(textsToTranslate)
      ]).then(function (extra) {
        const extraSyns = extra[0] || [];
        const translatedList = extra[1] || [];

        extraSyns.forEach(function (s) {
          if (s && s.toLowerCase() !== lemma.toLowerCase()) synSet.add(s);
        });

        targets.forEach(function (t, i) {
          if (translatedList[i]) {
            t.obj[t.field] = translatedList[i];
          }
        });

        const primaryMeaningVi =
          gt.text ||
          (meanings[0] && (meanings[0].viSummary || (meanings[0].definitions[0] && meanings[0].definitions[0].vi))) ||
          '';

        if (!primaryMeaningVi && meanings.length === 0) {
          throw new Error('Không tìm thấy dữ liệu từ điển cho "' + surface + '". Hãy kiểm tra kết nối mạng.');
        }

        return {
          word: surface,
          lemma: lemma,
          isPhrase: isPhrase,
          source: 'free',
          phonetic: (parsedDict && parsedDict.phonetic) || '',
          phoneticUk: (parsedDict && parsedDict.phoneticUk) || '',
          audioUs: (parsedDict && parsedDict.audioUs) || '',
          audioUk: (parsedDict && parsedDict.audioUk) || '',
          primaryMeaningVi: primaryMeaningVi,
          contextMeaningVi: '',
          sentenceEn: contextSentence || '',
          sentenceTranslationVi: '',
          meanings: meanings,
          synonyms: Array.from(synSet).slice(0, 10),
          antonyms: parsedDict ? parsedDict.antonyms : [],
          noteVi: ''
        };
      });
    });
  }

  /**
   * Tra từ bằng Gemini API (dịch sát ngữ cảnh câu đang đọc, đầy đủ IPA, từ loại, ví dụ, đồng nghĩa).
   */
  function lookupWithGemini(word, contextSentence, geminiCfg) {
    const surface = String(word || '').trim();
    const isPhrase = /\s/.test(surface);
    const model = geminiCfg.model || DEFAULT_GEMINI_MODEL;
    const endpoint =
      'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(model) +
      ':generateContent?key=' +
      encodeURIComponent(geminiCfg.apiKey);

    const prompt = [
      'Bạn là từ điển Anh–Việt chuyên nghiệp cho người Việt đọc sách tiếng Anh.',
      'Hãy giải thích chính xác từ/cụm từ sau đây bằng tiếng Việt tự nhiên, súc tích.',
      'Từ/cụm từ: "' + surface + '"',
      contextSentence ? 'Câu ngữ cảnh trong sách: "' + contextSentence + '"' : '',
      'Trả về DUY NHẤT một JSON object hợp lệ theo schema sau:',
      '{',
      '  "lemma": "dạng nguyên thể tiếng Anh (chữ thường)",',
      '  "phonetic": "phiên âm IPA chuẩn Anh-Mỹ, ví dụ /rɪˈzɪl.jənt/",',
      '  "phoneticUk": "phiên âm IPA Anh-Anh nếu khác rõ rệt, không thì rỗng",',
      '  "contextMeaningVi": "nghĩa tiếng Việt sát nhất trong câu ngữ cảnh (ngắn gọn, tự nhiên)",',
      '  "sentenceTranslationVi": "bản dịch tiếng Việt mượt mà của câu ngữ cảnh (nếu có câu ngữ cảnh, không thì rỗng)",',
      '  "primaryMeaningVi": "2-4 nghĩa tiếng Việt phổ biến nhất, cách nhau bởi dấu phẩy",',
      '  "meanings": [',
      '    {',
      '      "pos": "noun|verb|adjective|adverb|preposition|conjunction|phrasal verb|idiom|phrase",',
      '      "posVi": "Danh từ|Động từ|Tính từ|...",',
      '      "viSummary": "các nghĩa tiếng Việt của từ loại này",',
      '      "definitions": [',
      '        { "vi": "giải thích tiếng Việt ngắn gọn", "en": "short English gloss", "exampleEn": "1 câu ví dụ tiếng Anh tự nhiên", "exampleVi": "dịch tiếng Việt câu ví dụ đó" }',
      '      ]',
      '    }',
      '  ],',
      '  "synonyms": ["tối đa 6 từ đồng nghĩa tiếng Anh"],',
      '  "antonyms": ["tối đa 4 từ trái nghĩa tiếng Anh nếu có"],',
      '  "noteVi": "ghi chú ngắn về sắc thái, giới từ đi kèm hoặc collocation (nếu hữu ích, không thì rỗng)"',
      '}'
    ].filter(Boolean).join('\n');

    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.2
      }
    };

    const audioLookupPromise = !isPhrase
      ? fetchDictionaryApiRaw(surface).then(parseDictionaryEntries).catch(function () { return null; })
      : Promise.resolve(null);

    const geminiPromise = fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      },
      12000
    ).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok) {
          const errMsg = (data && data.error && data.error.message) || ('Gemini HTTP ' + res.status);
          throw new Error(errMsg);
        }
        const text =
          data &&
          data.candidates &&
          data.candidates[0] &&
          data.candidates[0].content &&
          data.candidates[0].content.parts &&
          data.candidates[0].content.parts[0] &&
          data.candidates[0].content.parts[0].text;
        if (!text) throw new Error('Gemini không trả về nội dung.');
        const cleanJson = String(text).replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
        return JSON.parse(cleanJson);
      });
    });

    return Promise.all([geminiPromise, audioLookupPromise]).then(function (results) {
      const g = results[0] || {};
      const audioInfo = results[1] || null;
      const meanings = Array.isArray(g.meanings)
        ? g.meanings.slice(0, 4).map(function (m) {
            return {
              pos: String(m.pos || 'other').toLowerCase(),
              posVi: String(m.posVi || translatePosLabel(m.pos)),
              viSummary: String(m.viSummary || '').trim(),
              definitions: Array.isArray(m.definitions)
                ? m.definitions.slice(0, 2).map(function (d) {
                    return {
                      vi: String(d.vi || '').trim(),
                      en: String(d.en || '').trim(),
                      exampleEn: String(d.exampleEn || '').trim(),
                      exampleVi: String(d.exampleVi || '').trim()
                    };
                  })
                : []
            };
          })
        : [];

      return {
        word: surface,
        lemma: String(g.lemma || surface).trim().toLowerCase(),
        isPhrase: isPhrase,
        source: 'gemini',
        phonetic: String(g.phonetic || (audioInfo && audioInfo.phonetic) || '').trim(),
        phoneticUk: String(g.phoneticUk || (audioInfo && audioInfo.phoneticUk) || '').trim(),
        audioUs: (audioInfo && audioInfo.audioUs) || '',
        audioUk: (audioInfo && audioInfo.audioUk) || '',
        primaryMeaningVi: String(g.primaryMeaningVi || g.contextMeaningVi || '').trim(),
        contextMeaningVi: String(g.contextMeaningVi || '').trim(),
        sentenceEn: contextSentence || '',
        sentenceTranslationVi: String(g.sentenceTranslationVi || '').trim(),
        meanings: meanings,
        synonyms: Array.isArray(g.synonyms) ? g.synonyms.map(String).filter(Boolean).slice(0, 8) : [],
        antonyms: Array.isArray(g.antonyms) ? g.antonyms.map(String).filter(Boolean).slice(0, 6) : [],
        noteVi: String(g.noteVi || '').trim()
      };
    });
  }

  /**
   * Điểm gọi chính: kết hợp Cache IndexedDB -> Gemini (nếu có key) -> Free API.
   */
  function lookup(word, options) {
    const opts = options || {};
    const surface = String(word || '').trim();
    const isPhrase = /\s/.test(surface);
    const cleaned = isPhrase ? surface.replace(/\s+/g, ' ') : cleanWord(surface);
    if (!cleaned) {
      return Promise.reject(new Error('Hãy chọn một từ tiếng Anh hợp lệ.'));
    }

    const contextSentence = String(opts.contextSentence || '').trim().slice(0, 420);
    const geminiCfg = loadGeminiConfig();
    const useGemini = Boolean(geminiCfg.apiKey) && opts.mode !== 'free';
    const ctxHash = useGemini && contextSentence ? '_' + contextSentence.slice(0, 48).toLowerCase() : '';
    const cacheKey = (useGemini ? 'ai:' : 'free:') + cleaned.toLowerCase() + ctxHash;

    if (!opts.bypassCache && memoryCache.has(cacheKey)) {
      return Promise.resolve(memoryCache.get(cacheKey));
    }

    const dbRead =
      !opts.bypassCache && MyVocab.ReaderDB
        ? MyVocab.ReaderDB.getDictCache(cacheKey)
        : Promise.resolve(null);

    return dbRead.then(function (cached) {
      if (cached) {
        memoryCache.set(cacheKey, cached);
        return cached;
      }

      if (useGemini) {
        return lookupWithGemini(cleaned, contextSentence, geminiCfg)
          .then(function (res) {
            memoryCache.set(cacheKey, res);
            if (MyVocab.ReaderDB) MyVocab.ReaderDB.setDictCache(cacheKey, res);
            return res;
          })
          .catch(function (geminiErr) {
            return lookupFree(cleaned, contextSentence).then(function (freeRes) {
              freeRes.fallbackNotice = 'Gemini tạm lỗi (' + (geminiErr.message || 'kết nối') + '), đã dùng nguồn miễn phí.';
              memoryCache.set('free:' + cleaned.toLowerCase(), freeRes);
              if (MyVocab.ReaderDB) MyVocab.ReaderDB.setDictCache('free:' + cleaned.toLowerCase(), freeRes);
              return freeRes;
            });
          });
      }

      return lookupFree(cleaned, contextSentence).then(function (res) {
        memoryCache.set(cacheKey, res);
        if (MyVocab.ReaderDB) MyVocab.ReaderDB.setDictCache(cacheKey, res);
        return res;
      });
    });
  }

  function translateSentence(sentence) {
    const cleaned = String(sentence || '').trim();
    if (!cleaned) return Promise.resolve('');
    const geminiCfg = loadGeminiConfig();

    if (geminiCfg.apiKey) {
      const endpoint =
        'https://generativelanguage.googleapis.com/v1beta/models/' +
        encodeURIComponent(geminiCfg.model || DEFAULT_GEMINI_MODEL) +
        ':generateContent?key=' +
        encodeURIComponent(geminiCfg.apiKey);

      return fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text:
                      'Dịch câu tiếng Anh sau sang tiếng Việt tự nhiên, sát nghĩa văn cảnh. Chỉ trả về đúng bản dịch tiếng Việt, không thêm lời giải thích:\n' +
                      cleaned
                  }
                ]
              }
            ],
            generationConfig: { temperature: 0.2 }
          })
        },
        10000
      )
        .then(function (res) {
          if (!res.ok) throw new Error('Gemini HTTP ' + res.status);
          return res.json();
        })
        .then(function (data) {
          const text =
            data &&
            data.candidates &&
            data.candidates[0] &&
            data.candidates[0].content &&
            data.candidates[0].content.parts &&
            data.candidates[0].content.parts[0] &&
            data.candidates[0].content.parts[0].text;
          return text ? String(text).trim() : '';
        })
        .catch(function () {
          return fetchGoogleTranslateEnVi(cleaned, false).then(function (r) { return r.text || ''; });
        });
    }

    return fetchGoogleTranslateEnVi(cleaned, false).then(function (r) { return r.text || ''; });
  }

  function testGeminiKey(apiKey, model) {
    const cleanKey = String(apiKey || '').trim();
    const m = String(model || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
    if (!cleanKey) return Promise.reject(new Error('Vui lòng nhập Gemini API Key.'));

    const endpoint =
      'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(m) +
      ':generateContent?key=' +
      encodeURIComponent(cleanKey);

    return fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Reply with OK' }] }],
          generationConfig: { maxOutputTokens: 8 }
        })
      },
      10000
    ).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok) {
          const msg = (data && data.error && data.error.message) || ('HTTP ' + res.status);
          throw new Error('Key không hợp lệ hoặc lỗi model: ' + msg);
        }
        return true;
      });
    });
  }

  MyVocab.ReaderDict = {
    DEFAULT_GEMINI_MODEL: DEFAULT_GEMINI_MODEL,
    POS_VI_MAP: POS_VI_MAP,
    cleanWord: cleanWord,
    translatePosLabel: translatePosLabel,
    loadGeminiConfig: loadGeminiConfig,
    saveGeminiConfig: saveGeminiConfig,
    clearGeminiConfig: clearGeminiConfig,
    hasGeminiKey: hasGeminiKey,
    testGeminiKey: testGeminiKey,
    lookup: lookup,
    translateSentence: translateSentence
  };
})(window);
