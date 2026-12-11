(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});

  function generateId(prefix) {
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${Date.now().toString(36)}_${rand}`;
  }

  function createInitialSrs() {
    return {
      status: 'new', // 'new' | 'learning' | 'mastered'
      step: 0,
      intervalDays: 0,
      repetitions: 0,
      lapses: 0,
      lastReviewDate: null,
      nextReviewDate: null
    };
  }

  function createDeck(fields) {
    const now = new Date().toISOString();
    return {
      id: fields.id || generateId('deck'),
      name: String(fields.name || '').trim(),
      description: String(fields.description || '').trim(),
      createdAt: fields.createdAt || now,
      updatedAt: fields.updatedAt || now
    };
  }

  function createCard(fields) {
    const now = new Date().toISOString();
    const srs = fields.srs ? Object.assign(createInitialSrs(), fields.srs) : createInitialSrs();
    return {
      id: fields.id || generateId('card'),
      deckId: fields.deckId,
      term: String(fields.term || '').trim(),
      phonetic: String(fields.phonetic || '').trim(),
      meaning: String(fields.meaning || '').trim(),
      example: String(fields.example || '').trim(),
      exampleVi: String(fields.exampleVi || '').trim(),
      note: String(fields.note || '').trim(),
      synonyms: String(fields.synonyms || '').trim(),
      audioUrl: String(fields.audioUrl || '').trim(),
      srs: srs,
      createdAt: fields.createdAt || now,
      updatedAt: fields.updatedAt || now
    };
  }

  function createSampleState() {
    const now = new Date().toISOString();
    const sampleDeckId = 'deck_sample_en';

    const sampleDeck = createDeck({
      id: sampleDeckId,
      name: 'Tiếng Anh giao tiếp & Công việc (Mẫu)',
      description: 'Bộ từ mẫu gồm 8 từ giúp bạn thử ngay Flashcard SRS, Gõ đáp án và Trắc nghiệm.',
      createdAt: now,
      updatedAt: now
    });

    const sampleWords = [
      {
        id: 'card_sample_1',
        term: 'resilient',
        phonetic: '/rɪˈzɪl.jənt/',
        meaning: 'kiên cường, nhanh chóng phục hồi sau khó khăn',
        example: 'She remained resilient despite facing numerous setbacks at work.',
        exampleVi: 'Cô ấy vẫn giữ vững sự kiên cường dù gặp phải nhiều trở ngại trong công việc.',
        note: 'Tính từ · Kỹ năng mềm',
        synonyms: 'tough, adaptable, hardy'
      },
      {
        id: 'card_sample_2',
        term: 'concise',
        phonetic: '/kənˈsaɪs/',
        meaning: 'ngắn gọn, súc tích',
        example: 'Please write a concise summary of the quarterly project report.',
        exampleVi: 'Vui lòng viết một bản tóm tắt ngắn gọn về báo cáo dự án hằng quý.',
        note: 'Tính từ · Viết lách',
        synonyms: 'brief, succinct, compact'
      },
      {
        id: 'card_sample_3',
        term: 'collaborate',
        phonetic: '/kəˈlæb.ə.reɪt/',
        meaning: 'hợp tác, cộng tác',
        example: 'Our engineering and design teams collaborate closely on every release.',
        exampleVi: 'Đội ngũ kỹ thuật và thiết kế của chúng tôi hợp tác chặt chẽ trong mỗi đợt phát hành.',
        note: 'Động từ · Làm việc nhóm',
        synonyms: 'cooperate, team up, work together'
      },
      {
        id: 'card_sample_4',
        term: 'procrastinate',
        phonetic: '/prəˈkræs.tɪ.neɪt/',
        meaning: 'trì hoãn, chần chừ',
        example: 'I tend to procrastinate when a task feels too overwhelming.',
        exampleVi: 'Tôi thường có xu hướng trì hoãn khi một nhiệm vụ có vẻ quá sức.',
        note: 'Động từ · Thói quen',
        synonyms: 'delay, postpone, put off'
      },
      {
        id: 'card_sample_5',
        term: 'breakthrough',
        phonetic: '/ˈbreɪk.θruː/',
        meaning: 'bước đột phá',
        example: 'Scientists announced a major breakthrough in battery technology.',
        exampleVi: 'Các nhà khoa học đã công bố một bước đột phá lớn trong công nghệ pin.',
        note: 'Danh từ · Khoa học',
        synonyms: 'milestone, leap, major advance'
      },
      {
        id: 'card_sample_6',
        term: 'inevitable',
        phonetic: '/ɪnˈev.ɪ.tə.bəl/',
        meaning: 'không thể tránh khỏi',
        example: 'Change is inevitable when a company grows rapidly.',
        exampleVi: 'Sự thay đổi là điều không thể tránh khỏi khi một công ty phát triển nhanh chóng.',
        note: 'Tính từ · Giao tiếp',
        synonyms: 'unavoidable, certain, inescapable'
      },
      {
        id: 'card_sample_7',
        term: 'keep track of',
        phonetic: '/kiːp træk əv/',
        meaning: 'theo dõi, nắm bắt thông tin',
        example: 'This simple app helps me keep track of my daily vocabulary goals.',
        exampleVi: 'Ứng dụng đơn giản này giúp tôi theo dõi các mục tiêu từ vựng hằng ngày của mình.',
        note: 'Cụm động từ · Học tập',
        synonyms: 'monitor, follow, stay updated on'
      },
      {
        id: 'card_sample_8',
        term: 'versatile',
        phonetic: '/ˈvɜː.sə.taɪl/',
        meaning: 'đa năng, linh hoạt',
        example: 'JavaScript is a versatile language used for both web apps and tools.',
        exampleVi: 'JavaScript là một ngôn ngữ đa năng được dùng cho cả ứng dụng web lẫn công cụ.',
        note: 'Tính từ · Công nghệ',
        synonyms: 'flexible, adaptable, multi-purpose'
      }
    ];

    return {
      version: 1,
      lastModifiedAt: now,
      settings: {
        showPhonetic: true,
        quizDirection: 'term-to-meaning',
        updateSrsOutsideFlashcard: false,
        autoPlayAudio: true,
        audioSource: 'auto'
      },
      decks: [sampleDeck],
      cards: sampleWords.map(function (w) {
        return createCard({
          id: w.id,
          deckId: sampleDeckId,
          term: w.term,
          phonetic: w.phonetic,
          meaning: w.meaning,
          example: w.example,
          exampleVi: w.exampleVi || '',
          note: w.note,
          synonyms: w.synonyms || '',
          createdAt: now,
          updatedAt: now
        });
      })
    };
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function normalizeAnswer(value) {
    return String(value == null ? '' : value)
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  function buildTermRegex(term) {
    const cleaned = String(term || '').trim();
    if (!cleaned) return null;
    const escaped = escapeRegExp(cleaned).replace(/\s+/g, '\\s+');
    const startsWithWord = /^[A-Za-z0-9]/.test(cleaned);
    const endsWithWord = /[A-Za-z0-9]$/.test(cleaned);
    const pattern = (startsWithWord ? '\\b' : '') + escaped + (endsWithWord ? '\\b' : '');
    try {
      return new RegExp(pattern, 'gi');
    } catch (e) {
      return new RegExp(escaped, 'gi');
    }
  }

  function highlightTermInText(text, term) {
    const safeText = String(text || '');
    const regex = buildTermRegex(term);
    if (!regex) return escapeHtml(safeText);

    let result = '';
    let lastIndex = 0;
    let match;
    while ((match = regex.exec(safeText)) !== null) {
      result += escapeHtml(safeText.slice(lastIndex, match.index));
      result += `<span class="term-highlight">${escapeHtml(match[0])}</span>`;
      lastIndex = regex.lastIndex;
      if (match[0].length === 0) break;
    }
    result += escapeHtml(safeText.slice(lastIndex));
    return result;
  }

  function containsTerm(text, term) {
    const regex = buildTermRegex(term);
    if (!regex) return false;
    return regex.test(String(text || ''));
  }

  /**
   * Luôn trả về một câu ví dụ tiếng Anh có chứa từ vựng (được tô sáng).
   * Nếu thẻ đã có câu ví dụ chứa từ vựng thì dùng nguyên câu đó;
   * nếu chưa có (hoặc ví dụ không chứa từ) thì tạo câu tiếng Anh dự phòng có từ vựng.
   */
  function getEnglishExample(card) {
    const term = String(card.term || '').trim();
    const example = String(card.example || '').trim();

    if (example && containsTerm(example, term)) {
      return {
        raw: example,
        html: highlightTermInText(example, term),
        isFallback: false,
        savedVi: String(card.exampleVi || '').trim()
      };
    }

    const fallback = `You can practice using "${term}" in an English sentence today to remember it more naturally.`;
    const meaning = String(card.meaning || '').trim();
    const fallbackVi = meaning
      ? `Bạn có thể luyện tập dùng "${term}" (${meaning}) trong một câu tiếng Anh hôm nay để nhớ tự nhiên hơn.`
      : `Bạn có thể luyện tập dùng "${term}" trong một câu tiếng Anh hôm nay để nhớ tự nhiên hơn.`;
    return {
      raw: fallback,
      html: highlightTermInText(fallback, term),
      isFallback: true,
      savedVi: String(card.exampleVi || '').trim(),
      fallbackVi: fallbackVi,
      extraExampleHtml: example ? escapeHtml(example) : ''
    };
  }

  /**
   * Che từ vựng trong câu ví dụ cho chế độ Gõ đáp án (Active Recall).
   */
  function getClozeExampleHtml(card) {
    const term = String(card.term || '').trim();
    const example = String(card.example || '').trim();
    if (!example || !term) return null;

    const regex = buildTermRegex(term);
    if (!regex || !regex.test(example)) return null;
    regex.lastIndex = 0;

    let result = '';
    let lastIndex = 0;
    let match;
    while ((match = regex.exec(example)) !== null) {
      result += escapeHtml(example.slice(lastIndex, match.index));
      result += '<span class="cloze-blank">_____</span>';
      lastIndex = regex.lastIndex;
      if (match[0].length === 0) break;
    }
    result += escapeHtml(example.slice(lastIndex));
    return result;
  }

  const SAMPLE_SYNONYMS_MAP = {
    card_sample_1: 'tough, adaptable, hardy',
    card_sample_2: 'brief, succinct, compact',
    card_sample_3: 'cooperate, team up, work together',
    card_sample_4: 'delay, postpone, put off',
    card_sample_5: 'milestone, leap, major advance',
    card_sample_6: 'unavoidable, certain, inescapable',
    card_sample_7: 'monitor, follow, stay updated on',
    card_sample_8: 'flexible, adaptable, multi-purpose'
  };

  const SAMPLE_EXAMPLE_VI_MAP = {
    card_sample_1: 'Cô ấy vẫn giữ vững sự kiên cường dù gặp phải nhiều trở ngại trong công việc.',
    card_sample_2: 'Vui lòng viết một bản tóm tắt ngắn gọn về báo cáo dự án hằng quý.',
    card_sample_3: 'Đội ngũ kỹ thuật và thiết kế của chúng tôi hợp tác chặt chẽ trong mỗi đợt phát hành.',
    card_sample_4: 'Tôi thường có xu hướng trì hoãn khi một nhiệm vụ có vẻ quá sức.',
    card_sample_5: 'Các nhà khoa học đã công bố một bước đột phá lớn trong công nghệ pin.',
    card_sample_6: 'Sự thay đổi là điều không thể tránh khỏi khi một công ty phát triển nhanh chóng.',
    card_sample_7: 'Ứng dụng đơn giản này giúp tôi theo dõi các mục tiêu từ vựng hằng ngày của mình.',
    card_sample_8: 'JavaScript là một ngôn ngữ đa năng được dùng cho cả ứng dụng web lẫn công cụ.'
  };

  function hashString(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = (h * 31 + str.charCodeAt(i)) | 0;
    }
    return Math.abs(h);
  }

  function getPosColorClass(posLabel) {
    const norm = String(posLabel || '')
      .trim()
      .toLowerCase()
      .replace(/[().,]/g, '')
      .replace(/\s+/g, ' ');

    if (!norm) return '';

    if (/(cụm động từ|cum dong tu|phrasal|cụm từ|cum tu|phrase|idiom|thành ngữ|thanh ngu|collocation)/.test(norm)) {
      return 'pos-phrase';
    }
    if (/^(n|noun|danh từ|danh tu|danh từ đếm được|danh từ không đếm được)(\s|$)/.test(norm) || norm.indexOf('danh từ') !== -1) {
      return 'pos-noun';
    }
    if (/^(v|vt|vi|verb|động từ|dong tu|ngoại động từ|nội động từ)(\s|$)/.test(norm) || norm.indexOf('động từ') !== -1) {
      return 'pos-verb';
    }
    if (/^(adj|adjective|tính từ|tinh tu)(\s|$)/.test(norm) || norm.indexOf('tính từ') !== -1) {
      return 'pos-adj';
    }
    if (/^(adv|adverb|trạng từ|trang tu|phó từ|pho tu)(\s|$)/.test(norm) || norm.indexOf('trạng từ') !== -1) {
      return 'pos-adv';
    }
    if (/(giới từ|gioi tu|preposition|prep|liên từ|lien tu|conjunction|conj|đại từ|dai tu|pronoun|thán từ|than tu|interjection|mạo từ|article)/.test(norm)) {
      return 'pos-func';
    }

    return 'pos-custom-' + (hashString(norm) % 6);
  }

  /**
   * Tách "Loại từ" và phần ghi chú phụ (nếu có dấu "·" hoặc "|").
   * Ví dụ: "Tính từ · Kỹ năng mềm" -> { posLabel: "Tính từ", posClass: "pos-adj", extraNote: "Kỹ năng mềm" }
   * Ví dụ: "Danh từ" -> { posLabel: "Danh từ", posClass: "pos-noun", extraNote: "" }
   */
  function parseNoteAndPos(note) {
    const raw = String(note || '').trim();
    if (!raw) {
      return { posLabel: '', posClass: '', extraNote: '' };
    }

    const parts = raw.split(/\s*[·|]\s*/).filter(Boolean);
    const first = parts[0] || '';
    const rest = parts.slice(1).join(' · ');

    if (parts.length > 1 || first.length <= 32) {
      return {
        posLabel: first,
        posClass: getPosColorClass(first),
        extraNote: rest
      };
    }

    return {
      posLabel: '',
      posClass: '',
      extraNote: raw
    };
  }

  MyVocab.Data = {
    SAMPLE_SYNONYMS_MAP: SAMPLE_SYNONYMS_MAP,
    SAMPLE_EXAMPLE_VI_MAP: SAMPLE_EXAMPLE_VI_MAP,
    generateId: generateId,
    createInitialSrs: createInitialSrs,
    createDeck: createDeck,
    createCard: createCard,
    createSampleState: createSampleState,
    escapeHtml: escapeHtml,
    normalizeAnswer: normalizeAnswer,
    highlightTermInText: highlightTermInText,
    containsTerm: containsTerm,
    getEnglishExample: getEnglishExample,
    getClozeExampleHtml: getClozeExampleHtml,
    parseNoteAndPos: parseNoteAndPos
  };
})(window);
