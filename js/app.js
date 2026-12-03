/**
 * BONG HSK 3.0 — Active Recall Flashcards, SRS, Confusable Hanzi, Grammar & Car Drive Audio Engine
 */
(() => {
  'use strict';

  const STORAGE_KEY = 'bong_hsk30_state_v1';
  const SRS_DAYS = [0, 1, 3, 7, 14, 30];

  // ==================== Global State ====================
  const App = {
    words: [],           // HSK 3.0 L1 ~ L4 (3,181)
    wordMap: new Map(),  // id -> word
    dict: {},            // hanzi -> { py, ko, level, hanja }
    shanghai: [],        // 10 scenarios (200 practical speaking sentences)
    conjunctions: [],    // 24 patterns
    grammar: [],         // 46 items
    confusable: [],      // 20 groups
    radicals: [],        // 101 items
    phrases2: [],        // 25 categories (537)
    phrases3: [],        // 50 categories (462)

    state: null,         // persisted user state
    activeTab: 'home',

    // Vocab tab state
    vocabFilter: 'all',
    vocabPos: 'all',
    vocabQuery: '',
    vocabLimit: 100,

    // Grammar & Shanghai Speaking tab state
    grammarSub: 'shanghai',
    grammarLevel: 'ALL',
    shanghaiArea: 'all',
    shanghaiCatId: 'all',
    shanghaiMaskMode: false,

    // Hanzi tab state
    hanziSub: 'confusable',
    cfQuery: '',
    radicalTrack: 'all',

    // Study overlay state
    session: null,

    // Drive player state
    drive: {
      source: 'bank_it',
      track: '0',
      items: [],
      isPhrase: true,
      listCollapsed: false,
      index: 0,
      step: 0,
      isPlaying: false,
      isPaused: false,
      timer: null,
      wakeLock: null,
      customItems: null,
      customLabel: ''
    }
  };

  // ==================== Date & Persistence Helpers ====================
  function getTodayStr(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function loadState() {
    const today = getTodayStr();
    const defaults = {
      theme: 'auto',
      dailyNew: 10,
      scope: 'all',
      vibrate: 'on',
      streak: { count: 0, lastDate: '' },
      today: { date: today, solvedIds: [], newIds: [], speakingIds: [] },
      progress: {},     // id -> { status: 'learning'|'known', stage: 0..5, weak: bool, nextReview: 'YYYY-MM-DD', updatedAt }
      shanghaiDone: {}, // sentenceId -> { done: true, updatedAt }
      coachScores: {},  // sentenceId -> { best: 0..100, count, updatedAt }
      dailyHistory: {}, // 'YYYY-MM-DD' -> { solved, newWords, speaking }
      lastDrive: null   // { source, track, index, updatedAt }
    };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      const merged = {
        ...defaults,
        ...parsed,
        streak: { ...defaults.streak, ...(parsed.streak || {}) },
        today: { ...defaults.today, ...(parsed.today || {}) },
        progress: parsed.progress || {},
        shanghaiDone: parsed.shanghaiDone || {},
        coachScores: parsed.coachScores || {},
        dailyHistory: parsed.dailyHistory || {},
        lastDrive: parsed.lastDrive || null
      };
      if (merged.today.date !== today) {
        merged.today = { date: today, solvedIds: [], newIds: [], speakingIds: [] };
      }
      if (!Array.isArray(merged.today.speakingIds)) merged.today.speakingIds = [];
      return merged;
    } catch {
      return defaults;
    }
  }

  function saveState(triggerCloudSync = true) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(App.state));
    } catch (e) {
      console.warn('localStorage save failed:', e);
    }
    if (triggerCloudSync && window.BongSync) {
      window.BongSync.schedulePush(App.state);
    }
  }

  function setWordProgress(wordId, data) {
    App.state.progress[wordId] = { ...data, updatedAt: Date.now() };
  }

  function touchStreak(today) {
    const st = App.state.streak;
    if (st.lastDate !== today) {
      const yesterday = getTodayStr(-1);
      st.count = (st.lastDate === yesterday) ? st.count + 1 : 1;
      st.lastDate = today;
    }
  }

  function syncDailyHistoryFromToday(today) {
    if (!App.state.dailyHistory) App.state.dailyHistory = {};
    const prev = App.state.dailyHistory[today] || { solved: 0, newWords: 0, speaking: 0 };
    App.state.dailyHistory[today] = {
      solved: Math.max(prev.solved || 0, (App.state.today.solvedIds || []).length),
      newWords: Math.max(prev.newWords || 0, (App.state.today.newIds || []).length),
      speaking: Math.max(prev.speaking || 0, (App.state.today.speakingIds || []).length)
    };
  }

  function recordActivity(wordId, isNew = false) {
    const today = getTodayStr();
    if (App.state.today.date !== today) {
      App.state.today = { date: today, solvedIds: [], newIds: [], speakingIds: [] };
    }
    if (wordId && !App.state.today.solvedIds.includes(wordId)) {
      App.state.today.solvedIds.push(wordId);
    }
    if (isNew && wordId && !App.state.today.newIds.includes(wordId)) {
      App.state.today.newIds.push(wordId);
    }
    touchStreak(today);
    syncDailyHistoryFromToday(today);
    saveState();
  }

  function toggleShanghaiMastered(sentenceId, forceDone = null) {
    if (!sentenceId) return;
    if (!App.state.shanghaiDone) App.state.shanghaiDone = {};
    const cur = App.state.shanghaiDone[sentenceId];
    const nextDone = forceDone !== null ? forceDone : !(cur && cur.done);
    App.state.shanghaiDone[sentenceId] = { done: nextDone, updatedAt: Date.now() };

    if (nextDone) {
      const today = getTodayStr();
      if (App.state.today.date !== today) {
        App.state.today = { date: today, solvedIds: [], newIds: [], speakingIds: [] };
      }
      if (!App.state.today.speakingIds.includes(sentenceId)) {
        App.state.today.speakingIds.push(sentenceId);
      }
      touchStreak(today);
      syncDailyHistoryFromToday(today);
    }
    saveState();
  }

  function recordCoachScore(sentenceId, score) {
    if (!sentenceId || typeof score !== 'number') return;
    if (!App.state.coachScores) App.state.coachScores = {};
    const prev = App.state.coachScores[sentenceId] || { best: 0, count: 0, updatedAt: 0 };
    App.state.coachScores[sentenceId] = {
      best: Math.max(prev.best || 0, Math.round(score)),
      count: (prev.count || 0) + 1,
      updatedAt: Date.now()
    };
    const today = getTodayStr();
    if (App.state.today.date !== today) {
      App.state.today = { date: today, solvedIds: [], newIds: [], speakingIds: [] };
    }
    if (!App.state.today.speakingIds.includes(sentenceId)) {
      App.state.today.speakingIds.push(sentenceId);
    }
    touchStreak(today);
    syncDailyHistoryFromToday(today);
    saveState();
  }

  function openSentenceCoach(item, opts = {}) {
    if (!window.BongCoach || !item || !item.hanzi) return;
    if (App.drive && App.drive.isPlaying) {
      stopDriveAudio();
    }
    window.BongCoach.open({
      id: item.id || '',
      hanzi: item.hanzi,
      pinyin: item.pinyin || '',
      koPron: item.koPron || '',
      korean: item.korean || item.ko || '',
      maskInitial: Boolean(opts.maskInitial),
      speakFn: (zh, rate) => speakText(zh, 'zh-CN', rate || 0.82),
      onScored: (res) => {
        if (item.id && typeof res.score === 'number') {
          recordCoachScore(item.id, res.score);
        }
        if (typeof opts.onScored === 'function') opts.onScored(res);
        renderHome();
        if (App.activeTab === 'grammar' && App.grammarSub === 'shanghai') renderShanghaiTab();
      },
      onMarkDone: opts.onMarkDone || (item.id && String(item.id).startsWith('sh') ? () => {
        toggleShanghaiMastered(item.id, true);
        renderHome();
        if (App.activeTab === 'grammar' && App.grammarSub === 'shanghai') renderShanghaiTab();
      } : null)
    });
  }

  function saveDriveResumePoint() {
    const d = App.drive;
    if (!d || d.source === 'custom' || d.items.length === 0) return;
    App.state.lastDrive = {
      source: d.source,
      track: d.track,
      index: d.index,
      updatedAt: Date.now()
    };
    saveState();
  }

  function vibrate(pattern) {
    if (App.state && App.state.vibrate === 'on' && navigator.vibrate) {
      try { navigator.vibrate(pattern); } catch {}
    }
  }

  function escHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function shuffle(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  // ==================== Speech Synthesis ====================
  function speakText(text, lang = 'zh-CN', rate = 0.85, onEnd = null) {
    if (!window.speechSynthesis || !text) {
      if (onEnd) onEnd();
      return;
    }
    window.speechSynthesis.cancel();
    const ut = new SpeechSynthesisUtterance(text);
    ut.lang = lang;
    ut.rate = rate;
    if (onEnd) {
      ut.onend = onEnd;
      ut.onerror = onEnd;
    }
    window.speechSynthesis.speak(ut);
  }

  function speakPair(zh, ko) {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u1 = new SpeechSynthesisUtterance(zh);
    u1.lang = 'zh-CN';
    u1.rate = 0.82;
    const u2 = new SpeechSynthesisUtterance(ko);
    u2.lang = 'ko-KR';
    u2.rate = 1.0;
    window.speechSynthesis.speak(u1);
    window.speechSynthesis.speak(u2);
  }

  // ==================== Theme ====================
  function applyTheme() {
    const mode = App.state.theme;
    const isDark = mode === 'dark' || (mode === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    const btn = document.getElementById('btnThemeToggle');
    if (btn) btn.textContent = isDark ? '☀️' : '🌙';
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme');
    App.state.theme = current === 'dark' ? 'light' : 'dark';
    saveState();
    applyTheme();
  }

  // ==================== Dictionary & Inline Example Tray ====================
  function registerDict(hanzi, py, ko, level, hanja = '') {
    if (!hanzi) return;
    const k = hanzi.trim();
    if (!k) return;
    if (!App.dict[k]) {
      App.dict[k] = { py: py || '', ko: ko || '', level: level || '', hanja: hanja || '' };
    }
  }

  function buildClickableSentenceHtml(sentence, highlightWord = '') {
    if (!sentence) return '';
    const cleanHL = (highlightWord || '').replace(/…|\.\.\./g, '').trim();
    const hlRanges = [];
    if (cleanHL && /^[\u4e00-\u9fa5]+$/.test(cleanHL)) {
      let idx = sentence.indexOf(cleanHL);
      while (idx !== -1) {
        hlRanges.push([idx, idx + cleanHL.length]);
        idx = sentence.indexOf(cleanHL, idx + cleanHL.length);
      }
    }

    const isInHL = (pos) => hlRanges.some(([s, e]) => pos >= s && pos < e);
    let html = '';
    for (let i = 0; i < sentence.length; i++) {
      const ch = sentence[i];
      if (/[\u4e00-\u9fa5]/.test(ch)) {
        const cls = isInHL(i) ? 'ex-char hl' : 'ex-char';
        html += `<span class="${cls}" data-idx="${i}">${ch}</span>`;
      } else {
        html += escHtml(ch);
      }
    }
    return html;
  }

  function lookupAt(sentence, idx) {
    let best = '';
    for (let s = Math.max(0, idx - 3); s <= idx; s++) {
      for (let e = idx + 1; e <= Math.min(sentence.length, idx + 4); e++) {
        const sub = sentence.substring(s, e);
        if (App.dict[sub] && sub.length > best.length) {
          best = sub;
        }
      }
    }
    if (!best) best = sentence.charAt(idx);
    return { word: best, info: App.dict[best] || null };
  }

  function bindExampleTray(containerEl) {
    containerEl.querySelectorAll('.ex-zh-line').forEach(lineEl => {
      lineEl.addEventListener('click', (e) => {
        const sentence = lineEl.getAttribute('data-sentence') || '';
        const span = e.target.closest('.ex-char');
        if (!span) return;
        e.stopPropagation();
        const idx = parseInt(span.getAttribute('data-idx'), 10);
        const { word, info } = lookupAt(sentence, idx);
        const exCard = lineEl.closest('.ex-card');
        if (!exCard) return;

        if (info) {
          let tray = exCard.querySelector('.inline-dict-tray');
          if (!tray) {
            tray = document.createElement('div');
            tray.className = 'inline-dict-tray';
            exCard.appendChild(tray);
          }
          tray.innerHTML = `
            <div class="inline-dict-left">
              <div class="inline-dict-top">
                ${info.level ? `<span class="seal-badge">${escHtml(info.level)}</span>` : ''}
                <span class="inline-dict-zh">${escHtml(word)}</span>
                <span class="inline-dict-py">${escHtml(info.py)}</span>
              </div>
              ${info.hanja ? `<div style="font-size:11.5px; font-weight:700; color:var(--text-muted); margin-top:2px;">${escHtml(info.hanja)}</div>` : ''}
              <div class="inline-dict-ko">${escHtml(info.ko)}</div>
            </div>
            <button class="mini-btn jade" type="button">🔊</button>
          `;
          tray.querySelector('button').onclick = (ev) => {
            ev.stopPropagation();
            speakText(word, 'zh-CN', 0.8);
          };
          speakText(word, 'zh-CN', 0.8);
        } else {
          const oldTray = exCard.querySelector('.inline-dict-tray');
          if (oldTray) oldTray.remove();
          speakText(word, 'zh-CN', 0.8);
        }
      });
    });
  }

  function renderExampleCardHtml(exZh, exPinyin, exMeaning, highlightWord = '', blurKo = false, allowCoach = false) {
    if (!exZh) return '';
    return `
      <div class="ex-card">
        <div class="ex-head">
          <span class="ex-label">예문 · 단어 터치 시 뜻 보기</span>
          <div style="display:flex; gap:5px; align-items:center;">
            ${allowCoach ? `<button class="mini-btn coach btn-ex-coach" type="button" data-zh="${escHtml(exZh)}" data-py="${escHtml(exPinyin || '')}" data-ko="${escHtml(exMeaning || '')}">🎙️ 코칭</button>` : ''}
            <button class="mini-btn jade btn-ex-speak" type="button" data-zh="${escHtml(exZh)}">🔊 예문 듣기</button>
          </div>
        </div>
        <div class="ex-zh-line" data-sentence="${escHtml(exZh)}">${buildClickableSentenceHtml(exZh, highlightWord)}</div>
        ${exPinyin ? `<div class="ex-pinyin">${escHtml(exPinyin)}</div>` : ''}
        ${exMeaning ? `<div class="ex-ko ${blurKo ? 'blurred' : ''}" data-blur="${blurKo ? '1' : '0'}">${escHtml(exMeaning)}</div>` : ''}
      </div>
    `;
  }

  function wireExampleCardInteractions(root) {
    bindExampleTray(root);
    root.querySelectorAll('.btn-ex-speak').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        speakText(btn.getAttribute('data-zh'), 'zh-CN', 0.82);
      });
    });
    root.querySelectorAll('.btn-ex-coach').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openSentenceCoach({
          hanzi: btn.getAttribute('data-zh'),
          pinyin: btn.getAttribute('data-py') || '',
          korean: btn.getAttribute('data-ko') || ''
        });
      });
    });
    root.querySelectorAll('.ex-ko.blurred').forEach(el => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        el.classList.remove('blurred');
      });
    });
  }

  // ==================== SRS & Scope Calculations ====================
  function getScopedWords() {
    const sc = App.state.scope;
    if (sc === '1') return App.words.filter(w => w.level === 1);
    if (sc === '2') return App.words.filter(w => w.level === 2);
    if (sc === '3') return App.words.filter(w => w.level === 3);
    if (sc === '4') return App.words.filter(w => w.level === 4);
    return App.words;
  }

  function getProgress(wordId) {
    return App.state.progress[wordId] || { status: 'new', stage: 0, weak: false, nextReview: '' };
  }

  function isMastered(wordId) {
    const p = getProgress(wordId);
    return p.status === 'known' || p.stage >= 5;
  }

  function isLearning(wordId) {
    const p = getProgress(wordId);
    return p.status === 'learning' && p.stage < 5;
  }

  function getDueQueue() {
    const today = getTodayStr();
    const scoped = getScopedWords();
    const dueReviews = [];
    const newPool = [];

    for (const w of scoped) {
      const p = getProgress(w.id);
      if (p.status === 'learning' && p.stage < 5) {
        if (!p.nextReview || p.nextReview <= today) {
          dueReviews.push(w);
        }
      } else if (p.status === 'new') {
        newPool.push(w);
      }
    }

    // Prioritize weak words first in reviews
    dueReviews.sort((a, b) => (getProgress(b.id).weak ? 1 : 0) - (getProgress(a.id).weak ? 1 : 0));

    const remainingNewQuota = Math.max(0, App.state.dailyNew - App.state.today.newIds.length);
    const dueNew = newPool.slice(0, remainingNewQuota);

    return { dueReviews, dueNew, newPool };
  }

  // ==================== Tab Switching ====================
  function switchTab(tabName) {
    App.activeTab = tabName;
    document.querySelectorAll('.tab-view').forEach(v => v.classList.remove('active'));
    const target = document.getElementById(`tab-${tabName}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('#bottomNav .nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tabName);
    });

    if (tabName === 'home') renderHome();
    if (tabName === 'vocab') renderVocab();
    if (tabName === 'drive') renderDriveUI();
    if (tabName === 'grammar') renderGrammarTab();
    if (tabName === 'hanzi') renderHanziTab();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // ==================== TAB 1: HOME ====================
  function renderHome() {
    const { dueReviews, dueNew } = getDueQueue();
    const totalDue = dueReviews.length + dueNew.length;

    document.getElementById('heroDueCount').textContent = totalDue;
    document.getElementById('heroDueSub').textContent =
      totalDue > 0
        ? `복습 ${dueReviews.length} · 새 단어 ${dueNew.length}`
        : `오늘 목표 완료! 추가 세트로 계속 학습할 수 있어요`;

    document.getElementById('statStreak').textContent = App.state.streak.count;
    document.getElementById('statToday').textContent = App.state.today.solvedIds.length;

    const weakCount = App.words.filter(w => getProgress(w.id).weak).length;
    document.getElementById('statWeak').textContent = weakCount;

    // Level Progress Bars
    const l1 = App.words.filter(w => w.level === 1);
    const l2 = App.words.filter(w => w.level === 2);
    const l3 = App.words.filter(w => w.level === 3);
    const l4 = App.words.filter(w => w.level === 4);

    const calcLvl = (list) => {
      const known = list.filter(w => isMastered(w.id)).length;
      const learn = list.filter(w => isLearning(w.id)).length;
      return { total: list.length, known, learn };
    };

    const p1 = calcLvl(l1);
    const p2 = calcLvl(l2);
    const p3 = calcLvl(l3);
    const p4 = calcLvl(l4);

    document.getElementById('progL1Text').textContent = `${p1.known} / ${p1.total} 익힘`;
    document.getElementById('progL1Known').style.width = `${(p1.known / (p1.total || 1)) * 100}%`;
    document.getElementById('progL1Learn').style.width = `${(p1.learn / (p1.total || 1)) * 100}%`;

    document.getElementById('progL2Text').textContent = `${p2.known} / ${p2.total} 익힘`;
    document.getElementById('progL2Known').style.width = `${(p2.known / (p2.total || 1)) * 100}%`;
    document.getElementById('progL2Learn').style.width = `${(p2.learn / (p2.total || 1)) * 100}%`;

    document.getElementById('progL3Text').textContent = `${p3.known} / ${p3.total} 익힘`;
    document.getElementById('progL3Known').style.width = `${(p3.known / (p3.total || 1)) * 100}%`;
    document.getElementById('progL3Learn').style.width = `${(p3.learn / (p3.total || 1)) * 100}%`;

    document.getElementById('progL4Text').textContent = `${p4.known} / ${p4.total} 익힘`;
    document.getElementById('progL4Known').style.width = `${(p4.known / (p4.total || 1)) * 100}%`;
    document.getElementById('progL4Learn').style.width = `${(p4.learn / (p4.total || 1)) * 100}%`;

    const allKnown = p1.known + p2.known + p3.known + p4.known;
    const allPct = Math.round((allKnown / (App.words.length || 1)) * 100);
    document.getElementById('totalProgressPct').textContent = `${allPct}% (${allKnown}/${App.words.length})`;

    // Sync inline segmented settings
    document.querySelectorAll('#segDailyNew .seg-btn').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.val) === App.state.dailyNew);
    });
    document.querySelectorAll('#segScope .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.val === App.state.scope);
    });
    document.querySelectorAll('#segVibrate .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.val === App.state.vibrate);
    });

    renderWeeklyChart();
    const syncIn = document.getElementById('syncIdInput');
    if (syncIn && window.BongSync && document.activeElement !== syncIn) {
      syncIn.value = window.BongSync.getSyncId();
    }
  }

  function renderWeeklyChart() {
    const chartEl = document.getElementById('weeklyChart');
    const pillEl = document.getElementById('shanghaiMasteredPill');
    const totalShanghai = App.shanghai.reduce((acc, c) => acc + (c.sentences || []).length, 0);
    const doneShanghai = Object.values(App.state.shanghaiDone || {}).filter(x => x && x.done).length;
    if (pillEl) {
      pillEl.textContent = `회화 익힘 ${doneShanghai} / ${totalShanghai || 280}`;
    }
    if (!chartEl) return;

    const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
    const days = [];
    for (let offset = -6; offset <= 0; offset++) {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      const ds = getTodayStr(offset);
      const h = (App.state.dailyHistory && App.state.dailyHistory[ds]) || { solved: 0, speaking: 0 };
      const count = (h.solved || 0) + (h.speaking || 0);
      days.push({ ds, label: offset === 0 ? '오늘' : dayNames[d.getDay()], count, isToday: offset === 0 });
    }
    const maxVal = Math.max(10, ...days.map(x => x.count));

    chartEl.innerHTML = days.map(day => {
      const pct = day.count > 0 ? Math.max(8, Math.round((day.count / maxVal) * 100)) : 4;
      return `
        <div class="week-col ${day.isToday ? 'today' : ''}">
          <span class="week-val">${day.count > 0 ? day.count : ''}</span>
          <div class="week-bar-track">
            <div class="week-bar-fill" style="height:${pct}%; opacity:${day.count > 0 ? 1 : 0.25};"></div>
          </div>
          <span class="week-day">${day.label}</span>
        </div>
      `;
    }).join('');
  }

  function updateSyncStatusUI(info) {
    const pill = document.getElementById('syncStatusPill');
    const topBtn = document.getElementById('btnTopSync');
    if (!info) return;
    let label = info.message || '대기 중';
    let cls = 'sync-pill';
    let icon = '☁️';

    if (info.status === 'syncing') {
      label = '동기화 중…';
      icon = '🔄';
    } else if (info.status === 'synced') {
      const t = info.lastSyncAt ? info.lastSyncAt.toTimeString().slice(0, 5) : '';
      label = t ? `동기화됨 (${t})` : '동기화됨';
      cls = 'sync-pill synced';
      icon = '☁️';
    } else if (info.status === 'offline') {
      label = '오프라인 · 로컬 저장';
      cls = 'sync-pill warn';
      icon = '📴';
    } else if (info.status === 'setup_needed') {
      label = 'SQL 테이블 생성 필요';
      cls = 'sync-pill warn';
      icon = '⚠️';
    } else if (info.status === 'error') {
      label = info.message || '로컬 저장 중';
      cls = 'sync-pill warn';
      icon = '⚠️';
    }

    if (pill) {
      pill.textContent = label;
      pill.className = cls;
    }
    if (topBtn) {
      topBtn.textContent = icon;
      topBtn.title = `Supabase 동기화 (${info.syncId || 'bong'}): ${label}`;
    }
  }

  // ==================== ACTIVE-RECALL MICRO-SET ENGINE ====================
  function openOverlay() {
    stopDriveAudio();
    document.getElementById('studyOverlay').classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function closeOverlay() {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    document.getElementById('studyOverlay').classList.remove('open');
    document.body.style.overflow = '';
    App.session = null;
    renderHome();
    if (App.activeTab === 'vocab') renderVocab();
  }

  function startStudySet(customWords = null, title = '오늘의 세트') {
    let selected = [];
    if (Array.isArray(customWords) && customWords.length > 0) {
      selected = customWords.slice(0, 6);
    } else {
      const { dueReviews, dueNew, newPool } = getDueQueue();
      selected = [...dueReviews.slice(0, 3)];
      const needMore = 5 - selected.length;
      if (needMore > 0) {
        const pool = dueNew.length > 0 ? dueNew : newPool;
        selected.push(...pool.slice(0, needMore));
      }
      if (selected.length === 0) {
        selected = shuffle(getScopedWords()).slice(0, 5);
      }
    }

    const queue = selected.map(w => {
      const p = getProgress(w.id);
      if (p.status === 'learning' && p.stage >= 1) {
        return { type: 'quiz', word: w, isNew: false };
      }
      return { type: 'learn', word: w, isNew: p.status === 'new' };
    });

    App.session = {
      mode: 'set',
      title,
      words: selected,
      queue,
      index: 0,
      solvedCount: 0,
      missedWords: [],
      history: [],
      revealed: false,
      hintShown: false,
      answered: false,
      lastCorrect: false
    };

    openOverlay();
    renderStudyStep();
  }

  function pushSessionHistory() {
    const s = App.session;
    s.history.push({
      queue: s.queue.map(q => ({ ...q })),
      index: s.index,
      solvedCount: s.solvedCount,
      missedWords: [...s.missedWords],
      progressSnapshot: JSON.stringify(App.state.progress)
    });
  }

  function undoSessionStep() {
    const s = App.session;
    if (!s || s.history.length === 0) return;
    const prev = s.history.pop();
    s.queue = prev.queue;
    s.index = prev.index;
    s.solvedCount = prev.solvedCount;
    s.missedWords = prev.missedWords;
    App.state.progress = JSON.parse(prev.progressSnapshot);
    saveState();
    s.revealed = false;
    s.hintShown = false;
    s.answered = false;
    renderStudyStep();
  }

  function pickDistractors(targetWord, count = 3) {
    const pool = (App.session && App.session.title.includes('접속사'))
      ? App.conjunctions.map(conjToWordObj)
      : App.words.filter(w => w.level === targetWord.level);
    const filtered = pool.filter(w => w.id !== targetWord.id && w.ko !== targetWord.ko && w.hanzi !== targetWord.hanzi);
    return shuffle(filtered).slice(0, count);
  }

  function renderStudyStep() {
    const s = App.session;
    const root = document.getElementById('studyOverlayInner');
    if (!s) return;

    if (s.index >= s.queue.length) {
      renderSessionComplete();
      return;
    }

    const item = s.queue[s.index];
    const w = item.word;
    const pct = Math.round(((s.index) / Math.max(1, s.queue.length)) * 100);
    const levelSeal = typeof w.level === 'number' ? `${w.level}级` : w.level;

    const topbarHtml = `
      <div class="study-topbar">
        <button class="icon-btn" id="btnOverlayClose" title="닫기">✕</button>
        ${s.history.length > 0 ? `<button class="icon-btn" id="btnOverlayUndo">↩ 이전</button>` : ''}
        <div class="study-prog-wrap"><div class="study-prog-fill" style="width:${pct}%"></div></div>
        <span class="study-step-text">${s.index + 1} / ${s.queue.length}</span>
      </div>
    `;

    if (item.type === 'learn') {
      const longClass = w.hanzi.length >= 4 ? 'long' : '';
      const isHskWord = typeof w.level === 'number';
      root.innerHTML = `
        ${topbarHtml}
        <div class="study-card">
          <div class="study-card-meta">
            <span class="seal-badge">${escHtml(levelSeal)}</span>
            <span class="mode-pill">새 단어 · ${escHtml(w.pos || '어휘')}</span>
          </div>
          <div class="study-hanzi ${longClass}">${escHtml(w.hanzi)}</div>
          ${isHskWord && w.hanja ? `<div style="margin:-4px 0 10px;"><span class="hanja-pill" style="margin-top:0;">${escHtml(w.hanja)}</span></div>` : ''}
          <button class="mini-btn jade" id="btnCardSpeak" type="button">🔊 발음 듣기</button>

          <div class="reveal-box ${s.revealed ? 'revealed' : ''}" id="revealBox">
            ${s.revealed ? `
              <div>
                <span class="reveal-pinyin">${escHtml(w.pinyin)}</span>
                ${w.koPron ? `<span class="reveal-kopron">[${escHtml(w.koPron)}]</span>` : ''}
              </div>
              <div class="reveal-ko">${escHtml(w.ko)}</div>
            ` : `
              <div class="reveal-placeholder">👆 눌러서 병음 · 뜻 보기</div>
            `}
          </div>

          ${renderExampleCardHtml(w.exZh, w.exPinyin, w.exMeaning, w.hanzi, !s.revealed)}

          ${s.revealed && w.tip ? `
            <div class="tip-callout">
              <div class="tip-callout-title">💡 기억 · 헷갈림 주의</div>
              <div class="tip-callout-body">${escHtml(w.tip)}</div>
            </div>
          ` : ''}
        </div>

        <div class="study-actions">
          <button class="btn-unknown" id="btnMarkUnknown">
            <span>모름 · 외우고 확인</span>
            <span class="btn-sub-caption">잠시 후 퀴즈로 재확인</span>
          </button>
          <button class="btn-known" id="btnMarkKnown">
            <span>알고 있음</span>
            <span class="btn-sub-caption">익힘 처리 · 다시 안 나와요</span>
          </button>
        </div>
      `;

      wireExampleCardInteractions(root);
      document.getElementById('btnOverlayClose').onclick = closeOverlay;
      const undoBtn = document.getElementById('btnOverlayUndo');
      if (undoBtn) undoBtn.onclick = undoSessionStep;
      document.getElementById('btnCardSpeak').onclick = () => speakText(w.hanzi, 'zh-CN', 0.78);

      document.getElementById('revealBox').onclick = () => {
        if (!s.revealed) {
          s.revealed = true;
          vibrate(15);
          speakText(w.hanzi, 'zh-CN', 0.78);
          renderStudyStep();
        }
      };

      document.getElementById('btnMarkUnknown').onclick = () => {
        pushSessionHistory();
        vibrate(25);
        const cur = getProgress(w.id);
        setWordProgress(w.id, {
          status: 'learning',
          stage: Math.max(1, cur.stage || 1),
          weak: true,
          nextReview: getTodayStr(1)
        });
        recordActivity(w.id, item.isNew);
        // Schedule immediate in-session verification quiz 2-3 cards later
        const insertAt = Math.min(s.queue.length, s.index + 3);
        s.queue.splice(insertAt, 0, { type: 'quiz', word: w, isNew: false });
        s.solvedCount++;
        s.index++;
        s.revealed = false;
        renderStudyStep();
      };

      document.getElementById('btnMarkKnown').onclick = () => {
        pushSessionHistory();
        vibrate(15);
        setWordProgress(w.id, {
          status: 'known',
          stage: 5,
          weak: false,
          nextReview: getTodayStr(30)
        });
        recordActivity(w.id, item.isNew);
        // Remove any scheduled future quiz for this word in this session
        s.queue = s.queue.filter((q, idx) => idx <= s.index || q.word.id !== w.id);
        s.solvedCount++;
        s.index++;
        s.revealed = false;
        renderStudyStep();
      };
      return;
    }

    if (item.type === 'quiz') {
      if (!item.choices) {
        item.choices = shuffle([w, ...pickDistractors(w, 3)]);
      }
      const longClass = w.hanzi.length >= 4 ? 'long' : '';
      const isHskWord = typeof w.level === 'number';
      root.innerHTML = `
        ${topbarHtml}
        <div class="study-card">
          <div class="study-card-meta">
            <span class="seal-badge">${escHtml(levelSeal)}</span>
            <span class="mode-pill quiz">뜻 고르기</span>
          </div>
          <div class="study-hanzi ${longClass}">${escHtml(w.hanzi)}</div>
          <div style="display:flex; justify-content:center; flex-wrap:wrap; gap:8px; margin-bottom:4px;">
            <button class="mini-btn jade" id="btnCardSpeak" type="button">🔊 발음 듣기</button>
            ${!s.answered ? `<button class="mini-btn" id="btnShowPinyin" type="button">${s.hintShown ? escHtml(w.pinyin) : '병음 보기'}</button>` : `<span class="mini-btn">${escHtml(w.pinyin)}</span>`}
            ${!s.answered && isHskWord && w.hanja ? `<button class="mini-btn" id="btnShowHanja" type="button">${s.hanjaHintShown ? escHtml(w.hanja) : '한자 뜻음'}</button>` : ''}
          </div>

          <div class="choice-list" id="quizChoiceList">
            ${item.choices.map((c, idx) => {
              let cls = 'choice-btn';
              if (s.answered) {
                if (c.id === w.id) cls += ' correct';
                else if (idx === s.selectedChoiceIdx) cls += ' wrong';
              }
              return `<button class="${cls}" data-idx="${idx}" ${s.answered ? 'disabled' : ''}>
                <span>${escHtml(c.ko)}</span>
                ${s.answered && c.id === w.id ? '<span>✓</span>' : ''}
              </button>`;
            }).join('')}
          </div>

          ${s.answered ? `
            <div class="feedback-banner ${s.lastCorrect ? 'ok' : 'bad'}">
              ${s.lastCorrect ? '✓ 정답! · 내일 복습으로 넘어갑니다' : '✕ 오답 · 몇 장 뒤에 예문 빈칸으로 다시 나와요'}
            </div>
            ${w.hanja ? `<div class="hanja-pill" style="margin-top:8px;">${escHtml(w.hanja)}</div>` : ''}
            ${renderExampleCardHtml(w.exZh, w.exPinyin, w.exMeaning, w.hanzi, false)}
            ${w.tip ? `
              <div class="tip-callout">
                <div class="tip-callout-title">💡 기억 · 헷갈림 주의</div>
                <div class="tip-callout-body">${escHtml(w.tip)}</div>
              </div>
            ` : ''}
          ` : ''}
        </div>

        ${s.answered ? `
          <div style="margin-top:auto;">
            <button class="btn-primary" id="btnQuizNext">다음 →</button>
          </div>
        ` : ''}
      `;

      wireExampleCardInteractions(root);
      document.getElementById('btnOverlayClose').onclick = closeOverlay;
      const undoBtn = document.getElementById('btnOverlayUndo');
      if (undoBtn) undoBtn.onclick = undoSessionStep;
      document.getElementById('btnCardSpeak').onclick = () => speakText(w.hanzi, 'zh-CN', 0.78);

      const pyBtn = document.getElementById('btnShowPinyin');
      if (pyBtn) {
        pyBtn.onclick = () => {
          s.hintShown = true;
          renderStudyStep();
        };
      }
      const hjHintBtn = document.getElementById('btnShowHanja');
      if (hjHintBtn) {
        hjHintBtn.onclick = () => {
          s.hanjaHintShown = true;
          renderStudyStep();
        };
      }

      if (!s.answered) {
        root.querySelectorAll('#quizChoiceList .choice-btn').forEach(btn => {
          btn.onclick = () => {
            pushSessionHistory();
            const chosenIdx = Number(btn.dataset.idx);
            const chosen = item.choices[chosenIdx];
            const isOk = chosen.id === w.id;
            s.selectedChoiceIdx = chosenIdx;
            s.answered = true;
            s.lastCorrect = isOk;
            s.solvedCount++;

            const cur = getProgress(w.id);
            if (isOk) {
              vibrate(18);
              const nextStage = Math.min(5, (cur.stage || 0) + 1);
              setWordProgress(w.id, {
                status: nextStage >= 5 ? 'known' : 'learning',
                stage: nextStage,
                weak: nextStage < 2 ? cur.weak : false,
                nextReview: getTodayStr(SRS_DAYS[nextStage] || 1)
              });
            } else {
              vibrate([40, 40, 40]);
              setWordProgress(w.id, {
                status: 'learning',
                stage: 1,
                weak: true,
                nextReview: getTodayStr(1)
              });
              if (!s.missedWords.some(m => m.id === w.id)) s.missedWords.push(w);
              // Escalate to contextual cloze quiz 2-3 cards later!
              const alreadyCloze = s.queue.slice(s.index + 1).some(q => q.type === 'cloze' && q.word.id === w.id);
              if (!alreadyCloze && w.exZh && w.exZh.includes(w.hanzi.replace(/…|\.\.\./g, ''))) {
                const insertAt = Math.min(s.queue.length, s.index + 3);
                s.queue.splice(insertAt, 0, { type: 'cloze', word: w, isNew: false });
              }
            }
            recordActivity(w.id, false);
            speakText(w.hanzi, 'zh-CN', 0.8);
            renderStudyStep();
          };
        });
      } else {
        document.getElementById('btnQuizNext').onclick = () => {
          s.index++;
          s.answered = false;
          s.hintShown = false;
          s.hanjaHintShown = false;
          renderStudyStep();
        };
      }
      return;
    }

    if (item.type === 'cloze') {
      if (!item.choices) {
        item.choices = shuffle([w, ...pickDistractors(w, 3)]);
      }
      const cleanTarget = w.hanzi.replace(/…|\.\.\./g, '');
      const blankedSentence = s.answered
        ? escHtml(w.exZh).replace(escHtml(cleanTarget), `<span class="cloze-blank">${escHtml(cleanTarget)}</span>`)
        : escHtml(w.exZh).replace(escHtml(cleanTarget), `<span class="cloze-blank">＿＿</span>`);

      root.innerHTML = `
        ${topbarHtml}
        <div class="study-card">
          <div class="study-card-meta">
            <span class="seal-badge">${escHtml(levelSeal)}</span>
            <span class="mode-pill cloze">예문 빈칸 · 문맥 복습</span>
          </div>
          <div class="cloze-sentence">${blankedSentence}</div>
          <div style="display:flex; justify-content:center; gap:8px;">
            ${!s.answered ? `<button class="mini-btn" id="btnClozeHint" type="button">${s.hintShown ? escHtml(w.exMeaning) : '해석 보기'}</button>` : `<div style="font-size:13.5px; font-weight:700; color:var(--text-sub);">${escHtml(w.exMeaning)}</div>`}
          </div>

          <div class="choice-grid-2" id="clozeChoiceList">
            ${item.choices.map((c, idx) => {
              let cls = 'choice-btn zh-choice';
              if (s.answered) {
                if (c.id === w.id) cls += ' correct';
                else if (idx === s.selectedChoiceIdx) cls += ' wrong';
              }
              return `<button class="${cls}" data-idx="${idx}" ${s.answered ? 'disabled' : ''}>${escHtml(c.hanzi)}</button>`;
            }).join('')}
          </div>

          ${s.answered ? `
            <div class="feedback-banner ${s.lastCorrect ? 'ok' : 'bad'}">
              ${s.lastCorrect ? '✓ 문맥 복습 완료! 기억에 단단히 남았어요' : '✕ 다시 확인! 내일 복습 목록 맨 앞에 나올 거예요'}
            </div>
            <div style="margin-top:10px; font-size:14px; font-weight:700;">
              <span class="zh" style="font-size:20px;">${escHtml(w.hanzi)}</span>
              <span style="color:var(--jade); margin:0 6px;">${escHtml(w.pinyin)}</span>
              <span>${escHtml(w.ko)}</span>
            </div>
            ${w.hanja ? `<div class="hanja-pill">${escHtml(w.hanja)}</div>` : ''}
            ${renderExampleCardHtml(w.exZh, w.exPinyin, w.exMeaning, w.hanzi, false)}
          ` : ''}
        </div>

        ${s.answered ? `
          <div style="margin-top:auto;">
            <button class="btn-primary" id="btnClozeNext">다음 →</button>
          </div>
        ` : ''}
      `;

      wireExampleCardInteractions(root);
      document.getElementById('btnOverlayClose').onclick = closeOverlay;
      const undoBtn = document.getElementById('btnOverlayUndo');
      if (undoBtn) undoBtn.onclick = undoSessionStep;

      const hintBtn = document.getElementById('btnClozeHint');
      if (hintBtn) {
        hintBtn.onclick = () => {
          s.hintShown = true;
          renderStudyStep();
        };
      }

      if (!s.answered) {
        root.querySelectorAll('#clozeChoiceList .choice-btn').forEach(btn => {
          btn.onclick = () => {
            pushSessionHistory();
            const chosenIdx = Number(btn.dataset.idx);
            const chosen = item.choices[chosenIdx];
            const isOk = chosen.id === w.id;
            s.selectedChoiceIdx = chosenIdx;
            s.answered = true;
            s.lastCorrect = isOk;
            s.solvedCount++;

            if (isOk) {
              vibrate(18);
              setWordProgress(w.id, {
                status: 'learning',
                stage: 2,
                weak: false,
                nextReview: getTodayStr(1)
              });
            } else {
              vibrate([40, 40, 40]);
              setWordProgress(w.id, {
                status: 'learning',
                stage: 1,
                weak: true,
                nextReview: getTodayStr(1)
              });
            }
            recordActivity(w.id, false);
            speakText(w.exZh, 'zh-CN', 0.82);
            renderStudyStep();
          };
        });
      } else {
        document.getElementById('btnClozeNext').onclick = () => {
          s.index++;
          s.answered = false;
          s.hintShown = false;
          renderStudyStep();
        };
      }
    }
  }

  function renderSessionComplete() {
    const s = App.session;
    const root = document.getElementById('studyOverlayInner');
    vibrate([20, 30, 20]);

    const missedHtml = s.missedWords.length > 0 ? `
      <div class="panel" style="text-align:left; margin-top:14px;">
        <div class="section-label"><span>다시 복습할 약한 단어 (${s.missedWords.length}개)</span></div>
        ${s.missedWords.map(w => `
          <div class="cf-word-row">
            <div><b class="zh" style="font-size:18px;">${escHtml(w.hanzi)}</b> <span style="color:var(--jade); font-weight:700;">${escHtml(w.pinyin)}</span></div>
            <div style="font-weight:700; color:var(--text-sub);">${escHtml(w.ko)}</div>
          </div>
        `).join('')}
      </div>
    ` : '';

    root.innerHTML = `
      <div class="study-topbar">
        <button class="icon-btn" id="btnOverlayClose">✕</button>
        <div class="study-prog-wrap"><div class="study-prog-fill" style="width:100%"></div></div>
        <span class="study-step-text">완료</span>
      </div>

      <div class="panel complete-hero">
        <div class="complete-hao">好!</div>
        <h2 style="margin:0 0 6px; font-size:21px;">세트 학습 완료</h2>
        <div style="font-size:14px; font-weight:600; color:var(--text-sub);">
          총 <b>${s.solvedCount}장</b>을 풀었어요.${s.missedWords.length > 0 ? ` 틀린 ${s.missedWords.length}개는 내일 다시 나와요.` : ' 완벽해요!'}
        </div>
      </div>

      ${missedHtml}

      <div style="display:flex; flex-direction:column; gap:10px; margin-top:auto;">
        <button class="btn-primary" id="btnMoreSet">⚡ 한 세트 더 공부하기</button>
        <button class="btn-secondary" id="btnDriveThese">🚗 방금 푼 단어 드라이브 연속 듣기</button>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
          <button class="btn-secondary" id="btnUndoLast">↩ 마지막 카드 다시</button>
          <button class="btn-secondary" id="btnDoneHome">처음으로</button>
        </div>
      </div>
    `;

    document.getElementById('btnOverlayClose').onclick = closeOverlay;
    document.getElementById('btnDoneHome').onclick = closeOverlay;
    document.getElementById('btnMoreSet').onclick = () => startStudySet();
    document.getElementById('btnUndoLast').onclick = undoSessionStep;
    document.getElementById('btnDriveThese').onclick = () => {
      const words = [...s.words];
      closeOverlay();
      launchCustomDrive(words, `방금 학습한 단어 (${words.length}개)`);
    };
  }

  // ==================== WEAK WORDS PAIR MATCHING GAME ====================
  function openPairMatch() {
    const weak = App.words.filter(w => getProgress(w.id).weak);
    const learning = App.words.filter(w => isLearning(w.id) && !getProgress(w.id).weak);
    const scoped = shuffle(getScopedWords());
    const pool = [...shuffle(weak), ...shuffle(learning), ...scoped];
    const picked = [];
    const seen = new Set();
    for (const w of pool) {
      if (picked.length >= 5) break;
      if (!seen.has(w.id)) {
        seen.add(w.id);
        picked.push(w);
      }
    }

    App.session = {
      mode: 'match',
      pairs: picked,
      leftOrder: shuffle(picked),
      rightOrder: shuffle(picked),
      selLeft: null,
      selRight: null,
      matchedIds: new Set()
    };

    openOverlay();
    renderPairMatch();
  }

  function renderPairMatch() {
    const s = App.session;
    const root = document.getElementById('studyOverlayInner');
    const done = s.matchedIds.size === s.pairs.length;

    root.innerHTML = `
      <div class="study-topbar">
        <button class="icon-btn" id="btnOverlayClose">✕</button>
        <div class="study-prog-wrap"><div class="study-prog-fill" style="width:${(s.matchedIds.size / s.pairs.length) * 100}%"></div></div>
        <span class="study-step-text">${s.matchedIds.size} / ${s.pairs.length}</span>
      </div>

      <div class="panel">
        <div class="section-label">
          <span>🧩 약한 단어 짝맞추기</span>
          <span>왼쪽 한자 ↔ 오른쪽 뜻 연결</span>
        </div>
        ${done ? `
          <div class="complete-hero" style="padding:18px 8px;">
            <div class="complete-hao" style="font-size:52px;">好!</div>
            <div style="font-size:16px; font-weight:800;">5쌍 모두 연결 완료!</div>
          </div>
        ` : `
          <div class="match-grid">
            <div class="match-col">
              ${s.leftOrder.map(w => {
                const isM = s.matchedIds.has(w.id);
                const isSel = s.selLeft === w.id;
                return `<button class="match-tile zh-tile ${isM ? 'matched' : ''} ${isSel ? 'selected' : ''}" data-side="L" data-id="${w.id}">${escHtml(w.hanzi)}</button>`;
              }).join('')}
            </div>
            <div class="match-col">
              ${s.rightOrder.map(w => {
                const isM = s.matchedIds.has(w.id);
                const isSel = s.selRight === w.id;
                return `<button class="match-tile ko-tile ${isM ? 'matched' : ''} ${isSel ? 'selected' : ''}" data-side="R" data-id="${w.id}">${escHtml(w.ko)}</button>`;
              }).join('')}
            </div>
          </div>
        `}
      </div>

      <div style="display:flex; flex-direction:column; gap:8px; margin-top:auto;">
        ${done ? `<button class="btn-primary" id="btnMatchAgain">🔄 한 판 더 하기</button>` : ''}
        <button class="btn-secondary" id="btnMatchClose">닫기</button>
      </div>
    `;

    document.getElementById('btnOverlayClose').onclick = closeOverlay;
    document.getElementById('btnMatchClose').onclick = closeOverlay;
    const again = document.getElementById('btnMatchAgain');
    if (again) again.onclick = openPairMatch;

    root.querySelectorAll('.match-tile').forEach(tile => {
      tile.onclick = () => {
        const side = tile.dataset.side;
        const id = tile.dataset.id;
        if (side === 'L') {
          s.selLeft = id;
          const w = App.wordMap.get(id);
          if (w) speakText(w.hanzi, 'zh-CN', 0.8);
        } else {
          s.selRight = id;
        }

        if (s.selLeft && s.selRight) {
          if (s.selLeft === s.selRight) {
            vibrate(18);
            s.matchedIds.add(s.selLeft);
            recordActivity(s.selLeft, false);
            s.selLeft = null;
            s.selRight = null;
            renderPairMatch();
          } else {
            vibrate([35, 35, 35]);
            const lEl = root.querySelector(`.match-tile[data-side="L"][data-id="${s.selLeft}"]`);
            const rEl = root.querySelector(`.match-tile[data-side="R"][data-id="${s.selRight}"]`);
            if (lEl) lEl.classList.add('shake');
            if (rEl) rEl.classList.add('shake');
            s.selLeft = null;
            s.selRight = null;
            setTimeout(() => renderPairMatch(), 320);
          }
        } else {
          renderPairMatch();
        }
      };
    });
  }

  // ==================== TAB 2: VOCABULARY LIST ====================
  function getFilteredVocab() {
    const q = App.vocabQuery.trim().toLowerCase();
    return App.words.filter(w => {
      const p = getProgress(w.id);
      if (App.vocabFilter === '1' && w.level !== 1) return false;
      if (App.vocabFilter === '2' && w.level !== 2) return false;
      if (App.vocabFilter === '3' && w.level !== 3) return false;
      if (App.vocabFilter === '4' && w.level !== 4) return false;
      if (App.vocabFilter === 'weak' && !p.weak) return false;
      if (App.vocabFilter === 'today' && !App.state.today.solvedIds.includes(w.id)) return false;
      if (App.vocabFilter === 'known' && !isMastered(w.id)) return false;
      if (App.vocabFilter === 'new' && p.status !== 'new') return false;
      if (App.vocabPos !== 'all' && w.pos !== App.vocabPos) return false;

      if (q) {
        const hay = `${w.hanzi} ${w.pinyin} ${w.koPron} ${w.ko} ${w.hanja || ''} ${w.en}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderSrsBadge(wordId) {
    const p = getProgress(wordId);
    if (p.status === 'known' || p.stage >= 5) {
      return `<span class="known-pill">알고 있음</span>`;
    }
    let dots = '';
    for (let i = 1; i <= 5; i++) {
      let cls = 'srs-dot';
      if (i <= p.stage) cls += p.weak ? ' weak' : ' on';
      dots += `<i class="${cls}"></i>`;
    }
    return `<div class="srs-dots" title="숙련도 ${p.stage}/5">${dots}</div>`;
  }

  function renderVocab() {
    const list = getFilteredVocab();
    document.getElementById('vocabCountLabel').textContent = `총 ${list.length.toLocaleString()}개 단어`;

    const container = document.getElementById('vocabList');
    const visible = list.slice(0, App.vocabLimit);

    if (visible.length === 0) {
      container.innerHTML = `<div class="empty-state">조건에 맞는 단어가 없습니다.</div>`;
      document.getElementById('btnVocabMore').style.display = 'none';
      return;
    }

    container.innerHTML = visible.map(w => {
      const known = isMastered(w.id);
      return `
        <div class="vocab-item" data-id="${w.id}">
          <div class="vocab-head">
            <div class="vocab-main">
              <div class="vocab-top">
                <span class="seal-badge">${w.level}级</span>
                <span class="vocab-hanzi">${escHtml(w.hanzi)}</span>
                <span class="vocab-pinyin">${escHtml(w.pinyin)}</span>
                ${w.koPron ? `<span class="vocab-kopron">[${escHtml(w.koPron)}]</span>` : ''}
              </div>
              <div class="vocab-meaning">[${escHtml(w.pos)}] ${escHtml(w.ko)}</div>
              ${w.hanja ? `<div class="vocab-hanja-line">${escHtml(w.hanja)}</div>` : ''}
            </div>
            <div class="vocab-status">${renderSrsBadge(w.id)}</div>
          </div>
          <div class="vocab-detail">
            ${w.hanja ? `<div class="hanja-pill" style="margin-top:10px;">한자 뜻음: ${escHtml(w.hanja)}</div>` : ''}
            ${renderExampleCardHtml(w.exZh, w.exPinyin, w.exMeaning, w.hanzi, false)}
            ${w.tip ? `
              <div class="tip-callout">
                <div class="tip-callout-title">💡 기억 · 헷갈림 주의</div>
                <div class="tip-callout-body">${escHtml(w.tip)}</div>
              </div>
            ` : ''}
            <div class="vocab-detail-actions">
              <button class="mini-btn jade btn-v-speak" type="button" data-zh="${escHtml(w.hanzi)}">🔊 단어 발음</button>
              ${known
                ? `<button class="mini-btn coral btn-v-relearn" type="button" data-id="${w.id}">↺ 다시 복습에 넣기</button>`
                : `<button class="mini-btn jade btn-v-known" type="button" data-id="${w.id}">✓ 알고 있음 처리</button>`
              }
            </div>
          </div>
        </div>
      `;
    }).join('');

    wireExampleCardInteractions(container);

    container.querySelectorAll('.vocab-head').forEach(head => {
      head.onclick = () => {
        const item = head.closest('.vocab-item');
        item.classList.toggle('open');
      };
    });

    container.querySelectorAll('.btn-v-speak').forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        speakText(btn.dataset.zh, 'zh-CN', 0.8);
      };
    });

    container.querySelectorAll('.btn-v-known').forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        setWordProgress(id, { status: 'known', stage: 5, weak: false, nextReview: getTodayStr(30) });
        saveState();
        renderVocab();
      };
    });

    container.querySelectorAll('.btn-v-relearn').forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        setWordProgress(id, { status: 'learning', stage: 1, weak: true, nextReview: getTodayStr(0) });
        saveState();
        renderVocab();
      };
    });

    const moreBtn = document.getElementById('btnVocabMore');
    const remain = list.length - visible.length;
    if (remain > 0) {
      moreBtn.style.display = 'inline-flex';
      moreBtn.textContent = `${remain.toLocaleString()}개 더 보기`;
    } else {
      moreBtn.style.display = 'none';
    }
  }

  // ==================== TAB 3: 🚗 DRIVE MODE (CAR HANDS-FREE PLAYER) ====================
  function launchCustomDrive(items, label, isPhrase = false) {
    App.drive.customItems = items;
    App.drive.customLabel = label;
    App.drive.customIsPhrase = isPhrase;
    App.drive.source = 'custom';
    switchTab('drive');
    buildDriveTracks();
    loadDriveTrack('0');
    toggleDrivePlay();
  }

  function buildDriveTracks() {
    const sel = document.getElementById('driveTrackSelect');
    const src = App.drive.source;
    sel.innerHTML = '';

    document.querySelectorAll('#driveSourceChips .chip').forEach(c => {
      c.classList.toggle('active', c.dataset.src === src);
    });

    if (src === 'custom' && App.drive.customItems) {
      sel.innerHTML = `<option value="0">${escHtml(App.drive.customLabel)}</option>`;
      return;
    }

    if (src === 'bank_it') {
      const bankCats = App.shanghai.filter(c => c.area === '은행IT');
      const totalBank = bankCats.reduce((acc, c) => acc + c.sentences.length, 0);
      let html = `<option value="all">🏦 은행 IT 부장 전체 (${totalBank}문장)</option>`;
      bankCats.forEach((c, idx) => {
        html += `<option value="${idx}">${c.icon || ''} ${escHtml(c.category)} (${c.sentences.length}문장)</option>`;
      });
      sel.innerHTML = html;
      sel.value = 'all';
      return;
    }

    if (src === 'shanghai') {
      const totalAll = App.shanghai.reduce((acc, c) => acc + c.sentences.length, 0);
      const totalBank = App.shanghai.filter(c => c.area === '은행IT').reduce((acc, c) => acc + c.sentences.length, 0);
      const totalOffice = App.shanghai.filter(c => c.area === '사무실').reduce((acc, c) => acc + c.sentences.length, 0);
      const totalLife = App.shanghai.filter(c => c.area === '일상').reduce((acc, c) => acc + c.sentences.length, 0);
      let html = `
        <option value="all">🏙️ 상하이·은행IT 전체 (${totalAll}문장)</option>
        <option value="bank_it">🏦 은행 IT 부장 실무 (${totalBank}문장)</option>
        <option value="office">🏢 사무실 공통 회화 (${totalOffice}문장)</option>
        <option value="life">🍜 상하이 일상 회화 (${totalLife}문장)</option>
      `;
      App.shanghai.forEach((c, idx) => {
        html += `<option value="${idx}">${c.icon || ''} ${escHtml(c.category)} (${c.sentences.length}문장)</option>`;
      });
      sel.innerHTML = html;
      sel.value = '0';
      return;
    }

    if (src === 'hsk30_1' || src === 'hsk30_2' || src === 'hsk30_3' || src === 'hsk30_4') {
      const lvl = Number(src.replace('hsk30_', ''));
      const list = App.words.filter(w => w.level === lvl);
      const chunk = 50;
      const numChunks = Math.ceil(list.length / chunk);
      let html = `<option value="all">HSK 3.0 ${lvl}급 전체 (1~${list.length}번)</option>`;
      for (let i = 0; i < numChunks; i++) {
        const s = i * chunk + 1;
        const e = Math.min(list.length, (i + 1) * chunk);
        html += `<option value="${i}">${i + 1}트랙 (${s}~${e}번 · ${e - s + 1}단어)</option>`;
      }
      sel.innerHTML = html;
      sel.value = '0';
      return;
    }

    if (src === 'hsk30_weak') {
      const cnt = App.words.filter(w => getProgress(w.id).weak).length;
      sel.innerHTML = `<option value="all">약한 단어 전체 (${cnt}개)</option>`;
      return;
    }

    if (src === 'hsk30_today') {
      const cnt = App.state.today.solvedIds.length;
      sel.innerHTML = `<option value="all">오늘 푼 단어 전체 (${cnt}개)</option>`;
      return;
    }

    if (src === 'phrase_2' || src === 'phrase_3') {
      const cats = src === 'phrase_2' ? App.phrases2 : App.phrases3;
      sel.innerHTML = cats.map((c, idx) => `<option value="${idx}">${escHtml(c.category)} (${c.sentences.length}문장)</option>`).join('');
      return;
    }

    if (src === 'conj') {
      sel.innerHTML = `<option value="all">필수 접속사 패턴 전체 (${App.conjunctions.length}개)</option>`;
      return;
    }

    if (src === 'radical') {
      sel.innerHTML = `
        <option value="all">부수 단어장 전체 (1~${App.radicals.length}번)</option>
        <option value="0">1일차 子, 女 부수 (1~16번)</option>
        <option value="1">2일차 足, 目 부수 (17~32번)</option>
        <option value="2">3일차 心/忄, 耳 부수 (33~49번)</option>
        <option value="3">4일차 月, 水/氵 부수 (50~71번)</option>
        <option value="4">5일차 火, 土, 石, 金, 雨, 禾 (72~101번)</option>
      `;
      return;
    }
  }

  function loadDriveTrack(trackVal) {
    stopDriveAudio();
    App.drive.track = trackVal;
    const src = App.drive.source;
    App.drive.isPhrase = (src === 'bank_it' || src === 'shanghai' || src === 'phrase_2' || src === 'phrase_3' || (src === 'custom' && !!App.drive.customIsPhrase));

    if (src === 'custom' && App.drive.customItems) {
      App.drive.items = App.drive.customItems;
    } else if (src === 'bank_it') {
      const bankCats = App.shanghai.filter(c => c.area === '은행IT');
      if (trackVal === 'all') {
        App.drive.items = bankCats.flatMap(c => c.sentences);
      } else {
        const cat = bankCats[Number(trackVal) || 0];
        App.drive.items = cat ? cat.sentences : [];
      }
    } else if (src === 'shanghai') {
      if (trackVal === 'all') {
        App.drive.items = App.shanghai.flatMap(c => c.sentences);
      } else if (trackVal === 'bank_it') {
        App.drive.items = App.shanghai.filter(c => c.area === '은행IT').flatMap(c => c.sentences);
      } else if (trackVal === 'office') {
        App.drive.items = App.shanghai.filter(c => c.area === '사무실').flatMap(c => c.sentences);
      } else if (trackVal === 'life') {
        App.drive.items = App.shanghai.filter(c => c.area === '일상').flatMap(c => c.sentences);
      } else {
        const cat = App.shanghai[Number(trackVal) || 0];
        App.drive.items = cat ? cat.sentences : [];
      }
    } else if (src === 'hsk30_1' || src === 'hsk30_2' || src === 'hsk30_3' || src === 'hsk30_4') {
      const lvl = Number(src.replace('hsk30_', ''));
      const all = App.words.filter(w => w.level === lvl);
      if (trackVal === 'all') {
        App.drive.items = all;
      } else {
        const idx = Number(trackVal) || 0;
        App.drive.items = all.slice(idx * 50, (idx + 1) * 50);
      }
    } else if (src === 'hsk30_weak') {
      App.drive.items = App.words.filter(w => getProgress(w.id).weak);
    } else if (src === 'hsk30_today') {
      App.drive.items = App.state.today.solvedIds.map(id => App.wordMap.get(id)).filter(Boolean);
    } else if (src === 'phrase_2' || src === 'phrase_3') {
      const cats = src === 'phrase_2' ? App.phrases2 : App.phrases3;
      const cat = cats[Number(trackVal) || 0];
      App.drive.items = cat ? cat.sentences : [];
    } else if (src === 'conj') {
      App.drive.items = App.conjunctions.map(conjToWordObj);
    } else if (src === 'radical') {
      let slice = App.radicals;
      if (trackVal === '0') slice = App.radicals.slice(0, 16);
      else if (trackVal === '1') slice = App.radicals.slice(16, 32);
      else if (trackVal === '2') slice = App.radicals.slice(32, 49);
      else if (trackVal === '3') slice = App.radicals.slice(49, 71);
      else if (trackVal === '4') slice = App.radicals.slice(71);
      App.drive.items = slice.map((r, i) => ({
        id: `rad-${i}`,
        level: '부수',
        hanzi: r.hanzi,
        pinyin: r.pinyin,
        koPron: r.koPron || '',
        pos: Array.isArray(r.meanings) && r.meanings[0] ? r.meanings[0].pos : '부수',
        ko: Array.isArray(r.meanings) ? r.meanings.map(m => m.ko).join(', ') : (r.meaning || ''),
        hanja: r.hanja || '',
        tip: r.charTip || r.pronTip || '',
        exZh: r.exZh || '',
        exPinyin: r.exPinyin || '',
        exMeaning: r.exMeaning || r.exMean || ''
      }));
    }

    App.drive.index = 0;
    App.drive.step = 0;
    renderDriveStage();
    renderDrivePlaylist();
  }

  function renderDriveUI() {
    if (document.getElementById('driveTrackSelect').options.length === 0) {
      buildDriveTracks();
      loadDriveTrack(document.getElementById('driveTrackSelect').value || '0');
    } else {
      renderDriveStage();
    }
  }

  function renderDriveStage(stepText = null) {
    const d = App.drive;
    const item = d.items[d.index];
    const nextItem = d.items[d.index + 1];
    const stageCard = document.getElementById('driveStageCard');
    const hzEl = document.getElementById('driveHanzi');
    const pyEl = document.getElementById('drivePinyin');
    const kpEl = document.getElementById('driveKoPron');
    const hjEl = document.getElementById('driveHanja');
    const koEl = document.getElementById('driveKo');
    const tagEl = document.getElementById('driveTagBadge');
    const exBox = document.getElementById('driveExBox');
    const tipBox = document.getElementById('driveTipBox');
    const tipTitle = document.getElementById('driveTipTitle');
    const tipBody = document.getElementById('driveTipBody');
    const nextPreview = document.getElementById('driveNextPreview');
    const badge = document.getElementById('driveStepBadge');
    const playBtn = document.getElementById('btnDrivePlay');

    // Clear previous inline dictionary tray when advancing to a new item
    const oldTray = stageCard ? stageCard.querySelector('.inline-dict-tray') : null;
    if (oldTray && (!item || hzEl.getAttribute('data-sentence') !== item.hanzi)) {
      oldTray.remove();
    }

    if (stepText) {
      badge.textContent = stepText;
    } else {
      const posTxt = d.items.length > 0 ? `[${d.index + 1}/${d.items.length}] ` : '';
      badge.textContent = d.isPhrase
        ? `🚗 ${posTxt}중국어 ↔ 뜻 2회 반복`
        : `🚗 ${posTxt}단어2회 → 뜻 → 예문 → 예문뜻`;
    }

    if (!item) {
      hzEl.className = 'drive-hanzi phrase-size ex-zh-line';
      hzEl.setAttribute('data-sentence', '');
      hzEl.textContent = '재생할 항목이 없습니다';
      pyEl.textContent = '';
      if (kpEl) kpEl.textContent = '';
      if (hjEl) hjEl.style.display = 'none';
      koEl.textContent = '다른 급수나 트랙을 선택해 주세요';
      if (tagEl) tagEl.style.display = 'none';
      exBox.style.display = 'none';
      if (tipBox) tipBox.style.display = 'none';
      if (nextPreview) nextPreview.style.display = 'none';
    } else if (d.isPhrase) {
      hzEl.className = 'drive-hanzi phrase-size ex-zh-line';
      if (hzEl.getAttribute('data-sentence') !== item.hanzi) {
        hzEl.setAttribute('data-sentence', item.hanzi);
        hzEl.innerHTML = buildClickableSentenceHtml(item.hanzi);
      }
      pyEl.textContent = item.pinyin || '';
      if (kpEl) kpEl.textContent = item.koPron ? `[${item.koPron}]` : '';
      if (hjEl) hjEl.style.display = 'none';
      koEl.textContent = item.korean || '';
      if (tagEl) {
        if (item.grammarTag) {
          tagEl.textContent = item.grammarTag;
          tagEl.style.display = 'inline-block';
        } else {
          tagEl.style.display = 'none';
        }
      }
      exBox.style.display = 'none';
      if (tipBox) {
        if (item.tip) {
          tipBox.style.display = 'block';
          tipTitle.textContent = '💡 실전 활용 팁';
          tipBody.textContent = item.tip;
        } else {
          tipBox.style.display = 'none';
        }
      }
    } else {
      hzEl.className = 'drive-hanzi ex-zh-line';
      if (hzEl.getAttribute('data-sentence') !== item.hanzi) {
        hzEl.setAttribute('data-sentence', item.hanzi);
        hzEl.innerHTML = buildClickableSentenceHtml(item.hanzi);
      }
      pyEl.textContent = item.pinyin || '';
      if (kpEl) kpEl.textContent = item.koPron ? `[${item.koPron}]` : '';
      if (hjEl) {
        if (item.hanja) {
          hjEl.textContent = item.hanja;
          hjEl.style.display = 'inline-block';
        } else {
          hjEl.style.display = 'none';
        }
      }
      koEl.textContent = item.ko || '';
      if (tagEl) {
        const metaTxt = `${item.level ? `${item.level}级 · ` : ''}${item.pos || ''}`;
        if (metaTxt) {
          tagEl.textContent = metaTxt;
          tagEl.style.display = 'inline-block';
        } else {
          tagEl.style.display = 'none';
        }
      }
      if (item.exZh) {
        exBox.style.display = 'block';
        document.getElementById('driveExZh').textContent = item.exZh;
        document.getElementById('driveExPy').textContent = item.exPinyin || '';
        document.getElementById('driveExKo').textContent = item.exMeaning || '';
      } else {
        exBox.style.display = 'none';
      }
      if (tipBox) {
        if (item.tip) {
          tipBox.style.display = 'block';
          tipTitle.textContent = '💡 기억 · 활용 팁';
          tipBody.textContent = item.tip;
        } else {
          tipBox.style.display = 'none';
        }
      }
    }

    if (nextPreview) {
      if (nextItem) {
        const nextKo = d.isPhrase ? nextItem.korean : nextItem.ko;
        nextPreview.style.display = 'block';
        nextPreview.innerHTML = `다음 (${d.index + 2}/${d.items.length}): <span class="zh" style="color:var(--text);">${escHtml(nextItem.hanzi)}</span> · ${escHtml(nextKo || '')}`;
      } else {
        nextPreview.style.display = 'none';
      }
    }

    const driveCoachBar = document.getElementById('driveCoachBar');
    if (driveCoachBar) {
      driveCoachBar.style.display = (d.isPhrase && item && item.hanzi) ? 'block' : 'none';
    }

    if (d.isPlaying && !d.isPaused) {
      playBtn.textContent = '⏸ 일시정지';
      playBtn.classList.add('playing');
    } else if (d.isPlaying && d.isPaused) {
      playBtn.textContent = '▶ 재생 재개';
      playBtn.classList.remove('playing');
    } else {
      playBtn.textContent = '▶ 연속 자동 재생';
      playBtn.classList.remove('playing');
    }

    // Highlight active playlist row and scroll ONLY inside #drivePlaylist (never yank page scroll!)
    const playlistBox = document.getElementById('drivePlaylist');
    const rows = playlistBox ? playlistBox.querySelectorAll('.drive-list-item') : [];
    rows.forEach((el, idx) => {
      const isAct = idx === d.index;
      el.classList.toggle('active', isAct);
      if (isAct && playlistBox && !d.listCollapsed) {
        const targetTop = el.offsetTop - playlistBox.offsetTop - 8;
        playlistBox.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
      }
    });
  }

  function renderDrivePlaylist() {
    const d = App.drive;
    document.getElementById('driveListTitle').textContent = `재생 목록 (${d.items.length}개)`;
    const box = document.getElementById('drivePlaylist');

    if (d.items.length === 0) {
      box.innerHTML = `<div class="empty-state">목록이 비어 있습니다.</div>`;
      return;
    }

    box.innerHTML = d.items.map((it, idx) => {
      const ko = d.isPhrase ? it.korean : it.ko;
      return `
        <div class="drive-list-item ${idx === d.index ? 'active' : ''}" data-idx="${idx}">
          <div style="min-width:0;">
            <div style="display:flex; align-items:baseline; gap:8px;">
              <span style="font-size:11.5px; font-weight:800; color:var(--text-muted);">${idx + 1}</span>
              <span class="zh" style="font-size:19px; font-weight:800;">${escHtml(it.hanzi)}</span>
              <span style="font-size:12.5px; font-weight:700; color:var(--jade);">${escHtml(it.pinyin || '')}</span>
            </div>
            <div style="font-size:13px; color:var(--text-sub); font-weight:600; margin-top:2px;">${escHtml(ko || '')}</div>
          </div>
          <span style="font-size:13px; color:var(--jade); font-weight:800;">▶</span>
        </div>
      `;
    }).join('');

    box.querySelectorAll('.drive-list-item').forEach(el => {
      el.onclick = () => {
        const idx = Number(el.dataset.idx);
        jumpDriveTo(idx, true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
    });
  }

  async function acquireWakeLock() {
    try {
      if ('wakeLock' in navigator && !App.drive.wakeLock) {
        App.drive.wakeLock = await navigator.wakeLock.request('screen');
      }
    } catch {}
  }

  function releaseWakeLock() {
    if (App.drive.wakeLock) {
      try { App.drive.wakeLock.release(); } catch {}
      App.drive.wakeLock = null;
    }
  }

  function getDriveSpeed() {
    const el = document.getElementById('driveSpeedSlider');
    return el ? parseFloat(el.value) : 0.7;
  }

  function getDriveGapMs() {
    const el = document.getElementById('driveGapSlider');
    return el ? Math.round(parseFloat(el.value) * 1000) : 1500;
  }

  function driveStepLoop() {
    const d = App.drive;
    if (!d.isPlaying || d.isPaused) return;
    if (d.index >= d.items.length) {
      stopDriveAudio();
      return;
    }

    const item = d.items[d.index];
    const speed = getDriveSpeed();
    const slowSpeed = Math.max(0.45, speed * 0.9);
    let text = '', lang = 'zh-CN', rate = speed, badge = '';

    if (d.isPhrase) {
      // Phrase 2-repeat pattern: ZH -> KO -> ZH -> KO -> ZH
      if (d.step === 0 || d.step === 2 || d.step === 4) {
        text = item.hanzi;
        lang = 'zh-CN';
        rate = speed;
        badge = `🔊 [${d.index + 1}/${d.items.length}] 중국어 어구 (${Math.floor(d.step / 2) + 1}/3)`;
      } else {
        text = item.korean;
        lang = 'ko-KR';
        rate = 1.0;
        badge = `🇰🇷 [${d.index + 1}/${d.items.length}] 한국어 해석`;
      }
    } else {
      // BONG Word pattern: ZH(1/2) -> ZH(2/2) -> KO -> [gap] -> ExZH -> ExKO
      if (d.step === 0) {
        text = item.hanzi; lang = 'zh-CN'; rate = slowSpeed;
        badge = `🔊 [${d.index + 1}/${d.items.length}] 단어 발음 (1/2)`;
      } else if (d.step === 1) {
        text = item.hanzi; lang = 'zh-CN'; rate = slowSpeed;
        badge = `🔊 [${d.index + 1}/${d.items.length}] 단어 발음 (2/2)`;
      } else if (d.step === 2) {
        text = (item.ko || '').replace(/^~\s*/, ''); lang = 'ko-KR'; rate = 1.0;
        badge = `🇰🇷 [${d.index + 1}/${d.items.length}] 한국어 뜻`;
      } else if (d.step === 3) {
        text = item.exZh || ''; lang = 'zh-CN'; rate = speed;
        badge = `🔊 [${d.index + 1}/${d.items.length}] 예문 중국어`;
      } else if (d.step === 4) {
        text = (item.exMeaning || '').replace(/[\(\)]/g, '').trim(); lang = 'ko-KR'; rate = 1.0;
        badge = `🇰🇷 [${d.index + 1}/${d.items.length}] 예문 해석`;
      }
    }

    renderDriveStage(badge);

    if (!text) {
      advanceDriveStep();
      return;
    }

    const ut = new SpeechSynthesisUtterance(text);
    ut.lang = lang;
    ut.rate = rate;
    ut.onend = () => {
      if (!d.isPlaying || d.isPaused) return;
      advanceDriveStep();
    };
    ut.onerror = () => {
      if (!d.isPlaying || d.isPaused) return;
      advanceDriveStep();
    };
    window.speechSynthesis.speak(ut);
  }

  function advanceDriveStep() {
    const d = App.drive;
    d.step++;
    if (d.step > 4) {
      d.step = 0;
      d.index++;
      saveDriveResumePoint();
      d.timer = setTimeout(driveStepLoop, 700);
    } else if (!d.isPhrase && d.step === 3) {
      // Wait configured gap before reading example sentence
      d.timer = setTimeout(driveStepLoop, getDriveGapMs());
    } else {
      d.timer = setTimeout(driveStepLoop, 380);
    }
  }

  function toggleDrivePlay() {
    const d = App.drive;
    if (d.items.length === 0) return;

    if (!d.isPlaying) {
      d.isPlaying = true;
      d.isPaused = false;
      d.step = 0;
      acquireWakeLock();
      window.speechSynthesis.cancel();
      driveStepLoop();
    } else if (!d.isPaused) {
      d.isPaused = true;
      if (d.timer) clearTimeout(d.timer);
      window.speechSynthesis.cancel();
      releaseWakeLock();
      renderDriveStage('⏸ 일시정지됨');
    } else {
      d.isPaused = false;
      acquireWakeLock();
      driveStepLoop();
    }
  }

  function stopDriveAudio() {
    const d = App.drive;
    d.isPlaying = false;
    d.isPaused = false;
    d.step = 0;
    if (d.timer) clearTimeout(d.timer);
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    releaseWakeLock();
    if (document.getElementById('driveHanzi')) renderDriveStage();
  }

  function jumpDriveTo(idx, autoStart = false) {
    const d = App.drive;
    if (d.items.length === 0) return;
    const clamped = Math.max(0, Math.min(d.items.length - 1, idx));
    const wasPlaying = d.isPlaying && !d.isPaused;
    if (d.timer) clearTimeout(d.timer);
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    d.index = clamped;
    d.step = 0;
    saveDriveResumePoint();
    if (autoStart || wasPlaying) {
      d.isPlaying = true;
      d.isPaused = false;
      acquireWakeLock();
      driveStepLoop();
    } else {
      renderDriveStage();
    }
  }

  // ==================== TAB 4: GRAMMAR & CONJUNCTIONS ====================
  function conjToWordObj(c) {
    return {
      id: c.id,
      level: c.level,
      hanzi: c.pattern,
      pinyin: c.pinyin,
      koPron: '',
      pos: c.category,
      ko: c.ko,
      hanja: '',
      tip: c.tip,
      exZh: c.exZh,
      exPinyin: c.exPinyin,
      exMeaning: c.exMeaning
    };
  }

  function renderGrammarTab() {
    document.querySelectorAll('#segGrammarSub .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.sub === App.grammarSub);
    });
    document.getElementById('subShanghaiView').style.display = App.grammarSub === 'shanghai' ? 'block' : 'none';
    document.getElementById('subConjView').style.display = App.grammarSub === 'conj' ? 'block' : 'none';
    document.getElementById('subGrammarView').style.display = App.grammarSub === 'grammar' ? 'block' : 'none';

    if (App.grammarSub === 'shanghai') {
      renderShanghaiTab();
    } else if (App.grammarSub === 'conj') {
      renderConjunctions();
    } else {
      renderGrammarList();
    }
  }

  function getFilteredShanghaiCats() {
    if (App.shanghaiArea === 'all') return App.shanghai;
    return App.shanghai.filter(c => c.area === App.shanghaiArea);
  }

  function getActiveShanghaiSentences() {
    const cats = getFilteredShanghaiCats();
    if (App.shanghaiCatId === 'all') {
      return cats.flatMap(c => c.sentences.map(s => ({ ...s, catTitle: c.category, icon: c.icon, area: c.area })));
    }
    const found = cats.find(c => c.id === App.shanghaiCatId) || cats[0];
    return found ? found.sentences.map(s => ({ ...s, catTitle: found.category, icon: found.icon, area: found.area })) : [];
  }

  function renderShanghaiTab() {
    document.querySelectorAll('#shanghaiAreaChips .chip').forEach(c => {
      c.classList.toggle('active', c.dataset.area === App.shanghaiArea);
    });

    const cats = getFilteredShanghaiCats();
    const sel = document.getElementById('shanghaiCatSelect');
    const prevVal = App.shanghaiCatId;
    const totalCount = cats.reduce((a, c) => a + c.sentences.length, 0);
    sel.innerHTML = `<option value="all">현재 영역 전체 (${totalCount}문장)</option>` +
      cats.map(c => `<option value="${c.id}">${c.icon || ''} ${escHtml(c.category)} (${c.sentences.length}문장)</option>`).join('');
    if (prevVal === 'all' || cats.some(c => c.id === prevVal)) {
      sel.value = prevVal;
    } else {
      App.shanghaiCatId = cats[0] ? cats[0].id : 'all';
      sel.value = App.shanghaiCatId;
    }

    const maskBtn = document.getElementById('btnToggleSpeakMask');
    maskBtn.textContent = App.shanghaiMaskMode ? '켜짐 (가림)' : '꺼짐';
    maskBtn.className = App.shanghaiMaskMode ? 'mini-btn jade' : 'mini-btn';

    const list = getActiveShanghaiSentences();
    const box = document.getElementById('shanghaiList');
    if (list.length === 0) {
      box.innerHTML = `<div class="empty-state">표시할 회화 문장이 없습니다.</div>`;
      return;
    }

    box.innerHTML = list.map((s, idx) => {
      const isDone = !!(App.state.shanghaiDone && App.state.shanghaiDone[s.id] && App.state.shanghaiDone[s.id].done);
      const coachBest = App.state.coachScores && App.state.coachScores[s.id] ? App.state.coachScores[s.id].best : 0;
      return `
      <div class="shanghai-card" data-sidx="${idx}">
        <div class="shanghai-card-top">
          <span class="grammar-tag">${escHtml(s.grammarTag || 'HSK 1~3 회화')}</span>
          <div style="display:flex; gap:5px; flex-wrap:wrap; justify-content:flex-end;">
            <button class="mini-btn coach ${coachBest ? 'scored' : ''} btn-sh-coach" data-sidx="${idx}" type="button">${coachBest ? `🎙️ ${coachBest}점` : '🎙️ 코칭'}</button>
            <button class="mini-btn ${isDone ? 'jade' : ''} btn-sh-done" data-sid="${escHtml(s.id)}" type="button">${isDone ? '✓ 익힘' : '체크'}</button>
            <button class="mini-btn jade btn-sh-spk" data-zh="${escHtml(s.hanzi)}" data-rate="0.82" type="button">🔊</button>
            <button class="mini-btn btn-sh-spk" data-zh="${escHtml(s.hanzi)}" data-rate="0.58" type="button">🐢</button>
          </div>
        </div>
        <div class="shanghai-ko-prompt">${escHtml(s.korean)}</div>
        <div class="shanghai-answer-box ex-card ${App.shanghaiMaskMode ? 'masked' : ''}" style="margin-top:0;">
          ${App.shanghaiMaskMode ? `
            <div class="sh-mask-placeholder" style="font-size:13.5px; font-weight:800; color:var(--jade);">🗣️ 입으로 먼저 말해보고 터치해서 확인</div>
            <div class="sh-mask-content" style="display:none; text-align:left;">
              <div class="ex-zh-line" data-sentence="${escHtml(s.hanzi)}">${buildClickableSentenceHtml(s.hanzi)}</div>
              <div class="ex-pinyin">${escHtml(s.pinyin)}</div>
              ${s.koPron ? `<div class="shanghai-kopron">[${escHtml(s.koPron)}]</div>` : ''}
            </div>
          ` : `
            <div class="ex-zh-line" data-sentence="${escHtml(s.hanzi)}">${buildClickableSentenceHtml(s.hanzi)}</div>
            <div class="ex-pinyin">${escHtml(s.pinyin)}</div>
            ${s.koPron ? `<div class="shanghai-kopron">[${escHtml(s.koPron)}]</div>` : ''}
          `}
        </div>
        ${s.tip ? `
          <div class="tip-callout">
            <div class="tip-callout-title">🏙️ 상하이 실전 팁</div>
            <div class="tip-callout-body">${escHtml(s.tip)}</div>
          </div>
        ` : ''}
      </div>
    `;
    }).join('');

    bindExampleTray(box);
    box.querySelectorAll('.btn-sh-coach').forEach(b => {
      b.onclick = (e) => {
        e.stopPropagation();
        const sItem = list[Number(b.dataset.sidx)];
        if (sItem) {
          openSentenceCoach(sItem, { maskInitial: App.shanghaiMaskMode });
        }
      };
    });
    box.querySelectorAll('.btn-sh-done').forEach(b => {
      b.onclick = (e) => {
        e.stopPropagation();
        vibrate(15);
        toggleShanghaiMastered(b.dataset.sid);
        renderShanghaiTab();
      };
    });
    box.querySelectorAll('.btn-sh-spk').forEach(b => {
      b.onclick = (e) => {
        e.stopPropagation();
        speakText(b.dataset.zh, 'zh-CN', parseFloat(b.dataset.rate) || 0.82);
      };
    });
    box.querySelectorAll('.shanghai-answer-box.masked').forEach(ab => {
      ab.onclick = (e) => {
        if (e.target.closest('.ex-char')) return;
        const ph = ab.querySelector('.sh-mask-placeholder');
        const ct = ab.querySelector('.sh-mask-content');
        if (ph && ct && ct.style.display === 'none') {
          ph.style.display = 'none';
          ct.style.display = 'block';
          ab.classList.remove('masked');
          const line = ct.querySelector('.ex-zh-line');
          if (line) speakText(line.getAttribute('data-sentence'), 'zh-CN', 0.82);
        }
      };
    });
  }

  function startShanghaiSpeakingSet(sentences, title = '상하이 실전 말하기 연습') {
    const picked = shuffle(sentences).slice(0, 8);
    if (picked.length === 0) return;

    App.session = {
      mode: 'shanghaiSpeak',
      title,
      queue: [...picked],
      index: 0,
      masteredCount: 0,
      revealed: false
    };

    openOverlay();
    renderShanghaiSpeakStep();
  }

  function renderShanghaiSpeakStep() {
    const s = App.session;
    const root = document.getElementById('studyOverlayInner');
    if (!s) return;

    if (s.index >= s.queue.length) {
      root.innerHTML = `
        <div class="study-topbar">
          <button class="icon-btn" id="btnOverlayClose">✕</button>
          <div class="study-prog-wrap"><div class="study-prog-fill" style="width:100%"></div></div>
          <span class="study-step-text">완료</span>
        </div>
        <div class="panel complete-hero">
          <div class="complete-hao">好!</div>
          <h2 style="margin:0 0 6px;">상하이 말하기 연습 완료</h2>
          <div style="font-size:14px; font-weight:700; color:var(--text-sub);">총 <b>${s.masteredCount}문장</b>을 입으로 연습했어요!</div>
        </div>
        <div style="display:flex; flex-direction:column; gap:10px; margin-top:auto;">
          <button class="btn-primary" id="btnShSpeakAgain">🗣️ 8문장 더 말하기 연습</button>
          <button class="btn-secondary" id="btnShSpeakDrive">🚗 방금 문장 드라이브 연속 듣기</button>
          <button class="btn-secondary" id="btnShSpeakClose">닫기</button>
        </div>
      `;
      document.getElementById('btnOverlayClose').onclick = closeOverlay;
      document.getElementById('btnShSpeakClose').onclick = closeOverlay;
      document.getElementById('btnShSpeakAgain').onclick = () => startShanghaiSpeakingSet(getActiveShanghaiSentences(), s.title);
      document.getElementById('btnShSpeakDrive').onclick = () => {
        const unique = [];
        const seen = new Set();
        s.queue.forEach(item => { if (!seen.has(item.id)) { seen.add(item.id); unique.push(item); } });
        closeOverlay();
        launchCustomDrive(unique, `방금 연습한 상하이 회화 (${unique.length}문장)`, true);
      };
      return;
    }

    const item = s.queue[s.index];
    const pct = Math.round((s.index / Math.max(1, s.queue.length)) * 100);

    root.innerHTML = `
      <div class="study-topbar">
        <button class="icon-btn" id="btnOverlayClose">✕</button>
        <div class="study-prog-wrap"><div class="study-prog-fill" style="width:${pct}%"></div></div>
        <span class="study-step-text">${s.index + 1} / ${s.queue.length}</span>
      </div>

      <div class="study-card">
        <div class="study-card-meta">
          <span class="seal-badge">${escHtml(item.area || '상하이')}</span>
          <span class="mode-pill">${escHtml(item.grammarTag || 'HSK 1~3 패턴')}</span>
        </div>

        <div style="font-size:21px; font-weight:900; color:var(--text); line-height:1.45; margin:12px 0 16px;">
          "${escHtml(item.korean)}"
        </div>

        <div class="reveal-box ex-card ${s.revealed ? 'revealed' : ''}" id="shRevealBox" style="margin-top:0;">
          ${s.revealed ? `
            <div class="ex-zh-line" data-sentence="${escHtml(item.hanzi)}" style="font-size:24px; text-align:center;">${buildClickableSentenceHtml(item.hanzi)}</div>
            <div style="font-size:15px; font-weight:800; color:var(--jade); margin-top:6px; text-align:center;">${escHtml(item.pinyin)}</div>
            ${item.koPron ? `<div style="font-size:13.5px; font-weight:700; color:var(--text-muted); margin-top:3px; text-align:center;">[${escHtml(item.koPron)}]</div>` : ''}
            <div style="display:flex; justify-content:center; gap:8px; margin-top:10px;">
              <button class="mini-btn jade" id="btnShCardSpk" type="button">🔊 원어민 속도</button>
              <button class="mini-btn" id="btnShCardSlow" type="button">🐢 천천히 듣기</button>
            </div>
          ` : `
            <div class="reveal-placeholder" style="padding:10px 0;">🗣️ 중국어로 먼저 말해보고 눌러서 정답 · 발음 확인</div>
          `}
        </div>

        <div style="margin-top:12px;">
          <button type="button" class="btn-coach-bar" id="btnShSpeakCoach">
            🎙️ 말하고 AI 발음코칭 받기
          </button>
        </div>

        ${s.revealed && item.tip ? `
          <div class="tip-callout">
            <div class="tip-callout-title">🏙️ 상하이 현지 실전 팁</div>
            <div class="tip-callout-body">${escHtml(item.tip)}</div>
          </div>
        ` : ''}
      </div>

      <div class="study-actions">
        <button class="btn-unknown" id="btnShRetry">
          <span>다시 연습</span>
          <span class="btn-sub-caption">잠시 후 한 번 더</span>
        </button>
        <button class="btn-known" id="btnShPass">
          <span>입에 붙었어요 ✓</span>
          <span class="btn-sub-caption">다음 문장으로</span>
        </button>
      </div>
    `;

    bindExampleTray(root);
    document.getElementById('btnOverlayClose').onclick = closeOverlay;

    const rBox = document.getElementById('shRevealBox');
    rBox.onclick = (e) => {
      if (e.target.closest('.ex-char') || e.target.closest('button')) return;
      if (!s.revealed) {
        s.revealed = true;
        vibrate(15);
        speakText(item.hanzi, 'zh-CN', 0.8);
        renderShanghaiSpeakStep();
      }
    };

    const spkBtn = document.getElementById('btnShCardSpk');
    if (spkBtn) spkBtn.onclick = () => speakText(item.hanzi, 'zh-CN', 0.82);
    const slowBtn = document.getElementById('btnShCardSlow');
    if (slowBtn) slowBtn.onclick = () => speakText(item.hanzi, 'zh-CN', 0.58);
    const coachBtn = document.getElementById('btnShSpeakCoach');
    if (coachBtn) {
      coachBtn.onclick = () => {
        openSentenceCoach(item, {
          maskInitial: !s.revealed,
          onScored: () => {
            s.revealed = true;
            renderShanghaiSpeakStep();
          },
          onMarkDone: () => {
            toggleShanghaiMastered(item.id, true);
            s.masteredCount++;
            s.index++;
            s.revealed = false;
            renderShanghaiSpeakStep();
          }
        });
      };
    }

    document.getElementById('btnShRetry').onclick = () => {
      vibrate(25);
      const insertAt = Math.min(s.queue.length, s.index + 3);
      s.queue.splice(insertAt, 0, item);
      s.index++;
      s.revealed = false;
      renderShanghaiSpeakStep();
    };

    document.getElementById('btnShPass').onclick = () => {
      vibrate(15);
      toggleShanghaiMastered(item.id, true);
      s.masteredCount++;
      s.index++;
      s.revealed = false;
      renderShanghaiSpeakStep();
    };
  }

  function renderConjunctions() {
    const box = document.getElementById('conjList');
    box.innerHTML = App.conjunctions.map(c => `
      <div class="vocab-item" data-id="${c.id}">
        <div class="vocab-head">
          <div class="vocab-main">
            <div class="vocab-top">
              <span class="seal-badge">${escHtml(c.level)}</span>
              <span class="vocab-hanzi" style="font-size:19px;">${escHtml(c.pattern)}</span>
            </div>
            <div style="font-size:12.5px; color:var(--jade); font-weight:700; margin-top:1px;">${escHtml(c.pinyin)}</div>
            <div class="vocab-meaning">[${escHtml(c.category)}] ${escHtml(c.ko)}</div>
          </div>
          <span style="color:var(--text-muted); font-weight:800;">▾</span>
        </div>
        <div class="vocab-detail">
          ${renderExampleCardHtml(c.exZh, c.exPinyin, c.exMeaning, '', false, true)}
          ${c.tip ? `
            <div class="tip-callout">
              <div class="tip-callout-title">⚠️ 헷갈림 주의 · 핵심 포인트</div>
              <div class="tip-callout-body">${escHtml(c.tip)}</div>
            </div>
          ` : ''}
        </div>
      </div>
    `).join('');

    wireExampleCardInteractions(box);
    box.querySelectorAll('.vocab-head').forEach(h => {
      h.onclick = () => h.closest('.vocab-item').classList.toggle('open');
    });
  }

  function parseGrammarTip(tipString) {
    if (!tipString) return '';
    let freq = '상', cls = 'high', desc = tipString;
    const m = tipString.match(/출제\s*빈도\s*(최상|상|중|하)/);
    if (m) {
      freq = m[1];
      if (freq === '중') cls = 'medium';
      if (freq === '하') cls = 'low';
    }
    const idx = tipString.indexOf('!');
    if (idx !== -1) desc = tipString.substring(idx + 1).trim();
    return `
      <div class="tip-callout">
        <div class="tip-callout-title" style="display:flex; align-items:center; gap:6px;">
          <span>💡 출제 빈도</span>
          <span class="freq-pill ${cls}">${freq}</span>
        </div>
        <div class="tip-callout-body">${escHtml(desc)}</div>
      </div>
    `;
  }

  function renderGrammarList() {
    document.querySelectorAll('#grammarLevelChips .chip').forEach(c => {
      c.classList.toggle('active', c.dataset.level === App.grammarLevel);
    });

    const filtered = App.grammar.filter(g => App.grammarLevel === 'ALL' || g.level === App.grammarLevel);
    const box = document.getElementById('grammarList');

    box.innerHTML = filtered.map(g => `
      <div class="vocab-item">
        <div class="vocab-head" style="flex-direction:column; align-items:stretch; gap:6px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <span style="font-size:15.5px; font-weight:800; color:var(--text);">${escHtml(g.title)}</span>
            <span class="seal-badge">${escHtml(g.level)}</span>
          </div>
          <div class="formula-box">${escHtml(g.formula)}</div>
        </div>
        <div class="vocab-detail">
          <div class="grammar-desc" style="margin-top:12px; font-size:13.5px; color:var(--text-sub); line-height:1.55;">
            ${g.description}
          </div>
          ${(g.examples || []).map(ex => renderExampleCardHtml(ex.zh, ex.pinyin, ex.ko, '', false, true)).join('')}
          ${parseGrammarTip(g.tip || g.topic)}
        </div>
      </div>
    `).join('');

    wireExampleCardInteractions(box);
    box.querySelectorAll('.vocab-head').forEach(h => {
      h.onclick = () => h.closest('.vocab-item').classList.toggle('open');
    });
  }

  // ==================== TAB 5: CONFUSABLE HANZI & RADICALS ====================
  function renderHanziTab() {
    document.querySelectorAll('#segHanziSub .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.sub === App.hanziSub);
    });
    document.getElementById('subConfusableView').style.display = App.hanziSub === 'confusable' ? 'block' : 'none';
    document.getElementById('subRadicalView').style.display = App.hanziSub === 'radical' ? 'block' : 'none';

    if (App.hanziSub === 'confusable') {
      renderConfusableGroups();
    } else {
      renderRadicals();
    }
  }

  function renderConfusableGroups() {
    const q = App.cfQuery.trim().toLowerCase();
    const list = App.confusable.filter(g => {
      if (!q) return true;
      const hay = `${g.title} ${g.tag} ${g.hint} ${g.chars.map(c => `${c.char} ${c.pinyin} ${c.ko} ${c.words.map(w => w.hanzi + w.ko).join(' ')}`).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });

    const box = document.getElementById('cfGroupList');
    if (list.length === 0) {
      box.innerHTML = `<div class="empty-state">검색 결과가 없습니다.</div>`;
      return;
    }

    box.innerHTML = list.map((g, gIdx) => `
      <div class="cf-group-card" data-gid="${g.id}">
        <div class="cf-head">
          <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
            <span class="seal-badge">${escHtml(g.tag)}</span>
            <span class="cf-title">${escHtml(g.title)}</span>
          </div>
          <button class="mini-btn jade btn-cf-group-quiz" data-gid="${g.id}">구분 연습</button>
        </div>
        <div class="cf-hint">${escHtml(g.hint)}</div>
        <div class="cf-char-grid">
          ${g.chars.map((c, cIdx) => `
            <button class="cf-tile" data-cidx="${cIdx}">
              <span class="cf-tile-zh">${escHtml(c.char)}</span>
              <span class="cf-tile-py">${escHtml(c.pinyin)}</span>
            </button>
          `).join('')}
        </div>
        <div class="cf-expanded-words" style="display:none;"></div>
      </div>
    `).join('');

    box.querySelectorAll('.cf-group-card').forEach(card => {
      const gid = card.dataset.gid;
      const group = App.confusable.find(x => x.id === gid);
      const expBox = card.querySelector('.cf-expanded-words');

      card.querySelectorAll('.cf-tile').forEach(tile => {
        tile.onclick = () => {
          const cIdx = Number(tile.dataset.cidx);
          const ch = group.chars[cIdx];
          const wasActive = tile.classList.contains('active');
          card.querySelectorAll('.cf-tile').forEach(t => t.classList.remove('active'));
          if (wasActive) {
            expBox.style.display = 'none';
            return;
          }
          tile.classList.add('active');
          speakText(ch.char, 'zh-CN', 0.8);
          expBox.style.display = 'block';
          expBox.innerHTML = `
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:6px;">
              <div><b class="zh" style="font-size:20px;">${escHtml(ch.char)}</b> <span style="color:var(--jade); font-weight:700;">${escHtml(ch.pinyin)}</span> · <b>${escHtml(ch.ko)}</b></div>
              <button class="mini-btn jade btn-cf-spk" data-zh="${escHtml(ch.char)}">🔊</button>
            </div>
            ${ch.words.map(w => `
              <div class="cf-word-row">
                <div><b class="zh" style="font-size:17px;">${escHtml(w.hanzi)}</b> <span style="color:var(--text-sub); font-size:12.5px;">${escHtml(w.pinyin)}</span></div>
                <div style="display:flex; align-items:center; gap:6px;">
                  <span style="font-weight:700; font-size:13px;">${escHtml(w.ko)}</span>
                  <button class="mini-btn btn-cf-spk" data-zh="${escHtml(w.hanzi)}" style="padding:3px 7px;">🔊</button>
                </div>
              </div>
            `).join('')}
          `;
          expBox.querySelectorAll('.btn-cf-spk').forEach(sb => {
            sb.onclick = (ev) => { ev.stopPropagation(); speakText(sb.dataset.zh, 'zh-CN', 0.8); };
          });
        };
      });

      card.querySelector('.btn-cf-group-quiz').onclick = () => startConfusableQuiz([group]);
    });
  }

  function startConfusableQuiz(groups) {
    const allChars = App.confusable.flatMap(g => g.chars.map(c => c.char));
    const questions = [];

    groups.forEach(g => {
      g.chars.forEach(ch => {
        ch.words.forEach(w => {
          if (w.hanzi.includes(ch.char)) {
            // 6 choices: prioritize same-group confusable characters!
            const sameChars = g.chars.map(c => c.char).filter(c => c !== ch.char);
            const others = shuffle(allChars.filter(c => c !== ch.char && !sameChars.includes(c)));
            const distractors = [...shuffle(sameChars), ...others].slice(0, 5);
            questions.push({
              group: g,
              targetChar: ch.char,
              word: w,
              choices: shuffle([ch.char, ...distractors])
            });
          }
        });
      });
    });

    const picked = shuffle(questions).slice(0, 10);
    if (picked.length === 0) return;

    App.session = {
      mode: 'cfQuiz',
      questions: picked,
      index: 0,
      correctCount: 0,
      answered: false,
      selectedChar: null
    };

    openOverlay();
    renderCfQuizStep();
  }

  function renderCfQuizStep() {
    const s = App.session;
    const root = document.getElementById('studyOverlayInner');

    if (s.index >= s.questions.length) {
      root.innerHTML = `
        <div class="study-topbar">
          <button class="icon-btn" id="btnOverlayClose">✕</button>
          <div class="study-prog-wrap"><div class="study-prog-fill" style="width:100%"></div></div>
          <span class="study-step-text">완료</span>
        </div>
        <div class="panel complete-hero">
          <div class="complete-hao">好!</div>
          <h2 style="margin:0 0 6px;">한자 구분 연습 완료</h2>
          <div style="font-size:15px; font-weight:700; color:var(--text-sub);">${s.questions.length}문제 중 <b style="color:var(--jade);">${s.correctCount}개</b> 정답!</div>
        </div>
        <div style="display:flex; flex-direction:column; gap:8px; margin-top:auto;">
          <button class="btn-primary" id="btnCfAgain">🎯 한 번 더 연습하기</button>
          <button class="btn-secondary" id="btnCfDone">닫기</button>
        </div>
      `;
      document.getElementById('btnOverlayClose').onclick = closeOverlay;
      document.getElementById('btnCfDone').onclick = closeOverlay;
      document.getElementById('btnCfAgain').onclick = () => startConfusableQuiz(App.confusable);
      return;
    }

    const q = s.questions[s.index];
    const displayWord = s.answered
      ? escHtml(q.word.hanzi).replace(escHtml(q.targetChar), `<span class="cloze-blank">${escHtml(q.targetChar)}</span>`)
      : escHtml(q.word.hanzi).replace(escHtml(q.targetChar), `<span class="cloze-blank">＿</span>`);

    root.innerHTML = `
      <div class="study-topbar">
        <button class="icon-btn" id="btnOverlayClose">✕</button>
        <div class="study-prog-wrap"><div class="study-prog-fill" style="width:${(s.index / s.questions.length) * 100}%"></div></div>
        <span class="study-step-text">${s.index + 1} / ${s.questions.length}</span>
      </div>

      <div class="study-card">
        <div class="study-card-meta">
          <span class="seal-badge">${escHtml(q.group.tag)}</span>
          <span class="mode-pill quiz">비슷한 한자 구분</span>
        </div>
        <div class="study-hanzi" style="font-size:46px;">${displayWord}</div>
        <div style="font-size:17px; font-weight:800; color:var(--jade);">${escHtml(q.word.pinyin)}</div>
        <div style="font-size:18px; font-weight:800; color:var(--text); margin-top:4px;">${escHtml(q.word.ko)}</div>

        <div class="choice-grid-3" id="cfChoices">
          ${q.choices.map(ch => {
            let cls = 'choice-btn zh-choice';
            if (s.answered) {
              if (ch === q.targetChar) cls += ' correct';
              else if (ch === s.selectedChar) cls += ' wrong';
            }
            return `<button class="${cls}" data-ch="${escHtml(ch)}" ${s.answered ? 'disabled' : ''} style="font-size:28px; min-height:60px;">${escHtml(ch)}</button>`;
          }).join('')}
        </div>

        ${s.answered ? `
          <div class="feedback-banner ${s.selectedChar === q.targetChar ? 'ok' : 'bad'}">
            ${s.selectedChar === q.targetChar ? '✓ 정확해요!' : `✕ 정답은 '${escHtml(q.targetChar)}' (${escHtml(q.word.hanzi)}) 입니다`}
          </div>
          <div class="tip-callout">
            <div class="tip-callout-title">💡 구분 포인트 (${escHtml(q.group.title)})</div>
            <div class="tip-callout-body">${escHtml(q.group.hint)}</div>
          </div>
        ` : ''}
      </div>

      ${s.answered ? `<div style="margin-top:auto;"><button class="btn-primary" id="btnCfNext">다음 →</button></div>` : ''}
    `;

    document.getElementById('btnOverlayClose').onclick = closeOverlay;

    if (!s.answered) {
      root.querySelectorAll('#cfChoices .choice-btn').forEach(btn => {
        btn.onclick = () => {
          s.answered = true;
          s.selectedChar = btn.dataset.ch;
          if (s.selectedChar === q.targetChar) {
            s.correctCount++;
            vibrate(18);
          } else {
            vibrate([35, 35, 35]);
          }
          speakText(q.word.hanzi, 'zh-CN', 0.8);
          renderCfQuizStep();
        };
      });
    } else {
      document.getElementById('btnCfNext').onclick = () => {
        s.index++;
        s.answered = false;
        s.selectedChar = null;
        renderCfQuizStep();
      };
    }
  }

  function renderRadicals() {
    const t = App.radicalTrack;
    let slice = App.radicals;
    if (t === '0') slice = App.radicals.slice(0, 16);
    else if (t === '1') slice = App.radicals.slice(16, 32);
    else if (t === '2') slice = App.radicals.slice(32, 49);
    else if (t === '3') slice = App.radicals.slice(49, 71);
    else if (t === '4') slice = App.radicals.slice(71);

    const box = document.getElementById('radicalList');
    box.innerHTML = slice.map(r => {
      const ko = Array.isArray(r.meanings) ? r.meanings.map(m => `[${m.pos}] ${m.ko}`).join(', ') : (r.meaning || '');
      return `
        <div class="vocab-item">
          <div class="vocab-head">
            <div class="vocab-main">
              <div class="vocab-top">
                <span class="seal-badge">부수</span>
                <span class="vocab-hanzi">${escHtml(r.hanzi)}</span>
                <span class="vocab-pinyin">${escHtml(r.pinyin)}</span>
                <span class="vocab-kopron">[${escHtml(r.koPron || '')}]</span>
              </div>
              <div class="vocab-meaning">${escHtml(ko)} · ${escHtml(r.hanja || '')}</div>
            </div>
            <button class="mini-btn jade btn-rad-spk" data-zh="${escHtml(r.hanzi)}" type="button">🔊</button>
          </div>
          <div class="vocab-detail">
            <div class="tip-callout">
              <div class="tip-callout-title">🧩 ${escHtml(r.pronTip || '부수 어원 스토리')}</div>
              <div class="tip-callout-body">${escHtml(r.charTip || '')}</div>
            </div>
            ${renderExampleCardHtml(r.exZh, r.exPinyin, r.exMeaning || r.exMean, r.hanzi, false)}
          </div>
        </div>
      `;
    }).join('');

    wireExampleCardInteractions(box);
    box.querySelectorAll('.vocab-head').forEach(h => {
      h.onclick = (e) => {
        if (e.target.closest('.btn-rad-spk')) return;
        h.closest('.vocab-item').classList.toggle('open');
      };
    });
    box.querySelectorAll('.btn-rad-spk').forEach(b => {
      b.onclick = (e) => { e.stopPropagation(); speakText(b.dataset.zh, 'zh-CN', 0.8); };
    });
  }

  // ==================== Event Bindings & Bootstrap ====================
  function bindEvents() {
    // Bottom nav
    document.querySelectorAll('#bottomNav .nav-item').forEach(btn => {
      btn.onclick = () => switchTab(btn.dataset.tab);
    });

    // Top bar actions
    document.getElementById('btnThemeToggle').onclick = toggleTheme;
    document.getElementById('btnQuickDrive').onclick = () => switchTab('drive');
    document.getElementById('btnOpenDriveFromHome').onclick = () => switchTab('drive');

    const runManualSync = async () => {
      if (!window.BongSync) return;
      await window.BongSync.pullAndMerge(App.state, (merged) => {
        App.state = merged;
        saveState(false);
        renderHome();
        if (App.activeTab === 'vocab') renderVocab();
        if (App.activeTab === 'grammar') renderGrammarTab();
      });
    };

    const topSyncBtn = document.getElementById('btnTopSync');
    if (topSyncBtn) topSyncBtn.onclick = runManualSync;
    const manualSyncBtn = document.getElementById('btnManualSync');
    if (manualSyncBtn) manualSyncBtn.onclick = runManualSync;

    const applySyncBtn = document.getElementById('btnApplySyncId');
    if (applySyncBtn) {
      applySyncBtn.onclick = async () => {
        const input = document.getElementById('syncIdInput');
        if (!input || !window.BongSync) return;
        const clean = window.BongSync.setSyncId(input.value);
        input.value = clean;
        await runManualSync();
      };
    }

    const exportBtn = document.getElementById('btnExportJson');
    if (exportBtn) {
      exportBtn.onclick = () => {
        const blob = new Blob([JSON.stringify(App.state, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `bong-hsk-backup-${getTodayStr()}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
    }

    const importBtn = document.getElementById('btnImportJson');
    const importFile = document.getElementById('importJsonFile');
    if (importBtn && importFile) {
      importBtn.onclick = () => importFile.click();
      importFile.onchange = (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const parsed = JSON.parse(reader.result);
            App.state = window.BongSync ? window.BongSync.mergeStates(App.state, parsed) : { ...App.state, ...parsed };
            saveState(true);
            renderHome();
            alert('백업 데이터를 성공적으로 병합·복원했습니다!');
          } catch {
            alert('올바른 백업 JSON 파일이 아닙니다.');
          }
          importFile.value = '';
        };
        reader.readAsText(file, 'utf-8');
      };
    }

    // Home actions
    document.getElementById('btnStartSet').onclick = () => startStudySet();
    document.getElementById('btnOpenMatch').onclick = openPairMatch;
    document.getElementById('btnHomeBankItSpeak').onclick = () => {
      App.grammarSub = 'shanghai';
      App.shanghaiArea = '은행IT';
      App.shanghaiCatId = 'all';
      App.shanghaiMaskMode = true;
      switchTab('grammar');
    };
    document.getElementById('btnHomeBankItDrive').onclick = () => {
      App.drive.source = 'bank_it';
      switchTab('drive');
      buildDriveTracks();
      loadDriveTrack('all');
      toggleDrivePlay();
    };
    document.getElementById('btnHomeShanghaiSpeak').onclick = () => {
      App.grammarSub = 'shanghai';
      App.shanghaiArea = 'all';
      App.shanghaiCatId = 'all';
      App.shanghaiMaskMode = true;
      switchTab('grammar');
    };
    document.getElementById('btnHomeShanghaiDrive').onclick = () => {
      App.drive.source = 'shanghai';
      switchTab('drive');
      buildDriveTracks();
      loadDriveTrack('all');
      toggleDrivePlay();
    };
    document.getElementById('tileToday').onclick = () => {
      App.vocabFilter = 'today';
      App.vocabQuery = '';
      App.vocabPos = 'all';
      App.vocabLimit = 100;
      document.getElementById('vocabSearch').value = '';
      document.getElementById('vocabPosFilter').value = 'all';
      syncVocabFilterChips();
      switchTab('vocab');
    };
    document.getElementById('tileWeak').onclick = () => {
      App.vocabFilter = 'weak';
      App.vocabQuery = '';
      App.vocabPos = 'all';
      App.vocabLimit = 100;
      document.getElementById('vocabSearch').value = '';
      document.getElementById('vocabPosFilter').value = 'all';
      syncVocabFilterChips();
      switchTab('vocab');
    };

    // Inline Settings
    document.querySelectorAll('#segDailyNew .seg-btn').forEach(b => {
      b.onclick = () => { App.state.dailyNew = Number(b.dataset.val); saveState(); renderHome(); };
    });
    document.querySelectorAll('#segScope .seg-btn').forEach(b => {
      b.onclick = () => { App.state.scope = b.dataset.val; saveState(); renderHome(); };
    });
    document.querySelectorAll('#segVibrate .seg-btn').forEach(b => {
      b.onclick = () => {
        App.state.vibrate = b.dataset.val;
        saveState();
        if (b.dataset.val === 'on') vibrate(25);
        renderHome();
      };
    });

    // Vocab controls
    document.querySelectorAll('#vocabFilterChips .chip').forEach(c => {
      c.onclick = () => {
        App.vocabFilter = c.dataset.filter;
        App.vocabLimit = 100;
        syncVocabFilterChips();
        renderVocab();
      };
    });
    document.getElementById('vocabSearch').oninput = (e) => {
      App.vocabQuery = e.target.value;
      App.vocabLimit = 100;
      renderVocab();
    };
    document.getElementById('vocabPosFilter').onchange = (e) => {
      App.vocabPos = e.target.value;
      App.vocabLimit = 100;
      renderVocab();
    };
    document.getElementById('btnVocabMore').onclick = () => {
      App.vocabLimit += 150;
      renderVocab();
    };
    document.getElementById('btnStudyFiltered').onclick = () => {
      const list = getFilteredVocab();
      if (list.length > 0) startStudySet(list.slice(0, 6), '선택 단어 세트');
    };

    // Drive controls
    const driveStageCard = document.getElementById('driveStageCard');
    if (driveStageCard) bindExampleTray(driveStageCard);

    const toggleListBtn = document.getElementById('btnToggleDriveList');
    if (toggleListBtn) {
      toggleListBtn.onclick = () => {
        App.drive.listCollapsed = !App.drive.listCollapsed;
        const pl = document.getElementById('drivePlaylist');
        if (pl) pl.classList.toggle('collapsed', App.drive.listCollapsed);
        toggleListBtn.textContent = App.drive.listCollapsed ? '목록 보기 ▾' : '목록 접기 ▴';
      };
    }

    document.querySelectorAll('#driveSourceChips .chip').forEach(c => {
      c.onclick = () => {
        App.drive.source = c.dataset.src;
        buildDriveTracks();
        loadDriveTrack(document.getElementById('driveTrackSelect').value || '0');
      };
    });
    document.getElementById('driveTrackSelect').onchange = (e) => loadDriveTrack(e.target.value);
    document.getElementById('btnDrivePlay').onclick = toggleDrivePlay;
    document.getElementById('btnDriveStop').onclick = stopDriveAudio;
    document.getElementById('btnDrivePrev').onclick = () => jumpDriveTo(App.drive.index - 1);
    document.getElementById('btnDriveNext').onclick = () => jumpDriveTo(App.drive.index + 1);
    const driveCoachBtn = document.getElementById('btnDriveCoach');
    if (driveCoachBtn) {
      driveCoachBtn.onclick = () => {
        const d = App.drive;
        const item = d.items[d.index];
        if (d.isPhrase && item && item.hanzi) {
          openSentenceCoach(item);
        }
      };
    }
    document.getElementById('driveSpeedSlider').oninput = (e) => {
      document.getElementById('driveSpeedVal').textContent = e.target.value;
    };
    document.getElementById('driveGapSlider').oninput = (e) => {
      document.getElementById('driveGapVal').textContent = e.target.value;
    };

    // Grammar, Shanghai Speaking & Conjunctions
    document.querySelectorAll('#segGrammarSub .seg-btn').forEach(b => {
      b.onclick = () => { App.grammarSub = b.dataset.sub; renderGrammarTab(); };
    });
    document.querySelectorAll('#shanghaiAreaChips .chip').forEach(c => {
      c.onclick = () => {
        App.shanghaiArea = c.dataset.area;
        App.shanghaiCatId = 'all';
        renderShanghaiTab();
      };
    });
    document.getElementById('shanghaiCatSelect').onchange = (e) => {
      App.shanghaiCatId = e.target.value;
      renderShanghaiTab();
    };
    document.getElementById('btnToggleSpeakMask').onclick = () => {
      App.shanghaiMaskMode = !App.shanghaiMaskMode;
      renderShanghaiTab();
    };
    document.getElementById('btnShanghaiSpeakQuiz').onclick = () => {
      const list = getActiveShanghaiSentences();
      startShanghaiSpeakingSet(list, '상하이 실전 말하기 연습');
    };
    document.getElementById('btnShanghaiDriveCat').onclick = () => {
      const list = getActiveShanghaiSentences();
      if (list.length > 0) {
        const sel = document.getElementById('shanghaiCatSelect');
        const label = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : '상하이 실전 회화';
        launchCustomDrive(list, label, true);
      }
    };
    document.getElementById('btnStudyConjSet').onclick = () => {
      const pool = shuffle(App.conjunctions.map(conjToWordObj)).slice(0, 6);
      startStudySet(pool, '접속사 패턴 집중 세트');
    };
    document.querySelectorAll('#grammarLevelChips .chip').forEach(c => {
      c.onclick = () => { App.grammarLevel = c.dataset.level; renderGrammarList(); };
    });

    // Confusable Hanzi & Radicals
    document.querySelectorAll('#segHanziSub .seg-btn').forEach(b => {
      b.onclick = () => { App.hanziSub = b.dataset.sub; renderHanziTab(); };
    });
    document.getElementById('cfSearch').oninput = (e) => {
      App.cfQuery = e.target.value;
      renderConfusableGroups();
    };
    document.getElementById('btnCfQuizAll').onclick = () => startConfusableQuiz(App.confusable);
    document.getElementById('radicalTrackSelect').onchange = (e) => {
      App.radicalTrack = e.target.value;
      renderRadicals();
    };
  }

  function syncVocabFilterChips() {
    document.querySelectorAll('#vocabFilterChips .chip').forEach(c => {
      c.classList.toggle('active', c.dataset.filter === App.vocabFilter);
    });
  }

  async function init() {
    App.state = loadState();
    applyTheme();
    bindEvents();

    try {
      const [l1, l2, l3, l4, shanghai, conj, grammar, cf, rad, p2, p3, legacy3, charDict] = await Promise.all([
        fetchJsonData('hsk30_1.json'),
        fetchJsonData('hsk30_2.json'),
        fetchJsonData('hsk30_3.json'),
        fetchJsonData('hsk30_4.json'),
        fetchJsonData('shanghai_life.json'),
        fetchJsonData('conjunctions.json'),
        fetchJsonData('grammar.json'),
        fetchJsonData('confusable_hanzi.json'),
        fetchJsonData('radical.json'),
        fetchJsonData('hsk2_sentences.json'),
        fetchJsonData('hsk3_sentences.json'),
        fetchJsonData('hsk3.json').catch(() => []),
        fetchJsonData('char_dict.json').catch(() => ({}))
      ]);

      App.words = [...l1, ...l2, ...l3, ...l4];
      App.words.forEach(w => {
        App.wordMap.set(w.id, w);
        registerDict(w.hanzi, w.pinyin, w.ko, `${w.level}级`, w.hanja);
      });

      // Supplement mini-dictionary with legacy HSK 3, radicals, and full single-character fallback dictionary
      (legacy3 || []).forEach(w => {
        const ko = Array.isArray(w.meanings) ? w.meanings.map(m => m.ko).join(', ') : (w.meaning || '');
        registerDict(w.hanzi, w.pinyin, ko, '3급', w.hanja);
      });
      (rad || []).forEach(r => {
        const ko = Array.isArray(r.meanings) ? r.meanings.map(m => m.ko).join(', ') : (r.meaning || '');
        registerDict(r.hanzi, r.pinyin, ko, '부수', r.hanja);
      });
      Object.entries(charDict || {}).forEach(([ch, entry]) => {
        if (entry && entry.ko) {
          registerDict(ch, entry.py || '', entry.ko, '한자', entry.hanja || '');
        }
      });

      App.shanghai = shanghai || [];
      App.conjunctions = conj || [];
      App.grammar = grammar || [];
      App.confusable = cf || [];
      App.radicals = rad || [];
      App.phrases2 = p2 || [];
      App.phrases3 = p3 || [];

      // Populate POS filter dropdown
      const posSet = new Set(App.words.map(w => w.pos).filter(Boolean));
      const posSel = document.getElementById('vocabPosFilter');
      Array.from(posSet).sort().forEach(pos => {
        const opt = document.createElement('option');
        opt.value = pos;
        opt.textContent = pos;
        posSel.appendChild(opt);
      });

      renderHome();

      // Restore last auto-listen position if saved
      if (App.state.lastDrive && App.state.lastDrive.source) {
        App.drive.source = App.state.lastDrive.source;
        buildDriveTracks();
        const sel = document.getElementById('driveTrackSelect');
        const targetTrack = String(App.state.lastDrive.track ?? 'all');
        if (sel && Array.from(sel.options).some(o => o.value === targetTrack)) {
          sel.value = targetTrack;
        }
        loadDriveTrack(sel ? sel.value : 'all');
        if (typeof App.state.lastDrive.index === 'number' && App.state.lastDrive.index < App.drive.items.length) {
          App.drive.index = App.state.lastDrive.index;
          renderDriveStage();
        }
      } else {
        buildDriveTracks();
        loadDriveTrack(document.getElementById('driveTrackSelect').value || 'all');
      }

      // Wire Supabase hybrid background sync & auto-sync when returning online (e.g., exiting subway tunnel)
      if (window.BongSync) {
        window.BongSync.onStatusChange(updateSyncStatusUI);
        const doBgSync = () => {
          window.BongSync.pullAndMerge(App.state, (merged) => {
            App.state = merged;
            saveState(false);
            renderHome();
            if (App.activeTab === 'vocab') renderVocab();
            if (App.activeTab === 'grammar') renderGrammarTab();
          });
        };
        doBgSync();
        window.addEventListener('online', doBgSync);
      }
    } catch (err) {
      console.error('초기화 실패:', err);
      document.getElementById('heroDueSub').textContent = '데이터 로딩 중 오류가 발생했습니다.';
    }
  }

  window.addEventListener('DOMContentLoaded', init);
})();
