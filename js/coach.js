/**
 * BONG HSK 3.0 — AI Sentence Pronunciation Coach (js/coach.js)
 * - Uses Gemini multimodal audio input (same API setup as aiocr_new)
 * - Evaluates Mandarin tones (1-4 & neutral), initials/finals, rhythm, and clarity
 * - Designed exclusively for sentence study (Shanghai/Bank IT, Oral Phrases, Conjunctions, Grammar)
 */
(() => {
  'use strict';

  const DEFAULT_API_KEY = (typeof atob === 'function')
    ? atob('QVEuQWI4Uk42STJ2ZjJVTmRjT2JXN2RBS0xuZE9yY2djYUxZWmUyMEY3cFBteTh6aWUybXc=')
    : '';
  const CUSTOM_KEY_STORAGE = 'bong_gemini_api_key';
  const PRIMARY_MODEL = 'gemini-3.5-flash-lite';
  const FALLBACK_MODEL = 'gemini-flash-latest';
  const MAX_RECORD_SEC = 20;

  let modalEl = null;
  let currentItem = null;
  let maskTarget = false;
  let mediaRecorder = null;
  let mediaStream = null;
  let audioChunks = [];
  let recordTimer = null;
  let recordStartTs = 0;
  let lastBlobUrl = null;
  let playbackAudio = null;
  let stage = 'idle'; // idle | recording | analyzing | result | error
  let lastResult = null;
  let lastError = '';

  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getApiKey() {
    try {
      const custom = (localStorage.getItem(CUSTOM_KEY_STORAGE) || '').trim();
      if (custom) return custom;
    } catch {}
    return DEFAULT_API_KEY;
  }

  function pickAudioMimeType() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/aac',
      'audio/ogg;codecs=opus'
    ];
    for (const mime of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(mime)) return mime;
      } catch {}
    }
    return '';
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const str = String(reader.result || '');
        const idx = str.indexOf(',');
        resolve(idx >= 0 ? str.slice(idx + 1) : str);
      };
      reader.onerror = () => reject(new Error('오디오 파일 변환에 실패했습니다.'));
      reader.readAsDataURL(blob);
    });
  }

  function stopMicStream() {
    if (recordTimer) {
      clearInterval(recordTimer);
      recordTimer = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach(t => {
        try { t.stop(); } catch {}
      });
      mediaStream = null;
    }
    mediaRecorder = null;
  }

  function stopOwnAudio() {
    if (playbackAudio) {
      try {
        playbackAudio.pause();
        playbackAudio.currentTime = 0;
      } catch {}
      playbackAudio = null;
    }
  }

  function revokeLastBlobUrl() {
    stopOwnAudio();
    if (lastBlobUrl) {
      try { URL.revokeObjectURL(lastBlobUrl); } catch {}
      lastBlobUrl = null;
    }
  }

  function speakTarget(rate = 0.82) {
    stopOwnAudio();
    if (!currentItem) return;
    if (typeof currentItem.speakFn === 'function') {
      currentItem.speakFn(currentItem.hanzi, rate);
      return;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(currentItem.hanzi);
      u.lang = 'zh-CN';
      u.rate = rate;
      window.speechSynthesis.speak(u);
    }
  }

  function buildPrompt(item) {
    return `당신은 한국인 직장인 학습자 전담 중국어(표준 보통화) 발음·성조 코치입니다.
첨부된 오디오는 학습자가 아래 목표 중국어 문장을 소리 내어 읽은 녹음입니다.

[목표 문장]
- 한자: ${item.hanzi}
- 병음: ${item.pinyin || '(병음 없음)'}
- 뜻: ${item.korean || ''}

[채점 및 코칭 기준]
1. 오디오에 실제 중국어 발화가 없거나 무음/주변 잡음/한국어만 들리면 반드시 audible=false, score=0, toneScore=0, clarityScore=0 으로 반환하고 summary에 다시 녹음해 달라고 안내하세요.
2. 실제 중국어 발화가 들리면 아래를 냉정하면서도 격려하며 평가하세요:
   - 성조 정확도(toneScore): 1~4성, 경성, 3성 연음 변화(변조), 一/不 변조
   - 발음 명료도(clarityScore): 권설음(zh/ch/sh/r) vs 설첨음(z/c/s), 유기음/무기음, ü(위) 모음, n/ng 받침
3. toneFeedback 배열에는 가장 개선 효과가 큰 핵심 교정 포인트 최대 4개까지만 담아주세요. 잘한 문장이라면 빈 배열 또는 1개만 담아도 됩니다.
4. 모든 설명은 한국어로 간결·명확하게 작성하고, 반드시 아래 JSON 형식으로만 응답하세요.

{
  "audible": boolean,
  "score": number (0~100 정수),
  "toneScore": number (0~100 정수),
  "clarityScore": number (0~100 정수),
  "heardHanzi": "실제 들린 중국어(필요시 병음 병기), 안 들리면 빈 문자열",
  "summary": "1~2문장 종합 코칭 (잘한 점 + 핵심 보완점)",
  "toneFeedback": [
    { "word": "교정할 단어/음절", "expected": "목표 병음·성조", "issue": "들린 문제와 구체적 발음 요령" }
  ],
  "rhythmTip": "끊어 읽기·강세·자연스러운 말투 팁 1문장",
  "nextFocus": "방금 바로 다시 읽어볼 때 집중할 원포인트 1문장"
}`;
  }

  async function requestGeminiCoach(audioBlob, item) {
    const apiKey = getApiKey();
    if (!apiKey) {
      throw new Error('Gemini API 키가 설정되지 않았습니다.');
    }

    const base64Audio = await blobToBase64(audioBlob);
    const cleanMime = (audioBlob.type || 'audio/webm').split(';')[0].trim() || 'audio/webm';
    const promptText = buildPrompt(item);

    async function callModel(modelName) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [
              { inline_data: { mime_type: cleanMime, data: base64Audio } },
              { text: promptText }
            ]
          }],
          generationConfig: {
            temperature: 0.2,
            topP: 0.9,
            responseMimeType: 'application/json',
            maxOutputTokens: 1200
          }
        })
      });

      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson && errJson.error && errJson.error.message) msg = errJson.error.message;
        } catch {}
        const err = new Error(msg);
        err.status = res.status;
        throw err;
      }

      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const rawText = parts.map(p => p.text || '').join('').trim();
      if (!rawText) throw new Error('AI 응답이 비어 있습니다. 다시 시도해 주세요.');

      // Strip accidental markdown fences if any
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      return { ...parsed, _model: modelName };
    }

    try {
      return await callModel(PRIMARY_MODEL);
    } catch (err) {
      if (err.status === 404 || err.status === 503) {
        return await callModel(FALLBACK_MODEL);
      }
      if (err.status === 429) {
        throw new Error('Gemini 무료 API 요청 한도를 일시 초과했습니다. 약 30초~1분 뒤 다시 시도해 주세요.');
      }
      throw err;
    }
  }

  async function startRecording() {
    if (!navigator.onLine) {
      stage = 'error';
      lastError = '오프라인 상태입니다. 인터넷에 연결된 상태에서 AI 발음 코칭을 이용할 수 있어요.';
      renderModal();
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      stage = 'error';
      lastError = '현재 브라우저에서 마이크 녹음을 지원하지 않습니다. HTTPS 주소(GitHub Pages)의 Chrome/Safari에서 실행해 주세요.';
      renderModal();
      return;
    }

    // Stop any playing TTS / own audio
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    stopOwnAudio();
    lastResult = null;
    lastError = '';

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
    } catch (e) {
      stage = 'error';
      lastError = '마이크 권한이 거부되었거나 마이크를 찾을 수 없습니다. 브라우저 주소창 왼쪽의 권한 설정에서 마이크를 허용해 주세요.';
      renderModal();
      return;
    }

    const mimeType = pickAudioMimeType();
    audioChunks = [];
    try {
      mediaRecorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream);
    } catch {
      mediaRecorder = new MediaRecorder(mediaStream);
    }

    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) audioChunks.push(ev.data);
    };

    mediaRecorder.onstop = async () => {
      const elapsedMs = Date.now() - recordStartTs;
      const usedMime = (mediaRecorder && mediaRecorder.mimeType) || mimeType || 'audio/webm';
      stopMicStream();

      if (stage !== 'recording') return; // cancelled by closing modal

      if (elapsedMs < 450 || audioChunks.length === 0) {
        stage = 'error';
        lastError = '녹음 시간이 너무 짧습니다. 문장을 끝까지 읽은 뒤 정지 버튼을 눌러 주세요.';
        renderModal();
        return;
      }

      const blob = new Blob(audioChunks, { type: usedMime });
      revokeLastBlobUrl();
      lastBlobUrl = URL.createObjectURL(blob);

      stage = 'analyzing';
      renderModal();

      try {
        const res = await requestGeminiCoach(blob, currentItem);
        if (!currentItem) return; // modal closed while analyzing
        lastResult = res;
        maskTarget = false; // reveal target text once graded
        stage = 'result';
        if (res.audible && typeof res.score === 'number' && typeof currentItem.onScored === 'function') {
          currentItem.onScored(res);
        }
        renderModal();
      } catch (err) {
        if (!currentItem) return;
        stage = 'error';
        lastError = err.message || 'AI 분석 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
        renderModal();
      }
    };

    recordStartTs = Date.now();
    stage = 'recording';
    mediaRecorder.start(250);
    renderModal();

    recordTimer = setInterval(() => {
      const sec = Math.floor((Date.now() - recordStartTs) / 1000);
      const timerEl = document.getElementById('coachRecTimer');
      if (timerEl) timerEl.textContent = `00:${String(sec).padStart(2, '0')}`;
      if (sec >= MAX_RECORD_SEC) {
        stopRecording();
      }
    }, 250);
  }

  function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      try {
        mediaRecorder.stop();
      } catch {
        stopMicStream();
      }
    } else {
      stopMicStream();
    }
  }

  function ensureModalDom() {
    if (modalEl) return modalEl;
    modalEl = document.createElement('div');
    modalEl.id = 'coachModal';
    modalEl.className = 'coach-modal';
    modalEl.setAttribute('role', 'dialog');
    modalEl.setAttribute('aria-modal', 'true');
    modalEl.innerHTML = `<div class="coach-sheet" id="coachSheet"></div>`;
    modalEl.addEventListener('click', (e) => {
      if (e.target === modalEl) close();
    });
    document.body.appendChild(modalEl);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modalEl && modalEl.classList.contains('open')) {
        close();
      }
    });
    return modalEl;
  }

  function scoreTierClass(score) {
    if (score >= 85) return 'good';
    if (score >= 70) return 'mid';
    return 'low';
  }

  function renderModal() {
    ensureModalDom();
    const sheet = document.getElementById('coachSheet');
    if (!sheet || !currentItem) return;

    const item = currentItem;
    const isRec = stage === 'recording';
    const isBusy = stage === 'analyzing';

    let bodyHtml = '';

    if (stage === 'idle') {
      bodyHtml = `
        <div class="coach-mic-zone">
          <button type="button" class="coach-mic-btn" id="btnCoachStart">
            <span class="coach-mic-icon">🎙️</span>
            <span class="coach-mic-label">눌러서 문장 읽기 시작</span>
          </button>
          <div class="coach-hint">최대 ${MAX_RECORD_SEC}초 · 말한 뒤 한 번 더 누르면 Gemini AI가 성조와 발음을 코칭해 드려요</div>
        </div>
      `;
    } else if (isRec) {
      bodyHtml = `
        <div class="coach-mic-zone">
          <button type="button" class="coach-mic-btn recording" id="btnCoachStop">
            <span class="coach-mic-icon">⏹</span>
            <span class="coach-mic-label">녹음 완료 · AI 코칭 받기</span>
          </button>
          <div class="coach-rec-status">
            <span class="coach-rec-dot"></span>
            <span>녹음 중</span>
            <strong id="coachRecTimer">00:00</strong>
          </div>
        </div>
      `;
    } else if (isBusy) {
      bodyHtml = `
        <div class="coach-loading">
          <div class="coach-spinner"></div>
          <div class="coach-loading-title">AI 발음 코치가 분석 중이에요…</div>
          <div class="coach-hint">성조(1~4성) · 권설음 · 억양을 정밀 점검하고 있습니다</div>
        </div>
      `;
    } else if (stage === 'error') {
      bodyHtml = `
        <div class="coach-error-box">
          <div style="font-weight:800; margin-bottom:4px;">⚠️ 코칭을 완료하지 못했어요</div>
          <div>${escHtml(lastError)}</div>
        </div>
        <div class="coach-mic-zone" style="padding-top:8px;">
          <button type="button" class="coach-mic-btn" id="btnCoachRetry">
            <span class="coach-mic-icon">🎙️</span>
            <span class="coach-mic-label">다시 녹음하기</span>
          </button>
        </div>
      `;
    } else if (stage === 'result' && lastResult) {
      const r = lastResult;
      const score = Math.max(0, Math.min(100, Math.round(Number(r.score) || 0)));
      const toneScore = Math.max(0, Math.min(100, Math.round(Number(r.toneScore) || 0)));
      const clarityScore = Math.max(0, Math.min(100, Math.round(Number(r.clarityScore) || 0)));
      const tier = r.audible ? scoreTierClass(score) : 'low';
      const feedbackList = Array.isArray(r.toneFeedback) ? r.toneFeedback : [];

      bodyHtml = `
        <div class="coach-result">
          <div class="coach-score-hero ${tier}">
            <div class="coach-score-circle">
              <span class="coach-score-num">${r.audible ? score : '-'}</span>
              <span class="coach-score-unit">${r.audible ? '점' : '미감지'}</span>
            </div>
            <div class="coach-score-meta">
              <div class="coach-score-summary">${escHtml(r.summary || '')}</div>
              ${r.audible ? `
                <div class="coach-sub-scores">
                  <span class="coach-pill">🎵 성조 <b>${toneScore}</b></span>
                  <span class="coach-pill">🗣️ 발음 <b>${clarityScore}</b></span>
                </div>
              ` : ''}
            </div>
          </div>

          <div class="coach-replay-row">
            ${lastBlobUrl ? `<button type="button" class="mini-btn" id="btnCoachPlayMine">▶ 내 발음 듣기</button>` : ''}
            <button type="button" class="mini-btn jade" id="btnCoachPlayRef2">🔊 원어민 비교</button>
            <button type="button" class="mini-btn" id="btnCoachPlaySlow2">🐢 천천히</button>
          </div>

          ${r.heardHanzi ? `
            <div class="coach-block">
              <div class="coach-block-label">👂 AI가 들은 발음</div>
              <div class="coach-heard-text">${escHtml(r.heardHanzi)}</div>
            </div>
          ` : ''}

          ${feedbackList.length > 0 ? `
            <div class="coach-block">
              <div class="coach-block-label">🎯 성조 · 발음 교정 포인트</div>
              <div class="coach-fb-list">
                ${feedbackList.map(f => `
                  <div class="coach-fb-item">
                    <div class="coach-fb-head">
                      <span class="coach-fb-word">${escHtml(f.word || '')}</span>
                      ${f.expected ? `<span class="coach-fb-exp">${escHtml(f.expected)}</span>` : ''}
                    </div>
                    <div class="coach-fb-issue">${escHtml(f.issue || '')}</div>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : (r.audible ? `
            <div class="coach-block good-note">
              <div class="coach-block-label">✨ 훌륭해요!</div>
              <div style="font-size:13px; color:var(--text-sub);">크게 어색한 성조나 발음 오류 없이 자연스럽게 읽으셨어요.</div>
            </div>
          ` : '')}

          ${r.rhythmTip ? `
            <div class="coach-block">
              <div class="coach-block-label">🎵 억양 · 끊어 읽기 팁</div>
              <div class="coach-tip-text">${escHtml(r.rhythmTip)}</div>
            </div>
          ` : ''}

          ${r.nextFocus ? `
            <div class="coach-block focus-note">
              <div class="coach-block-label">⚡ 바로 재도전 포인트</div>
              <div class="coach-tip-text">${escHtml(r.nextFocus)}</div>
            </div>
          ` : ''}

          <div class="coach-footer-actions">
            <button type="button" class="btn-primary" id="btnCoachAgain" style="min-height:46px;">🎙️ 다시 녹음해서 재도전</button>
            ${r.audible && score >= 75 && typeof item.onMarkDone === 'function'
              ? `<button type="button" class="btn-secondary" id="btnCoachMarkDone" style="min-height:46px;">✓ 익힘 체크하고 닫기</button>`
              : `<button type="button" class="btn-secondary" id="btnCoachDoneClose" style="min-height:46px;">닫기</button>`
            }
          </div>
        </div>
      `;
    }

    sheet.innerHTML = `
      <div class="coach-header">
        <div class="coach-title-wrap">
          <span class="coach-badge">AI 발음코치</span>
          <span class="coach-model-tag">Gemini</span>
        </div>
        <button type="button" class="icon-btn" id="btnCoachClose" aria-label="닫기">✕</button>
      </div>

      <div class="coach-target-card">
        ${item.korean ? `<div class="coach-target-ko">${escHtml(item.korean)}</div>` : ''}
        ${maskTarget ? `
          <div class="coach-masked-box">
            <div style="font-size:13px; color:var(--text-sub); margin-bottom:8px;">🙈 중국어 가림 모드 · 기억해서 바로 말해보세요!</div>
            <button type="button" class="mini-btn" id="btnCoachUnmask">정답 한자 · 병음 보기</button>
          </div>
        ` : `
          <div class="coach-target-zh">${escHtml(item.hanzi)}</div>
          ${item.pinyin ? `<div class="coach-target-py">${escHtml(item.pinyin)}</div>` : ''}
          ${item.koPron ? `<div class="coach-target-kopron">[${escHtml(item.koPron)}]</div>` : ''}
          <div class="coach-target-audio">
            <button type="button" class="mini-btn jade" id="btnCoachListen">🔊 원어민 듣기</button>
            <button type="button" class="mini-btn" id="btnCoachListenSlow">🐢 천천히</button>
          </div>
        `}
      </div>

      <div class="coach-body">
        ${bodyHtml}
      </div>
    `;

    const closeBtn = document.getElementById('btnCoachClose');
    if (closeBtn) closeBtn.onclick = close;

    const unmaskBtn = document.getElementById('btnCoachUnmask');
    if (unmaskBtn) {
      unmaskBtn.onclick = () => {
        maskTarget = false;
        renderModal();
      };
    }

    const listenBtn = document.getElementById('btnCoachListen');
    if (listenBtn) listenBtn.onclick = () => speakTarget(0.82);
    const slowBtn = document.getElementById('btnCoachListenSlow');
    if (slowBtn) slowBtn.onclick = () => speakTarget(0.58);

    const startBtn = document.getElementById('btnCoachStart');
    if (startBtn) startBtn.onclick = startRecording;
    const stopBtn = document.getElementById('btnCoachStop');
    if (stopBtn) stopBtn.onclick = stopRecording;
    const retryBtn = document.getElementById('btnCoachRetry');
    if (retryBtn) retryBtn.onclick = startRecording;
    const againBtn = document.getElementById('btnCoachAgain');
    if (againBtn) againBtn.onclick = startRecording;

    const playMineBtn = document.getElementById('btnCoachPlayMine');
    if (playMineBtn && lastBlobUrl) {
      playMineBtn.onclick = () => {
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
        stopOwnAudio();
        playbackAudio = new Audio(lastBlobUrl);
        playbackAudio.play().catch(() => {});
      };
    }
    const playRef2 = document.getElementById('btnCoachPlayRef2');
    if (playRef2) playRef2.onclick = () => speakTarget(0.82);
    const playSlow2 = document.getElementById('btnCoachPlaySlow2');
    if (playSlow2) playSlow2.onclick = () => speakTarget(0.58);

    const markDoneBtn = document.getElementById('btnCoachMarkDone');
    if (markDoneBtn) {
      markDoneBtn.onclick = () => {
        if (currentItem && typeof currentItem.onMarkDone === 'function') {
          currentItem.onMarkDone();
        }
        close();
      };
    }
    const doneCloseBtn = document.getElementById('btnCoachDoneClose');
    if (doneCloseBtn) doneCloseBtn.onclick = close;
  }

  function open(item) {
    if (!item || !item.hanzi) return;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    stopMicStream();
    revokeLastBlobUrl();

    currentItem = item;
    maskTarget = Boolean(item.maskInitial);
    stage = 'idle';
    lastResult = null;
    lastError = '';

    ensureModalDom();
    renderModal();
    modalEl.classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function close() {
    stage = 'idle';
    stopMicStream();
    revokeLastBlobUrl();
    currentItem = null;
    if (modalEl) modalEl.classList.remove('open');
    // Only restore body scroll if studyOverlay isn't open underneath
    const studyOv = document.getElementById('studyOverlay');
    if (!studyOv || !studyOv.classList.contains('open')) {
      document.body.style.overflow = '';
    }
  }

  window.BongCoach = {
    open,
    close,
    isSupported() {
      return Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
    }
  };
})();
