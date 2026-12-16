/**
 * Zero-Overhead Declarative Telemetry SDK (<= 4.75 KB gzip standalone).
 * 256-slot SoA TypedArray ring + 16-bucket frame histogram + 16-op profiler + 15-step breadcrumbs +
 * PerformanceObserver (CWV/LongTasks/Resource) + requestIdleCallback + <=16KiB UTF-8 sendBeacon +
 * X-Telemetry-Cfg remote sampling & 3-tier circuit breaker (ADR-002 zero localStorage).
 */

export type TelemetryMode = 'full' | 'slim' | 'err-only' | 'off';

export interface TelemetryOptions {
  endpoint?: string;
  sessionId?: string;
  buildId?: string;
  tier?: 0 | 1 | 2;
  mobile?: boolean;
  sampleRate?: number;
  perfSampleRate?: number;
  gameplaySampleRate?: number;
  flushIntervalMs?: number;
  maxErrors?: number;
  autoAttach?: boolean;
  autoAttachErrors?: boolean;
  transport?: (jsonStr: string, useBeacon: boolean) => Promise<{ cfgHeader?: string } | void> | void;
}

export interface TelemetryBreadcrumb {
  t: number;
  k: string;
  m: string;
}

export interface DeclarativeRule<T = unknown> {
  on: string;
  code: number;
  flags?: number;
  bc?: 'action' | 'modal' | 'map' | 'network' | 'battle' | 'ws' | 'custom';
  bcMsg?: (data: T) => string;
  scene?: number | ((data: T) => number);
  map?: (data: T) => false | { i1?: number; i2?: number; f1?: number; ext?: Record<string, unknown> };
}

export interface EventBusLike {
  on(event: string, listener: (data: unknown) => void): (() => void) | void;
}

export interface TelemetryStats {
  sid: string;
  bid: string;
  queued: number;
  dropped: number;
  frames: number;
  errSent: number;
  mode: TelemetryMode;
  kill: 0 | 1;
  rates: number[];
}

export interface TelemetryClient {
  emit(code: number, i1?: number, i2?: number, f1?: number, ext?: string | null, flags?: number): boolean;
  onFrame(dtMs: number): void;
  profileOp(opId: number, durationMs: number): void;
  pushBreadcrumb(kind: string, msg: string): void;
  snapshotBreadcrumbs(): TelemetryBreadcrumb[];
  captureError(kindEnum: number, errObj: unknown, src?: string, line?: number, col?: number): void;
  bind(emitter: EventBusLike, rules: readonly DeclarativeRule[]): () => void;
  bindDom(root?: EventTarget | null): () => void;
  flush(useBeacon?: boolean): void;
  flushFrameWindow(): void;
  applyConfigHeader(hdr: string | null | undefined): void;
  killSwitch(): void;
  setScene(sceneEnum: number): void;
  setBuildId(buildId: string): void;
  setPerfTier(tier: 0 | 1 | 2, mobile?: boolean): void;
  getStats(): TelemetryStats;
  destroy(): void;
}

type PerfMem = Performance & { memory?: { usedJSHeapSize?: number } };
type TimerSlot = ReturnType<typeof setTimeout> | 0;

const N = 256, BC = 15, OPS = 16;
export const MAX_BEACON_BYTES = 16384;

const G = globalThis as typeof globalThis & {
  window?: Window;
  document?: Document;
  navigator?: Navigator;
  requestIdleCallback?: (cb: (d: { timeRemaining: () => number; didTimeout: boolean }) => void, opts?: { timeout: number }) => void;
};
const { round: R, min: M, max: X, imul: IM } = Math, J = JSON.stringify, dn = Date.now, d1 = (v: number) => R(v * 10) / 10;
const P = G.performance as PerfMem | undefined;
const fn = (x: unknown): x is (...a: unknown[]) => unknown => typeof x === 'function';
const now = () => (P?.now ? P.now() : dn());
const vis = () => !G.document || G.document.visibilityState === 'visible';
const st = (f: () => void, ms: number, iv?: 1): TimerSlot => {
  const t = (iv ? setInterval : setTimeout)(f, ms) as TimerSlot & { unref?: () => void };
  t?.unref?.();
  return t;
};
const enc = typeof TextEncoder < 'u' ? new TextEncoder() : null;
const bLen = (s: string) => (enc ? enc.encode(s).byteLength : s.length * 3);
const BOUNDS = [4, 8, 12, 16, 18, 20, 25, 33, 50, 80, 120, 200, 350, 600, 1500, 1e9];

const RE_ZW = /\u00AD|\u034F|\u200D|[\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const RE_SEC = /([?&_](?:token|auth|key|secret|pass\w*|pwd|sid|session|cookie|sig)=|\b(?:Bearer |(?:authorization|cookie|x-admin-token)[:=]\s*))[^&#\s)'"\r\n,;]+/gi;
const RE_ID = /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}\b|\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,16}\b/g;
const RE_NOISE = /Script error|ResizeObserver|-extension:\/\/|webkit-masked|googlesyndication|hm\.baidu/i;

export function scrub(raw: unknown, max = 200, nl = false): string {
  if (raw == null) return '';
  const s = String(raw).replace(RE_ZW, '').replace(/\uFF1C/g, '<').replace(/\uFF1E/g, '>').replace(/(?:<\s*){3,}|(?:>\s*){3,}/g, ' ')
    .replace(RE_SEC, '$1[r]').replace(RE_ID, '[r]');
  return (nl ? s.replace(/\r\n?/g, '\n') : s.replace(/\s+/g, ' ').trim()).slice(0, max);
}

export function dualFnv1a(s: string): string {
  let a = 0x811c9dc5, b = 0x050c5d1f;
  const p = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = IM(a ^ c, p);
    b = IM(b ^ (c ^ i), p);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

export function errorFingerprint(msg: string, stack = '', src = ''): string {
  const n = (s: string) => scrub(s, 160).replace(/https?:\/\/[^/\s]+|[?#][^\s)'"]*/gi, '').replace(/-[\w-]{6,}\.(m?js|tsx?|css)\b/gi, '.$1').replace(/[:\d]+/g, '#');
  return `fp_${dualFnv1a(`${n(msg)}\n${stack.split('\n').filter((l) => /at\s|@/.test(l)).slice(0, 3).map(n).join('|')}\n${n(src)}`)}`;
}

export function createTelemetry(o: TelemetryOptions = {}): TelemetryClient {
  const ep = o.endpoint || '/api/t';
  const sid = o.sessionId || (() => {
    const k = 'snjlw_sid', mk = () => `s_${G.crypto?.randomUUID?.().slice(0, 20) || dn().toString(36) + Math.random().toString(36).slice(2, 10)}`;
    try { const s = G.window?.sessionStorage; const v = s?.getItem(k); if (v) return v; const g = mk(); s?.setItem(k, g); return g; } catch { return mk(); }
  })();
  const bucket = parseInt(dualFnv1a(sid).slice(0, 6), 16) % 100;
  let bid = o.buildId || (G.document?.querySelector?.('meta[name="snjlw-build"]') as HTMLMetaElement | null)?.content || 'unknown';
  let tier: 0 | 1 | 2 = o.tier ?? 2, mob = o.mobile ? 1 : 0, scene = 0, cKill: 0 | 1 = 0, cMode: TelemetryMode = 'full', cFlush = o.flushIntervalMs ?? 12e3, cErrCap = o.maxErrors ?? 12;
  const rates = new Uint8Array([o.sampleRate ?? 100, o.gameplaySampleRate ?? 100, o.perfSampleRate ?? 25, 100]);

  const rTs = new Float64Array(N), rCode = new Uint16Array(N), rFl = new Uint8Array(N);
  const rI1 = new Int32Array(N), rI2 = new Int32Array(N), rF1 = new Float32Array(N), rExt: Array<string | null> = Array(N).fill(null);
  const fHist = new Uint32Array(16), opBuf = new Float32Array(OPS * 3), bcRing: TelemetryBreadcrumb[] = Array(BC);
  const resAgg = new Map<number, [number, number, number, number, number]>(), errSeen = new Map<string, number>(), offs: Array<() => void> = [], tm: TimerSlot[] = [0, 0, 0, 0];
  let rH = 0, rT = 0, rN = 0, drop = 0, seq = 0, fN = 0, fSum = 0, fMax = 0, fJank = 0, fLow = 0, ltN = 0, ltTbt = 0, heapPrev = 0;
  let bcI = 0, bcN = 0, errSent = 0, failN = 0, backoff = 0, vitDone = 0, idleQ = 0, vFcp = 0, vLcp = 0, vCls = 0, vInp = 0, vTtfb = 0;
  const epoch0 = dn() - now();
  const heap = () => (P?.memory?.usedJSHeapSize ? d1(P.memory.usedJSHeapSize / 1048576) : 0);
  const clr = (t: TimerSlot) => { if (t) clearTimeout(t); };
  const ok = (c: number, f: number) => !cKill && cMode !== 'off' && ((f & 1) > 0 || (cMode === 'err-only' ? c >= 600 && c < 700 : !(cMode === 'slim' && c >= 500 && c < 600) && bucket < rates[c >= 600 ? 3 : c >= 500 ? 2 : c >= 300 ? 1 : 0]!));

  function killSwitch(): void {
    cKill = 1; cMode = 'off';
    tm.forEach(clr); tm.fill(0); rH = rT = rN = idleQ = 0;
    offs.forEach((f) => { try { f(); } catch { /* */ } });
    offs.length = 0;
  }

  function applyConfigHeader(h: string | null | undefined): void {
    if (!h) return;
    const rk: Record<string, number> = { sr: 0, gr: 1, pr: 2, er: 3 };
    for (const kv of (h.includes('=') ? h : `mode=${h}`).split(';')) {
      const [k, v] = kv.trim().split('='), n = +(v!);
      if (k === 'mode' && v && 'full slim err-only off'.includes(v)) { cMode = v as TelemetryMode; if (v === 'off') killSwitch(); }
      else if (k === 'kill') { if ((cKill = v === '1' ? 1 : 0)) killSwitch(); }
      else if (k && n === n) {
        if (k in rk) rates[rk[k]!] = X(0, M(100, n));
        else if (k === 'flush') cFlush = X(5e3, M(12e4, n * 1e3));
        else if (k === 'errCap') cErrCap = X(1, M(50, n));
      }
    }
  }

  function emit(c: number, i1 = 0, i2 = 0, f1 = 0, ext: string | null = null, fl = 0): boolean {
    if (!ok(c, fl)) return false;
    if (rN === N) {
      if ((rFl[rH]! & 1) && !(fl & 1)) { drop++; return false; }
      rExt[rH] = null; rH = (rH + 1) & 255; rN--; drop++;
    }
    const i = rT;
    rTs[i] = now(); rCode[i] = c; rFl[i] = fl & 7; rI1[i] = i1 | 0; rI2[i] = i2 | 0; rF1[i] = f1; rExt[i] = ext;
    rT = (i + 1) & 255; rN++;
    if (fl & 1) tm[1] ||= st(() => { tm[1] = 0; flush(false); }, 500);
    else if (rN >= 32) scheduleIdle();
    else tm[0] ||= st(() => { tm[0] = 0; scheduleIdle(); }, cFlush);
    return true;
  }

  function onFrame(dt: number): void {
    if (cKill || cMode === 'err-only' || !(dt > 0) || dt > 6e4) return;
    if (dt > 3e3 && vis()) { emit(602, scene, heap(), dt, J({ fp: errorFingerprint(`render_freeze:${scene}`), bid, bc: snapBc().slice(-5) }), 5); return; }
    fN++; fSum += dt; if (dt > fMax) fMax = dt;
    if (dt > (tier ? 20 : 35)) fJank++;
    let i = 0; while (i < 15 && dt > BOUNDS[i]!) i++;
    fHist[i]!++;
  }

  const profileOp = (id: number, ms: number) => { if (!cKill && id >= 0 && id < OPS && ms >= 0) { const k = id * 3; opBuf[k]!++; opBuf[k + 1]! += ms; if (ms > opBuf[k + 2]!) opBuf[k + 2] = ms; } };
  const pushBreadcrumb = (k: string, m: string) => { if (!cKill) { bcRing[bcI] = { t: dn(), k: scrub(k, 24), m: scrub(m, 120) }; bcI = (bcI + 1) % BC; if (bcN < BC) bcN++; } };
  const snapBc = (): TelemetryBreadcrumb[] => { const a: TelemetryBreadcrumb[] = [], s = bcN === BC ? bcI : 0; for (let i = 0; i < bcN; i++) a.push(bcRing[(s + i) % BC]!); return a; };
  const hPct = (p: number) => { let a = 0; const t = Math.ceil(fN * p); for (let i = 0; i < 16; i++) if ((a += fHist[i]!) >= t) return BOUNDS[i]!; return fMax; };

  function flushVitals(): void {
    if (!vitDone && !cKill && (vFcp || vLcp || vTtfb)) {
      vitDone = 1;
      emit(500, R(vFcp), R(vLcp), R(vCls * 1e3), J({ inpMs: R(vInp), ttfbMs: R(vTtfb), tier, mob }));
    }
  }

  function flushFrameWindow(): void {
    if (fN < 10) return;
    const fps = M(240, R(1e3 / X(1, fSum / fN))), jank = M(100, R((fJank * 100) / fN));
    const hm = heap(), hd = heapPrev ? d1(hm - heapPrev) : 0; heapPrev = hm;
    if (fps < 25) { if (++fLow >= 2 && cMode === 'full') cMode = 'slim'; } else fLow = 0;
    const ops: Array<[number, number, number, number]> = [];
    for (let k = 0; k < OPS; k++) { const b = k * 3, c = opBuf[b]!; if (c) { ops.push([k, c, d1(opBuf[b + 1]! / c), d1(opBuf[b + 2]!)]); opBuf[b] = opBuf[b + 1] = opBuf[b + 2] = 0; } }
    const ext: Record<string, unknown> = { p50: hPct(0.5), p99: hPct(0.99), maxMs: d1(fMax), frames: fN, heapMB: hm, heapDeltaMB: hd, tier };
    if (ops.length) ext.ops = ops;
    emit(501, (scene & 255) | (fps << 8) | (jank << 16), (ltN & 4095) | (M(1e6, R(ltTbt)) << 12), hPct(0.95), J(ext));
    for (const [k, a] of resAgg) emit(503, (k & 15) | (M(4095, a[0]) << 4) | (M(4095, a[1]) << 16), R(a[3] / 1024), a[0] ? R((a[2] * 100) / a[0]) : 0, J({ maxMs: R(a[4]) }));
    resAgg.clear(); fHist.fill(0); fN = fSum = fMax = fJank = ltN = ltTbt = 0;
  }

  function encodeChunk(maxB: number): string | null {
    if (!rN) return null;
    const bMs = rTs[rH]!, ev: Array<Array<number | string>> = [];
    let bytes = bLen(J(sid + bid)) + 100, n = 0;
    while (n < rN && n < 128) {
      const i = (rH + n) & 255, e = rExt[i];
      const t: Array<number | string> = [X(0, R(rTs[i]! - bMs)), rCode[i]!, rFl[i]!, rI1[i]!, rI2[i]!, R(rF1[i]! * 1e3) / 1e3];
      if (e != null) t.push(e);
      let b = bLen(J(t)) + 1;
      if (!n && bytes + b > maxB && e != null) {
        let cap = X(16, ((maxB - bytes - 64) / 3) | 0);
        do { t[6] = e.slice(0, cap); b = bLen(J(t)) + 1; cap = (cap * 3) >> 2; } while (cap > 0 && bytes + b > maxB);
      }
      if (n && bytes + b > maxB) break;
      ev.push(t); bytes += b; n++;
    }
    for (let i = 0; i < n; i++) { rExt[rH] = null; rH = (rH + 1) & 255; }
    rN -= n;
    const out = J({ v: 2, sid, bid, t0: R(epoch0 + bMs), seq: ++seq, tier, mob, drop, ev });
    drop = 0; return out;
  }

  async function send(str: string, beacon: boolean): Promise<void> {
    if (o.transport) { const r = await o.transport(str, beacon); if (r?.cfgHeader) applyConfigHeader(r.cfgHeader); return; }
    try { if (!G.window || G.window.location?.protocol === 'file:') return; } catch { return; }
    if (beacon) try { if (G.navigator?.sendBeacon?.(ep, str)) return; } catch { /* fallback */ }
    if (!fn(G.fetch) || (!beacon && dn() < backoff)) return;
    const fail = () => { backoff = dn() + M(3e5, 3e4 * (1 << M(4, failN++))); if (failN >= 3 && cMode === 'full') cMode = 'err-only'; };
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      let body: string | ArrayBuffer = str;
      if (!beacon && str.length >= 2048 && fn(G.CompressionStream)) {
        body = await new Response(new Blob([str]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
        headers['Content-Encoding'] = 'gzip';
      }
      const res = await fetch(ep, { method: 'POST', headers, body, keepalive: beacon });
      applyConfigHeader(res.headers?.get?.('x-telemetry-cfg'));
      if (res.status === 429 || res.status >= 500) fail(); else failN = backoff = 0;
    } catch { fail(); }
  }

  function flush(beacon = false): void {
    clr(tm[0]!); clr(tm[1]!); tm[0] = tm[1] = idleQ = 0;
    if (beacon) { flushVitals(); flushFrameWindow(); }
    const c = encodeChunk(beacon ? MAX_BEACON_BYTES : 49152);
    if (c) void send(c, beacon);
    if (!beacon && rN) tm[0] = st(() => { tm[0] = 0; scheduleIdle(); }, cFlush);
  }

  const scheduleIdle = () => {
    if (idleQ || cKill || !rN) return;
    idleQ = 1;
    const go = () => { if (!idleQ) return; idleQ = 0; flush(false); };
    const ric = G.requestIdleCallback;
    if (fn(ric)) ric((d) => (d.timeRemaining() > 4 || d.didTimeout ? go() : ((idleQ = 0), scheduleIdle())), { timeout: 5e3 });
    else st(go, 0);
  };

  function captureError(kind: number, err: unknown, src = '', line = 0, col = 0): void {
    if (cKill || errSent >= cErrCap) return;
    const e = (err || 0) as { message?: unknown; stack?: unknown; name?: unknown };
    const msg = scrub(e.message || String(err || 'Unknown'), 240), stack = scrub(e.stack || '', 720, true), source = scrub(src, 140);
    if (RE_NOISE.test(`${msg}\n${source}\n${stack}`)) return;
    const fp = errorFingerprint(msg, stack, source), t = dn();
    if (t - (errSeen.get(fp) || 0) < 5e3) return;
    errSeen.set(fp, t); errSent++; rates[2] = 100;
    emit(600, kind, scene, errSent, J({ fp, msg, name: scrub(e.name, 40) || 'Error', src: source, line: line | 0, col: col | 0, stack, bc: snapBc(), bid }), 5);
  }

  const addEv = (t: EventTarget | null | undefined, ev: string, cb: EventListener, opt?: boolean | AddEventListenerOptions) => {
    const off = () => t?.removeEventListener(ev, cb, opt);
    if (t) { t.addEventListener(ev, cb, opt); offs.push(off); }
    return off;
  };

  const w0 = G.window;
  if (o.autoAttach !== false && w0) {
    if (fn(G.PerformanceObserver)) {
      vTtfb = (P?.getEntriesByType?.('navigation')?.[0] as { responseStart?: number } | undefined)?.responseStart || 0;
      const kinds: Record<string, number> = { img: 1, audio: 2, script: 3, link: 4 };
      const po = (type: string, cb: (e: PerformanceEntry & { hadRecentInput?: boolean; value?: number; initiatorType?: string; transferSize?: number; decodedBodySize?: number }) => void, ex?: Record<string, unknown>) => {
        try { const p = new PerformanceObserver((l) => l.getEntries().forEach(cb)); p.observe({ type, buffered: true, ...ex } as PerformanceObserverInit); offs.push(() => p.disconnect()); } catch { /* */ }
      };
      po('paint', (e) => { if (e.name[6] === 'c') vFcp = e.startTime; });
      po('largest-contentful-paint', (e) => { vLcp = e.startTime; });
      po('layout-shift', (e) => { if (!e.hadRecentInput) vCls += e.value || 0; });
      po('event', (e) => { if (e.duration > vInp) vInp = e.duration; }, { durationThreshold: 40 });
      po('longtask', (e) => { ltN++; if (e.duration > 50) ltTbt += e.duration - 50; });
      po('resource', (e) => {
        const k = kinds[e.initiatorType || ''] || 5, d = e.duration;
        let a = resAgg.get(k); if (!a) resAgg.set(k, (a = [0, 0, 0, 0, 0]));
        a[0]++; if (d > 1500) a[1]++; if (!e.transferSize && (e.decodedBodySize || 0) > 0) a[2]++; a[3] += e.transferSize || 0; if (d > a[4]) a[4] = d;
      });
    }
    if (o.autoAttachErrors !== false) {
      addEv(w0, 'error', (ev) => { const e = ev as ErrorEvent; captureError(1, e.error || { message: e.message }, e.filename, e.lineno, e.colno); });
      addEv(w0, 'unhandledrejection', (ev) => { const r = (ev as PromiseRejectionEvent).reason; captureError(2, r instanceof Error ? r : { message: String(r) }); });
    }
    addEv(G.document, 'visibilitychange', () => { if (!vis()) flush(true); });
    addEv(w0, 'pagehide', () => flush(true));
    tm[2] = st(() => { if (vis()) flushFrameWindow(); }, 3e4, 1);
    tm[3] = st(() => { const d = G.document; if (vis() && d && !(d.getElementById?.('root') || d.body)?.childElementCount) emit(601, 0, 0, 8, J({ fp: errorFingerprint('white_screen'), bid }), 1); flushVitals(); }, 8e3);
  }

  function bind(emitter: EventBusLike, rules: readonly DeclarativeRule[]): () => void {
    const u = rules.map((r) => emitter.on(r.on, (d) => {
      if (cKill) return;
      if (r.bc) pushBreadcrumb(r.bc, fn(r.bcMsg) ? r.bcMsg(d) : r.on);
      if (r.scene !== undefined) scene = fn(r.scene) ? r.scene(d) : r.scene;
      const m = r.map ? r.map(d) : undefined;
      if (m !== false) emit(r.code, m?.i1 || 0, m?.i2 || 0, m?.f1 || 0, m?.ext ? J(m.ext) : null, r.flags || 0);
    })).filter(fn);
    const off = () => u.forEach((f) => f()); offs.push(off); return off;
  }

  function bindDom(root: EventTarget | null | undefined = G.document): () => void {
    return addEv(root, 'click', (e) => {
      const el = (e.target as Element | null)?.closest?.('[data-t]');
      if (el) { const p = (el.getAttribute('data-t') || '').split(':'); if (+p[0]! > 0) emit(+p[0]!, +p[1]! || 0, +p[2]! || 0); }
    }, { passive: true, capture: true });
  }

  return {
    emit, onFrame, profileOp, pushBreadcrumb, snapshotBreadcrumbs: snapBc, captureError,
    bind, bindDom, flush, flushFrameWindow, applyConfigHeader, killSwitch,
    setScene: (s) => { scene = s | 0; },
    setBuildId: (b) => { bid = scrub(b, 32) || 'unknown'; },
    setPerfTier: (t, m) => { tier = t; if (m !== undefined) mob = m ? 1 : 0; },
    getStats: () => ({ sid, bid, queued: rN, dropped: drop, frames: fN, errSent, mode: cMode, kill: cKill, rates: [...rates] }),
    destroy() { if (!cKill) { flush(true); killSwitch(); } },
  };
}
