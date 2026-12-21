/* 씨사운드 비서: Supabase 연결부
 * 앱 본문(index.html)은 claude.use('db' | 'user' | 'sample' | 'dictation') 로 저장소, 사용자, AI, 받아쓰기를 불러요.
 * 지금은 로그인 없이 누구나 임원 화면을 써요 (supabase/no-login.sql 과 짝).
 * 이 파일이 그 네 가지를 Supabase, Vercel 함수(/api/ai), 브라우저 음성 인식으로 이어 줘요.
 */
(function () {
  'use strict';
  let sbP = null, sessionP = null, officerOK = false;

  async function env() {
    const r = await fetch('/api/env');
    if (!r.ok) throw new Error('env');
    return r.json();
  }
  function sb() {
    if (!sbP) sbP = (async () => {
      const [{ createClient }, cfg] = await Promise.all([
        import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm'), env()]);
      if (!cfg.url || !cfg.anon) throw new Error('Supabase 환경변수가 비어 있어요 (SUPABASE_URL, SUPABASE_ANON_KEY).');
      return createClient(cfg.url, cfg.anon, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    })();
    return sbP;
  }

  /* ---------- 연결 (지금은 로그인 없이 바로 열려요) ---------- */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function gate(html) {
    let g = document.getElementById('gate');
    if (!g) {
      g = document.createElement('div'); g.id = 'gate';
      g.style.cssText = 'position:fixed;inset:0;z-index:50;background:var(--bg,#0f1115);display:grid;place-items:center;padding:20px;overflow:auto';
      document.body.appendChild(g);
    }
    g.innerHTML = `<div class="card" style="max-width:420px;width:100%">${html}</div>`;
    return g;
  }

  function session() {
    if (!sessionP) sessionP = (async () => {
      let c;
      try { c = await sb(); } catch (e) { gate(`<h2 style="margin-top:0">설정이 필요해요</h2><p>${esc(e.message)}</p><p class="mute">README 의 Vercel 환경변수 단계를 확인해 주세요.</p>`); throw e; }
      officerOK = true;
      return { c, s: null };
    })();
    return sessionP;
  }

  /* ---------- 저장소: Firestore 모양 그대로 ---------- */
  function err(e) {
    const m = String(e?.message || e?.code || e);
    const code = e?.code === '42501' || /row-level security|not officer|permission/i.test(m) ? 'invalid_argument' : 'unavailable';
    return Object.assign(new Error(m), { code });
  }
  function makeDb(c) {
    const listeners = {}; const cache = {}; let chan = null;
    function emit(col) {
      const docs = Object.entries(cache[col] || {}).map(([id, data]) => ({ id, data: () => data }));
      (listeners[col] || []).forEach(l => l.next({ docs, metadata: { fromCache: false } }));
    }
    function ensureChannel() {
      if (chan) return;
      chan = c.channel('docs-all').on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, p => {
        const row = p.eventType === 'DELETE' ? p.old : p.new; const col = row?.col; if (!col || !cache[col]) return;
        if (p.eventType === 'DELETE') delete cache[col][row.id]; else cache[col][row.id] = row.data || {};
        emit(col);
      }).subscribe(st => {
        if (st === 'SUBSCRIBED') Object.keys(cache).forEach(col => load(col));
      });
    }
    async function load(col) {
      const out = {}; let from = 0;
      for (;;) {
        const { data, error } = await c.from('docs').select('id,data').eq('col', col).range(from, from + 999);
        if (error) throw err(error);
        data.forEach(r => { out[r.id] = r.data || {}; });
        if (data.length < 1000) break; from += 1000;
      }
      cache[col] = out; emit(col);
    }
    return {
      collection(col) {
        return {
          doc(id) {
            return {
              async set(d) { const { error } = await c.from('docs').upsert({ col, id, data: d, updated_at: new Date().toISOString() }); if (error) throw err(error); if (cache[col]) { cache[col][id] = d; emit(col); } },
              async update(p) {
                const { error } = await c.rpc('doc_patch', { p_col: col, p_id: id, p_patch: p }); if (error) throw err(error);
                if (cache[col]) { const { data } = await c.from('docs').select('id,data').eq('col', col).eq('id', id); if (data?.[0]) { cache[col][id] = data[0].data || {}; emit(col); } }
              },
              async delete() { const { error } = await c.from('docs').delete().eq('col', col).eq('id', id); if (error) throw err(error); if (cache[col]) { delete cache[col][id]; emit(col); } },
            };
          },
          onSnapshot(next, onErr) {
            (listeners[col] = listeners[col] || []).push({ next, onErr });
            ensureChannel();
            if (cache[col]) emit(col); else { cache[col] = {}; load(col).catch(e => onErr && onErr(e)); }
            return () => { listeners[col] = listeners[col].filter(l => l.next !== next); };
          },
        };
      },
    };
  }

  /* ---------- AI: /api/ai (Vercel 함수) ---------- */
  function makeSample(c) {
    return {
      async json(prompt, opt = {}) {
        const r = await fetch('/api/ai', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt, webSearch: !!opt.webSearch }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw Object.assign(new Error(j.error || 'ai'), { code: r.status === 429 ? 'rate_limited' : r.status === 403 ? 'not_granted' : 'failed' });
        return j.result;
      },
    };
  }

  /* ---------- 받아쓰기: 브라우저 음성 인식 (크롬, 엣지, 삼성인터넷, 사파리) ---------- */
  function makeDictation() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const h = { final: [], partial: [], state: [] }; let rec = null, want = false;
    const fire = (k, v) => h[k].forEach(f => { try { f(v); } catch (e) { console.warn(e); } });
    function make() {
      const r = new SR(); r.lang = 'ko-KR'; r.continuous = true; r.interimResults = true;
      r.onresult = e => {
        let part = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) fire('final', { text: t.trim() }); else part += t;
        }
        fire('partial', { text: part });
      };
      r.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { want = false; fire('state', { state: 'idle', reason: 'denied' }); } };
      r.onend = () => { if (want) { try { r.start(); return; } catch (e) {} } fire('state', { state: 'idle', reason: document.hidden ? 'hidden' : 'stopped' }); };
      return r;
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden && want) { want = false; try { rec?.stop(); } catch (e) {} } });
    return {
      onFinal(f) { h.final.push(f); }, onPartial(f) { h.partial.push(f); }, onState(f) { h.state.push(f); },
      async start() {
        if (want) return; want = true; rec = rec || make();
        try { rec.start(); fire('state', { state: 'listening' }); }
        catch (e) { want = false; throw Object.assign(new Error('start'), { code: 'failed' }); }
      },
      async stop() { want = false; try { rec?.stop(); } catch (e) {} fire('state', { state: 'idle', reason: 'stopped' }); },
    };
  }

  window.claude = {
    hosted: true,
    async use(name) {
      if (name === 'dictation') return makeDictation();
      const { c } = await session();
      if (name === 'db') return makeDb(c);
      if (name === 'user') return { canEdit: async () => officerOK, id: async () => null };
      if (name === 'sample') return makeSample(c);
      return null;
    },
  };
})();
