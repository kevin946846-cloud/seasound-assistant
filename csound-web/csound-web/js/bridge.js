/* 씨사운드 비서: Supabase 연결부
 * 앱 본문(index.html)은 claude.use('db' | 'user' | 'sample' | 'dictation') 로 저장소, 로그인, AI, 받아쓰기를 불러요.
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
      return createClient(cfg.url, cfg.anon, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' } });
    })();
    return sbP;
  }

  /* ---------- 로그인 화면 ---------- */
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
  function closeGate() { document.getElementById('gate')?.remove(); }

  function loginForm(msg) {
    const g = gate(`<h2 style="margin-top:0">씨사운드 임원 로그인</h2>
      <p class="mute">임원으로 등록된 이메일을 넣으면 로그인 링크가 와요. 메일의 링크를 이 기기에서 눌러주세요.</p>
      ${msg ? `<p class="note">${esc(msg)}</p>` : ''}
      <form id="gfm"><label class="f"><span>이메일</span><input id="gem" type="email" autocomplete="email" required placeholder="name@example.com"></label>
      <div class="row end"><button class="pri" id="gbtn">로그인 링크 받기</button></div></form>
      <p class="mute" style="margin-top:14px">부원이라면 <a href="/check">출석 체크 페이지</a>로 가주세요.</p>`);
    g.querySelector('#gfm').onsubmit = async e => {
      e.preventDefault();
      const email = g.querySelector('#gem').value.trim().toLowerCase(); const b = g.querySelector('#gbtn');
      b.disabled = true; b.textContent = '보내는 중…';
      try {
        const c = await sb();
        const { error } = await c.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + '/', shouldCreateUser: true } });
        if (error) throw error;
        gate(`<h2 style="margin-top:0">메일을 확인해 주세요</h2><p>${esc(email)} 로 로그인 링크를 보냈어요. 링크를 누르면 이 화면이 자동으로 열려요.</p><p class="mute">메일이 안 오면 스팸함을 보거나 1분 뒤 다시 해주세요.</p><div class="row end"><button class="ghost" id="gback">다시 입력</button></div>`).querySelector('#gback').onclick = () => loginForm();
      } catch (err) {
        b.disabled = false; b.textContent = '로그인 링크 받기';
        loginForm(/rate|seconds/i.test(err?.message || '') ? '잠시 후 다시 보내주세요 (메일은 1분에 한 번).' : '보내지 못했어요: ' + (err?.message || err));
      }
    };
  }

  function session() {
    if (!sessionP) sessionP = (async () => {
      let c;
      try { c = await sb(); } catch (e) { gate(`<h2 style="margin-top:0">설정이 필요해요</h2><p>${esc(e.message)}</p><p class="mute">README 의 Vercel 환경변수 단계를 확인해 주세요.</p>`); throw e; }
      let { data: { session: s } } = await c.auth.getSession();
      if (!s) {
        loginForm();
        s = await new Promise(res => {
          const { data: sub } = c.auth.onAuthStateChange((_ev, ss) => { if (ss) { sub.subscription.unsubscribe(); res(ss); } });
        });
      }
      const { data: ok, error } = await c.rpc('is_officer');
      if (error || !ok) {
        const g = gate(`<h2 style="margin-top:0">임원 등록이 필요해요</h2><p>${esc(s.user.email)} 은(는) 아직 임원 목록에 없어요. 회장이나 이미 등록된 임원에게 설정 > 임원 계정에 이 이메일을 넣어 달라고 해주세요.</p><div class="row end"><button class="ghost" id="gout">다른 이메일로 로그인</button></div>`);
        g.querySelector('#gout').onclick = async () => { await c.auth.signOut(); location.reload(); };
        await new Promise(() => {});
      }
      officerOK = true; closeGate(); addAccountBar(c, s);
      if (location.hash.includes('access_token') || location.search.includes('code=')) history.replaceState(null, '', location.pathname);
      return { c, s };
    })();
    return sessionP;
  }

  function addAccountBar(c, s) {
    const hd = document.querySelector('.hd'); if (!hd || document.getElementById('acct')) return;
    const d = document.createElement('div'); d.id = 'acct';
    d.style.cssText = 'display:flex;gap:8px;align-items:center;font-size:13px;color:#c9ccd3';
    d.innerHTML = `<span>${esc(s.user.email)}</span><button class="sm ghost" style="color:#e8e8e8;border-color:#3a3e46">로그아웃</button>`;
    d.querySelector('button').onclick = async () => { await c.auth.signOut(); location.reload(); };
    hd.appendChild(d);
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
        const { data: { session: s } } = await c.auth.getSession();
        const r = await fetch('/api/ai', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (s?.access_token || '') },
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

  /* ---------- 임원 이메일 관리 (설정 화면) ---------- */
  const officers = {
    async list() { const { c } = await session(); const { data, error } = await c.from('officer_emails').select('email,note').order('added_at'); if (error) throw err(error); return data; },
    async add(email, note) { const { c } = await session(); const { error } = await c.from('officer_emails').insert({ email: email.trim().toLowerCase(), note: note || '' }); if (error) throw err(error); },
    async remove(email) { const { c } = await session(); const { error } = await c.from('officer_emails').delete().eq('email', email); if (error) throw err(error); },
    async me() { const { s } = await session(); return s.user.email; },
  };

  window.claude = {
    hosted: true,
    officers,
    async use(name) {
      if (name === 'dictation') return makeDictation();
      const { c, s } = await session();
      if (name === 'db') return makeDb(c);
      if (name === 'user') return { canEdit: async () => officerOK, id: async () => s.user.id };
      if (name === 'sample') return makeSample(c);
      return null;
    },
  };
})();
