export interface SkillInitPayload {
  story: unknown;
  width: number;
  height: number;
}

export interface SkillFrameMessage {
  type: 'skill:frame';
  reqId: number;
  t: number;
  bitmap: ImageBitmap;
}

export interface SkillReadyMessage {
  type: 'skill:ready';
  reqId: number;
}

export interface SkillErrorMessage {
  type: 'skill:error';
  reqId?: number;
  message: string;
}

export type SkillBridgeMessage = SkillFrameMessage | SkillReadyMessage | SkillErrorMessage;

/**
 * Escapes closing script tags inside untrusted engine.js source so it cannot
 * prematurely close the enclosing <script> block inside the sandboxed srcdoc.
 */
export function escapeScriptContent(source: string): string {
  return source.replace(/<\/script/gi, '<\\/script');
}

/**
 * Strict Content-Security-Policy for uploaded skill iframes:
 * - No network access (connect-src 'none', default-src 'none')
 * - Only inline script (the uploaded engine.js + bridge) and data/blob images
 * - No plugins, no base URI hijacking, no form submission
 */
export const SKILL_IFRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * Builds the completely isolated HTML document loaded into
 * <iframe sandbox="allow-scripts"> (NO allow-same-origin).
 */
export function buildSkillSandboxSrcDoc(engineJs: string): string {
  const safeEngine = escapeScriptContent(engineJs);

  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${SKILL_IFRAME_CSP}" />
<style>
  html, body { margin: 0; padding: 0; overflow: hidden; background: #000; }
  canvas { display: block; }
</style>
</head>
<body>
<canvas id="c" width="720" height="1280"></canvas>
<script>
(function () {
  function postErr(reqId, err) {
    var msg = err && err.message ? String(err.message) : String(err || 'Error tidak diketahui di engine skill.');
    parent.postMessage({ type: 'skill:error', reqId: reqId, message: msg }, '*');
  }
  window.addEventListener('error', function (ev) {
    postErr(undefined, ev.error || ev.message || 'Runtime error pada engine skill.');
  });
  window.addEventListener('unhandledrejection', function (ev) {
    postErr(undefined, ev.reason || 'Promise ditolak di engine skill.');
  });
  window.__skillPostErr = postErr;
})();
</script>
<script>
${safeEngine}
</script>
<script>
(function () {
  var canvas = document.getElementById('c');
  var activeReq = null;

  function sendError(reqId, err) {
    if (typeof window.__skillPostErr === 'function') {
      window.__skillPostErr(reqId, err);
    } else {
      parent.postMessage({ type: 'skill:error', reqId: reqId, message: String(err && err.message || err) }, '*');
    }
  }

  function resolveEntry(name) {
    if (typeof window[name] === 'function') return window[name];
    try {
      if (name === 'siapkan' && typeof siapkan === 'function') return siapkan;
      if (name === 'gambar' && typeof gambar === 'function') return gambar;
    } catch (_e) { /* lexical lookup optional */ }
    return null;
  }

  window.addEventListener('message', async function (event) {
    if (event.source !== parent) return;
    var msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    var reqId = msg.reqId;

    if (msg.type === 'skill:init') {
      activeReq = reqId;
      try {
        var w = Math.max(64, Math.round(Number(msg.width) || 720));
        var h = Math.max(64, Math.round(Number(msg.height) || 1280));
        canvas.width = w;
        canvas.height = h;
        var fnSiapkan = resolveEntry('siapkan');
        var fnGambarInit = resolveEntry('gambar');
        if (!fnSiapkan) {
          throw new Error('Fungsi async siapkan(cerita, []) tidak ditemukan di engine.js.');
        }
        if (!fnGambarInit) {
          throw new Error('Fungsi gambar(t) tidak ditemukan di engine.js.');
        }
        await fnSiapkan(msg.story, []);
        parent.postMessage({ type: 'skill:ready', reqId: reqId }, '*');
      } catch (err) {
        sendError(reqId, err);
      }
      return;
    }

    if (msg.type === 'skill:render') {
      activeReq = reqId;
      try {
        var fnGambar = resolveEntry('gambar');
        if (!fnGambar) {
          throw new Error('Fungsi gambar(t) tidak ditemukan di engine.js.');
        }
        var t = Number(msg.t) || 0;
        await fnGambar(t);
        if (typeof createImageBitmap !== 'function') {
          throw new Error('Browser tidak mendukung createImageBitmap di dalam sandbox.');
        }
        var bitmap = await createImageBitmap(canvas);
        parent.postMessage({ type: 'skill:frame', reqId: reqId, t: t, bitmap: bitmap }, '*', [bitmap]);
      } catch (err) {
        sendError(reqId, err);
      }
      return;
    }
  });

  parent.postMessage({ type: 'skill:booted' }, '*');
})();
</script>
</body>
</html>`;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: number;
}

/**
 * Host controller communicating exclusively via postMessage with a sandboxed
 * skill iframe (sandbox="allow-scripts", no allow-same-origin).
 */
export class SkillSandboxClient {
  private iframe: HTMLIFrameElement;
  private nextReqId = 1;
  private pending = new Map<number, PendingRequest>();
  private booted = false;
  private bootWaiters: Array<() => void> = [];
  private disposed = false;
  private onRuntimeError?: (message: string) => void;
  private handleMessageBound: (event: MessageEvent) => void;

  constructor(
    iframe: HTMLIFrameElement,
    onRuntimeError?: (message: string) => void,
  ) {
    this.iframe = iframe;
    this.onRuntimeError = onRuntimeError;
    this.handleMessageBound = this.handleMessage.bind(this);
    window.addEventListener('message', this.handleMessageBound);
  }

  private handleMessage(event: MessageEvent): void {
    if (this.disposed) return;
    if (event.source !== this.iframe.contentWindow) return;
    const data = event.data as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'skill:booted') {
      this.booted = true;
      const waiters = this.bootWaiters.splice(0, this.bootWaiters.length);
      for (const resolve of waiters) resolve();
      return;
    }

    const reqId = typeof data.reqId === 'number' ? data.reqId : undefined;
    if (data.type === 'skill:error') {
      const msg =
        typeof data.message === 'string' && data.message.trim()
          ? data.message.trim()
          : 'Terjadi kesalahan pada engine skill.';
      if (reqId !== undefined && this.pending.has(reqId)) {
        const entry = this.pending.get(reqId)!;
        this.pending.delete(reqId);
        window.clearTimeout(entry.timer);
        entry.reject(new Error(msg));
      } else {
        this.onRuntimeError?.(msg);
      }
      return;
    }

    if (reqId === undefined) return;
    const entry = this.pending.get(reqId);
    if (!entry) return;
    this.pending.delete(reqId);
    window.clearTimeout(entry.timer);

    if (data.type === 'skill:ready') {
      entry.resolve(true);
    } else if (data.type === 'skill:frame' && data.bitmap) {
      entry.resolve(data.bitmap as ImageBitmap);
    } else {
      entry.reject(new Error('Respons frame dari sandbox skill tidak valid.'));
    }
  }

  private waitForBoot(timeoutMs = 8000): Promise<void> {
    if (this.booted) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new Error('Sandbox engine skill tidak merespons saat dimuat.'));
      }, timeoutMs);
      this.bootWaiters.push(() => {
        window.clearTimeout(timer);
        resolve();
      });
    });
  }

  private sendRequest<T>(
    payload: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error('Sandbox skill sudah ditutup.'));
    }
    const win = this.iframe.contentWindow;
    if (!win) {
      return Promise.reject(new Error('Iframe sandbox skill belum siap.'));
    }
    const reqId = this.nextReqId++;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error('Waktu tunggu engine skill habis.'));
      }, timeoutMs);

      this.pending.set(reqId, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      win.postMessage({ ...payload, reqId }, '*');
    });
  }

  async init(story: unknown, width: number, height: number): Promise<void> {
    await this.waitForBoot();
    await this.sendRequest<boolean>(
      { type: 'skill:init', story, width, height },
      15_000,
    );
  }

  async renderAt(tSeconds: number): Promise<ImageBitmap> {
    return this.sendRequest<ImageBitmap>(
      { type: 'skill:render', t: tSeconds },
      10_000,
    );
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('message', this.handleMessageBound);
    for (const entry of this.pending.values()) {
      window.clearTimeout(entry.timer);
      entry.reject(new Error('Sandbox skill ditutup.'));
    }
    this.pending.clear();
    this.bootWaiters = [];
  }
}
