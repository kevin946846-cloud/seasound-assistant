// 임원만 쓰는 AI 도우미 (회의록 정리, 불참 카톡 정리, 악기 후보 찾기)
// 필요한 환경변수: ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_ANON_KEY
import Anthropic from '@anthropic-ai/sdk';
import { createClient } from '@supabase/supabase-js';

const client = new Anthropic(); // ANTHROPIC_API_KEY 를 읽어요
const MODEL = 'claude-opus-5-5';
const SYSTEM = '당신은 국립부경대학교 밴드 동아리 임원단의 업무 비서입니다. 요청한 JSON 객체 하나만 답하세요. 코드 블록이나 설명 문장은 붙이지 마세요.';

async function officer(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return false;
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data, error } = await sb.rpc('is_officer');
  return !error && data === true;
}

function parseJson(text) {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('JSON 형식이 아니에요');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!(await officer(req))) return res.status(403).json({ error: '임원 로그인이 필요해요' });
  const { prompt, webSearch } = req.body || {};
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 200000) return res.status(400).json({ error: 'prompt' });

  const messages = [{ role: 'user', content: prompt }];
  const tools = webSearch ? [{ type: 'web_search_20260318', name: 'web_search', max_uses: 5 }] : undefined;
  try {
    let msg;
    for (let i = 0; i < 4; i++) {
      msg = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        system: SYSTEM,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        ...(tools ? { tools } : {}),
        messages,
      });
      if (msg.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: msg.content });
    }
    if (msg.stop_reason === 'refusal') return res.status(422).json({ error: 'AI가 이 요청에는 답하지 않았어요' });
    const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
    return res.status(200).json({ result: parseJson(text) });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: 'rate_limited' });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ error: `AI 오류 (${e.status ?? '연결'})` });
    return res.status(500).json({ error: String(e.message || e) });
  }
}
