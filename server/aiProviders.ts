import { GoogleGenAI } from '@google/genai';

export type AiProviderId = 'gemini' | 'openrouter' | 'groq' | 'openai';

export const AI_PROVIDER_IDS: readonly AiProviderId[] = [
  'gemini',
  'openrouter',
  'groq',
  'openai',
];

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const MODEL_ID_RE = /^[a-zA-Z0-9._/:+-]+$/;

export interface AiModelInfo {
  id: string;
  label: string;
  description: string;
  supportsVision?: boolean;
}

export interface AiProviderInfo {
  id: AiProviderId;
  label: string;
  configured: boolean;
  defaultModel: string;
  visionModel: string;
  supportsVision: boolean;
  models: readonly AiModelInfo[];
  envVarName: string;
}

interface ProviderStaticConfig {
  id: AiProviderId;
  label: string;
  envVarName: string;
  defaultModel: string;
  visionModel: string;
  endpoint: string;
  supportsVision: boolean;
  models: readonly AiModelInfo[];
}

const PROVIDER_CONFIGS: readonly ProviderStaticConfig[] = [
  {
    id: 'gemini',
    label: 'Gemini',
    envVarName: 'GEMINI_API_KEY',
    defaultModel: DEFAULT_GEMINI_MODEL,
    visionModel: DEFAULT_GEMINI_MODEL,
    endpoint: '',
    supportsVision: true,
    models: [
      {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash Lite (Disarankan)',
        description: 'Cepat, responsif, mendukung gambar, dan hemat kuota.',
        supportsVision: true,
      },
      {
        id: 'gemini-helium',
        label: 'Gemini Helium',
        description: 'Lebih mendalam, otomatis beralih jika server padat (503).',
        supportsVision: true,
      },
      {
        id: 'gemini-4-neon',
        label: 'Gemini 4 Neon',
        description: 'Penalaran lanjut untuk naskah kompleks (kunci berbayar).',
        supportsVision: true,
      },
    ],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    envVarName: 'OPENROUTER_API_KEY',
    defaultModel: 'openai/gpt-4o-mini',
    visionModel: 'openai/gpt-4o-mini',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    supportsVision: true,
    models: [
      {
        id: 'openai/gpt-4o-mini',
        label: 'GPT-4o Mini (OpenRouter)',
        description: 'Cepat, hemat biaya, mendukung JSON & pemeriksaan gambar.',
        supportsVision: true,
      },
      {
        id: 'meta-llama/llama-3.3-70b-instruct',
        label: 'Llama 3.3 70B (OpenRouter)',
        description: 'Kuat untuk penyusunan rencana adegan & JSON teks.',
        supportsVision: false,
      },
    ],
  },
  {
    id: 'groq',
    label: 'Groq',
    envVarName: 'GROQ_API_KEY',
    defaultModel: 'llama-3.3-70b-versatile',
    visionModel: 'meta-llama/llama-4-scout-17b-16e-instruct',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    supportsVision: true,
    models: [
      {
        id: 'llama-3.3-70b-versatile',
        label: 'Llama 3.3 70B Versatile (Groq)',
        description: 'Sangat cepat untuk rencana adegan dan penulisan JSON.',
        supportsVision: false,
      },
      {
        id: 'meta-llama/llama-4-scout-17b-16e-instruct',
        label: 'Llama 4 Scout Vision (Groq)',
        description: 'Cepat dan mendukung pemeriksaan gambar hasil adegan.',
        supportsVision: true,
      },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    envVarName: 'OPENAI_API_KEY',
    defaultModel: 'gpt-4o-mini',
    visionModel: 'gpt-4o-mini',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    supportsVision: true,
    models: [
      {
        id: 'gpt-4o-mini',
        label: 'GPT-4o Mini (OpenAI)',
        description: 'Cepat, mendukung JSON terstruktur & analisis gambar.',
        supportsVision: true,
      },
      {
        id: 'gpt-4o',
        label: 'GPT-4o (OpenAI)',
        description: 'Akurasi tinggi untuk naskah rumit & pemeriksaan visual.',
        supportsVision: true,
      },
    ],
  },
];

export interface EnvLike {
  [key: string]: string | undefined;
}

export interface FallbackAttempt {
  provider: AiProviderId;
  model: string;
}

export interface FallbackTrailItem {
  provider: AiProviderId;
  model: string;
  status?: number;
  reason: string;
}

export interface AiImageInput {
  shotIndex: number;
  mimeType: string;
  data: string;
}

export interface AiCallRequest {
  systemInstruction: string;
  prompt: string;
  images?: AiImageInput[];
  timeoutMs?: number;
}

export interface AiCallSuccess {
  text: string;
  providerUsed: AiProviderId;
  providerLabel: string;
  modelUsed: string;
  fallbackTrail: FallbackTrailItem[];
}

export class AiProviderError extends Error {
  status: number;
  provider: AiProviderId;

  constructor(provider: AiProviderId, status: number, message: string) {
    super(message);
    this.name = 'AiProviderError';
    this.provider = provider;
    this.status = status;
  }
}

export function getProviderConfig(id: AiProviderId): ProviderStaticConfig {
  return PROVIDER_CONFIGS.find((cfg) => cfg.id === id) ?? PROVIDER_CONFIGS[0];
}

export function isValidProviderId(value: unknown): value is AiProviderId {
  return typeof value === 'string' && (AI_PROVIDER_IDS as readonly string[]).includes(value);
}

export function sanitizeProviderId(value: unknown): AiProviderId {
  return isValidProviderId(value) ? value : 'gemini';
}

export function sanitizeModelIdForProvider(
  provider: AiProviderId,
  value: unknown,
  requireVision = false,
): string {
  const cfg = getProviderConfig(provider);
  const fallback = requireVision ? cfg.visionModel : cfg.defaultModel;
  if (typeof value !== 'string') {
    return fallback;
  }
  const trimmed = value.trim().replace(/^models\//, '');
  if (!trimmed || trimmed.length > 100 || !MODEL_ID_RE.test(trimmed)) {
    return fallback;
  }
  // If vision is required on Groq and caller picked text-only default model, upgrade to visionModel
  if (requireVision && provider === 'groq' && trimmed === 'llama-3.3-70b-versatile') {
    return cfg.visionModel;
  }
  if (
    requireVision &&
    provider === 'openrouter' &&
    trimmed === 'meta-llama/llama-3.3-70b-instruct'
  ) {
    return cfg.visionModel;
  }
  return trimmed;
}

export function isProviderConfigured(id: AiProviderId, env: EnvLike = process.env): boolean {
  const cfg = getProviderConfig(id);
  return Boolean(env[cfg.envVarName]?.trim());
}

export function listProvidersWithStatus(env: EnvLike = process.env): AiProviderInfo[] {
  return PROVIDER_CONFIGS.map((cfg) => ({
    id: cfg.id,
    label: cfg.label,
    configured: Boolean(env[cfg.envVarName]?.trim()),
    defaultModel: cfg.defaultModel,
    visionModel: cfg.visionModel,
    supportsVision: cfg.supportsVision,
    models: cfg.models,
    envVarName: cfg.envVarName,
  }));
}

export type UserApiKeyMap = Partial<Record<AiProviderId, string>>;

export function sanitizeUserApiKeys(raw: unknown): UserApiKeyMap {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  const rec = raw as Record<string, unknown>;
  const cleaned: UserApiKeyMap = {};
  for (const id of AI_PROVIDER_IDS) {
    const val = rec[id];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0 && trimmed.length <= 512 && /^[\x21-\x7E]+$/.test(trimmed)) {
        cleaned[id] = trimmed;
      }
    }
  }
  return cleaned;
}

export function mergeEnvWithUserKeys(baseEnv: EnvLike, userKeys: UserApiKeyMap): EnvLike {
  const merged: EnvLike = { ...baseEnv };
  for (const cfg of PROVIDER_CONFIGS) {
    const override = userKeys[cfg.id];
    if (override) {
      merged[cfg.envVarName] = override;
    }
  }
  return merged;
}

export function buildAttemptPlan(
  preferredProvider: AiProviderId,
  preferredModel: unknown,
  env: EnvLike = process.env,
  requireVision = false,
): FallbackAttempt[] {
  const attempts: FallbackAttempt[] = [];
  const seen = new Set<string>();

  const pushUnique = (provider: AiProviderId, model: string) => {
    const key = `${provider}::${model}`;
    if (!seen.has(key)) {
      seen.add(key);
      attempts.push({ provider, model });
    }
  };

  const orderedProviders: AiProviderId[] = [
    preferredProvider,
    ...AI_PROVIDER_IDS.filter((id) => id !== preferredProvider),
  ];

  for (const provider of orderedProviders) {
    if (!isProviderConfigured(provider, env)) continue;
    const cfg = getProviderConfig(provider);
    const chosenModel =
      provider === preferredProvider
        ? sanitizeModelIdForProvider(provider, preferredModel, requireVision)
        : requireVision
          ? cfg.visionModel
          : cfg.defaultModel;

    pushUnique(provider, chosenModel);

    // For Gemini, always add fast flash-lite fallback when user picked a heavier/high-demand model (e.g. gemini-helium)
    if (provider === 'gemini' && chosenModel !== DEFAULT_GEMINI_MODEL) {
      pushUnique('gemini', DEFAULT_GEMINI_MODEL);
    }
  }

  return attempts;
}

export function formatUpstreamError(
  provider: AiProviderId,
  status: number,
  rawMessage: string,
): { status: number; message: string } {
  const label = getProviderConfig(provider).label;
  const cleanMsg = (rawMessage || '').trim();

  if (status === 503 || /UNAVAILABLE|high demand|overloaded/i.test(cleanMsg)) {
    return {
      status: 503,
      message: `${label} sedang padat/sibuk sementara (503). Coba lagi beberapa saat atau gunakan model/AI lain.`,
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate[_ ]?limit|quota/i.test(cleanMsg)) {
    return {
      status: 429,
      message: `Kuota/batas permintaan ${label} terlampaui (429). Tunggu sebentar atau periksa Settings > Secrets.`,
    };
  }
  if (status === 401 || status === 403 || /PERMISSION_DENIED|UNAUTHORIZED|invalid_api_key/i.test(cleanMsg)) {
    return {
      status: status === 401 ? 401 : 403,
      message: `API key ${label} tidak valid atau akses ditolak (${status}). Periksa kembali di Settings > Secrets.`,
    };
  }
  if (status === 400 && /api[_ ]?key/i.test(cleanMsg)) {
    return {
      status: 400,
      message: `API key ${label} pada server tidak valid. Periksa kembali di Settings > Secrets.`,
    };
  }
  if (status === 404 || /NOT_FOUND/i.test(cleanMsg)) {
    return {
      status: 404,
      message: `Model ${label} tidak ditemukan (404): ${cleanMsg.slice(0, 180)}`,
    };
  }
  const safeStatus = status >= 400 && status <= 599 ? status : 500;
  return {
    status: safeStatus,
    message: cleanMsg
      ? `${label} mengembalikan error (${safeStatus}): ${cleanMsg.slice(0, 220)}`
      : `${label} mengembalikan error (${safeStatus}).`,
  };
}

function extractInteractionText(interaction: unknown): string {
  if (typeof interaction !== 'object' || interaction === null) {
    return '';
  }
  const data = interaction as Record<string, unknown>;

  if (typeof data.output_text === 'string' && data.output_text.trim().length > 0) {
    return data.output_text;
  }

  if (Array.isArray(data.steps)) {
    for (let i = data.steps.length - 1; i >= 0; i--) {
      const step = data.steps[i] as Record<string, unknown> | null;
      if (!step || typeof step !== 'object') continue;
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        const texts = step.content
          .filter(
            (block): block is { type: string; text: string } =>
              typeof block === 'object' &&
              block !== null &&
              (block as Record<string, unknown>).type === 'text' &&
              typeof (block as Record<string, unknown>).text === 'string',
          )
          .map((block) => block.text);
        if (texts.length > 0) {
          return texts.join('');
        }
      }
    }
  }

  return '';
}

function getErrorStatus(err: unknown): number {
  if (err instanceof AiProviderError) return err.status;
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>;
    if (typeof rec.status === 'number') return rec.status;
    if (typeof rec.statusCode === 'number') return rec.statusCode;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/\b503\b|UNAVAILABLE|high demand/i.test(msg)) return 503;
  if (/\b429\b|RESOURCE_EXHAUSTED|rate[_ ]?limit/i.test(msg)) return 429;
  if (/\b404\b|NOT_FOUND/i.test(msg)) return 404;
  if (/\b401\b/i.test(msg)) return 401;
  if (/\b403\b|PERMISSION_DENIED/i.test(msg)) return 403;
  if (/timeout|aborted/i.test(msg)) return 504;
  return 500;
}

export function getGeminiClient(
  env: EnvLike = process.env,
  timeoutMs = 55_000,
): GoogleGenAI | null {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: timeoutMs,
    },
  });
}

async function callGemini(
  model: string,
  req: AiCallRequest,
  env: EnvLike,
): Promise<string> {
  const ai = getGeminiClient(env, req.timeoutMs ?? 55_000);
  if (!ai) {
    throw new AiProviderError(
      'gemini',
      503,
      'API key Gemini belum dikonfigurasi di Settings > Secrets.',
    );
  }

  const hasImages = Boolean(req.images && req.images.length > 0);
  const input = hasImages
    ? [
        ...req.images!.flatMap((img) => [
          {
            type: 'text' as const,
            text: `Gambar tangkapan adegan ke-${img.shotIndex + 1} (shot index ${img.shotIndex}, tengah durasi shot):`,
          },
          {
            type: 'image' as const,
            mime_type: img.mimeType,
            data: img.data,
          },
        ]),
        {
          type: 'text' as const,
          text: req.prompt,
        },
      ]
    : req.prompt;

  try {
    const interaction = await ai.interactions.create({
      model,
      system_instruction: req.systemInstruction,
      input,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
      },
    });
    const text = extractInteractionText(interaction);
    if (!text.trim()) {
      throw new AiProviderError(
        'gemini',
        502,
        'Gemini tidak mengembalikan teks JSON.',
      );
    }
    return text;
  } catch (err) {
    if (err instanceof AiProviderError) throw err;
    const status = getErrorStatus(err);
    const rawMsg = err instanceof Error ? err.message : String(err);
    const formatted = formatUpstreamError('gemini', status, rawMsg);
    throw new AiProviderError('gemini', formatted.status, formatted.message);
  }
}

async function callOpenAICompatible(
  provider: Exclude<AiProviderId, 'gemini'>,
  model: string,
  req: AiCallRequest,
  env: EnvLike,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const cfg = getProviderConfig(provider);
  const apiKey = env[cfg.envVarName]?.trim();
  if (!apiKey) {
    throw new AiProviderError(
      provider,
      503,
      `API key ${cfg.label} belum dikonfigurasi di Settings > Secrets.`,
    );
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (provider === 'openrouter') {
    if (env.APP_URL?.trim()) {
      headers['HTTP-Referer'] = env.APP_URL.trim();
    }
    headers['X-Title'] = 'Studio Cerita 9:16';
  }

  const hasImages = Boolean(req.images && req.images.length > 0);
  const userContent = hasImages
    ? [
        ...req.images!.flatMap((img) => [
          {
            type: 'text',
            text: `Gambar tangkapan adegan ke-${img.shotIndex + 1} (shot index ${img.shotIndex}, tengah durasi shot):`,
          },
          {
            type: 'image_url',
            image_url: {
              url: `data:${img.mimeType};base64,${img.data}`,
            },
          },
        ]),
        { type: 'text', text: req.prompt },
      ]
    : req.prompt;

  let response: Response;
  try {
    response = await fetchImpl(cfg.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: req.systemInstruction },
          { role: 'user', content: userContent },
        ],
      }),
      signal: AbortSignal.timeout(req.timeoutMs ?? 55_000),
    });
  } catch (err) {
    const status = getErrorStatus(err);
    const rawMsg = err instanceof Error ? err.message : String(err);
    const formatted = formatUpstreamError(provider, status, rawMsg);
    throw new AiProviderError(provider, formatted.status, formatted.message);
  }

  if (!response.ok) {
    let rawBody = '';
    try {
      rawBody = await response.text();
    } catch {
      // ignore
    }
    let detail = rawBody;
    try {
      const parsed = JSON.parse(rawBody) as { error?: { message?: string } | string };
      if (typeof parsed?.error === 'string') detail = parsed.error;
      else if (typeof parsed?.error?.message === 'string') detail = parsed.error.message;
    } catch {
      // keep rawBody
    }
    const formatted = formatUpstreamError(provider, response.status, detail);
    throw new AiProviderError(provider, formatted.status, formatted.message);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = payload?.choices?.[0]?.message?.content ?? '';
  if (!text.trim()) {
    throw new AiProviderError(
      provider,
      502,
      `${cfg.label} tidak mengembalikan teks JSON.`,
    );
  }
  return text;
}

export async function runWithFallback(
  attempts: FallbackAttempt[],
  caller: (attempt: FallbackAttempt) => Promise<string>,
): Promise<AiCallSuccess> {
  if (attempts.length === 0) {
    throw new AiProviderError(
      'gemini',
      503,
      'Belum ada API key AI yang dikonfigurasi di Settings > Secrets (GEMINI_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY, atau OPENAI_API_KEY).',
    );
  }

  const trail: FallbackTrailItem[] = [];
  let lastError: AiProviderError | null = null;

  for (const attempt of attempts) {
    try {
      const text = await caller(attempt);
      return {
        text,
        providerUsed: attempt.provider,
        providerLabel: getProviderConfig(attempt.provider).label,
        modelUsed: attempt.model,
        fallbackTrail: trail,
      };
    } catch (err) {
      const status = getErrorStatus(err);
      const rawMessage = err instanceof Error ? err.message : String(err);
      const aiErr =
        err instanceof AiProviderError
          ? err
          : new AiProviderError(attempt.provider, status, rawMessage);
      lastError = aiErr;
      trail.push({
        provider: attempt.provider,
        model: attempt.model,
        status: aiErr.status,
        reason: aiErr.message,
      });
    }
  }

  throw (
    lastError ??
    new AiProviderError('gemini', 503, 'Semua penyedia AI gagal memproses permintaan.')
  );
}

export async function invokeAiWithFallback(
  options: {
    preferredProvider: AiProviderId;
    preferredModel?: unknown;
    request: AiCallRequest;
    requireVision?: boolean;
    env?: EnvLike;
    fetchImpl?: typeof fetch;
  },
): Promise<AiCallSuccess> {
  const env = options.env ?? process.env;
  const attempts = buildAttemptPlan(
    options.preferredProvider,
    options.preferredModel,
    env,
    Boolean(options.requireVision),
  );

  return runWithFallback(attempts, (attempt) => {
    if (attempt.provider === 'gemini') {
      return callGemini(attempt.model, options.request, env);
    }
    return callOpenAICompatible(
      attempt.provider,
      attempt.model,
      options.request,
      env,
      options.fetchImpl,
    );
  });
}

// ---------- Prompt builders ----------

export function buildPlanSystemInstruction(): string {
  return [
    'Kamu adalah sutradara storyboard untuk mesin animasi vertikal 9:16 "Studio Cerita".',
    'Balas HANYA dengan satu objek JSON valid tanpa teks pengantar atau blok markdown.',
    '',
    'Aktor yang tersedia HANYA: "karso" dan "sari".',
    'Lokasi "latar" yang tersedia: "sawah", "dapur", "rumah", "dalam_rumah", "hutan", "pantai", "kota", "kosong".',
    'Sudut kamera "angle" yang tersedia: "drone", "hero_rendah", "bahu", "makro", "miring", "sejajar", "atas", "naik".',
    'Aksi aktor: "diam", "jalan", "tanam", "tunjuk", "lambai".',
    'Ekspresi aktor: "senang", "tawa", "kaget", "mikir".',
    '',
    'Skema keluaran JSON:',
    '{',
    '  "ringkasan": "Ringkasan alur cerita singkat",',
    '  "latar_utama": "salah satu latar di atas yang sesuai naskah",',
    '  "suasana_visual": "Deskripsi singkat warna/pencahayaan/efek (jangan terlalu gelap hingga karakter tak terlihat)",',
    '  "adegan": [',
    '    {',
    '      "nomor": 1,',
    '      "durasi": 3,',
    '      "latar": "dapur",',
    '      "angle": "sejajar",',
    '      "fokus": "sari",',
    '      "lihat": "karso (opsional, wajib jika angle bahu)",',
    '      "aksi": "Deskripsi singkat aksi dan posisi",',
    '      "dialog": ["Kalimat pendek 1"]',
    '    }',
    '  ]',
    '}',
  ].join('\n');
}

export function buildPlanPrompt(script: string): string {
  return [
    'Buat rencana adegan (storyboard JSON) yang jelas dan sesuai naskah berikut.',
    'Pastikan lokasi ("latar") benar-benar sesuai isi naskah (jangan default ke "sawah" jika cerita bukan di sawah).',
    'Pastikan setiap shot punya komposisi vertikal 9:16 yang aman sehingga tokoh tidak terpotong dan teks tidak menutupi wajah.',
    '',
    'NASKAH:',
    script.trim(),
  ].join('\n');
}

export function buildJsonSystemInstruction(panduanJson: string): string {
  return [
    'Kamu adalah penulis JSON cerita untuk mesin animasi vertikal 9:16 "Studio Cerita".',
    'Balas HANYA dengan satu objek JSON valid tanpa teks pengantar, tanpa penjelasan, dan tanpa blok markdown.',
    '',
    'ATURAN STRUKTUR WAJIB (validator):',
    '- Akar JSON wajib berupa objek { ... }.',
    '- "ukuran": [720, 1280] (array 2 angka, minimal 120).',
    '- "fps": 24 (angka antara 1 hingga 120).',
    '- "part": angka, string, atau null (opsional).',
    '- "judul": string singkat (opsional).',
    '- "bersambung": true atau false (opsional).',
    '- "watermark": string (opsional).',
    '- "latar": WAJIB dipilih sesuai tempat kejadian di naskah! Salah satu dari: "sawah", "dapur", "rumah", "dalam_rumah", "hutan", "pantai", "kota", "kosong". Jangan gunakan "sawah" jika naskah berlangsung di dalam rumah/dapur, hutan, pantai, kota, atau ruang gelap!',
    '- "shots": array berisi minimal 1 objek adegan.',
    '- Setiap shot wajib memiliki:',
    '  - "angle": salah satu dari "drone", "hero_rendah", "bahu", "makro", "miring", "sejajar", "atas", "naik".',
    '  - "durasi": angka lebih dari 0 (detik).',
    '- Field opsional per shot:',
    '  - "latar": opsional untuk mengganti lokasi khusus pada shot itu.',
    '  - "kartu": "intro" atau "outro".',
    '  - "label": string.',
    '  - "fokus": "karso" atau "sari".',
    '  - "bicara": "karso" atau "sari".',
    '  - "lihat": wajib jika angle === "bahu", harus "karso" atau "sari" DAN ada di objek "aktor" shot tersebut.',
    '  - "pusat": [x, z] (array 2 angka).',
    '  - "teks": array string (1–3 kalimat pendek bahasa Indonesia per adegan).',
    '  - "aktor": objek dengan kunci hanya "karso" dan/atau "sari". Tiap karakter wajib punya "pos": [x, z, rotasi]. Opsional: "ke": [x, z], "aksi": "diam"|"jalan"|"tanam"|"tunjuk"|"lambai", "ekspresi": "senang"|"tawa"|"kaget"|"mikir".',
    '  - "pantulan": format sama persis seperti "aktor" (hanya muncul di pantulan air).',
    '  - "gaya": opsional, mengikuti panduan di bawah.',
    '- Posisi aman aktor: x di antara 1.2 sampai 3.8, z di antara -1.2 sampai 1.0 agar tidak tertutup dinding atau properti.',
    '- Posisi subtitle aman default: "gaya.teks.posisi_y": 0.78 agar tidak menutupi wajah tokoh.',
    '- Untuk adegan horor/gelap, pastikan warna "terang" cukup kontras (misal "#d8d8d8") dan vinyet <= 0.85 agar tokoh tetap terbaca jelas.',
    '- Semua warna wajib format hex "#RRGGBB" atau "#RGB".',
    '',
    'PANDUAN LENGKAP PANDUAN_JSON.md:',
    panduanJson,
  ].join('\n');
}

export function buildJsonInitialPrompt(script: string, scenePlan?: string): string {
  const parts = [
    'Ubah naskah cerita berikut menjadi JSON cerita yang valid sesuai PANDUAN_JSON.md.',
    'WAJIB atur "latar" (dan "shots[i].latar" bila lokasi berpindah) sesuai latar tempat di naskah.',
    'Sesuaikan jumlah adegan, durasi, sudut kamera, ekspresi, aksi karakter, dan blok "gaya" dengan suasana naskah.',
  ];
  if (scenePlan && scenePlan.trim()) {
    parts.push('', 'RENCANA ADEGAN (ikuti rencana ini):', scenePlan.trim());
  }
  parts.push('', 'NASKAH:', script.trim());
  return parts.join('\n');
}

export function buildJsonRepairPrompt(
  script: string,
  previousJson: string,
  error: { location: string; message: string; snippet?: string },
  repairAttempt: number,
  maxRepairs: number,
): string {
  const details = [
    `Lokasi error: ${error.location}`,
    `Pesan error: ${error.message}`,
    error.snippet ? `Cuplikan:\n${error.snippet}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return [
    `JSON sebelumnya gagal melewati validator (perbaikan ${repairAttempt}/${maxRepairs}).`,
    'Perbaiki semua error tersebut agar JSON valid sesuai PANDUAN_JSON.md dan tetap setia pada naskah.',
    'Balas HANYA dengan JSON yang sudah diperbaiki tanpa teks tambahan atau markdown.',
    '',
    'ERROR VALIDATOR:',
    details,
    '',
    'JSON SEBELUMNYA:',
    previousJson.trim(),
    '',
    'NASKAH ASLI:',
    script.trim(),
  ].join('\n');
}

export function buildReviewSystemInstruction(panduanJson: string): string {
  return [
    'Kamu adalah pengawas kualitas visual (QA director) untuk video animasi vertikal 9:16 "Studio Cerita".',
    'Tugasmu: periksa gambar tangkapan layar dari TENGAH setiap shot beserta JSON cerita dan naskah asli.',
    'Periksa 4 hal ini pada SETIAP gambar adegan:',
    '1. TOKOH TERPOTONG: apakah kepala/tubuh karakter terpotong pinggir layar, terlalu dekat kamera, atau tertutup dinding/benda? (Perbaiki dengan mengganti "angle" ke "sejajar"/"drone"/"hero_rendah", menggeser "aktor.*.pos" ke sekitar x=1.4..3.5 z=-0.8..0.6, atau memastikan karakter ada di dalam frame).',
    '2. TEKS MENUTUPI WAJAH: apakah subtitle menutupi wajah/mata karakter? (Perbaiki dengan menurunkan "gaya.teks.posisi_y" ke 0.80–0.86 atau memperkecil "gaya.teks.ukuran" ke 40–46 atau membagi kalimat lebih pendek).',
    '3. ADEGAN TIDAK SESUAI NASKAH: apakah lokasi "latar", ekspresi, aksi, atau jumlah karakter melenceng dari naskah? (Perbaiki "latar" / "shots[i].latar", "aksi", "ekspresi", atau "teks").',
    '4. GAMBAR TERLALU GELAP: apakah tokoh atau latar nyaris tak terlihat / terlalu hitam? (Perbaiki "gaya.warna.terang" jadi lebih terang, turunkan "gaya.filter.vinyet" ke <= 0.72, naikkan "gaya.filter.kontras" wajar 1.1–1.25, atau terangkan "gaya.langit.gradasi").',
    '',
    'Balas HANYA dengan satu objek JSON valid berformat:',
    '{',
    '  "perlu_perbaikan": true atau false,',
    '  "ringkasan": "Ringkasan singkat temuan dalam Bahasa Indonesia",',
    '  "perubahan": [',
    '    { "shot": 1, "masalah": "tokoh terpotong|teks menutupi wajah|tidak sesuai naskah|terlalu gelap", "tindakan": "Apa yang diubah" }',
    '  ],',
    '  "story": { ...OBJEK cerita.json lengkap yang sudah diperbaiki (harus 100% valid sesuai PANDUAN_JSON.md)... }',
    '}',
    'Jika semua shot sudah bagus dan tidak perlu diubah, isi "perlu_perbaikan": false, "perubahan": [], dan "story" tetap berisi JSON asli.',
    '',
    'Referensi PANDUAN_JSON.md:',
    panduanJson,
  ].join('\n');
}

export function buildReviewPrompt(
  script: string,
  currentJson: string,
  scenePlan: string | undefined,
  round: number,
  maxRounds: number,
): string {
  const parts = [
    `Ini pemeriksaan visual putaran ${round}/${maxRounds}.`,
    'Periksa setiap gambar adegan di atas satu per satu dengan teliti.',
    'Hanya ubah bagian yang memang bermasalah (tokoh terpotong, teks menutupi wajah, adegan tidak sesuai naskah, atau gambar terlalu gelap).',
    'Pastikan objek "story" hasil perbaikan tetap 100% valid mengikuti schema validator (fps, ukuran, shots, angle, durasi, latar, lihat wajib ada di aktor jika angle bahu).',
  ];
  if (scenePlan && scenePlan.trim()) {
    parts.push('', 'RENCANA ADEGAN:', scenePlan.trim());
  }
  parts.push('', 'NASKAH ASLI:', script.trim(), '', 'JSON SAAT INI:', currentJson.trim());
  return parts.join('\n');
}

export function buildSkillJsonSystemInstruction(
  skillName: string,
  skillMd: string,
  sampleJson: string,
): string {
  return [
    `Kamu adalah penulis JSON cerita untuk skill animasi kustom "${skillName}".`,
    'Balas HANYA dengan satu objek JSON valid tanpa teks pengantar, tanpa penjelasan, dan tanpa blok markdown.',
    '',
    'ATURAN WAJIB:',
    '- Akar JSON wajib berupa objek { ... }.',
    '- Wajib memiliki field "shots" berupa array tidak kosong.',
    '- Setiap elemen "shots" wajib memiliki field "durasi" (angka > 0 dalam detik).',
    '- Ikuti struktur, gaya, dan aturan dari SKILL.md serta contoh.json di bawah ini.',
    '',
    'SKILL.md:',
    skillMd.trim(),
    '',
    'contoh.json:',
    sampleJson.trim(),
  ].join('\n');
}

export function buildSkillJsonPrompt(script: string): string {
  return [
    'Ubah naskah berikut menjadi objek JSON valid sesuai SKILL.md dan contoh.json.',
    'Balas HANYA JSON saja tanpa teks tambahan atau markdown.',
    '',
    'NASKAH:',
    script.trim(),
  ].join('\n');
}

export function buildSkillRepairPrompt(
  script: string,
  previousJson: string,
  error: { location: string; message: string },
  repairAttempt: number,
  maxRepairs: number,
): string {
  return [
    `JSON sebelumnya gagal validasi dasar (${repairAttempt}/${maxRepairs}).`,
    `Lokasi error: ${error.location}`,
    `Pesan error: ${error.message}`,
    'Perbaiki agar menjadi JSON sah dengan field "shots" tidak kosong dan tiap shot punya "durasi" > 0.',
    'Balas HANYA dengan objek JSON hasil perbaikan.',
    '',
    'JSON SEBELUMNYA:',
    previousJson.trim(),
    '',
    'NASKAH ASLI:',
    script.trim(),
  ].join('\n');
}

// ---------- Mode Otomatis prompt builders ----------

export function buildAutoStudySystemInstruction(): string {
  return [
    'Kamu adalah sutradara seni & cerita untuk mode "Otomatis" Studio Cerita 9:16.',
    'Tugasmu: pelajari naskah secara menyeluruh lalu rancang panduan visual lengkap agar tokoh, tempat, dan benda konsisten di semua adegan.',
    'Balas HANYA dengan satu objek JSON valid tanpa teks pengantar atau blok markdown.',
    '',
    'Skema keluaran JSON WAJIB:',
    '{',
    '  "judul": "Judul singkat menarik",',
    '  "ringkasan": "Ringkasan alur cerita 1-2 kalimat",',
    '  "suasana": "Mood/suasana utama (mis. hangat nostalgik, misterius hujan malam, ceria kartun)",',
    '  "gaya_visual": {',
    '    "nama": "Nama gaya (mis. ilustrasi flat sinematik, cat air hangat, noir kontras tinggi)",',
    '    "palet": ["#hex1", "#hex2", "#hex3", "#hex4", "#hex5"],',
    '    "pencahayaan": "Arah & kualitas cahaya agar tokoh tetap terbaca jelas",',
    '    "efek": "Partikel/atmosfer (mis. hujan halus, kunang-kunang, debu sinar matahari, kabut tipis)"',
    '  },',
    '  "tokoh": [',
    '    {',
    '      "id": "snake_case_pendek",',
    '      "nama": "Nama tokoh",',
    '      "peran": "Peran singkat",',
    '      "ciri_tetap": "Ciri fisik & pakaian tetap yang wajib sama di tiap adegan (warna kulit, rambut, model & warna baju, aksesori khas, postur)"',
    '    }',
    '  ],',
    '  "tempat": [',
    '    {',
    '      "id": "snake_case_pendek",',
    '      "nama": "Nama lokasi",',
    '      "deskripsi": "Ciri arsitektur/alam, warna dominan, latar depan/tengah/belakang, pencahayaan"',
    '    }',
    '  ],',
    '  "benda": [',
    '    {',
    '      "id": "snake_case_pendek",',
    '      "nama": "Nama benda penting",',
    '      "deskripsi": "Bentuk, warna, dan ukuran khas benda"',
    '    }',
    '  ],',
    '  "adegan": [',
    '    {',
    '      "nomor": 1,',
    '      "durasi": 3,',
    '      "tempat": "id tempat",',
    '      "tokoh": ["id tokoh"],',
    '      "benda": ["id benda"],',
    '      "kamera": "lebar|sedang|dekat|zoom_masuk|geser_kiri|geser_kanan",',
    '      "aksi": "Deskripsi singkat aksi tokoh dan komposisi visual",',
    '      "dialog": ["1 kalimat pendek subtitle bahasa Indonesia"]',
    '    }',
    '  ]',
    '}',
    'Buat 3 sampai 8 adegan yang mengalir jelas, durasi tiap adegan antara 2.5 hingga 5 detik, dan pastikan semua tokoh memiliki ciri_tetap yang sangat konkret.',
  ].join('\n');
}

export function buildAutoStudyPrompt(
  script: string,
  reusedSkill?: { name: string; skillMd: string; sampleJson: string },
): string {
  const parts = [
    'Pelajari naskah cerita berikut dan buat daftar tokoh (ciri tetap), tempat, benda, suasana, gaya visual yang cocok, serta rencana tiap adegan.',
  ];
  if (reusedSkill) {
    parts.push(
      '',
      `CATATAN BAGIAN 2: Kita AKAN MEMAKAI ULANG skill "${reusedSkill.name}" yang sudah ada agar tokoh dan tempat tetap konsisten.`,
      'Sesuaikan id tokoh, tempat, dan benda pada rencana adegan dengan definisi di SKILL.md dan contoh.json berikut (tambahkan adegan baru sesuai naskah Bagian 2):',
      '--- SKILL.md ---',
      reusedSkill.skillMd.slice(0, 8000),
      '--- contoh.json ---',
      reusedSkill.sampleJson.slice(0, 8000),
    );
  }
  parts.push('', 'NASKAH:', script.trim());
  return parts.join('\n');
}

export function buildAutoSkillSystemInstruction(bebasTemplate: {
  skillMd: string;
  engineJs: string;
  sampleJson: string;
}): string {
  return [
    'Kamu adalah pembuat skill animasi HTML5 Canvas 2D vertikal 9:16 untuk Studio Cerita.',
    'Tugasmu: buat SATU skill BARU yang dirancang KHUSUS untuk naskah dan hasil tahap 1 (daftar tokoh, tempat, benda, suasana, gaya visual).',
    'Jadikan skill "bebas" di bawah ini sebagai CONTOH DASAR struktur & kontrak API, lalu gambar SELURUH tokoh, tempat, dan benda cerita ini secara KHUSUS (bukan generik!).',
    '',
    'KONTRAK WAJIB engine.js:',
    '- Kanvas HTML selalu memiliki id="c" (jangan buat canvas pengganti).',
    '- Wajib mendefinisikan fungsi global: async function siapkan(cerita, fonts) { ... }',
    '- Wajib mendefinisikan fungsi global: function gambar(t) { ... } (sinkron atau async, menggambar frame deterministik pada waktu t dalam detik).',
    '- JANGAN gunakan fetch, XMLHttpRequest, WebSocket, URL eksternal (http/https), gambar eksternal, atau document.cookie/parent/localStorage.',
    '- JANGAN gunakan Math.random()! Gunakan fungsi hash/PRNG deterministik seperti __hash(seed).',
    '- JANGAN gunakan tag </script> di dalam string JS.',
    '- Gunakan Canvas 2D yang rapi, berlapis, ekspresif, kaya detail visual (gradien langit, pencahayaan rim/glow, latar depan/tengah/belakang, bayangan kaki, rambut/pakaian/aksesori sesuai ciri_tetap tiap tokoh, animasi napas/jalan/lambai/mulut bicara, benda khusus cerita yang digambar jelas, partikel suasana).',
    '- Pastikan tokoh selalu berada di dalam frame aman (tidak terpotong tepi), pencahayaan cukup terang sehingga tokoh terbaca jelas, dan subtitle tampil rapi di bagian bawah (y sekitar 0.80–0.86) dengan outline kontras.',
    '- Tulis kode JavaScript yang bersih, tanpa error sintaks, kompatibel dengan browser modern, dan ringkas-efisien (sekitar 200-420 baris).',
    '',
    'KONTRAK WAJIB contoh.json:',
    '- Akar JSON objek { ukuran: [720, 1280], fps: 24, judul, ... , shots: [ ... ] }',
    '- "shots" minimal 1 elemen, setiap shot memiliki "durasi" (angka > 0).',
    '',
    'Balas HANYA dengan satu objek JSON valid berformat:',
    '{',
    '  "nama": "Nama singkat skill khusus cerita ini",',
    '  "skillMd": "Isi lengkap SKILL.md (markdown dokumentasi skema JSON, daftar tokoh, tempat, benda, gaya visual)",',
    '  "engineJs": "Isi lengkap file engine.js sebagai string JavaScript murni",',
    '  "sampleJson": { ...objek contoh.json valid dengan minimal 2 shot... }',
    '}',
    '',
    '=== CONTOH DASAR: SKILL "bebas" ===',
    '--- bebas/SKILL.md ---',
    bebasTemplate.skillMd,
    '--- bebas/contoh.json ---',
    bebasTemplate.sampleJson,
    '--- bebas/engine.js ---',
    bebasTemplate.engineJs,
  ].join('\n');
}

export function buildAutoSkillPrompt(script: string, studyJson: string): string {
  return [
    'Buat skill baru khusus cerita ini berdasarkan hasil tahap 1 (pelajari naskah) berikut.',
    'Pastikan SETIAP tokoh (dengan ciri_tetap masing-masing), SETIAP tempat, dan SETIAP benda penting digambar dengan fungsi gambar khusus di engine.js.',
    'Pastikan warna, suasana, dan pencahayaan sesuai gaya_visual yang telah dirancang.',
    '',
    'HASIL TAHAP 1 (STUDI NASKAH):',
    studyJson.trim(),
    '',
    'NASKAH ASLI:',
    script.trim(),
  ].join('\n');
}

export function buildAutoJsonWithStudyPrompt(script: string, studyJson: string): string {
  return [
    'Ubah naskah berikut menjadi JSON cerita lengkap memakai SKILL.md dan contoh.json skill ini.',
    'Ikuti rencana tiap adegan, ciri tokoh, tempat, benda, dan suasana dari hasil studi tahap 1 agar konsisten.',
    'Pastikan setiap shot punya "durasi" > 0, dialog/subtitle bahasa Indonesia yang pendek dan jelas, serta posisi tokoh aman di dalam layar 9:16.',
    'Balas HANYA dengan objek JSON valid tanpa teks tambahan atau markdown.',
    '',
    'STUDI NASKAH & RENCANA ADEGAN:',
    studyJson.trim(),
    '',
    'NASKAH:',
    script.trim(),
  ].join('\n');
}

export function buildAutoReviewSystemInstruction(): string {
  return [
    'Kamu adalah sutradara QA visual untuk video animasi 2D vertikal 9:16 buatan mode "Otomatis" Studio Cerita.',
    'Tugasmu: periksa gambar tangkapan layar dari TENGAH setiap adegan (hasil render di iframe sandbox) lalu bandingkan dengan naskah asli, rencana studi, JSON cerita saat ini, dan kode engine.js saat ini.',
    '',
    'Periksa 5 hal penting pada SETIAP adegan:',
    '1. KESESUAIAN NASKAH: apakah tokoh, tempat, benda penting, aksi, dan ekspresi cocok dengan naskah?',
    '2. KONSISTENSI TOKOH & TEMPAT: apakah ciri tetap tokoh (warna baju, rambut, aksesori) dan bentuk tempat konsisten?',
    '3. KOMPOSISI 9:16: apakah ada tokoh terpotong tepi layar, menumpuk berantakan, atau melayang tidak wajar?',
    '4. KETERBACAAN & SUBTITLE: apakah adegan terlalu gelap, warna bertabrakan, atau teks subtitle menutupi wajah?',
    '5. KUALITAS VISUAL: apakah ada layar kosong/hitam/error gambar atau benda yang belum tergambar jelas?',
    '',
    'Kamu boleh memperbaiki "story" (JSON cerita), dan/atau "engineJs" (jika bug visual/gambar ada di kode rendering).',
    'Jika kamu menyertakan "engineJs", pastikan tetap memenuhi kontrak: canvas id "c", async function siapkan(cerita, fonts), function gambar(t), tanpa fetch/URL eksternal/Math.random().',
    'Jika semua adegan sudah baik dan sesuai naskah, isi "perlu_perbaikan": false.',
    '',
    'Balas HANYA dengan satu objek JSON valid berformat:',
    '{',
    '  "perlu_perbaikan": true atau false,',
    '  "ringkasan": "Ringkasan temuan singkat dalam Bahasa Indonesia",',
    '  "perubahan": [',
    '    { "shot": 1, "masalah": "singkat", "tindakan": "Apa yang diperbaiki" }',
    '  ],',
    '  "story": { ...objek JSON cerita lengkap hasil perbaikan (wajib ada jika perlu_perbaikan true)... },',
    '  "engineJs": "Kode engine.js lengkap hasil perbaikan jika memang perlu mengubah gambar/kode (atau kosong/tidak diisi jika cukup ubah story)"',
    '}',
  ].join('\n');
}

export function buildAutoReviewPrompt(
  script: string,
  studyJson: string,
  skillMd: string,
  currentJson: string,
  currentEngineJs: string,
  round: number,
  maxRounds: number,
): string {
  return [
    `Ini pemeriksaan visual sandbox putaran ${round}/${maxRounds}.`,
    'Bandingkan setiap gambar adegan di atas dengan naskah asli dan rencana studi.',
    'Perbaiki kesalahan yang paling nyata agar hasilnya rapi, jelas, konsisten, dan sesuai cerita.',
    '',
    'STUDI NASKAH:',
    studyJson.slice(0, 12_000),
    '',
    'SKILL.md:',
    skillMd.slice(0, 8_000),
    '',
    'NASKAH ASLI:',
    script.trim(),
    '',
    'JSON CERITA SAAT INI:',
    currentJson.trim(),
    '',
    'engine.js SAAT INI:',
    currentEngineJs.slice(0, 40_000),
  ].join('\n');
}

export function buildAutoRevisionSystemInstruction(): string {
  return [
    'Kamu adalah asisten revisi video animasi 2D vertikal 9:16 untuk Studio Cerita.',
    'Pengguna memberikan permintaan revisi dengan kalimat biasa Bahasa Indonesia.',
    'Tugasmu: terapkan permintaan revisi secara akurat pada "story" (JSON cerita) dan/atau "engineJs" (jika revisi menyangkut desain tokoh, warna pakaian tetap, bentuk tempat/benda, pencahayaan, atau efek gambar).',
    'Jika menyertakan "engineJs", wajib tetap memenuhi kontrak: canvas id "c", async function siapkan(cerita, fonts), function gambar(t), tanpa fetch/URL eksternal/Math.random().',
    'Pertahankan konsistensi tokoh dan adegan lain yang tidak diminta diubah.',
    '',
    'Balas HANYA dengan satu objek JSON valid berformat:',
    '{',
    '  "ringkasan": "Penjelasan singkat apa saja yang telah diubah dalam Bahasa Indonesia",',
    '  "ubahEngine": true atau false,',
    '  "story": { ...objek JSON cerita lengkap yang sudah diperbarui... },',
    '  "engineJs": "Kode engine.js lengkap yang sudah diperbarui (wajib diisi jika ubahEngine true, atau kosong jika tidak berubah)"',
    '}',
  ].join('\n');
}

export function buildAutoRevisionPrompt(
  instruction: string,
  script: string,
  studyJson: string,
  skillMd: string,
  currentJson: string,
  currentEngineJs: string,
): string {
  return [
    'PERMINTAAN REVISI PENGGUNA:',
    instruction.trim(),
    '',
    'NASKAH ASLI:',
    script.trim(),
    '',
    'STUDI NASKAH:',
    studyJson.slice(0, 10_000),
    '',
    'SKILL.md:',
    skillMd.slice(0, 8_000),
    '',
    'JSON CERITA SAAT INI:',
    currentJson.trim(),
    '',
    'engine.js SAAT INI:',
    currentEngineJs.slice(0, 40_000),
  ].join('\n');
}

// ---------- ElevenLabs v4 VO Script prompt builders ----------

const VO_STYLE_DESCRIPTIONS: Record<string, string> = {
  auto: 'Otomatis ikuti suasana & genre dari naskah utama (pilih intonasi paling natural).',
  sinematik: 'Narator film sinematik — dalam, tenang, penuh tekanan emosional, dengan jeda dramatis.',
  hangat: 'Bercerita hangat & akrab — seperti teman dekat yang mengisahkan cerita menyentuh hati.',
  horor: 'Horor & menegangkan — suara rendah, berbisik di momen puncak, jeda hening untuk membangun rasa takut.',
  energik: 'Energik & cepat — cocok untuk video pendek vertikal, ritme hidup, ekspresif dan menarik perhatian.',
};

export function buildVoScriptSystemInstruction(): string {
  return [
    'Kamu adalah penulis naskah Voice Over (VO) profesional khusus **ElevenLabs v4** untuk video pendek vertikal 9:16 berbahasa Indonesia.',
    'Tugasmu: ubah naskah utama menjadi **script VO yang siap langsung ditempel ke ElevenLabs v4**, tetap setia pada alur, makna, dan urutan adegan naskah utama.',
    '',
    'ATURAN FORMAT ELEVENLABS v4 (WAJIB DIPATUHI):',
    '1. Gunakan **audio tags dalam tanda kurung siku huruf kecil** `[...]` yang disisipkan langsung di depan atau tengah kalimat untuk mengarahkan emosi, tempo, jeda, dan reaksi manusia.',
    '   Contoh tag resmi ElevenLabs v4:',
    '   - Emosi: `[curious]`, `[excited]`, `[sad]`, `[sarcastic]`, `[warmly]`, `[nervous]`, `[hopeful]`, `[serious]`',
    '   - Pengucapan/tempo: `[whispers]`, `[softly]`, `[slowly]`, `[rushed]`, `[shouting]`, `[low, steady voice]`',
    '   - Reaksi manusia: `[sighs]`, `[laughs]`, `[nervous laugh]`, `[clears throat]`, `[gasps]`, `[gulps]`',
    '   - Jeda alami: `[short pause]`, `[pause]`, `[long pause]`',
    '   - Deskripsi gaya bebas singkat: `[soft, reflective tone]` atau `[restrained urgency]`',
    '2. **DILARANG keras memakai tag SSML** seperti `<break time="1s"/>`, `<prosody>`, atau tag XML/HTML apa pun karena ElevenLabs v4 tidak mendukung SSML.',
    '3. Gunakan tanda baca alami (`...`, `—`, `,`, `.`, `?`, `!`) untuk membantu irama napas.',
    '4. Gunakan tag secukupnya — **maksimal 1 tag per kalimat** agar suara terdengar alami dan tidak melompat-lompat.',
    '5. Isi `script_vo` harus **100% bersih dan siap ditempel langsung ke ElevenLabs v4**: TANPA judul markdown (`#`), TANPA bintang (`**`), TANPA nomor adegan (`Adegan 1:`), TANPA catatan sutradara di luar `[...]`.',
    '6. Bahasa ucapan VO tetap **Bahasa Indonesia yang natural, mengalir, enak didengar saat dibacakan** (bukan kaku seperti laporan tertulis). Audio tag di dalam `[...]` ditulis dalam bahasa Inggris huruf kecil agar dikenali paling akurat oleh ElevenLabs v4.',
    '7. Jika ada data rencana/JSON adegan, susun `segmen[]` yang selaras urutan & perkiraan durasi tiap adegan (isi `script_vo` merupakan gabungan mengalir seluruh segmen dengan jeda alami).',
    '8. Untuk mode `dialog` (multi-tokoh), sertakan nama tokoh singkat di awal baris dengan gaya `Nama: [tag] dialog`, sedangkan untuk mode `narasi` (default, narator tunggal), tulis mengalir tanpa label nama pembicara.',
    '',
    'Balas HANYA dengan satu objek JSON valid tanpa blok markdown:',
    '{',
    '  "judul": "Judul singkat cerita",',
    '  "gaya_suara": "Saran karakter suara ElevenLabs v4 singkat (mis. Narator pria hangat, stabil, tempo sedang)",',
    '  "script_vo": "Teks VO lengkap siap tempel ke ElevenLabs v4 dengan audio tag [...]...",',
    '  "segmen": [',
    '    { "adegan": 1, "durasi": 3.0, "teks_vo": "[curious] Kalimat VO untuk adegan 1..." }',
    '  ]',
    '}',
  ].join('\n');
}

export function buildVoScriptPrompt(
  script: string,
  options?: {
    studyJson?: string;
    storyJson?: string;
    voiceStyle?: string;
    voMode?: 'narasi' | 'dialog';
  },
): string {
  const styleKey = options?.voiceStyle && options.voiceStyle in VO_STYLE_DESCRIPTIONS
    ? options.voiceStyle
    : 'auto';
  const modeLabel =
    options?.voMode === 'dialog'
      ? 'Multi-tokoh (dialog dengan label nama tokoh singkat sebelum kalimat)'
      : 'Narator tunggal (mengalir tanpa label nama pembicara, siap satu kali generate)';

  const parts = [
    'Buat script Voice Over (VO) siap tempel untuk **ElevenLabs v4** yang mengikuti naskah utama di bawah ini.',
    `Gaya suara: ${VO_STYLE_DESCRIPTIONS[styleKey]}`,
    `Format penyampaian: ${modeLabel}`,
  ];

  if (options?.storyJson && options.storyJson.trim()) {
    parts.push(
      '',
      'REFERENSI JSON ADEGAN & DURASI VIDEO (sesuaikan panjang kalimat VO agar pas dengan durasi tiap adegan):',
      options.storyJson.slice(0, 16_000),
    );
  } else if (options?.studyJson && options.studyJson.trim()) {
    parts.push(
      '',
      'REFERENSI STUDI NASKAH & RENCANA ADEGAN:',
      options.studyJson.slice(0, 12_000),
    );
  }

  parts.push('', 'NASKAH UTAMA:', script.trim());
  return parts.join('\n');
}
