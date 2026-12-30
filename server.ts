import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import {
  buildAutoJsonWithStudyPrompt,
  buildAutoReviewPrompt,
  buildAutoReviewSystemInstruction,
  buildAutoRevisionPrompt,
  buildAutoRevisionSystemInstruction,
  buildAutoSkillPrompt,
  buildAutoSkillSystemInstruction,
  buildAutoStudyPrompt,
  buildAutoStudySystemInstruction,
  buildJsonInitialPrompt,
  buildJsonRepairPrompt,
  buildJsonSystemInstruction,
  buildPlanPrompt,
  buildPlanSystemInstruction,
  buildReviewPrompt,
  buildReviewSystemInstruction,
  buildSkillJsonPrompt,
  buildSkillJsonSystemInstruction,
  buildSkillRepairPrompt,
  buildVoScriptPrompt,
  buildVoScriptSystemInstruction,
  formatUpstreamError,
  getGeminiClient,
  invokeAiWithFallback,
  listProvidersWithStatus,
  mergeEnvWithUserKeys,
  sanitizeProviderId,
  sanitizeUserApiKeys,
  type AiImageInput,
  type EnvLike,
} from './server/aiProviders.ts';
import { BEBAS_SKILL_TEMPLATE } from './server/bebasSkillTemplate.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const EXCLUDE_MODEL_RE =
  /(embedding|imagen|veo|lyria|tts|transcribe|live-translate|aqa|robotics|computer-use)/i;

const MAX_SCRIPT_CHARS = 50_000;
const MAX_JSON_CHARS = 250_000;
const MAX_PLAN_CHARS = 40_000;
const MAX_REVIEW_IMAGES = 16;
const MAX_IMAGE_BASE64_CHARS = 1_200_000;

interface ValidationErrorPayload {
  location?: unknown;
  message?: unknown;
  snippet?: unknown;
}

interface SkillContextPayload {
  name?: unknown;
  skillMd?: unknown;
  sampleJson?: unknown;
}

interface GenerateRequestBody {
  provider?: unknown;
  model?: unknown;
  script?: unknown;
  scenePlan?: unknown;
  previousJson?: unknown;
  validationError?: unknown;
  repairAttempt?: unknown;
  maxRepairs?: unknown;
  skillContext?: unknown;
}

interface PlanRequestBody {
  provider?: unknown;
  model?: unknown;
  script?: unknown;
}

interface ReviewImagePayload {
  shotIndex?: unknown;
  mimeType?: unknown;
  data?: unknown;
}

interface ReviewRequestBody {
  provider?: unknown;
  model?: unknown;
  script?: unknown;
  scenePlan?: unknown;
  currentJson?: unknown;
  images?: unknown;
  round?: unknown;
  maxRounds?: unknown;
}

let cachedPanduan: string | null = null;

function readPanduanJson(): string {
  if (cachedPanduan !== null) {
    return cachedPanduan;
  }
  const panduanPath = path.resolve(__dirname, 'PANDUAN_JSON.md');
  cachedPanduan = fs.readFileSync(panduanPath, 'utf-8').trim();
  return cachedPanduan;
}

function mapModelItem(item: unknown): { id: string; label: string; description: string } | null {
  if (typeof item !== 'object' || item === null) return null;
  const rec = item as Record<string, unknown>;
  const rawName = typeof rec.name === 'string' ? rec.name.trim() : '';
  const id = rawName.replace(/^models\//, '');
  if (!id || EXCLUDE_MODEL_RE.test(id)) return null;

  const methods = Array.isArray(rec.supportedGenerationMethods)
    ? (rec.supportedGenerationMethods as unknown[])
    : Array.isArray(rec.supportedActions)
      ? (rec.supportedActions as unknown[])
      : [];
  const supportsText = methods.length === 0 || methods.includes('generateContent');
  if (!supportsText) return null;

  const label =
    typeof rec.displayName === 'string' && rec.displayName.trim()
      ? rec.displayName.trim()
      : id;
  const description =
    typeof rec.description === 'string' && rec.description.trim()
      ? rec.description.trim()
      : 'Model Gemini tersedia pada server.';

  return { id, label, description };
}

function sendRouteError(res: Response, err: unknown, fallbackProvider = 'gemini') {
  const rec = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const status = typeof rec.status === 'number' ? rec.status : 500;
  const message = err instanceof Error ? err.message : String(err);
  const safeStatus = status >= 400 && status <= 599 ? status : 500;
  const formatted =
    message && !message.startsWith('API key')
      ? { status: safeStatus, message }
      : {
          status: safeStatus,
          message:
            message ||
            formatUpstreamError(sanitizeProviderId(fallbackProvider), safeStatus, '').message,
        };
  res.status(formatted.status).json({ error: { message: formatted.message } });
}

function sanitizeReviewImages(raw: unknown): AiImageInput[] {
  if (!Array.isArray(raw)) return [];
  const result: AiImageInput[] = [];
  for (const item of raw.slice(0, MAX_REVIEW_IMAGES)) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as ReviewImagePayload;
    const shotIndex =
      typeof rec.shotIndex === 'number' && Number.isFinite(rec.shotIndex) && rec.shotIndex >= 0
        ? Math.floor(rec.shotIndex)
        : result.length;
    const mimeType =
      rec.mimeType === 'image/png' || rec.mimeType === 'image/webp' ? rec.mimeType : 'image/jpeg';
    const rawData = typeof rec.data === 'string' ? rec.data.trim() : '';
    const base64 = rawData.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    if (!base64 || base64.length > MAX_IMAGE_BASE64_CHARS) continue;
    if (!/^[A-Za-z0-9+/=]+$/.test(base64)) continue;
    result.push({ shotIndex, mimeType, data: base64 });
  }
  return result;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '8mb' }));

function resolveRequestEnv(req: Request, preferredProvider = 'gemini'): EnvLike {
  const userKeys: Record<string, string> = {};
  const rawMapHeader = req.headers['x-user-api-keys'];
  if (typeof rawMapHeader === 'string' && rawMapHeader.trim()) {
    try {
      const parsed = JSON.parse(rawMapHeader) as unknown;
      Object.assign(userKeys, sanitizeUserApiKeys(parsed));
    } catch {
      // Ignore malformed optional header
    }
  }
  const singleKeyHeader = req.headers['x-user-api-key'];
  if (typeof singleKeyHeader === 'string' && singleKeyHeader.trim()) {
    const prov = sanitizeProviderId(preferredProvider);
    const cleaned = sanitizeUserApiKeys({ [prov]: singleKeyHeader });
    if (cleaned[prov]) {
      userKeys[prov] = cleaned[prov]!;
    }
  }
  return mergeEnvWithUserKeys(process.env, sanitizeUserApiKeys(userKeys));
}

// Lists supported AI providers & boolean server config status (never returns API keys)
app.get('/api/ai/providers', (_req: Request, res: Response) => {
  res.json({ providers: listProvidersWithStatus() });
});

app.get('/api/gemini/models', async (req: Request, res: Response) => {
  const env = resolveRequestEnv(req, 'gemini');
  const ai = getGeminiClient(env);
  if (!ai) {
    res.status(503).json({
      error: {
        message: 'API key Gemini belum diisi di Pengaturan ataupun Settings > Secrets.',
      },
    });
    return;
  }

  try {
    const pager = await ai.models.list();
    const models: Array<{ id: string; label: string; description: string }> = [];
    const seen = new Set<string>();

    for await (const rawModel of pager) {
      const mapped = mapModelItem(rawModel);
      if (mapped && !seen.has(mapped.id)) {
        seen.add(mapped.id);
        models.push(mapped);
      }
      if (models.length >= 100) break;
    }

    if (models.length === 0) {
      res.status(404).json({
        error: {
          message: 'Tidak ada model teks Gemini yang ditemukan untuk API key server.',
        },
      });
      return;
    }

    res.json({ models });
  } catch (err) {
    const rawStatus =
      typeof err === 'object' && err !== null && typeof (err as Record<string, unknown>).status === 'number'
        ? ((err as Record<string, unknown>).status as number)
        : 500;
    const rawMessage = err instanceof Error ? err.message : String(err);
    const formatted = formatUpstreamError('gemini', rawStatus, rawMessage);
    res.status(formatted.status).json({ error: { message: formatted.message } });
  }
});

// Step 1: Plan scenes from script
app.post('/api/ai/plan', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as PlanRequestBody;
  if (typeof body.script !== 'string' || !body.script.trim()) {
    res.status(400).json({
      error: { message: 'Kotak Naskah masih kosong. Tulis alur cerita terlebih dahulu.' },
    });
    return;
  }
  if (body.script.length > MAX_SCRIPT_CHARS) {
    res.status(400).json({
      error: {
        message: `Naskah terlalu panjang (maksimal ${MAX_SCRIPT_CHARS.toLocaleString('id-ID')} karakter).`,
      },
    });
    return;
  }

  const preferredProvider = sanitizeProviderId(body.provider);
  const env = resolveRequestEnv(req, preferredProvider);
  try {
    const result = await invokeAiWithFallback({
      preferredProvider,
      preferredModel: body.model,
      env,
      request: {
        systemInstruction: buildPlanSystemInstruction(),
        prompt: buildPlanPrompt(body.script),
      },
    });
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, preferredProvider);
  }
});

// Step 2: Write or repair cerita.json using PANDUAN_JSON.md (+ optional scenePlan)
async function handleGenerateStory(req: Request, res: Response) {
  const body = (req.body ?? {}) as GenerateRequestBody;
  if (typeof body.script !== 'string' || !body.script.trim()) {
    res.status(400).json({
      error: { message: 'Kotak Naskah masih kosong. Tulis alur cerita terlebih dahulu.' },
    });
    return;
  }
  if (body.script.length > MAX_SCRIPT_CHARS) {
    res.status(400).json({
      error: {
        message: `Naskah terlalu panjang (maksimal ${MAX_SCRIPT_CHARS.toLocaleString('id-ID')} karakter).`,
      },
    });
    return;
  }

  const preferredProvider = sanitizeProviderId(body.provider);
  const env = resolveRequestEnv(req, preferredProvider);
  const script = body.script.trim();

  // Check if custom skill context is provided
  let skillContext: { name: string; skillMd: string; sampleJson: string } | null = null;
  if (typeof body.skillContext === 'object' && body.skillContext !== null) {
    const rawSkill = body.skillContext as SkillContextPayload;
    const skillMd = typeof rawSkill.skillMd === 'string' ? rawSkill.skillMd.trim().slice(0, 120_000) : '';
    const sampleJson =
      typeof rawSkill.sampleJson === 'string' ? rawSkill.sampleJson.trim().slice(0, 120_000) : '';
    const name =
      typeof rawSkill.name === 'string' && rawSkill.name.trim()
        ? rawSkill.name.trim().slice(0, 80)
        : 'Skill Kustom';
    if (skillMd && sampleJson) {
      skillContext = { name, skillMd, sampleJson };
    }
  }

  const scenePlan =
    typeof body.scenePlan === 'string' && body.scenePlan.trim()
      ? body.scenePlan.slice(0, MAX_PLAN_CHARS)
      : undefined;

  let prompt = skillContext
    ? scenePlan
      ? buildAutoJsonWithStudyPrompt(script, scenePlan)
      : buildSkillJsonPrompt(script)
    : buildJsonInitialPrompt(script, scenePlan);

  if (
    typeof body.previousJson === 'string' &&
    body.previousJson.trim() &&
    typeof body.validationError === 'object' &&
    body.validationError !== null
  ) {
    if (body.previousJson.length > MAX_JSON_CHARS) {
      res.status(400).json({
        error: { message: 'JSON sebelumnya melebihi batas ukuran yang diizinkan.' },
      });
      return;
    }
    const errPayload = body.validationError as ValidationErrorPayload;
    const location =
      typeof errPayload.location === 'string' ? errPayload.location.slice(0, 200) : 'JSON';
    const message =
      typeof errPayload.message === 'string'
        ? errPayload.message.slice(0, 500)
        : 'Format JSON tidak valid.';
    const snippet =
      typeof errPayload.snippet === 'string' ? errPayload.snippet.slice(0, 600) : undefined;
    const repairAttempt =
      typeof body.repairAttempt === 'number' && Number.isFinite(body.repairAttempt)
        ? Math.max(1, Math.min(10, Math.floor(body.repairAttempt)))
        : 1;
    const maxRepairs =
      typeof body.maxRepairs === 'number' && Number.isFinite(body.maxRepairs)
        ? Math.max(1, Math.min(10, Math.floor(body.maxRepairs)))
        : 3;

    prompt = skillContext
      ? buildSkillRepairPrompt(script, body.previousJson, { location, message }, repairAttempt, maxRepairs)
      : buildJsonRepairPrompt(
          script,
          body.previousJson,
          { location, message, snippet },
          repairAttempt,
          maxRepairs,
        );
  }

  let systemInstruction = '';
  if (skillContext) {
    systemInstruction = buildSkillJsonSystemInstruction(
      skillContext.name,
      skillContext.skillMd,
      skillContext.sampleJson,
    );
  } else {
    let panduanJson = '';
    try {
      panduanJson = readPanduanJson();
    } catch {
      res.status(500).json({
        error: { message: 'Berkas PANDUAN_JSON.md tidak dapat dibaca di server.' },
      });
      return;
    }
    systemInstruction = buildJsonSystemInstruction(panduanJson);
  }

  try {
    const result = await invokeAiWithFallback({
      preferredProvider,
      preferredModel: body.model,
      env,
      request: {
        systemInstruction,
        prompt,
      },
    });
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, preferredProvider);
  }
}

app.post('/api/ai/generate', handleGenerateStory);
app.post('/api/gemini/generate', handleGenerateStory);

// Step 4: Multimodal visual review of rendered mid-shot screenshots
app.post('/api/ai/review', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as ReviewRequestBody;
  if (typeof body.script !== 'string' || !body.script.trim()) {
    res.status(400).json({ error: { message: 'Naskah tidak boleh kosong.' } });
    return;
  }
  if (typeof body.currentJson !== 'string' || !body.currentJson.trim()) {
    res.status(400).json({ error: { message: 'JSON cerita saat ini wajib dikirim.' } });
    return;
  }
  if (body.currentJson.length > MAX_JSON_CHARS) {
    res.status(400).json({ error: { message: 'Ukuran JSON melebihi batas.' } });
    return;
  }

  const images = sanitizeReviewImages(body.images);
  if (images.length === 0) {
    res.status(400).json({
      error: { message: 'Tidak ada gambar adegan valid untuk diperiksa.' },
    });
    return;
  }

  let panduanJson = '';
  try {
    panduanJson = readPanduanJson();
  } catch {
    res.status(500).json({
      error: { message: 'Berkas PANDUAN_JSON.md tidak dapat dibaca di server.' },
    });
    return;
  }

  const preferredProvider = sanitizeProviderId(body.provider);
  const env = resolveRequestEnv(req, preferredProvider);
  const scenePlan =
    typeof body.scenePlan === 'string' && body.scenePlan.trim()
      ? body.scenePlan.slice(0, MAX_PLAN_CHARS)
      : undefined;
  const round =
    typeof body.round === 'number' && Number.isFinite(body.round)
      ? Math.max(1, Math.min(5, Math.floor(body.round)))
      : 1;
  const maxRounds =
    typeof body.maxRounds === 'number' && Number.isFinite(body.maxRounds)
      ? Math.max(1, Math.min(5, Math.floor(body.maxRounds)))
      : 2;

  try {
    const result = await invokeAiWithFallback({
      preferredProvider,
      preferredModel: body.model,
      requireVision: true,
      env,
      request: {
        systemInstruction: buildReviewSystemInstruction(panduanJson),
        prompt: buildReviewPrompt(body.script, body.currentJson, scenePlan, round, maxRounds),
        images,
      },
    });
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, preferredProvider);
  }
});

// ---------- Mode Otomatis endpoints ----------

const MAX_ENGINE_JS_CHARS = 180_000;
const MAX_INSTRUCTION_CHARS = 4_000;

interface AutoStudyRequestBody {
  provider?: unknown;
  model?: unknown;
  script?: unknown;
  reusedSkill?: unknown;
}

interface AutoCreateSkillRequestBody {
  provider?: unknown;
  model?: unknown;
  script?: unknown;
  studyJson?: unknown;
}

interface AutoReviewRequestBody {
  provider?: unknown;
  model?: unknown;
  script?: unknown;
  studyJson?: unknown;
  skillMd?: unknown;
  currentJson?: unknown;
  currentEngineJs?: unknown;
  images?: unknown;
  round?: unknown;
  maxRounds?: unknown;
}

interface AutoReviseRequestBody {
  provider?: unknown;
  model?: unknown;
  instruction?: unknown;
  script?: unknown;
  studyJson?: unknown;
  skillMd?: unknown;
  currentJson?: unknown;
  currentEngineJs?: unknown;
}

function parseOptionalSkillRef(raw: unknown): { name: string; skillMd: string; sampleJson: string } | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const rec = raw as SkillContextPayload;
  const skillMd = typeof rec.skillMd === 'string' ? rec.skillMd.trim().slice(0, 120_000) : '';
  const sampleJson =
    typeof rec.sampleJson === 'string' ? rec.sampleJson.trim().slice(0, 120_000) : '';
  const name =
    typeof rec.name === 'string' && rec.name.trim()
      ? rec.name.trim().slice(0, 80)
      : 'Skill Kustom';
  if (!skillMd || !sampleJson) return undefined;
  return { name, skillMd, sampleJson };
}

// Otomatis Stage 1: Learn script (characters, fixed traits, locations, props, mood, visual style, scene plan)
app.post('/api/ai/auto/study', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as AutoStudyRequestBody;
  if (typeof body.script !== 'string' || !body.script.trim()) {
    res.status(400).json({ error: { message: 'Kotak Naskah masih kosong. Tempel naskah cerita terlebih dahulu.' } });
    return;
  }
  if (body.script.length > MAX_SCRIPT_CHARS) {
    res.status(400).json({
      error: { message: `Naskah terlalu panjang (maksimal ${MAX_SCRIPT_CHARS.toLocaleString('id-ID')} karakter).` },
    });
    return;
  }
  const preferredProvider = sanitizeProviderId(body.provider);
  const env = resolveRequestEnv(req, preferredProvider);
  const reusedSkill = parseOptionalSkillRef(body.reusedSkill);

  try {
    const result = await invokeAiWithFallback({
      preferredProvider,
      preferredModel: body.model,
      env,
      request: {
        systemInstruction: buildAutoStudySystemInstruction(),
        prompt: buildAutoStudyPrompt(body.script, reusedSkill),
        timeoutMs: 75_000,
      },
    });
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, preferredProvider);
  }
});

// Otomatis Stage 2: Create a brand-new skill tailored to the story using "bebas" as base example
app.post('/api/ai/auto/create-skill', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as AutoCreateSkillRequestBody;
  if (typeof body.script !== 'string' || !body.script.trim()) {
    res.status(400).json({ error: { message: 'Naskah tidak boleh kosong.' } });
    return;
  }
  if (typeof body.studyJson !== 'string' || !body.studyJson.trim()) {
    res.status(400).json({ error: { message: 'Hasil tahap 1 (studi naskah) wajib dikirim.' } });
    return;
  }
  const preferredProvider = sanitizeProviderId(body.provider);
  const env = resolveRequestEnv(req, preferredProvider);

  try {
    const result = await invokeAiWithFallback({
      preferredProvider,
      preferredModel: body.model,
      env,
      request: {
        systemInstruction: buildAutoSkillSystemInstruction(BEBAS_SKILL_TEMPLATE),
        prompt: buildAutoSkillPrompt(
          body.script.slice(0, MAX_SCRIPT_CHARS),
          body.studyJson.slice(0, MAX_PLAN_CHARS),
        ),
        timeoutMs: 110_000,
      },
    });
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, preferredProvider);
  }
});

// Otomatis Stage 4: Multimodal QA review of sandbox-rendered frames (max 3 rounds)
app.post('/api/ai/auto/review', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as AutoReviewRequestBody;
  if (typeof body.script !== 'string' || !body.script.trim()) {
    res.status(400).json({ error: { message: 'Naskah tidak boleh kosong.' } });
    return;
  }
  if (typeof body.currentJson !== 'string' || !body.currentJson.trim()) {
    res.status(400).json({ error: { message: 'JSON cerita saat ini wajib dikirim.' } });
    return;
  }
  if (typeof body.currentEngineJs !== 'string' || !body.currentEngineJs.trim()) {
    res.status(400).json({ error: { message: 'Kode engine.js saat ini wajib dikirim.' } });
    return;
  }
  if (body.currentJson.length > MAX_JSON_CHARS || body.currentEngineJs.length > MAX_ENGINE_JS_CHARS) {
    res.status(400).json({ error: { message: 'Ukuran JSON atau engine.js melebihi batas.' } });
    return;
  }

  const images = sanitizeReviewImages(body.images);
  if (images.length === 0) {
    res.status(400).json({ error: { message: 'Tidak ada gambar adegan valid dari sandbox untuk diperiksa.' } });
    return;
  }

  const preferredProvider = sanitizeProviderId(body.provider);
  const env = resolveRequestEnv(req, preferredProvider);
  const studyJson = typeof body.studyJson === 'string' ? body.studyJson.slice(0, MAX_PLAN_CHARS) : '';
  const skillMd = typeof body.skillMd === 'string' ? body.skillMd.slice(0, 40_000) : '';
  const round =
    typeof body.round === 'number' && Number.isFinite(body.round)
      ? Math.max(1, Math.min(5, Math.floor(body.round)))
      : 1;
  const maxRounds =
    typeof body.maxRounds === 'number' && Number.isFinite(body.maxRounds)
      ? Math.max(1, Math.min(5, Math.floor(body.maxRounds)))
      : 3;

  try {
    const result = await invokeAiWithFallback({
      preferredProvider,
      preferredModel: body.model,
      requireVision: true,
      env,
      request: {
        systemInstruction: buildAutoReviewSystemInstruction(),
        prompt: buildAutoReviewPrompt(
          body.script.slice(0, MAX_SCRIPT_CHARS),
          studyJson,
          skillMd,
          body.currentJson,
          body.currentEngineJs,
          round,
          maxRounds,
        ),
        images,
        timeoutMs: 110_000,
      },
    });
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, preferredProvider);
  }
});

// Otomatis Stage 5: Natural-language revision of story JSON and/or engine.js
app.post('/api/ai/auto/revise', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as AutoReviseRequestBody;
  if (typeof body.instruction !== 'string' || !body.instruction.trim()) {
    res.status(400).json({ error: { message: 'Tuliskan perubahan yang Anda inginkan terlebih dahulu.' } });
    return;
  }
  if (body.instruction.length > MAX_INSTRUCTION_CHARS) {
    res.status(400).json({ error: { message: 'Instruksi revisi terlalu panjang.' } });
    return;
  }
  if (typeof body.currentJson !== 'string' || !body.currentJson.trim()) {
    res.status(400).json({ error: { message: 'Belum ada cerita aktif untuk direvisi.' } });
    return;
  }
  if (typeof body.currentEngineJs !== 'string' || !body.currentEngineJs.trim()) {
    res.status(400).json({ error: { message: 'Belum ada skill aktif untuk direvisi.' } });
    return;
  }
  if (body.currentJson.length > MAX_JSON_CHARS || body.currentEngineJs.length > MAX_ENGINE_JS_CHARS) {
    res.status(400).json({ error: { message: 'Ukuran JSON atau engine.js melebihi batas.' } });
    return;
  }

  const preferredProvider = sanitizeProviderId(body.provider);
  const env = resolveRequestEnv(req, preferredProvider);
  const script = typeof body.script === 'string' ? body.script.slice(0, MAX_SCRIPT_CHARS) : '';
  const studyJson = typeof body.studyJson === 'string' ? body.studyJson.slice(0, MAX_PLAN_CHARS) : '';
  const skillMd = typeof body.skillMd === 'string' ? body.skillMd.slice(0, 40_000) : '';

  try {
    const result = await invokeAiWithFallback({
      preferredProvider,
      preferredModel: body.model,
      env,
      request: {
        systemInstruction: buildAutoRevisionSystemInstruction(),
        prompt: buildAutoRevisionPrompt(
          body.instruction,
          script,
          studyJson,
          skillMd,
          body.currentJson,
          body.currentEngineJs,
        ),
        timeoutMs: 110_000,
      },
    });
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, preferredProvider);
  }
});

interface VoScriptRequestBody {
  provider?: unknown;
  model?: unknown;
  script?: unknown;
  studyJson?: unknown;
  storyJson?: unknown;
  voiceStyle?: unknown;
  voMode?: unknown;
}

// ElevenLabs v4 VO script generator following the main script
app.post('/api/ai/vo-script', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as VoScriptRequestBody;
  if (typeof body.script !== 'string' || !body.script.trim()) {
    res.status(400).json({ error: { message: 'Naskah utama masih kosong. Tempel naskah terlebih dahulu.' } });
    return;
  }
  if (body.script.length > MAX_SCRIPT_CHARS) {
    res.status(400).json({
      error: { message: `Naskah terlalu panjang (maksimal ${MAX_SCRIPT_CHARS.toLocaleString('id-ID')} karakter).` },
    });
    return;
  }
  const preferredProvider = sanitizeProviderId(body.provider);
  const env = resolveRequestEnv(req, preferredProvider);
  const studyJson = typeof body.studyJson === 'string' ? body.studyJson.slice(0, MAX_PLAN_CHARS) : undefined;
  const storyJson = typeof body.storyJson === 'string' ? body.storyJson.slice(0, MAX_JSON_CHARS) : undefined;
  const voiceStyle = typeof body.voiceStyle === 'string' ? body.voiceStyle.trim().slice(0, 32) : 'auto';
  const voMode = body.voMode === 'dialog' ? 'dialog' : 'narasi';

  try {
    const result = await invokeAiWithFallback({
      preferredProvider,
      preferredModel: body.model,
      env,
      request: {
        systemInstruction: buildVoScriptSystemInstruction(),
        prompt: buildVoScriptPrompt(body.script, {
          studyJson,
          storyJson,
          voiceStyle,
          voMode,
        }),
        timeoutMs: 75_000,
      },
    });
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, preferredProvider);
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: { message: 'Endpoint API tidak ditemukan.' } });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
