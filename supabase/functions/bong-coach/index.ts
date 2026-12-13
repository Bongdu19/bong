// Supabase Edge Function: bong-coach
// Secure server-side proxy for Gemini Mandarin pronunciation coaching.
// Required Supabase Secret: GEMINI_API_KEY
// Recommended Setting: Disable "Verify JWT with legacy secret" so sb_publishable_ works cleanly.

const PRIMARY_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-flash-latest';
const MAX_AUDIO_BASE64_LEN = 4_500_000; // ~3.3MB audio cap (~20s webm/mp4 is ~100-400KB)

const ALLOWED_ORIGINS = new Set([
  'https://bongdu19.github.io',
  'http://localhost:8099',
  'http://localhost:5500',
  'http://127.0.0.1:8099',
  'http://127.0.0.1:5500',
]);

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const allowOrigin =
    ALLOWED_ORIGINS.has(origin) ||
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:')
      ? origin
      : 'https://bongdu19.github.io';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function jsonResp(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

function buildCoachPrompt(hanzi: string, pinyin: string, korean: string): string {
  return `당신은 한국인 직장인 학습자 전담 중국어(표준 보통화) 발음·성조 코치입니다.
첨부된 오디오는 학습자가 아래 목표 중국어 문장을 소리 내어 읽은 녹음입니다.

[목표 문장]
- 한자: ${hanzi}
- 병음: ${pinyin || '(병음 없음)'}
- 뜻: ${korean || ''}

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

async function callGemini(
  apiKey: string,
  modelName: string,
  mimeType: string,
  audioBase64: string,
  promptText: string,
) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { inline_data: { mime_type: mimeType, data: audioBase64 } },
            { text: promptText },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        topP: 0.9,
        responseMimeType: 'application/json',
        maxOutputTokens: 1200,
      },
    }),
  });

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errData = await res.json();
      if (errData?.error?.message) msg = errData.error.message;
    } catch {
      // ignore parse failure
    }
    const err = new Error(msg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const rawText = parts.map((p: { text?: string }) => p.text || '').join('').trim();
  if (!rawText) {
    throw new Error('Gemini 응답이 비어 있습니다.');
  }

  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned);
  return { ...parsed, _model: modelName };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }

  const apiKey = (Deno.env.get('GEMINI_API_KEY') || '').trim();

  // Lightweight health check (GET ?ping=1)
  if (req.method === 'GET') {
    return jsonResp(req, 200, {
      ok: true,
      service: 'bong-coach',
      hasGeminiKey: Boolean(apiKey),
    });
  }

  if (req.method !== 'POST') {
    return jsonResp(req, 405, { error: 'POST 메서드만 지원합니다.' });
  }

  // Enforce Origin check for browser requests (allow non-browser curl/test only if valid apikey header sent)
  const origin = req.headers.get('origin') || '';
  if (
    origin &&
    !ALLOWED_ORIGINS.has(origin) &&
    !origin.startsWith('http://localhost:') &&
    !origin.startsWith('http://127.0.0.1:')
  ) {
    return jsonResp(req, 403, { error: '허용되지 않은 출처(Origin)입니다.' });
  }

  if (!apiKey) {
    return jsonResp(req, 500, {
      error: 'Supabase Edge Function Secret에 GEMINI_API_KEY가 등록되지 않았습니다.',
      code: 'MISSING_SECRET',
    });
  }

  let body: {
    audioBase64?: string;
    mimeType?: string;
    hanzi?: string;
    pinyin?: string;
    korean?: string;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResp(req, 400, { error: '잘못된 JSON 요청입니다.' });
  }

  const audioBase64 = String(body.audioBase64 || '').trim();
  const rawMime = String(body.mimeType || 'audio/webm').split(';')[0].trim();
  const hanzi = String(body.hanzi || '').trim().slice(0, 300);
  const pinyin = String(body.pinyin || '').trim().slice(0, 400);
  const korean = String(body.korean || '').trim().slice(0, 300);

  if (!audioBase64 || !hanzi) {
    return jsonResp(req, 400, { error: '음성 데이터와 목표 문장이 필요합니다.' });
  }
  if (audioBase64.length > MAX_AUDIO_BASE64_LEN) {
    return jsonResp(req, 413, { error: '녹음 파일이 너무 큽니다. 20초 이내로 녹음해 주세요.' });
  }
  const allowedMimes = new Set(['audio/webm', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/mpeg']);
  const mimeType = allowedMimes.has(rawMime) ? rawMime : 'audio/webm';

  const promptText = buildCoachPrompt(hanzi, pinyin, korean);

  try {
    const result = await callGemini(apiKey, PRIMARY_MODEL, mimeType, audioBase64, promptText);
    return jsonResp(req, 200, result);
  } catch (err) {
    const e = err as Error & { status?: number };
    if (e.status === 404 || e.status === 503) {
      try {
        const fallback = await callGemini(apiKey, FALLBACK_MODEL, mimeType, audioBase64, promptText);
        return jsonResp(req, 200, fallback);
      } catch (err2) {
        const e2 = err2 as Error & { status?: number };
        return jsonResp(req, e2.status || 502, { error: e2.message || 'Gemini 호출에 실패했습니다.' });
      }
    }
    if (e.status === 429) {
      return jsonResp(req, 429, { error: 'Gemini 무료 API 요청 한도를 일시 초과했습니다. 잠시 후 다시 시도해 주세요.' });
    }
    return jsonResp(req, e.status || 502, { error: e.message || 'AI 발음 분석 중 오류가 발생했습니다.' });
  }
});
