// 브라우저에 공개해도 되는 값만 내려줘요 (anon 키는 원래 공개용이에요. 보안은 DB 규칙이 맡아요).
export default function handler(req, res) {
  res.setHeader('cache-control', 'public, max-age=300');
  res.status(200).json({
    url: process.env.SUPABASE_URL || '',
    anon: process.env.SUPABASE_ANON_KEY || '',
  });
}
