(function (global) {
  'use strict';

  const MyVocab = (global.MyVocab = global.MyVocab || {});

  const GOOD_CYCLE_DAYS = [3, 7, 14, 30];
  const MASTERED_THRESHOLD_DAYS = 14;

  function endOfLocalDay(date) {
    const d = date ? new Date(date) : new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
  }

  function startOfLocalDayPlusDays(date, days) {
    const d = date ? new Date(date) : new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 0, 0, 0, 0);
  }

  function formatIntervalDays(days) {
    if (days < 30) return `${days} ngày`;
    if (days % 30 === 0 && days < 360) {
      const months = days / 30;
      return months === 1 ? '30 ngày' : `${months} tháng`;
    }
    return `${days} ngày`;
  }

  /**
   * Tính toán trạng thái SRS mới cho 1 trong 4 mức đánh giá:
   * - again (Quên): ôn lại ngay trong phiên hoặc sau 10 phút, reset tiến độ
   * - hard (Khó): 1 ngày
   * - good (Nhớ): tăng dần theo chu kỳ 3 -> 7 -> 14 -> 30 ngày (và x2 sau đó)
   * - easy (Dễ): tăng khoảng cách nhanh hơn (7 -> 14 -> 30 -> x2.2)
   */
  function computeNextSrs(currentSrs, rating, nowDate) {
    const now = nowDate ? new Date(nowDate) : new Date();
    const srs = Object.assign(MyVocab.Data.createInitialSrs(), currentSrs || {});
    const step = Number(srs.step) || 0;
    const prevInterval = Number(srs.intervalDays) || 0;
    const prevReps = Number(srs.repetitions) || 0;
    const prevLapses = Number(srs.lapses) || 0;

    if (rating === 'again') {
      const tenMinLater = new Date(now.getTime() + 10 * 60 * 1000);
      return {
        label: '10 phút',
        requeueInSession: true,
        srs: {
          status: 'learning',
          step: 0,
          intervalDays: 0,
          repetitions: 0,
          lapses: prevLapses + 1,
          lastReviewDate: now.toISOString(),
          nextReviewDate: tenMinLater.toISOString()
        }
      };
    }

    if (rating === 'hard') {
      const nextDate = startOfLocalDayPlusDays(now, 1);
      return {
        label: '1 ngày',
        requeueInSession: false,
        srs: {
          status: 'learning',
          step: 0,
          intervalDays: 1,
          repetitions: Math.max(1, prevReps),
          lapses: prevLapses,
          lastReviewDate: now.toISOString(),
          nextReviewDate: nextDate.toISOString()
        }
      };
    }

    if (rating === 'good') {
      let nextInterval;
      let nextStep;
      if (step < GOOD_CYCLE_DAYS.length) {
        nextInterval = GOOD_CYCLE_DAYS[step];
        nextStep = step + 1;
      } else {
        nextInterval = Math.min(365, Math.round(Math.max(prevInterval, 30) * 2));
        nextStep = step + 1;
      }
      const nextDate = startOfLocalDayPlusDays(now, nextInterval);
      return {
        label: formatIntervalDays(nextInterval),
        requeueInSession: false,
        srs: {
          status: nextInterval >= MASTERED_THRESHOLD_DAYS ? 'mastered' : 'learning',
          step: nextStep,
          intervalDays: nextInterval,
          repetitions: prevReps + 1,
          lapses: prevLapses,
          lastReviewDate: now.toISOString(),
          nextReviewDate: nextDate.toISOString()
        }
      };
    }

    // rating === 'easy'
    let easyInterval;
    let easyNextStep;
    if (step === 0) {
      easyInterval = 7;
      easyNextStep = 2;
    } else if (step === 1) {
      easyInterval = 14;
      easyNextStep = 3;
    } else if (step === 2) {
      easyInterval = 30;
      easyNextStep = 4;
    } else {
      easyInterval = Math.min(365, Math.round(Math.max(prevInterval, 30) * 2.2));
      easyNextStep = step + 1;
    }

    const easyDate = startOfLocalDayPlusDays(now, easyInterval);
    return {
      label: formatIntervalDays(easyInterval),
      requeueInSession: false,
      srs: {
        status: easyInterval >= MASTERED_THRESHOLD_DAYS ? 'mastered' : 'learning',
        step: easyNextStep,
        intervalDays: easyInterval,
        repetitions: prevReps + 1,
        lapses: prevLapses,
        lastReviewDate: now.toISOString(),
        nextReviewDate: easyDate.toISOString()
      }
    };
  }

  function previewRatings(card, nowDate) {
    const srs = card ? card.srs : null;
    return {
      again: computeNextSrs(srs, 'again', nowDate),
      hard: computeNextSrs(srs, 'hard', nowDate),
      good: computeNextSrs(srs, 'good', nowDate),
      easy: computeNextSrs(srs, 'easy', nowDate)
    };
  }

  function applyRating(card, rating, nowDate) {
    const result = computeNextSrs(card.srs, rating, nowDate);
    card.srs = result.srs;
    card.updatedAt = (nowDate ? new Date(nowDate) : new Date()).toISOString();
    return result;
  }

  function isDueToday(card, nowDate) {
    if (!card || !card.srs) return true;
    if (card.srs.status === 'new' || !card.srs.nextReviewDate) return true;
    const dueTime = new Date(card.srs.nextReviewDate).getTime();
    if (Number.isNaN(dueTime)) return true;
    return dueTime <= endOfLocalDay(nowDate).getTime();
  }

  function getStatusMeta(status) {
    switch (status) {
      case 'mastered':
        return { label: 'Đã thuộc', className: 'tag-green' };
      case 'learning':
        return { label: 'Đang học', className: 'tag-amber' };
      case 'new':
      default:
        return { label: 'Chưa học', className: 'tag-neutral' };
    }
  }

  function formatNextReviewLabel(card, nowDate) {
    if (!card || !card.srs || card.srs.status === 'new' || !card.srs.nextReviewDate) {
      return 'Sẵn sàng học ngay';
    }
    const now = nowDate ? new Date(nowDate) : new Date();
    const due = new Date(card.srs.nextReviewDate);
    if (Number.isNaN(due.getTime())) return 'Sẵn sàng học ngay';

    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const dueStart = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
    const diffDays = Math.round((dueStart - todayStart) / (24 * 60 * 60 * 1000));

    if (diffDays < 0) {
      return `Quá hạn ${Math.abs(diffDays)} ngày`;
    }
    if (diffDays === 0) {
      return 'Cần ôn hôm nay';
    }
    if (diffDays === 1) {
      return 'Ôn lại vào ngày mai';
    }
    return `Ôn lại sau ${diffDays} ngày`;
  }

  MyVocab.SRS = {
    GOOD_CYCLE_DAYS: GOOD_CYCLE_DAYS,
    MASTERED_THRESHOLD_DAYS: MASTERED_THRESHOLD_DAYS,
    computeNextSrs: computeNextSrs,
    previewRatings: previewRatings,
    applyRating: applyRating,
    isDueToday: isDueToday,
    getStatusMeta: getStatusMeta,
    formatNextReviewLabel: formatNextReviewLabel
  };
})(window);
