/**
 * BONG HSK 3.0 — Offline-First Hybrid Supabase Sync Engine (js/sync.js)
 * - Uses existing aiocr_new Supabase project with bong_user_state + bong_daily_logs
 * - Zero-login friction via editable sync_id (default: 'bong')
 * - Per-word & per-sentence timestamp merge so PC <-> Mobile never overwrite each other
 */
(() => {
  'use strict';

  const SUPABASE_URL = 'https://flrffghrpawqplilshwk.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_NMA7ivy_KhNrxpiqN1INXQ_V_rLC5r4';
  const SYNC_ID_KEY = 'bong_hsk30_sync_id';

  let client = null;
  let pushTimer = null;
  let statusCallback = null;
  let lastSyncAt = null;
  let currentStatus = 'idle'; // idle | syncing | synced | offline | setup_needed | error
  let lastErrorMsg = '';

  function getSyncId() {
    try {
      return (localStorage.getItem(SYNC_ID_KEY) || 'bong').trim() || 'bong';
    } catch {
      return 'bong';
    }
  }

  function setSyncId(newId) {
    const clean = (newId || '').trim().replace(/[^a-zA-Z0-9가-힣_-]/g, '') || 'bong';
    try {
      localStorage.setItem(SYNC_ID_KEY, clean);
    } catch {}
    return clean;
  }

  function initClient() {
    if (client) return client;
    if (window.supabase && typeof window.supabase.createClient === 'function') {
      try {
        client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
      } catch (e) {
        console.warn('Supabase init failed:', e);
      }
    }
    return client;
  }

  function emitStatus(status, msg = '') {
    currentStatus = status;
    lastErrorMsg = msg;
    if (status === 'synced') lastSyncAt = new Date();
    if (typeof statusCallback === 'function') {
      statusCallback({ status: currentStatus, message: lastErrorMsg, lastSyncAt, syncId: getSyncId() });
    }
  }

  function isTableMissingError(err) {
    if (!err) return false;
    const msg = `${err.code || ''} ${err.message || ''} ${err.details || ''}`.toLowerCase();
    return msg.includes('42p01') || msg.includes('pgrst205') || msg.includes('could not find the table') || msg.includes('does not exist');
  }

  /**
   * Conflict-free merge of local state and remote state
   * Keeps newest updatedAt per word & per Shanghai sentence, unions today's solved IDs, takes max daily counts.
   */
  function mergeStates(local, remote) {
    if (!remote || typeof remote !== 'object') return local;
    const merged = {
      ...local,
      dailyNew: local.dailyNew || remote.dailyNew || 10,
      scope: local.scope || remote.scope || 'all',
      vibrate: local.vibrate || remote.vibrate || 'on',
      theme: local.theme || remote.theme || 'auto',
      progress: { ...(remote.progress || {}) },
      shanghaiDone: { ...(remote.shanghaiDone || {}) },
      coachScores: { ...(remote.coachScores || {}) },
      dailyHistory: { ...(remote.dailyHistory || {}) },
      lastDrive: local.lastDrive || remote.lastDrive || null
    };

    // Merge word progress by updatedAt
    const localProg = local.progress || {};
    for (const [id, lp] of Object.entries(localProg)) {
      const rp = merged.progress[id];
      if (!rp) {
        merged.progress[id] = lp;
      } else {
        const lt = lp.updatedAt || 0;
        const rt = rp.updatedAt || 0;
        if (lt >= rt) {
          merged.progress[id] = lp;
        }
      }
    }

    // Merge shanghaiDone by updatedAt
    const localSh = local.shanghaiDone || {};
    for (const [id, ls] of Object.entries(localSh)) {
      const rs = merged.shanghaiDone[id];
      if (!rs || (ls.updatedAt || 0) >= (rs.updatedAt || 0)) {
        merged.shanghaiDone[id] = ls;
      }
    }

    // Merge coachScores (keep highest best score and latest timestamp)
    const localCoach = local.coachScores || {};
    for (const [id, lc] of Object.entries(localCoach)) {
      const rc = merged.coachScores[id];
      if (!rc) {
        merged.coachScores[id] = { ...lc };
      } else {
        merged.coachScores[id] = {
          best: Math.max(lc.best || 0, rc.best || 0),
          count: Math.max(lc.count || 0, rc.count || 0),
          updatedAt: Math.max(lc.updatedAt || 0, rc.updatedAt || 0)
        };
      }
    }

    // Merge dailyHistory (take max per date)
    const localHist = local.dailyHistory || {};
    for (const [dateStr, lh] of Object.entries(localHist)) {
      const rh = merged.dailyHistory[dateStr];
      if (!rh) {
        merged.dailyHistory[dateStr] = { ...lh };
      } else {
        merged.dailyHistory[dateStr] = {
          solved: Math.max(lh.solved || 0, rh.solved || 0),
          newWords: Math.max(lh.newWords || 0, rh.newWords || 0),
          speaking: Math.max(lh.speaking || 0, rh.speaking || 0)
        };
      }
    }

    // Merge today's arrays if same date
    const lt = local.today || {};
    const rt = remote.today || {};
    if (lt.date && rt.date === lt.date) {
      merged.today = {
        date: lt.date,
        solvedIds: Array.from(new Set([...(rt.solvedIds || []), ...(lt.solvedIds || [])])),
        newIds: Array.from(new Set([...(rt.newIds || []), ...(lt.newIds || [])])),
        speakingIds: Array.from(new Set([...(rt.speakingIds || []), ...(lt.speakingIds || [])]))
      };
    } else {
      merged.today = lt;
    }

    // Merge streak (keep higher valid count / latest date)
    const ls = local.streak || { count: 0, lastDate: '' };
    const rs = remote.streak || { count: 0, lastDate: '' };
    if (rs.lastDate > ls.lastDate) {
      merged.streak = { ...rs };
    } else if (rs.lastDate === ls.lastDate) {
      merged.streak = { count: Math.max(ls.count || 0, rs.count || 0), lastDate: ls.lastDate };
    } else {
      merged.streak = { ...ls };
    }

    // Keep newest lastDrive
    if (local.lastDrive && remote.lastDrive) {
      merged.lastDrive = (local.lastDrive.updatedAt || 0) >= (remote.lastDrive.updatedAt || 0)
        ? local.lastDrive
        : remote.lastDrive;
    }

    return merged;
  }

  async function pullAndMerge(localState, onMerged) {
    if (!navigator.onLine) {
      emitStatus('offline', '오프라인 · 로컬 저장 중');
      return localState;
    }
    const sb = initClient();
    if (!sb) {
      emitStatus('offline', '오프라인 모드');
      return localState;
    }

    const syncId = getSyncId();
    emitStatus('syncing', '동기화 중…');

    try {
      const [stateRes, logsRes] = await Promise.all([
        sb.from('bong_user_state').select('state_json, updated_at').eq('sync_id', syncId).maybeSingle(),
        sb.from('bong_daily_logs').select('study_date, solved_count, new_count, speaking_count')
          .eq('sync_id', syncId)
          .order('study_date', { ascending: false })
          .limit(30)
      ]);

      if (stateRes.error) {
        if (isTableMissingError(stateRes.error)) {
          emitStatus('setup_needed', 'Supabase 테이블 생성 필요 (supabase_schema.sql)');
          return localState;
        }
        throw stateRes.error;
      }

      const remoteState = stateRes.data && stateRes.data.state_json ? stateRes.data.state_json : null;

      // Fold daily_logs rows into remoteState.dailyHistory if available
      if (!logsRes.error && Array.isArray(logsRes.data) && logsRes.data.length > 0) {
        const baseRemote = remoteState ? { ...remoteState, dailyHistory: { ...(remoteState.dailyHistory || {}) } } : { dailyHistory: {} };
        for (const row of logsRes.data) {
          const prev = baseRemote.dailyHistory[row.study_date] || {};
          baseRemote.dailyHistory[row.study_date] = {
            solved: Math.max(prev.solved || 0, row.solved_count || 0),
            newWords: Math.max(prev.newWords || 0, row.new_count || 0),
            speaking: Math.max(prev.speaking || 0, row.speaking_count || 0)
          };
        }
        const merged = mergeStates(localState, baseRemote);
        if (onMerged) onMerged(merged);
        // Push back if local had newer progress than remote
        await pushNow(merged, true);
        return merged;
      }

      const merged = remoteState ? mergeStates(localState, remoteState) : localState;
      if (onMerged) onMerged(merged);

      // Push back if local had data/offline changes not yet reflected in remote
      const hasData = Object.keys(merged.progress || {}).length > 0
        || Object.keys(merged.shanghaiDone || {}).length > 0
        || Object.keys(merged.coachScores || {}).length > 0
        || Boolean(merged.lastDrive);
      if (hasData && JSON.stringify(merged) !== JSON.stringify(remoteState || null)) {
        await pushNow(merged, true);
      } else {
        emitStatus('synced', '동기화 완료');
      }
      return merged;
    } catch (err) {
      console.warn('Supabase pull error:', err);
      emitStatus('error', '네트워크 지연 · 로컬에 안전 저장됨');
      return localState;
    }
  }

  async function pushNow(stateObj, silent = false) {
    if (!navigator.onLine) {
      emitStatus('offline', '오프라인 · 로컬 저장 중');
      return false;
    }
    const sb = initClient();
    if (!sb) {
      emitStatus('offline', '오프라인 모드');
      return false;
    }

    const syncId = getSyncId();
    if (!silent) emitStatus('syncing', '클라우드 저장 중…');

    try {
      const nowIso = new Date().toISOString();
      const { error: stateErr } = await sb.from('bong_user_state').upsert({
        sync_id: syncId,
        state_json: stateObj,
        updated_at: nowIso
      }, { onConflict: 'sync_id' });

      if (stateErr) {
        if (isTableMissingError(stateErr)) {
          emitStatus('setup_needed', 'Supabase 테이블 생성 필요 (supabase_schema.sql)');
          return false;
        }
        throw stateErr;
      }

      // Upsert today's daily log row
      const todayDate = stateObj.today && stateObj.today.date;
      if (todayDate) {
        const dayHist = (stateObj.dailyHistory && stateObj.dailyHistory[todayDate]) || {
          solved: (stateObj.today.solvedIds || []).length,
          newWords: (stateObj.today.newIds || []).length,
          speaking: (stateObj.today.speakingIds || []).length
        };
        const { error: logErr } = await sb.from('bong_daily_logs').upsert({
          sync_id: syncId,
          study_date: todayDate,
          solved_count: dayHist.solved || 0,
          new_count: dayHist.newWords || 0,
          speaking_count: dayHist.speaking || 0,
          updated_at: nowIso
        }, { onConflict: 'sync_id,study_date' });
        if (logErr && !isTableMissingError(logErr)) {
          console.warn('bong_daily_logs upsert warning:', logErr);
        }
      }

      emitStatus('synced', '동기화 완료');
      return true;
    } catch (err) {
      console.warn('Supabase push error:', err);
      emitStatus('error', '동기화 대기 · 로컬 저장됨');
      return false;
    }
  }

  function schedulePush(stateObj, delayMs = 1800) {
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      pushTimer = null;
      pushNow(stateObj, false);
    }, delayMs);
  }

  window.BongSync = {
    getSyncId,
    setSyncId,
    pullAndMerge,
    pushNow,
    schedulePush,
    mergeStates,
    onStatusChange(fn) { statusCallback = fn; },
    getStatus() { return { status: currentStatus, message: lastErrorMsg, lastSyncAt, syncId: getSyncId() }; }
  };
})();
