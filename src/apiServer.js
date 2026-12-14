import { validArdyOptions, streamWriter, readArdyStream } from './ardyStream.js';
import { createServer } from 'node:http';
import { validatePose, POSE_BONES } from './poseConstraints.js';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { CodexClient } from '../electron/codex-client.cjs';
import { englishForJev } from './jevTranslate.js';
import { buildVRMA } from './vrmaBuilder.js';
import { autoExpressions } from './autoExpressions.js';
import { rescaleSpec, isLoopFriendly } from './specMerge.js';
import {
  DEFAULT_OPENAI_MODEL,
  DEFAULT_CLAUDE_MODEL,
  CLAUDE_MODELS,
  generateMotionWithOpenAI,
  generateMotionWithClaude,
  planArdySegments,
  setApiBase,
  SYSTEM_PROMPT, REFINE_INSTRUCTION, validateSpec, callClaude,
  formatMotionContextBlock,
} from './llm.js';
import {
  DEFAULT_JEV_MODEL,
  DEFAULT_JEV_CONFIDENCE_THRESHOLD,
  DEFAULT_JEV_TIMEOUT_MS,
  analyzeMotionContext,
  analyzeMotionContextStrict,
  softenUncertainContext,
} from './jevAnalyzer.js';
import { toMotionSemanticContext, applyJevExpressions } from './jevMotionContext.js';

const JSON_LIMIT = 1024 * 1024;
const DEFAULT_ARDY_URL = 'http://127.0.0.1:2337';
const ENGINES = ['ardy', 'codex', 'openai', 'claude'];

async function codexRequest(messages, _key, model, _delta, options = {}) {
  const client = new CodexClient({ cwd: tmpdir() });
  try { return await client.generateJson({ messages, model, ...options }); }
  finally { client.close(); }
}

export async function generateMotionWithCodexHttp(prompt, model, { refine = true, speed, motionContext } = {}) {
  const client = new CodexClient({ cwd: tmpdir() });
  try {
    const status = await client.getStatus();
    if (status.account?.type !== 'chatgpt') {
      const error = new Error('CodexにChatGPTでログインしてください');
      error.status = 503; error.code = 'codex_not_authenticated'; throw error;
    }
    const spec = await client.generateMotion({ model, systemPrompt: SYSTEM_PROMPT,
      prompt: prompt + (speed === 'fast' ? '\n速度優先。主役の関節に絞り1ボーン最大8キー。コンパクトJSONで返す。' : '') +
        formatMotionContextBlock(motionContext),
      refinePrompt: REFINE_INSTRUCTION, refine, speed });
    validateSpec(spec); return spec;
  } finally { client.close(); }
}
// DNSリバインディング対策で許可するHostヘッダー (ポート番号は除いて比較する)
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1', '[::1]'];
const ALLOWED_METHODS = ['GET', 'POST', 'OPTIONS'];
// デスクトップ版のレンダラーのオリジン
const APP_ORIGIN = 'app://bundle';

// ブラウザは同一オリジン以外からのリクエストにOriginを付ける。
// curl / Unity / Python など非ブラウザのクライアントは付けないので、
// 「付いていれば検証する」方式にすると通常の利用を壊さずに外部ページだけ弾ける
function isAllowedOrigin(origin, corsOrigin) {
  if (!origin) return true;
  if (origin === APP_ORIGIN) return true;
  if (corsOrigin && origin === corsOrigin) return true;
  try {
    return LOOPBACK_HOSTS.includes(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/**
 * ARDYローカルエンジンでモーションを生成する。
 * アプリ側 (main.js の generateMotionWithArdy) と同じ手順を辿る:
 * GPTで動作分割 (任意) → ARDYで生成 → ループ判定・終端処理・秒数補正・表情付与。
 * ARDY自体はAPIキー不要で、キーがある場合のみ「GPTが頭・ARDYが体」の構成になる。
 */
export async function generateMotionWithArdy(text, {
  ardyUrl = DEFAULT_ARDY_URL,
  apiKey = '',
  model = DEFAULT_OPENAI_MODEL,
  duration = 0,
  waypoints = null,
  fetchImpl = fetch,
  plannerRequest, segments, continuous, steps, seed, lowLatency, emit, signal,
  motionContext, initialPose, targetPose,
} = {}) {
  const constrained = initialPose !== undefined || targetPose !== undefined;
  if (initialPose !== undefined) validatePose(initialPose);
  if (targetPose !== undefined) validatePose(targetPose);
  if (constrained && waypoints?.length) throw new Error("pose constraints cannot be combined with waypoints yet");
  const base = String(ardyUrl).replace(/\/+$/, '');

  // GPT (頭) が動作分割を担当。キーが無い・失敗した場合はエンジン内蔵の翻訳に任せる
  let plan = null;
  if (!segments && (apiKey || plannerRequest)) {
    try {
      plan = await planArdySegments(text, apiKey, model, plannerRequest ? { request: plannerRequest, verify: false, motionContext } : { motionContext });
    } catch (error) {
      if (error.code === 'ARDY_INVALID_PLAN') throw error;
      console.warn('[Text-To-VRMA API] ARDYの動作分割に失敗、原文のまま生成します:', error.message);
    }
  }

  const body = segments ? { segments } : plan?.segments?.length
    ? { segments: plan.segments.map((s) => ({ text: s.text, duration: s.duration })) }
    : { text };
  if (steps !== undefined) body.steps = steps;
  if (seed !== undefined) body.seed = seed;
  if (lowLatency !== undefined) body.lowLatency = lowLatency;
  if (continuous !== undefined) body.continuous = continuous;
  if (initialPose !== undefined) body.initialPose = initialPose;
  if (targetPose !== undefined) body.targetPose = targetPose;
  const semanticContext = toMotionSemanticContext(motionContext);
  if (semanticContext) body.motionContext = semanticContext;
  if (Array.isArray(waypoints) && waypoints.length) {
    body.waypoints = waypoints.map((w) => ({ x: Number(w?.x) || 0, z: Number(w?.z) || 0 }));
  }
  const forceDur = Number.isFinite(duration) && duration > 0;
  if (forceDur) {
    body.duration = duration;
    if (body.segments?.length) {
      // 複数セグメントはGPTが割り振った比率を保ったまま合計が指定秒数になるよう按分
      const durs = body.segments.map((s) => Number(s.duration) || 0);
      const sum = durs.reduce((a, b) => a + b, 0);
      body.segments = sum > 0
        ? body.segments.map((s, i) => ({ ...s, duration: (durs[i] / sum) * duration }))
        : body.segments.map((s) => ({ ...s, duration: duration / body.segments.length }));
    }
  }

  let res;
  try {
    res = await fetchImpl(`${base}/generate${emit ? '-stream' : ''}`, {
      signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    const error = new Error(`ARDYエンジン (${base}) に接続できません。エンジンを起動してください`);
    error.status = 503;
    error.code = 'ardy_unavailable';
    throw error;
  }
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    const error = new Error(detail.error || `ARDYエンジンがHTTP ${res.status} を返しました`);
    error.status = 502;
    error.code = 'ardy_error';
    throw error;
  }

  // Confirm conditioning before a client can play any of the preview.
  const forward = async event => {
    if (constrained && event.type === 'meta' &&
        (event.poseConstraints?.initial !== (initialPose !== undefined) ||
         event.poseConstraints?.target !== (targetPose !== undefined))) {
      throw Object.assign(new Error('Missing ARDY stream pose confirmation'),
        { status: 502, code: 'pose_constraints_unsupported' });
    }
    await emit(event);
  };
  const spec = emit ? await readArdyStream(res, forward) : await res.json();
  if (continuous !== undefined && spec.continuous !== continuous) {
    throw Object.assign(new Error('ARDY did not confirm continuous mode. Update and restart the engine.'),
      { status: 502, code: 'ardy_mode_unsupported' });
  }
  if (segments) spec.motionPlan = { segments: body.segments };
  if (constrained && (spec.poseConstraints?.initial !== (initialPose !== undefined) ||
      spec.poseConstraints?.target !== (targetPose !== undefined))) {
    const error = new Error('ARDY engine did not confirm pose constraints; update/restart the Python engine');
    error.status = 502;
    error.code = 'pose_constraints_unsupported';
    throw error;
  }
  if (semanticContext) spec.jevContext = semanticContext;
  spec.planning = { used: Boolean(plan) };
  if (plan) spec.originalText = text;
  if (plan) spec.motionPlan = {segments:plan.segments,checks:plan.checks};
  // Preserve the generated ending; forcing a standing pose can slide planted feet.
  spec.loop = constrained || segments?.length > 1 ? false : isLoopFriendly(spec, text);
  if (forceDur) rescaleSpec(spec, duration);
  // ARDYは表情を作らないので補う (GPTの感情判定があれば優先)
  spec.expressions = autoExpressions(spec.originalText ?? text, spec.duration, plan?.expression, plan?.segments);
  return applyJevExpressions(spec, semanticContext, { preserveAuthored: Boolean(plan?.expression) });
}

function json(res, status, body, extraHeaders = {}) {
  const payload = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    ...extraHeaders,
  });
  res.end(payload);
}

function apiError(res, status, message, code, headers = {}) {
  json(res, status, { error: { message, type: 'api_error', code } }, headers);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > JSON_LIMIT) {
      const error = new Error('リクエスト本文が大きすぎます (上限 1 MiB)');
      error.status = 413;
      error.code = 'request_too_large';
      throw error;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('有効なJSONを送信してください');
    error.status = 400;
    error.code = 'invalid_json';
    throw error;
  }
}

function safeFilename(name) {
  const cleaned = String(name || 'motion')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}._-]+/gu, '_')
    .replace(/^\.+/, '')
    .slice(0, 80);
  return cleaned || 'motion';
}

function openApiDocument() {
  return {
    openapi: '3.1.0',
    info: { title: 'Text-To-VRMA API', version: '1.0.0' },
    paths: {
      '/health': { get: { summary: 'Health check', responses: { 200: { description: 'OK' } } } },
      '/v1/motions': {
        post: {
          summary: 'Generate a motion spec or VRMA from text',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: {
              type: 'object', anyOf: [{ required: ['prompt'] }, { required: ['engine', 'segments'], properties: { engine: { enum: ['ardy'] } } }],
              properties: {
                prompt: { type: 'string', maxLength: 4000 },
                steps: { type: 'integer', minimum: 1, maximum: 10, default: 10 },
                seed: { type: 'integer', minimum: 0, maximum: 4294967295 },
                low_latency: { type: 'boolean', default: false },
                stream: { type: 'boolean', default: false, description: 'ARDY NDJSON. Supports initialPose and targetPose. Requires continuous generation.' },
                continuous: { type: 'boolean', description: 'ARDY history carry-over. Omit for automatic selection.' },
                segments: { type: 'array', minItems: 1, maxItems: 12, items: {
                  type: 'object', required: ['text', 'duration'], properties: {
                    text: { type: 'string', minLength: 1 }, duration: { type: 'number', minimum: 0.2, maximum: 3600 },
                  },
                } },
                engine: {
                  type: 'string', enum: ENGINES, default: 'openai',
                  description: 'codex: ChatGPTログインのサブスク枠 / openai・claude: APIキーが必要 / ardy: ローカルARDYエンジン',
                },
                model: { type: 'string', description: 'openai・claudeでは生成モデル、ardyでは動作分割に使うGPTモデル' },
                refine: { type: 'boolean', default: true, description: 'openai・claudeで有効な2パス自己修正' },
                speed: { type: 'string', enum: ['fast', 'balanced', 'quality'], description: 'openai・codex用。fastは推論とキー数を抑え、refine省略時は自己修正なし。' },
                planner: { type: 'string', enum: ['codex', 'openai', 'claude', 'none'], default: 'codex', description: 'ARDYの動作計画を担当。失敗時は原文でローカル生成。有料APIへ自動切替しません。' },
                format: { type: 'string', enum: ['json', 'vrma'], default: 'json' },
                duration: { type: 'number', exclusiveMinimum: 0, description: 'ardyのみ: 生成する長さ(秒)' },
                ...Object.fromEntries(['initialPose', 'targetPose'].map(name => [name, {
                  type: 'object', required: ['rotations', 'hipsOffset'], additionalProperties: false,
                  description: 'ARDY Core27 only; canonical VRMA pose, local xyzw unit quaternions, hip offset from 0.9m rest pelvis. Streaming supported; incompatible with waypoints.',
                  properties: {
                    rotations: { type: 'object', required: POSE_BONES, additionalProperties: false,
                      properties: Object.fromEntries(POSE_BONES.map(b => [b, { type: 'array', minItems: 4, maxItems: 4, items: { type: 'number' } }])) },
                    hipsOffset: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } },
                  },
                }])),
                waypoints: {
                  type: 'array', description: 'ardyのみ: 移動経路 (床座標)',
                  items: { type: 'object', properties: { x: { type: 'number' }, z: { type: 'number' } } },
                },
                use_jev: { type: 'boolean', default: true, description: 'サーバーにJevが設定されていれば自動で意味・感情を解析して補助する。falseでこの生成では無効。未設定や解析失敗でも通常生成を続ける。' },
              },
            } } },
          },
          responses: { 200: { description: 'JSON, VRMA or NDJSON (meta, chunk*, final or error)' }, 400: { description: 'Invalid request' } },
        },
      },
      '/v1/vrma': {
        post: {
          summary: 'Convert an existing motion spec to VRMA',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } },
          responses: { 200: { description: 'VRMA binary' } },
        },
      },
      '/v1/motion-context': {
        post: {
          summary: 'Jev (TypeSafe AI) でテキストの意味・感情のみを解析する (モーションは生成しない)',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: {
              type: 'object', required: ['text'],
              properties: { text: { type: 'string', maxLength: 4000 } },
            } } },
          },
          responses: {
            200: { description: 'MotionContext' },
            400: { description: 'Invalid request' },
            503: { description: 'Jev not configured' },
          },
        },
      },
    },
  };
}

/**
 * Create the public HTTP API. Dependencies can be replaced for tests.
 */
export function createApiServer({
  apiKey = process.env.OPENAI_API_KEY || '',
  claudeApiKey = process.env.ANTHROPIC_API_KEY || '',
  apiToken = process.env.TEXT_TO_MOTION_API_TOKEN || '',
  internal = process.env.MOTION_INTERNAL === '1',
  apiBase = process.env.OPENAI_BASE_URL || '',
  defaultModel = process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL,
  // 旧世代のモデルが環境変数に残っていても使わない
  defaultClaudeModel = CLAUDE_MODELS.includes(process.env.ANTHROPIC_MODEL) ? process.env.ANTHROPIC_MODEL : DEFAULT_CLAUDE_MODEL,
  corsOrigin = process.env.TEXT_TO_MOTION_CORS_ORIGIN || '',
  ardyUrl = process.env.ARDY_URL || DEFAULT_ARDY_URL,
  generateMotion = generateMotionWithOpenAI,
  generateClaude = generateMotionWithClaude,
  generateArdy = generateMotionWithArdy,
  generateCodex = generateMotionWithCodexHttp,
  build = buildVRMA,
  // A configured key enables Jev by default; an operator's explicit opt-out wins.
  jevApiKey = process.env.JEV_API_KEY || '',
  jevEnabled = process.env.JEV_ENABLED !== 'false',
  jevModel = process.env.JEV_MODEL || DEFAULT_JEV_MODEL,
  jevTimeoutMs = Number(process.env.JEV_TIMEOUT_MS) || DEFAULT_JEV_TIMEOUT_MS,
  jevConfidenceThreshold = Number(process.env.JEV_CONFIDENCE_THRESHOLD) || DEFAULT_JEV_CONFIDENCE_THRESHOLD,
  analyzeMotionContext: analyzeMotionContextImpl = analyzeMotionContext,
  analyzeMotionContextStrict: analyzeMotionContextStrictImpl = analyzeMotionContextStrict,
  // JEV_TRANSLATE=0 で英訳せず原文のままJevへ送る
  jevTranslate = process.env.JEV_TRANSLATE !== '0',
  translateForJev = englishForJev,
} = {}) {
  if (internal && apiToken) throw new Error('Do not combine MOTION_INTERNAL=1 and an API token');
  setApiBase(apiBase);

  return createServer(async (req, res) => {
    const requestUrl = new URL(req.url || '/', 'http://localhost');
    const corsHeaders = corsOrigin ? {
      'Access-Control-Allow-Origin': corsOrigin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      Vary: 'Origin',
    } : {};

    if (req.method === 'OPTIONS' && corsOrigin) {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    // DNSリバインディング対策: 攻撃者のドメインを一時的に127.0.0.1へ向けると
    // ブラウザは同一オリジンと誤認しCORSを迂回してレスポンスまで読めてしまう。
    // Hostがループバック名でなければ拒否する。トークン運用 (外部公開) では
    // 認証がその役目を負うのでスキップする
    if (!apiToken) {
      const hostname = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
      if (internal && req.headers.origin) {
        apiError(res, 403, 'Browser origin not allowed', 'forbidden_origin', corsHeaders);
        return;
      }
      if (!LOOPBACK_HOSTS.includes(hostname) && !(internal && hostname === 'text-to-vrma')) {
        apiError(res, 403, '許可されていないHostヘッダーです', 'invalid_host', corsHeaders);
        return;
      }
    }

    if (!ALLOWED_METHODS.includes(req.method)) {
      apiError(res, 405, `対応していないメソッドです (${ALLOWED_METHODS.join(' / ')} のみ)`, 'method_not_allowed', corsHeaders);
      return;
    }

    // 外部Webページからの実行を弾く。ブラウザはクロスオリジン時にOriginを付け、
    // Sec-Fetch-Site: cross-site も送る。非ブラウザのクライアントはどちらも
    // 付けないため、通常の利用 (curl / Unity / Python 等) は素通りする
    if (!isAllowedOrigin(req.headers.origin, corsOrigin)) {
      apiError(res, 403, '許可されていないOriginからのリクエストです', 'forbidden_origin', corsHeaders);
      return;
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') {
      apiError(res, 403, 'クロスサイトからのリクエストは受け付けません', 'forbidden_origin', corsHeaders);
      return;
    }

    // ブラウザのCSRF対策: application/json はプリフライトが必須になるため、
    // 悪意あるページからの「単純リクエスト」(text/plain等) を弾ける
    if (req.method === 'POST') {
      const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (contentType !== 'application/json') {
        apiError(res, 415, 'Content-Type: application/json を指定してください', 'unsupported_media_type', corsHeaders);
        return;
      }
    }

    if (apiToken && req.headers.authorization !== `Bearer ${apiToken}`) {
      apiError(res, 401, 'Bearerトークンが必要です', 'unauthorized', {
        ...corsHeaders,
        'WWW-Authenticate': 'Bearer',
      });
      return;
    }

    try {
      if (req.method === 'GET' && requestUrl.pathname === '/') {
        json(res, 200, {
          service: 'Text-To-VRMA API',
          status: 'ok',
          endpoints: {
            health: 'GET /health',
            openapi: 'GET /openapi.json',
            generate: 'POST /v1/motions',
            convert: 'POST /v1/vrma',
            analyzeMotionContext: 'POST /v1/motion-context',
          },
          engines: ENGINES,
          // generationConfigured は openai 用 (旧クライアント互換)。エンジン別は configured を見る
          generationConfigured: Boolean(apiKey),
          configured: { openai: Boolean(apiKey), claude: Boolean(claudeApiKey), jev: Boolean(jevApiKey && jevEnabled) },
          ardyUrl,
        }, corsHeaders);
        return;
      }

      if (req.method === 'GET' && requestUrl.pathname === '/health') {
        json(res, 200, {
          status: 'ok',
          service: 'text-to-vrma',
          engines: ENGINES,
          // openai/claudeはキー必須、ardyはローカルエンジンが起動していれば使える。
          // generationConfigured は openai 用 (旧クライアント互換)
          generationConfigured: Boolean(apiKey),
          configured: { openai: Boolean(apiKey), claude: Boolean(claudeApiKey), jev: Boolean(jevApiKey && jevEnabled) },
          ardyUrl,
        }, corsHeaders);
        return;
      }

      if (req.method === 'GET' && requestUrl.pathname === '/openapi.json') {
        json(res, 200, openApiDocument(), corsHeaders);
        return;
      }

      if (req.method === 'POST' && requestUrl.pathname === '/v1/motions') {
        const body = await readJson(req);
        const engine = body.engine === undefined ? 'openai' : body.engine;
        if (!ENGINES.includes(engine)) {
          apiError(res, 400, `engineは${ENGINES.join('または')}を指定してください`, 'invalid_engine', corsHeaders);
          return;
        }
        const constrained = body.initialPose !== undefined || body.targetPose !== undefined;
        if (constrained) {
          try {
            if (engine !== 'ardy' || body.waypoints?.length) throw new Error('姿勢制約はengine=ardyかつ経由地なしの場合のみ対応します');
            if (body.initialPose !== undefined) validatePose(body.initialPose);
            if (body.targetPose !== undefined) validatePose(body.targetPose);
          } catch (error) {
            apiError(res, 400, error.message, 'invalid_pose_constraints', corsHeaders);
            return;
          }
        }
        if (!validArdyOptions(body)) {
          return apiError(res, 400, 'ARDY専用の生成設定が不正です．stepsは1〜10，streamとlow_latencyは真偽値です．streamとcontinuous=falseは併用できません．', 'invalid_ardy_options', corsHeaders);
        }
        const { segments, continuous } = body;
        const abort = new AbortController();
        res.once('close', () => { if (!res.writableEnded) abort.abort(); });
        const emit = body.stream ? streamWriter(res, corsHeaders, abort.signal) : null;
        const started = performance.now();
        if (continuous !== undefined && (engine !== 'ardy' || typeof continuous !== 'boolean'
            || (!continuous && (constrained || body.waypoints?.length)))) {
          return apiError(res, 400, 'continuousはARDY専用の真偽値です．姿勢や経由地指定時はfalseにできません．', 'invalid_continuous', corsHeaders);
        }
        let actions;
        if (segments !== undefined) {
          if (engine !== 'ardy' || !Array.isArray(segments) || !segments.length || segments.length > 12
              || segments.some(s => typeof s?.text !== 'string' || !s.text.trim()
                || !Number.isFinite(s.duration) || s.duration < 0.2 || s.duration > 3600)) {
            return apiError(res, 400, 'ARDYのsegmentsにはtextと0.2秒以上のdurationを1～12件指定してください．', 'invalid_segments', corsHeaders);
          }
          actions = segments.map(s => ({ text: s.text.trim(), duration: s.duration }));
          const total = actions.reduce((sum, s) => sum + s.duration, 0);
          if (total > 3600 || actions.map(s => s.text).join(' ').length > 4000
              || body.duration > 3600 || actions.some(s => s.duration * (body.duration ?? total) < 0.2 * total)) {
            return apiError(res, 400, '合計4000文字，3600秒以内，按分後も各0.2秒以上にしてください．', 'invalid_segments', corsHeaders);
          }
        }
        // ARDYはローカルエンジンなのでキー不要 (キーがあれば動作分割に使う)
        if (engine === 'openai' && !apiKey) {
          apiError(res, 503, 'サーバーにOPENAI_API_KEYが設定されていません', 'provider_not_configured', corsHeaders);
          return;
        }
        if (engine === 'claude' && !claudeApiKey) {
          apiError(res, 503, 'サーバーにANTHROPIC_API_KEYが設定されていません', 'provider_not_configured', corsHeaders);
          return;
        }
        const prompt = (typeof body.prompt === 'string' ? body.prompt.trim() : '') || actions?.map(s => s.text).join(' ') || '';
        if (!prompt || prompt.length > 4000) {
          apiError(res, 400, 'promptは1〜4000文字で指定してください', 'invalid_prompt', corsHeaders);
          return;
        }
        if (body.format !== undefined && !['json', 'vrma'].includes(body.format)) {
          apiError(res, 400, 'formatはjsonまたはvrmaを指定してください', 'invalid_format', corsHeaders);
          return;
        }
        if (body.refine !== undefined && typeof body.refine !== 'boolean') {
          apiError(res, 400, 'refineはbooleanで指定してください', 'invalid_refine', corsHeaders);
          return;
        }
        if (body.speed !== undefined && (!['fast', 'balanced', 'quality'].includes(body.speed) || !['openai', 'codex'].includes(engine))) {
          apiError(res, 400, 'speedはopenai・codexでfast / balanced / qualityを指定してください', 'invalid_speed', corsHeaders);
          return;
        }
        if (body.planner !== undefined && (!['codex', 'openai', 'claude', 'none'].includes(body.planner) || engine !== 'ardy')) {
          apiError(res, 400, 'plannerはardyでcodex / openai / claude / noneを指定してください', 'invalid_planner', corsHeaders); return;
        }
        if (body.duration !== undefined
          && (typeof body.duration !== 'number' || !Number.isFinite(body.duration) || body.duration <= 0)) {
          apiError(res, 400, 'durationは正の数値で指定してください', 'invalid_duration', corsHeaders);
          return;
        }
        if (body.waypoints !== undefined && !Array.isArray(body.waypoints)) {
          apiError(res, 400, 'waypointsは配列で指定してください', 'invalid_waypoints', corsHeaders);
          return;
        }
        if (body.use_jev !== undefined && typeof body.use_jev !== 'boolean') {
          apiError(res, 400, 'use_jevはbooleanで指定してください', 'invalid_use_jev', corsHeaders);
          return;
        }

        // Credentials come only from server configuration, never the request.
        // Uncertain fields must not discard independently reliable evidence.
        let motionContext = null;
        if (body.use_jev !== false && jevEnabled && jevApiKey) {
          try {
            const source = await translateForJev(prompt, { ardyUrl, enabled: jevTranslate });
            motionContext = softenUncertainContext(await analyzeMotionContextImpl(source.text, {
              apiKey: jevApiKey, model: jevModel, timeoutMs: jevTimeoutMs, useCache: false,
            }), jevConfidenceThreshold);
          } catch {
            // Jev is optional even if an injected/provider analyzer throws.
            motionContext = null;
          }
        }

        // ardyの既定モデルは動作分割 (GPTが頭) に使うのでOpenAI側の既定を流用する
        const model = typeof body.model === 'string' && body.model.trim()
          ? body.model.trim()
          : (engine === 'claude' || (engine === 'ardy' && body.planner === 'claude') ? defaultClaudeModel : defaultModel);
        if ((engine === 'claude' || (engine === 'ardy' && body.planner === 'claude'))
            && typeof body.model === 'string' && body.model.trim() && !CLAUDE_MODELS.includes(model)) {
          apiError(res, 400, `Claudeのmodelは${CLAUDE_MODELS.join(' / ')}のいずれかを指定してください`, 'invalid_model', corsHeaders);
          return;
        }
        let spec;
        if (engine === 'ardy') {
          const planner = actions ? 'none' : body.planner ?? 'codex';
          spec = await generateArdy(prompt, {
            segments: actions, continuous: emit ? true : continuous,
            steps: body.steps, seed: body.seed, lowLatency: body.low_latency,
            emit, signal: abort.signal,
            ardyUrl,
            apiKey: planner === 'openai' ? apiKey : planner === 'claude' ? claudeApiKey : '',
            ...(planner === 'codex' ? { plannerRequest: codexRequest } : planner === 'claude' && claudeApiKey ? { plannerRequest: callClaude } : {}),
            model,
            duration: body.duration ?? 0,
            waypoints: body.waypoints ?? null,
            ...(body.initialPose !== undefined ? { initialPose: body.initialPose } : {}),
            ...(body.targetPose !== undefined ? { targetPose: body.targetPose } : {}),
            motionContext,
          });
        } else if (engine === 'codex') {
          spec = await generateCodex(prompt, model, { refine: body.refine ?? body.speed !== 'fast', speed: body.speed, motionContext });
        } else if (engine === 'claude') {
          spec = await generateClaude(prompt, claudeApiKey, model, {
            refine: body.refine !== false,
            motionContext,
          });
        } else {
          spec = await generateMotion(prompt, apiKey, model, {
            refine: body.refine ?? body.speed !== 'fast',
            ...(body.speed ? { speed: body.speed } : {}),
            motionContext,
          });
        }

        const semanticContext = toMotionSemanticContext(motionContext);
        if (semanticContext) spec = { ...spec, jevContext: semanticContext };

        if (emit) {
          const output = body.format === 'vrma'
            ? { vrma_base64: Buffer.from(build(spec)).toString('base64') } : { spec };
          await emit({ type: 'final', ...output, elapsed_ms: Math.round(performance.now() - started) });
          res.end();
          return;
        }
        if (engine === 'ardy') res.setHeader('Server-Timing', 'motion;dur=' + Math.round(performance.now() - started));
        if (body.format === 'vrma') {
          const payload = Buffer.from(build(spec));
          res.writeHead(200, {
            'Content-Type': 'model/gltf-binary',
            'Content-Length': payload.length,
            'Content-Disposition': `attachment; filename="${safeFilename(spec.name)}.vrma"`,
            ...corsHeaders,
          });
          res.end(payload);
          return;
        }

        json(res, 200, {
          id: `motion_${randomUUID()}`,
          object: 'motion',
          created: Math.floor(Date.now() / 1000),
          engine,
          // ARDYではモデルは動作分割 (GPTが頭) にしか使わない。キーが無ければ未使用
          model: engine === 'ardy' && !spec.planning?.used ? null : model,
          spec,
        }, corsHeaders);
        return;
      }

      if (req.method === 'POST' && requestUrl.pathname === '/v1/motion-context') {
        if (!jevApiKey) {
          apiError(res, 503, 'サーバーにJEV_API_KEYが設定されていません', 'jev_not_configured', corsHeaders);
          return;
        }
        if (!jevEnabled) {
          apiError(res, 503, 'サーバー設定でJevが無効になっています', 'jev_disabled', corsHeaders);
          return;
        }
        const body = await readJson(req);
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text || text.length > 4000) {
          apiError(res, 400, 'textは1〜4000文字で指定してください', 'invalid_text', corsHeaders);
          return;
        }
        const source = await translateForJev(text, { ardyUrl, enabled: jevTranslate });
        const motionContext = await analyzeMotionContextStrictImpl(source.text, {
          apiKey: jevApiKey, model: jevModel, timeoutMs: jevTimeoutMs,
        });
        json(res, 200, motionContext, corsHeaders);
        return;
      }

      if (req.method === 'POST' && requestUrl.pathname === '/v1/vrma') {
        const spec = await readJson(req);
        const payload = Buffer.from(build(spec));
        res.writeHead(200, {
          'Content-Type': 'model/gltf-binary',
          'Content-Length': payload.length,
          'Content-Disposition': `attachment; filename="${safeFilename(spec.name)}.vrma"`,
          ...corsHeaders,
        });
        res.end(payload);
        return;
      }

      apiError(res, 404, 'エンドポイントが見つかりません', 'not_found', corsHeaders);
    } catch (error) {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) {
        res.end(JSON.stringify({ type: 'error', error: error.status ? error.message : 'ARDY stream failed' }) + '\n');
        return;
      }
      console.error('[Text-To-VRMA API]', error);
      apiError(
        res,
        error.status || 500,
        error.status ? error.message : 'モーションの処理に失敗しました',
        error.code || 'internal_error',
        corsHeaders
      );
    }
  });
}

export function startApiServer({
  host = process.env.HOST || '127.0.0.1',
  port = Number(process.env.PORT || 8787),
  ...options
} = {}) {
  const token = options.apiToken ?? process.env.TEXT_TO_MOTION_API_TOKEN ?? '';
  const internal = options.internal ?? (process.env.MOTION_INTERNAL === '1');
  if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !token && !internal) {
    throw new Error('外部公開時はTEXT_TO_MOTION_API_TOKENを設定してください');
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORTは0〜65535の整数で指定してください');
  }
  const server = createApiServer({ ...options, apiToken: token });
  server.listen(port, host, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    console.log(`Text-To-VRMA API listening on http://${host}:${actualPort}`);
  });
  return server;
}
