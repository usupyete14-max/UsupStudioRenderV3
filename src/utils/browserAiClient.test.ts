import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  buildDirectAttemptPlan,
  dispatchStaticAiEndpoint,
  isStaticBackendDetected,
  isStaticHostResponse,
  listGeminiModelsDirect,
  listProviderModelsDirect,
  resetStaticBackendDetectedForTests,
  STATIC_HOST_NO_KEY_MESSAGE,
} from './browserAiClient';
import {
  extractJsonText,
  fetchAiProviders,
  formatApiError,
  GEMINI_MODEL_STORAGE,
  loadSavedModel,
} from './geminiStory';
import { runAutoModePipeline } from './autoMode';
import { generateVoScript } from './voScript';

const GITHUB_PAGES_405_HTML =
  '<html> <head><title>405 Not Allowed</title></head> <body bgcolor="white"> <center><h1>405 Not Allowed</h1></center> </body> </html>';

beforeEach(() => {
  resetStaticBackendDetectedForTests();
});

describe('static host detection & error formatting', () => {
  it('never leaks raw nginx HTML from 405 Not Allowed errors', () => {
    const msg = formatApiError(405, GITHUB_PAGES_405_HTML);
    assert.equal(msg, STATIC_HOST_NO_KEY_MESSAGE);
    assert.ok(!msg.includes('<html'), 'must not contain raw HTML tags');
    assert.ok(!msg.includes('<h1>'), 'must not contain raw heading tags');
  });

  it('gives clear guidance for HTTP 402 credit errors and strips think tags in extractJsonText', () => {
    assert.match(formatApiError(402, ''), /402|:free/);
    const raw = '<think>planning...</think>\nHasil:\n```json\n{"judul":"Nara"}\n```';
    assert.equal(extractJsonText(raw), '{"judul":"Nara"}');
  });

  it('distinguishes static host HTML responses from real JSON API errors', () => {
    assert.equal(isStaticHostResponse(405, 'text/html', GITHUB_PAGES_405_HTML), true);
    assert.equal(isStaticHostResponse(404, 'text/html; charset=utf-8', '<html><title>404</title></html>'), true);
    assert.equal(isStaticHostResponse(200, 'text/html', '<!doctype html><html></html>'), true);
    assert.equal(
      isStaticHostResponse(404, 'application/json', JSON.stringify({ error: { message: 'Model not found' } })),
      false,
    );
    assert.equal(
      isStaticHostResponse(200, 'application/json', JSON.stringify({ text: '{}' })),
      false,
    );
  });

  it('marks static backend detected when GET /api/ai/providers returns HTML on GitHub Pages', async () => {
    const res = await fetchAiProviders(async () => {
      return new Response('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.staticHost, true);
    }
    assert.equal(isStaticBackendDetected(), true);
  });
});

describe('buildDirectAttemptPlan', () => {
  it('auto-upgrades retired Groq llama-3.3-70b-versatile to gpt-oss-120b (text) with gpt-oss-20b fallback', () => {
    const plan = buildDirectAttemptPlan(
      'groq',
      'llama-3.3-70b-versatile',
      { groq: 'gsk_test', gemini: 'AIza_test' },
      false,
    );
    assert.equal(plan[0].provider, 'groq');
    assert.equal(plan[0].model, 'openai/gpt-oss-120b');
    assert.equal(plan[1].provider, 'groq');
    assert.equal(plan[1].model, 'openai/gpt-oss-20b');
    assert.ok(plan.some((p) => p.provider === 'gemini'));

    const fakeStorage = {
      getItem: (k: string) => (k === GEMINI_MODEL_STORAGE ? 'llama-3.3-70b-versatile' : null),
      setItem: () => {},
      removeItem: () => {},
    };
    assert.equal(loadSavedModel(fakeStorage), 'openai/gpt-oss-120b');
  });

  it('automatically switches Groq text model to vision model when requireVision is true', () => {
    const plan = buildDirectAttemptPlan(
      'groq',
      'openai/gpt-oss-120b',
      { groq: 'gsk_test', gemini: 'AIza_test' },
      true,
    );
    assert.equal(plan[0].provider, 'groq');
    assert.equal(plan[0].model, 'meta-llama/llama-4-scout-17b-16e-instruct');
    assert.ok(plan.some((p) => p.provider === 'gemini'));
  });

  it('returns empty array when no browser API keys are provided', () => {
    const plan = buildDirectAttemptPlan('groq', 'openai/gpt-oss-120b', {});
    assert.deepEqual(plan, []);
  });
});

describe('direct browser AI execution on GitHub Pages', () => {
  it('returns a clear Indonesian message when no browser key is set on static host', async () => {
    const res = await dispatchStaticAiEndpoint(
      '/api/ai/auto/study',
      { script: 'Nara menolong kunang-kunang.', provider: 'groq' },
      {},
      async () => {
        throw new Error('fetch should not be called');
      },
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.message, STATIC_HOST_NO_KEY_MESSAGE);
    }
  });

  it('calls Groq directly and retries without response_format if rejected with 400', async () => {
    const seenUrls: string[] = [];
    const seenAuth: string[] = [];
    const seenFormats: unknown[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      seenUrls.push(url);
      const headers = new Headers(init?.headers);
      seenAuth.push(headers.get('Authorization') ?? '');
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      seenFormats.push(body.response_format);

      if (seenUrls.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: 'response_format json_object is not supported' } }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ ok: true, judul: 'Lentera Nara' }) } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const res = await dispatchStaticAiEndpoint(
      '/api/ai/auto/study',
      {
        script: 'Nara menolong kunang-kunang.',
        provider: 'groq',
        model: 'openai/gpt-oss-120b',
      },
      { groq: 'gsk_demo_123' },
      mockFetch,
    );

    assert.equal(res.ok, true);
    assert.equal(seenUrls.length, 2);
    assert.equal(seenUrls[0], 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(seenAuth[0], 'Bearer gsk_demo_123');
    assert.deepEqual(seenFormats[0], { type: 'json_object' });
    assert.equal(seenFormats[1], undefined);
    if (res.ok) {
      assert.equal(res.payload.providerUsed, 'groq');
      assert.equal(res.payload.directBrowser, true);
    }
  });

  it('extracts OpenRouter array message content parts cleanly', async () => {
    const res = await dispatchStaticAiEndpoint(
      '/api/ai/auto/study',
      { script: 'Nara menolong kunang-kunang.', provider: 'openrouter', model: 'openai/gpt-4o-mini' },
      { openrouter: 'sk-or-demo' },
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: [{ type: 'text', text: '{"judul":"Lentera Nara"}' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.payload.text, '{"judul":"Lentera Nara"}');
    }
  });

  it('calls Gemini REST generateContent directly with JSON mime type', async () => {
    let capturedUrl = '';
    const res = await dispatchStaticAiEndpoint(
      '/api/ai/vo-script',
      { script: 'Pagi cerah di desa.', provider: 'gemini', model: 'gemini-3.5-flash-lite' },
      { gemini: 'AIza_demo' },
      async (input) => {
        capturedUrl = typeof input === 'string' ? input : input.toString();
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        judul: 'Pagi Desa',
                        gaya_suara: 'Hangat',
                        script_vo: '[warmly] Pagi cerah di desa.',
                        segmen: [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    );
    assert.equal(res.ok, true);
    assert.match(capturedUrl, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent\?key=AIza_demo/);
  });

  it('lists Gemini, Groq, and OpenRouter models directly with :free and gpt-oss prioritized', async () => {
    const geminiRes = await listGeminiModelsDirect('AIza_demo', async () => {
      return new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-3.5-flash-lite',
              displayName: 'Gemini 3.5 Flash Lite',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/text-embedding-004',
              displayName: 'Embedding',
              supportedGenerationMethods: ['embedContent'],
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    assert.equal(geminiRes.ok, true);
    if (geminiRes.ok) {
      assert.equal(geminiRes.models.length, 1);
      assert.equal(geminiRes.models[0].id, 'gemini-3.5-flash-lite');
    }

    const groqRes = await listProviderModelsDirect('groq', 'gsk_demo', async () => {
      return new Response(
        JSON.stringify({
          data: [
            { id: 'whisper-large-v3', active: true },
            { id: 'openai/gpt-oss-20b', active: true },
            { id: 'openai/gpt-oss-120b', active: true },
            { id: 'meta-llama/llama-4-scout-17b-16e-instruct', active: true },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    assert.equal(groqRes.ok, true);
    if (groqRes.ok) {
      assert.equal(groqRes.models[0].id, 'openai/gpt-oss-120b');
      assert.equal(groqRes.models[1].id, 'openai/gpt-oss-20b');
      assert.ok(!groqRes.models.some((m) => m.id.includes('whisper')));
    }

    const orRes = await listProviderModelsDirect('openrouter', '', async () => {
      return new Response(
        JSON.stringify({
          data: [
            { id: 'openai/gpt-4o-mini', name: 'GPT-4o Mini', pricing: { prompt: '0.0001', completion: '0.0004' } },
            { id: 'google/gemma-3-27b-it:free', name: 'Gemma 3 27B', pricing: { prompt: '0', completion: '0' } },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    assert.equal(orRes.ok, true);
    if (orRes.ok) {
      assert.equal(orRes.models[0].id, 'google/gemma-3-27b-it:free');
      assert.match(orRes.models[0].label, /Gratis/);
    }
  });

  it('falls back seamlessly from GitHub Pages 405 HTML to direct Groq in runAutoModePipeline', async () => {
    const calls: string[] = [];
    const studyJson = {
      judul: 'Lentera Kecil Nara',
      ringkasan: 'Nara menolong kunang-kunang pulang.',
      suasana: 'hangat',
      gaya_visual: { nama: '2D hangat', palet: ['#1a2238', '#ffd23f'], pencahayaan: 'hangat', efek: 'kunang-kunang' },
      tokoh: [{ id: 'nara', nama: 'Nara', ciri_tetap: 'Jaket kuning, lentera kecil' }],
      tempat: [{ id: 'taman', nama: 'Taman', deskripsi: 'Taman malam hangat' }],
      benda: [{ id: 'lentera', nama: 'Lentera', deskripsi: 'Lentera kaca kuning' }],
      adegan: [{ nomor: 1, durasi: 3, tempat: 'taman', tokoh: ['nara'], benda: ['lentera'], kamera: 'sedang', aksi: 'Nara melambai', dialog: ['Halo kunang-kunang!'] }],
    };
    const skillDraft = {
      nama: 'Lentera Nara',
      skillMd: '# Lentera Nara',
      engineJs: 'async function siapkan(cerita, fonts) { window.__c = cerita; }\nfunction gambar(t) { return t; }',
      sampleJson: { ukuran: [720, 1280], fps: 24, shots: [{ durasi: 3, teks: ['Halo kunang-kunang!'] }] },
    };
    const finalStory = { ukuran: [720, 1280], fps: 24, shots: [{ durasi: 3, teks: ['Halo kunang-kunang!'] }] };

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push(url);

      if (url.startsWith('/api/ai/')) {
        return new Response(GITHUB_PAGES_405_HTML, {
          status: 405,
          headers: { 'content-type': 'text/html' },
        });
      }

      if (url === 'https://api.groq.com/openai/v1/chat/completions') {
        const directIndex = calls.filter((c) => c === url).length;
        const content =
          directIndex === 1
            ? JSON.stringify(studyJson)
            : directIndex === 2
              ? JSON.stringify(skillDraft)
              : JSON.stringify(finalStory);
        return new Response(
          JSON.stringify({ choices: [{ message: { content } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await runAutoModePipeline({
      script: 'Nara menolong kunang-kunang pulang.',
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      userApiKeys: { groq: 'gsk_phone_key' },
      fetchImpl: mockFetch,
    });

    assert.equal(result.ok, true);
    assert.equal(calls.filter((c) => c.startsWith('/api/ai/')).length, 1);
    assert.equal(
      calls.filter((c) => c === 'https://api.groq.com/openai/v1/chat/completions').length,
      3,
    );
  });

  it('falls back seamlessly from GitHub Pages 405 HTML to direct Groq in generateVoScript', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/ai/vo-script') {
        return new Response(GITHUB_PAGES_405_HTML, {
          status: 405,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  judul: 'Lentera Kecil Nara',
                  gaya_suara: 'Hangat',
                  script_vo: '[warmly] Malam itu Nara menyalakan lentera kecilnya.',
                  segmen: [{ adegan: 1, durasi: 3, teks_vo: '[warmly] Malam itu Nara menyalakan lentera kecilnya.' }],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const res = await generateVoScript({
      script: 'Malam itu Nara menyalakan lentera kecilnya.',
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      userApiKeys: { groq: 'gsk_phone_key' },
      fetchImpl: mockFetch,
    });

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.match(res.data.scriptVo, /\[warmly\]/);
    }
  });
});
