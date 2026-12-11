(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});
  const STORAGE_KEY = 'myvocab_data_v1';

  const COLUMN_FIELD_OPTIONS = [
    { value: 'term', label: 'Từ / Cụm từ *' },
    { value: 'phonetic', label: 'Phát âm / Phiên âm' },
    { value: 'meaning', label: 'Nghĩa / Định nghĩa *' },
    { value: 'example', label: 'Câu ví dụ' },
    { value: 'exampleVi', label: 'Dịch ví dụ (Tiếng Việt)' },
    { value: 'note', label: 'Loại từ / Ghi chú' },
    { value: 'synonyms', label: 'Từ đồng nghĩa' },
    { value: 'ignore', label: '— Bỏ qua cột này —' }
  ];

  const COLUMN_PRESETS = {
    default: ['term', 'phonetic', 'meaning', 'example', 'note', 'synonyms'],
    oxford5: ['term', 'phonetic', 'meaning', 'note', 'example'],
    oxford6: ['term', 'meaning', 'phonetic', 'note', 'example', 'synonyms']
  };

  function sanitizeState(raw) {
    if (!raw || typeof raw !== 'object') {
      return MyVocab.Data.createSampleState();
    }

    const decks = Array.isArray(raw.decks)
      ? raw.decks
          .filter(function (d) {
            return d && typeof d === 'object' && String(d.name || '').trim();
          })
          .map(function (d) {
            return MyVocab.Data.createDeck(d);
          })
      : [];

    const deckIds = new Set(decks.map(function (d) { return d.id; }));
    const sampleSynonyms = (MyVocab.Data && MyVocab.Data.SAMPLE_SYNONYMS_MAP) || {};
    const sampleExampleVi = (MyVocab.Data && MyVocab.Data.SAMPLE_EXAMPLE_VI_MAP) || {};

    const cards = Array.isArray(raw.cards)
      ? raw.cards
          .filter(function (c) {
            return (
              c &&
              typeof c === 'object' &&
              deckIds.has(c.deckId) &&
              String(c.term || '').trim() &&
              String(c.meaning || '').trim()
            );
          })
          .map(function (c) {
            const card = MyVocab.Data.createCard(c);
            if (!card.synonyms && sampleSynonyms[card.id]) {
              card.synonyms = sampleSynonyms[card.id];
            }
            if (!card.exampleVi && sampleExampleVi[card.id]) {
              card.exampleVi = sampleExampleVi[card.id];
            }
            return card;
          })
      : [];

    const settings = Object.assign(
      {
        showPhonetic: true,
        quizDirection: 'term-to-meaning',
        updateSrsOutsideFlashcard: false,
        autoPlayAudio: true,
        audioSource: 'auto'
      },
      raw.settings && typeof raw.settings === 'object' ? raw.settings : {}
    );

    return {
      version: 1,
      lastModifiedAt: (raw && raw.lastModifiedAt) || new Date().toISOString(),
      settings: settings,
      decks: decks,
      cards: cards
    };
  }

  function loadState() {
    try {
      const saved = global.localStorage.getItem(STORAGE_KEY);
      if (!saved) {
        const initial = MyVocab.Data.createSampleState();
        saveState(initial);
        return initial;
      }
      const parsed = JSON.parse(saved);
      return sanitizeState(parsed);
    } catch (err) {
      console.error('Không thể đọc dữ liệu từ localStorage:', err);
      return MyVocab.Data.createSampleState();
    }
  }

  function saveState(state) {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (err) {
      console.error('Không thể lưu dữ liệu vào localStorage:', err);
      return false;
    }
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function formatDateStamp() {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function exportJson(state) {
    const payload = {
      app: 'MyVocab',
      exportedAt: new Date().toISOString(),
      version: 1,
      settings: state.settings,
      decks: state.decks,
      cards: state.cards
    };
    const jsonText = JSON.stringify(payload, null, 2);
    downloadFile(`myvocab-backup-${formatDateStamp()}.json`, jsonText, 'application/json;charset=utf-8');
  }

  function parseImportedJson(rawText) {
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (e) {
      return { ok: false, error: 'File JSON không hợp lệ hoặc bị lỗi cú pháp.' };
    }

    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.decks) || !Array.isArray(parsed.cards)) {
      return {
        ok: false,
        error: 'Cấu trúc file JSON không đúng định dạng sao lưu của MyVocab (thiếu decks hoặc cards).'
      };
    }

    const sanitized = sanitizeState(parsed);
    return {
      ok: true,
      state: sanitized
    };
  }

  function detectDelimiterMode(text) {
    const sampleLines = String(text || '')
      .split(/\r?\n/)
      .map(function (l) { return l.trim(); })
      .filter(Boolean)
      .slice(0, 5);

    if (sampleLines.length === 0) return 'tab';

    let tabLines = 0;
    let semiCount = 0;
    let commaCount = 0;
    let multiSpaceLines = 0;

    sampleLines.forEach(function (line) {
      if (line.indexOf('\t') !== -1) tabLines++;
      if (/\S {2,}\S/.test(line)) multiSpaceLines++;

      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (!inQuotes) {
          if (ch === ',') commaCount++;
          else if (ch === ';') semiCount++;
        }
      }
    });

    // Ưu tiên Tab vì copy từ Excel / Google Sheets luôn dùng Tab (trong ô nghĩa vẫn có thể chứa dấu phẩy)
    if (tabLines > 0) return 'tab';
    if (semiCount > commaCount && semiCount > 0) return 'semicolon';
    if (commaCount > 0) return 'comma';
    if (multiSpaceLines > 0) return 'spaces';
    return 'tab';
  }

  function parseDelimitedMatrix(rawText, delimiterChar) {
    const cleaned = String(rawText || '').replace(/^\uFEFF/, '');
    if (!cleaned.trim()) return [];

    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      const next = cleaned[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else {
        if (ch === '"' && cell.length === 0) {
          inQuotes = true;
        } else if (ch === delimiterChar) {
          row.push(cell);
          cell = '';
        } else if (ch === '\r' && next === '\n') {
          row.push(cell);
          rows.push(row);
          row = [];
          cell = '';
          i++;
        } else if (ch === '\n' || ch === '\r') {
          row.push(cell);
          rows.push(row);
          row = [];
          cell = '';
        } else {
          cell += ch;
        }
      }
    }

    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      rows.push(row);
    }

    return rows.filter(function (r) {
      return r.some(function (v) {
        return String(v || '').trim() !== '';
      });
    });
  }

  function parseSpacesMatrix(rawText) {
    const cleaned = String(rawText || '').replace(/^\uFEFF/, '');
    if (!cleaned.trim()) return [];

    return cleaned
      .split(/\r?\n/)
      .map(function (line) {
        return line.trim();
      })
      .filter(Boolean)
      .map(function (line) {
        return line.split(/\t+| {2,}/).map(function (c) {
          return c.trim();
        });
      });
  }

  function parseTableMatrix(rawText, delimiterMode) {
    const resolvedMode = !delimiterMode || delimiterMode === 'auto'
      ? detectDelimiterMode(rawText)
      : delimiterMode;

    let matrix;
    if (resolvedMode === 'tab') {
      matrix = parseDelimitedMatrix(rawText, '\t');
    } else if (resolvedMode === 'semicolon') {
      matrix = parseDelimitedMatrix(rawText, ';');
    } else if (resolvedMode === 'spaces') {
      matrix = parseSpacesMatrix(rawText);
    } else {
      matrix = parseDelimitedMatrix(rawText, ',');
    }

    return {
      delimiterMode: resolvedMode,
      matrix: matrix
    };
  }

  function mapHeaderName(rawHeader) {
    const h = String(rawHeader || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');

    if (!h) return null;

    if ([
      'term', 'word', 'vocabulary', 'vocab', 'tu', 'từ', 'từ vựng', 'tu vung', 'từ hoặc cụm từ'
    ].includes(h)) {
      return 'term';
    }
    if (
      ['phonetic', 'ipa', 'pinyin', 'pronunciation', 'phiên âm', 'phien am', 'phát âm', 'phat am'].includes(h) ||
      h.indexOf('phát âm') === 0 ||
      h.indexOf('phat am') === 0 ||
      h.indexOf('phiên âm') === 0
    ) {
      return 'phonetic';
    }
    if ([
      'meaning', 'definition', 'vietnamese', 'nghĩa', 'nghia', 'định nghĩa', 'dinh nghia', 'nghĩa tiếng việt', 'nghia tieng viet'
    ].includes(h)) {
      return 'meaning';
    }
    if (['example', 'sentence', 'ví dụ', 'vi du', 'câu ví dụ', 'cau vi du'].includes(h)) {
      return 'example';
    }
    if ([
      'examplevi', 'example_vi', 'example vi', 'translation', 'dịch ví dụ', 'dich vi du', 'nghĩa ví dụ', 'nghia vi du', 'dịch câu ví dụ', 'dịch nghĩa'
    ].includes(h)) {
      return 'exampleVi';
    }
    if ([
      'note', 'notes', 'tag', 'tags', 'ghi chú', 'ghi chu', 'loại từ', 'loai tu', 'từ loại', 'tu loai', 'pos', 'part of speech'
    ].includes(h)) {
      return 'note';
    }
    if ([
      'synonyms', 'synonym', 'từ đồng nghĩa', 'tu dong nghia', 'đồng nghĩa', 'dong nghia'
    ].includes(h)) {
      return 'synonyms';
    }
    return null;
  }

  function detectHeaderInfo(firstRow) {
    if (!Array.isArray(firstRow) || firstRow.length === 0) {
      return { isHeader: false, mapping: null };
    }
    const mapped = firstRow.map(mapHeaderName);
    const recognizedCount = mapped.filter(Boolean).length;
    const hasCore = mapped.includes('term') && mapped.includes('meaning');
    const isHeader = hasCore || recognizedCount >= 3;

    if (!isHeader) {
      return { isHeader: false, mapping: null };
    }

    return {
      isHeader: true,
      mapping: mapped.map(function (m) {
        return m || 'ignore';
      })
    };
  }

  function parseBulkCards(rawText, options) {
    const opts = options || {};
    const parsedTable = parseTableMatrix(rawText, opts.delimiter || 'auto');
    const matrix = parsedTable.matrix;

    if (matrix.length === 0) {
      return {
        validRows: [],
        invalidCount: 0,
        totalRows: 0,
        detectedDelimiter: parsedTable.delimiterMode,
        detectedHeader: false,
        detectedColumnMapping: null,
        maxColumns: 0
      };
    }

    let maxColumns = 0;
    matrix.forEach(function (r) {
      if (r.length > maxColumns) maxColumns = r.length;
    });

    const headerInfo = detectHeaderInfo(matrix[0]);
    const useHeader = opts.hasHeader === 'auto' || opts.hasHeader === undefined
      ? headerInfo.isHeader
      : Boolean(opts.hasHeader);

    let columnMapping;
    if (Array.isArray(opts.columnMapping) && opts.columnMapping.length > 0) {
      columnMapping = opts.columnMapping;
    } else if (headerInfo.isHeader && headerInfo.mapping) {
      columnMapping = headerInfo.mapping;
    } else {
      columnMapping = COLUMN_PRESETS.default;
    }

    const startIndex = useHeader ? 1 : 0;
    const validRows = [];
    let invalidCount = 0;

    for (let i = startIndex; i < matrix.length; i++) {
      const r = matrix[i];
      const item = {
        term: '',
        phonetic: '',
        meaning: '',
        example: '',
        exampleVi: '',
        note: '',
        synonyms: ''
      };

      for (let colIdx = 0; colIdx < columnMapping.length; colIdx++) {
        const field = columnMapping[colIdx];
        if (!field || field === 'ignore') continue;
        if (colIdx >= r.length) continue;
        const val = String(r[colIdx] || '').trim();
        if (!val) continue;

        if (item[field]) {
          // Nếu người dùng ánh xạ 2 cột vào cùng trường (ví dụ Loại từ + Ghi chú), ghép gọn lại
          item[field] = item[field] + ' · ' + val;
        } else {
          item[field] = val;
        }
      }

      if (!item.term || !item.meaning) {
        invalidCount++;
      } else {
        validRows.push(item);
      }
    }

    return {
      validRows: validRows,
      invalidCount: invalidCount,
      totalRows: Math.max(0, matrix.length - startIndex),
      detectedDelimiter: parsedTable.delimiterMode,
      detectedHeader: headerInfo.isHeader,
      detectedColumnMapping: headerInfo.mapping,
      maxColumns: maxColumns
    };
  }

  function parseCsvCards(rawText) {
    return parseBulkCards(rawText, { delimiter: 'auto', hasHeader: 'auto' });
  }

  function downloadCsvTemplate() {
    const bom = '\uFEFF';
    const content = [
      'Từ\tPhát âm (Oxford)\tĐịnh nghĩa\tVí dụ\tLoại từ\tTừ đồng nghĩa',
      'arid\t/ˈærɪd/\tkhô hạn, khô cằn\tArid and semi-arid deserts cover much of the land.\tTính từ\tdry, parched, barren',
      'climate\t/ˈklaɪmət/\tkhí hậu\tThe global climate is changing rapidly.\tDanh từ\tweather pattern, atmospheric conditions',
      'diligent\t/ˈdɪlɪdʒənt/\tchăm chỉ, siêng năng\tHe is a diligent student who reviews vocabulary every evening.\tTính từ\thard-working, conscientious, industrious'
    ].join('\r\n');
    downloadFile('myvocab-mau.tsv', bom + content, 'text/tab-separated-values;charset=utf-8');
  }

  MyVocab.Storage = {
    STORAGE_KEY: STORAGE_KEY,
    COLUMN_FIELD_OPTIONS: COLUMN_FIELD_OPTIONS,
    COLUMN_PRESETS: COLUMN_PRESETS,
    loadState: loadState,
    saveState: saveState,
    exportJson: exportJson,
    parseImportedJson: parseImportedJson,
    parseBulkCards: parseBulkCards,
    parseCsvCards: parseCsvCards,
    downloadCsvTemplate: downloadCsvTemplate
  };
})(window);
