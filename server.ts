import crypto from 'crypto';
import dns from 'dns/promises';
import express from 'express';
import type { Request, Response } from 'express';
import net from 'net';
import path from 'path';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { createMyXtreamRouter } from './myXtreamRouter.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 500;
const MAX_API_BYTES = 30 * 1024 * 1024;
const MAX_M3U_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const USER_AGENT = 'IPTVSmarters/1.0 KurdTV-Player/1.0';
const TOKEN_SECRET = process.env.STREAM_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

interface XtreamSession {
  id: string;
  baseUrl: string;
  username: string;
  password: string;
  allowedHosts: Set<string>;
  createdAt: number;
  lastUsedAt: number;
}

const sessions = new Map<string, XtreamSession>();

function pruneSessions() {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.lastUsedAt > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
  while (sessions.size > MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
}

function getOrCreateSession(
  existingToken: string | undefined,
  baseUrl: string,
  username: string,
  password: string
): XtreamSession {
  pruneSessions();
  if (existingToken) {
    const existing = sessions.get(existingToken);
    if (
      existing &&
      existing.baseUrl === baseUrl &&
      existing.username === username &&
      existing.password === password
    ) {
      existing.lastUsedAt = Date.now();
      return existing;
    }
  }
  const id = crypto.randomBytes(24).toString('base64url');
  const parsed = new URL(baseUrl);
  const now = Date.now();
  const session: XtreamSession = {
    id,
    baseUrl,
    username,
    password,
    allowedHosts: new Set([parsed.hostname.toLowerCase()]),
    createdAt: now,
    lastUsedAt: now,
  };
  sessions.set(id, session);
  return session;
}

function getAnonymousSession(existingToken?: string): XtreamSession {
  pruneSessions();
  if (existingToken) {
    const existing = sessions.get(existingToken);
    if (existing) {
      existing.lastUsedAt = Date.now();
      return existing;
    }
  }
  const id = crypto.randomBytes(24).toString('base64url');
  const now = Date.now();
  const session: XtreamSession = {
    id,
    baseUrl: '',
    username: '',
    password: '',
    allowedHosts: new Set(),
    createdAt: now,
    lastUsedAt: now,
  };
  sessions.set(id, session);
  return session;
}

function getSession(token: string | undefined): XtreamSession | null {
  if (!token || typeof token !== 'string') return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (Date.now() - session.lastUsedAt > SESSION_TTL_MS) {
    sessions.delete(token);
    return null;
  }
  session.lastUsedAt = Date.now();
  return session;
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && parts[2] === 2) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
    return true;
  }
  if (normalized.startsWith('ff')) return true;
  if (normalized.startsWith('::ffff:')) {
    const v4 = normalized.slice(7);
    if (net.isIPv4(v4)) return isPrivateIPv4(v4);
  }
  return false;
}

function isBlockedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true;
}

function stripInvisibleChars(raw: string): string {
  return raw.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').trim();
}

function normalizeServerBaseUrl(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  let candidate = stripInvisibleChars(raw);
  if (!candidate) return null;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `http://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;

    // Auto-fix common port/protocol mistakes (e.g. https://host:80 -> http://host, http://host:443 -> https://host)
    if (parsed.protocol === 'https:' && parsed.port === '80') {
      parsed.protocol = 'http:';
      parsed.port = '';
    } else if (parsed.protocol === 'http:' && parsed.port === '443') {
      parsed.protocol = 'https:';
      parsed.port = '';
    }

    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    let pathName = parsed.pathname.replace(/\/+$/, '');
    pathName = pathName.replace(/\/(player_api\.php|get\.php|xmltv\.php)$/i, '');
    parsed.pathname = pathName;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function getCandidateServerUrls(baseUrl: string): string[] {
  const candidates: string[] = [baseUrl];
  try {
    const parsed = new URL(baseUrl);
    const hasCustomPort = Boolean(parsed.port && parsed.port !== '80' && parsed.port !== '443');
    const pathPart = parsed.pathname.replace(/\/+$/, '');

    // Opposite protocol with same port (if custom port like 8080/8443/2095)
    if (hasCustomPort) {
      const altProto = parsed.protocol === 'https:' ? 'http:' : 'https:';
      candidates.push(`${altProto}//${parsed.hostname}:${parsed.port}${pathPart}`);
    } else {
      const altProto = parsed.protocol === 'https:' ? 'http:' : 'https:';
      candidates.push(`${altProto}//${parsed.hostname}${pathPart}`);
    }
    // Also try default https / http without port if a custom port was supplied
    if (hasCustomPort) {
      candidates.push(`https://${parsed.hostname}${pathPart}`);
      candidates.push(`http://${parsed.hostname}${pathPart}`);
    }
  } catch {
    // keep primary candidate only
  }
  return Array.from(new Set(candidates));
}

function formatFetchError(err: unknown): string {
  if (!(err instanceof Error)) {
    return 'نەتوانرا پەیوەندی بە سێرڤەرەوە بکرێت.';
  }
  const msg = err.message || '';
  const cause = (err as { cause?: { code?: string; message?: string } }).cause;
  const code = cause?.code || '';

  if (err.name === 'AbortError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') {
    return 'کاتی پەیوەندیکردن بە سێرڤەر تەواو بوو. تکایە دووبارە هەوڵ بدەرەوە.';
  }
  if (code === 'ENOTFOUND' || msg.includes('ENOTFOUND')) {
    return 'ناونیشانی سێرڤەر نەدۆزرایەوە. تکایە بەستەرەکە بپشکنە.';
  }
  if (code === 'ECONNREFUSED' || msg.includes('ECONNREFUSED')) {
    return 'سێرڤەر پەیوەندییەکەی ڕەتکردەوە. پۆرت یان پرۆتۆکۆڵی http/https بپشکنە.';
  }
  if (code.includes('SSL') || code.includes('TLS') || code.includes('CERT') || msg.toLowerCase().includes('ssl')) {
    return 'کێشەی SSL/HTTPS هەیە. تکایە لەبری https:// بنووسە http://';
  }
  if (msg.toLowerCase() === 'fetch failed') {
    return 'نەتوانرا پەیوەندی بە سێرڤەرەوە بکرێت. تکایە پرۆتۆکۆڵی http:// و ناونیشانەکە بپشکنە.';
  }
  return msg;
}

async function validatePublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('بەستەری سێرڤەر هەڵەیە.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('تەنها پرۆتۆکۆڵی http و https ڕێگەپێدراوە.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('ئەم ناونیشانە ڕێگەپێدراو نییە.');
  }

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('ناونیشانی تۆڕی ناوخۆیی ڕێگەپێدراو نییە.');
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (!records.length) {
    throw new Error('سێرڤەر نەدۆزرایەوە.');
  }
  for (const record of records) {
    if (isBlockedIp(record.address)) {
      throw new Error('ناونیشانی تۆڕی ناوخۆیی ڕێگەپێدراو نییە.');
    }
  }
  return parsed;
}

async function safeFetch(
  rawUrl: string,
  options: {
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxRedirects?: number;
    onRedirectHost?: (host: string) => void;
  } = {}
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  const maxRedirects = options.maxRedirects ?? 5;
  const timeoutMs = options.timeoutMs ?? 15000;
  let currentUrl = rawUrl;

  for (let i = 0; i <= maxRedirects; i++) {
    const validated = await validatePublicHttpUrl(currentUrl);
    if (options.onRedirectHost) {
      options.onRedirectHost(validated.hostname.toLowerCase());
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(validated.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: '*/*',
          ...(options.headers || {}),
        },
      });
      clearTimeout(timer);

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          return { response, finalUrl: validated.toString() };
        }
        try {
          await response.body?.cancel();
        } catch {
          // ignore cancel errors
        }
        currentUrl = new URL(location, validated.toString()).toString();
        continue;
      }

      return { response, finalUrl: validated.toString() };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }
  throw new Error('ژمارەی گواستنەوەکانی سێرڤەر زۆر بوو.');
}

async function readTextWithLimit(response: globalThis.Response, maxBytes: number): Promise<string> {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > maxBytes) {
    throw new Error('قەبارەی داتاکە لە سنووری ڕێگەپێدراو زیاترە.');
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const txt = await response.text();
    if (Buffer.byteLength(txt, 'utf8') > maxBytes) {
      throw new Error('قەبارەی داتاکە لە سنووری ڕێگەپێدراو زیاترە.');
    }
    return txt;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('قەبارەی داتاکە لە سنووری ڕێگەپێدراو زیاترە.');
      }
      chunks.push(Buffer.from(value));
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

function signStreamTarget(sessionId: string, targetUrl: string): string {
  const payload = Buffer.from(JSON.stringify({ s: sessionId, u: targetUrl }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyStreamTarget(token: string, expectedSessionId?: string): { sessionId: string; url: string } | null {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { s?: string; u?: string };
    if (!parsed.s || !parsed.u) return null;
    if (expectedSessionId && parsed.s !== expectedSessionId) return null;
    return { sessionId: parsed.s, url: parsed.u };
  } catch {
    return null;
  }
}

function rewriteM3u8(content: string, finalUrl: string, sessionId: string): string {
  const lines = content.split(/\r?\n/);
  const rewritten = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (_match, rawUri: string) => {
        try {
          const resolved = new URL(rawUri, finalUrl).toString();
          const token = signStreamTarget(sessionId, resolved);
          return `URI="/api/xtream/segment?t=${encodeURIComponent(token)}"`;
        } catch {
          return _match;
        }
      });
    }
    try {
      const resolved = new URL(trimmed, finalUrl).toString();
      const token = signStreamTarget(sessionId, resolved);
      return `/api/xtream/segment?t=${encodeURIComponent(token)}`;
    } catch {
      return line;
    }
  });
  return rewritten.join('\n');
}

async function proxyStreamRequest(
  req: Request,
  res: Response,
  upstreamUrl: string,
  session: XtreamSession
) {
  try {
    const forwardHeaders: Record<string, string> = {};
    if (typeof req.headers.range === 'string') {
      forwardHeaders.Range = req.headers.range;
    }

    const { response, finalUrl } = await safeFetch(upstreamUrl, {
      headers: forwardHeaders,
      timeoutMs: 25000,
      maxRedirects: 6,
      onRedirectHost: (host) => session.allowedHosts.add(host),
    });

    if (!response.ok && response.status !== 206) {
      res.status(response.status === 404 ? 404 : 502).json({
        error: `سێرڤەری پەخش وەڵامی نەدایەوە (${response.status}).`,
      });
      return;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isPlaylist =
      contentType.includes('mpegurl') ||
      contentType.includes('x-mpegurl') ||
      finalUrl.split('?')[0].toLowerCase().endsWith('.m3u8');

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (isPlaylist) {
      const text = await readTextWithLimit(response, 5 * 1024 * 1024);
      const rewritten = rewriteM3u8(text, finalUrl, session.id);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.status(200).send(rewritten);
      return;
    }

    res.status(response.status);
    if (contentType) res.setHeader('Content-Type', contentType);
    else res.setHeader('Content-Type', 'video/mp2t');

    const contentLength = response.headers.get('content-length');
    const contentRange = response.headers.get('content-range');
    const acceptRanges = response.headers.get('accept-ranges');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    if (contentRange) res.setHeader('Content-Range', contentRange);
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

    if (!response.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(response.body as unknown as import('stream/web').ReadableStream);
    req.on('close', () => {
      nodeStream.destroy();
    });
    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).end();
      } else {
        res.end();
      }
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({ error: formatFetchError(err) });
    }
  }
}

function parseXtreamCredentials(body: unknown): {
  baseUrl: string;
  username: string;
  password: string;
  sessionToken?: string;
} {
  if (!body || typeof body !== 'object') {
    throw new Error('زانیارییەکانی Xtream ناتەواون.');
  }
  const obj = body as Record<string, unknown>;
  const sessionToken = typeof obj.sessionToken === 'string' ? obj.sessionToken.trim() : undefined;

  if (sessionToken && (!obj.serverUrl || !obj.username || !obj.password)) {
    const existing = getSession(sessionToken);
    if (existing && existing.baseUrl) {
      return {
        baseUrl: existing.baseUrl,
        username: existing.username,
        password: existing.password,
        sessionToken: existing.id,
      };
    }
  }

  const baseUrl = normalizeServerBaseUrl(typeof obj.serverUrl === 'string' ? obj.serverUrl : '');
  const username = stripInvisibleChars(typeof obj.username === 'string' ? obj.username : '');
  const password = stripInvisibleChars(typeof obj.password === 'string' ? obj.password : '');

  if (!baseUrl) {
    throw new Error('تکایە ناونیشانی سێرڤەر (URL) بە دروستی بنووسە.');
  }
  if (!username || !password) {
    throw new Error('تکایە ناوی بەکارهێنەر و وشەی نهێنی بنووسە.');
  }
  return { baseUrl, username, password, sessionToken };
}

function buildPlayerApiUrl(baseUrl: string, username: string, password: string, action?: string, extra?: Record<string, string>): string {
  const url = new URL(`${baseUrl}/player_api.php`);
  url.searchParams.set('username', username);
  url.searchParams.set('password', password);
  if (action) url.searchParams.set('action', action);
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      url.searchParams.set(k, v);
    }
  }
  return url.toString();
}

async function fetchXtreamJson(url: string): Promise<unknown> {
  const { response } = await safeFetch(url, { timeoutMs: 20000 });
  if (!response.ok) {
    throw new Error(`سێرڤەری Xtream هەڵەی گەڕاندەوە (${response.status}).`);
  }
  const text = await readTextWithLimit(response, MAX_API_BYTES);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('سێرڤەر وەڵامێکی دروستی Xtream ـی نەگەڕاندەوە.');
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/xtream/connect', async (req: Request, res: Response) => {
    try {
      const { baseUrl, username, password, sessionToken } = parseXtreamCredentials(req.body);
      const candidates = getCandidateServerUrls(baseUrl);

      let workingBaseUrl = baseUrl;
      let data: {
        user_info?: Record<string, unknown>;
        server_info?: Record<string, unknown>;
      } | null = null;
      let lastError: unknown = null;

      for (const candidate of candidates) {
        try {
          await validatePublicHttpUrl(candidate);
          const apiUrl = buildPlayerApiUrl(candidate, username, password);
          const result = (await fetchXtreamJson(apiUrl)) as {
            user_info?: Record<string, unknown>;
            server_info?: Record<string, unknown>;
          };
          workingBaseUrl = candidate;
          data = result;
          break;
        } catch (err) {
          lastError = err;
          // If it's an SSRF/block error, stop immediately without trying alternatives
          const msg = err instanceof Error ? err.message : '';
          if (msg.includes('ڕێگەپێدراو نییە')) {
            throw err;
          }
        }
      }

      if (!data) {
        throw lastError || new Error('نەتوانرا پەیوەندی بە سێرڤەرەوە بکرێت.');
      }

      const userInfo = data?.user_info;
      if (!userInfo || Number(userInfo.auth) === 0) {
        res.status(401).json({
          error: 'ناوی بەکارهێنەر یان وشەی نهێنی هەڵەیە، یان هەژمارەکە ناچالاکە.',
        });
        return;
      }

      const session = getOrCreateSession(sessionToken, workingBaseUrl, username, password);

      res.json({
        sessionToken: session.id,
        normalizedServerUrl: workingBaseUrl,
        userInfo: {
          username: String(userInfo.username || username),
          status: String(userInfo.status || 'Unknown'),
          expDate: userInfo.exp_date ? String(userInfo.exp_date) : null,
          activeCons: String(userInfo.active_cons ?? '0'),
          maxConnections: String(userInfo.max_connections ?? '1'),
          isTrial: String(userInfo.is_trial ?? '0') === '1',
          allowedOutputFormats: Array.isArray(userInfo.allowed_output_formats)
            ? userInfo.allowed_output_formats.map(String)
            : ['m3u8', 'ts'],
        },
        serverInfo: {
          url: String(data.server_info?.url || ''),
          port: String(data.server_info?.port || ''),
          httpsPort: String(data.server_info?.https_port || ''),
          timezone: String(data.server_info?.timezone || ''),
          serverProtocol: String(data.server_info?.server_protocol || 'http'),
        },
      });
    } catch (err) {
      res.status(400).json({ error: formatFetchError(err) });
    }
  });

  app.post('/api/xtream/catalog', async (req: Request, res: Response) => {
    try {
      const { baseUrl, username, password, sessionToken } = parseXtreamCredentials(req.body);
      const rawType = (req.body as { type?: string }).type;
      const type = rawType === 'vod' || rawType === 'series' ? rawType : 'live';
      const session = getOrCreateSession(sessionToken, baseUrl, username, password);

      const catAction =
        type === 'live'
          ? 'get_live_categories'
          : type === 'vod'
            ? 'get_vod_categories'
            : 'get_series_categories';
      const streamAction =
        type === 'live'
          ? 'get_live_streams'
          : type === 'vod'
            ? 'get_vod_streams'
            : 'get_series';

      const [categoriesRaw, itemsRaw] = await Promise.all([
        fetchXtreamJson(buildPlayerApiUrl(baseUrl, username, password, catAction)),
        fetchXtreamJson(buildPlayerApiUrl(baseUrl, username, password, streamAction)),
      ]);

      const categories = Array.isArray(categoriesRaw) ? categoriesRaw : [];
      const items = Array.isArray(itemsRaw) ? itemsRaw : [];

      res.json({
        sessionToken: session.id,
        type,
        categories,
        items,
      });
    } catch (err) {
      res.status(400).json({ error: formatFetchError(err) });
    }
  });

  app.post('/api/xtream/epg', async (req: Request, res: Response) => {
    try {
      const { baseUrl, username, password } = parseXtreamCredentials(req.body);
      const streamId = String((req.body as { streamId?: string | number }).streamId || '').trim();
      if (!/^\d+$/.test(streamId)) {
        res.status(400).json({ error: 'ناسنامەی کەناڵ هەڵەیە.' });
        return;
      }
      const data = await fetchXtreamJson(
        buildPlayerApiUrl(baseUrl, username, password, 'get_short_epg', {
          stream_id: streamId,
          limit: '6',
        })
      );
      const listings =
        data && typeof data === 'object' && Array.isArray((data as { epg_listings?: unknown[] }).epg_listings)
          ? (data as { epg_listings: unknown[] }).epg_listings
          : [];
      res.json({ listings });
    } catch {
      res.json({ listings: [] });
    }
  });

  app.post('/api/xtream/series-info', async (req: Request, res: Response) => {
    try {
      const { baseUrl, username, password } = parseXtreamCredentials(req.body);
      const seriesId = String((req.body as { seriesId?: string | number }).seriesId || '').trim();
      if (!/^\d+$/.test(seriesId)) {
        res.status(400).json({ error: 'ناسنامەی زنجیرە هەڵەیە.' });
        return;
      }
      const data = await fetchXtreamJson(
        buildPlayerApiUrl(baseUrl, username, password, 'get_series_info', {
          series_id: seriesId,
        })
      );
      res.json({ data });
    } catch (err) {
      res.status(400).json({ error: formatFetchError(err) });
    }
  });

  app.post('/api/xtream/m3u', async (req: Request, res: Response) => {
    try {
      const rawUrl = stripInvisibleChars(String((req.body as { url?: string }).url || ''));
      if (!rawUrl) {
        res.status(400).json({ error: 'تکایە بەستەری M3U بنووسە.' });
        return;
      }
      const normalizedM3u = normalizeServerBaseUrl(rawUrl) ? rawUrl.replace(/^https:\/\/([^/]+):80(\/|$)/i, 'http://$1$2') : rawUrl;
      await validatePublicHttpUrl(normalizedM3u);
      const { response } = await safeFetch(normalizedM3u, { timeoutMs: 20000 });
      if (!response.ok) {
        res.status(502).json({ error: `نەتوانرا فایلی M3U بهێنرێت (${response.status}).` });
        return;
      }
      const text = await readTextWithLimit(response, MAX_M3U_BYTES);
      const session = getAnonymousSession((req.body as { sessionToken?: string }).sessionToken);
      res.json({ sessionToken: session.id, content: text });
    } catch (err) {
      res.status(400).json({ error: formatFetchError(err) });
    }
  });

  app.post('/api/xtream/register-stream', async (req: Request, res: Response) => {
    try {
      const body = req.body as { url?: string; sessionToken?: string };
      const rawUrl = String(body.url || '').trim();
      const validated = await validatePublicHttpUrl(rawUrl);
      const session = getAnonymousSession(body.sessionToken);
      session.allowedHosts.add(validated.hostname.toLowerCase());
      const token = signStreamTarget(session.id, validated.toString());
      res.json({
        sessionToken: session.id,
        playUrl: `/api/xtream/segment?t=${encodeURIComponent(token)}`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'بەستەری پەخش هەڵەیە.';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/xtream/play/:sessionToken/:kind/:idExt', async (req: Request, res: Response) => {
    const session = getSession(req.params.sessionToken);
    if (!session || !session.baseUrl) {
      res.status(401).json({ error: 'پەیوەندیی سێرڤەر بەسەرچووە، تکایە دووبارە پەیوەندی بکەرەوە.' });
      return;
    }
    const kind = req.params.kind;
    if (kind !== 'live' && kind !== 'movie' && kind !== 'series') {
      res.status(400).json({ error: 'جۆری پەخش هەڵەیە.' });
      return;
    }
    const idExt = req.params.idExt;
    if (!/^[a-zA-Z0-9._-]+$/.test(idExt)) {
      res.status(400).json({ error: 'ناسنامەی پەخش هەڵەیە.' });
      return;
    }
    const upstreamUrl = `${session.baseUrl}/${kind}/${encodeURIComponent(session.username)}/${encodeURIComponent(session.password)}/${encodeURIComponent(idExt)}`;
    await proxyStreamRequest(req, res, upstreamUrl, session);
  });

  app.get('/api/xtream/segment', async (req: Request, res: Response) => {
    const token = typeof req.query.t === 'string' ? req.query.t : '';
    const verified = verifyStreamTarget(token);
    if (!verified) {
      res.status(403).json({ error: 'ڕێگەپێدانی پەخش هەڵەیە.' });
      return;
    }
    const session = getSession(verified.sessionId);
    if (!session) {
      res.status(401).json({ error: 'پەیوەندی بەسەرچووە.' });
      return;
    }
    await proxyStreamRequest(req, res, verified.url, session);
  });

  app.get('/api/xtream/image', async (req: Request, res: Response) => {
    const encoded = typeof req.query.u === 'string' ? req.query.u : '';
    if (!encoded) {
      res.status(400).end();
      return;
    }
    let decodedUrl = '';
    try {
      decodedUrl = Buffer.from(encoded, 'base64url').toString('utf8');
      await validatePublicHttpUrl(decodedUrl);
      const { response } = await safeFetch(decodedUrl, { timeoutMs: 8000, maxRedirects: 3 });
      if (!response.ok) {
        res.status(404).end();
        return;
      }
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/')) {
        res.status(415).end();
        return;
      }
      const contentLength = Number(response.headers.get('content-length') || 0);
      if (contentLength > MAX_IMAGE_BYTES) {
        res.status(413).end();
        return;
      }
      const arr = await response.arrayBuffer();
      if (arr.byteLength > MAX_IMAGE_BYTES) {
        res.status(413).end();
        return;
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(Buffer.from(arr));
    } catch {
      res.status(404).end();
    }
  });

  const { panelRouter, xtreamServerRouter } = createMyXtreamRouter({
    normalizeServerBaseUrl,
    getCandidateServerUrls,
    validatePublicHttpUrl,
    fetchXtreamJson,
    fetchM3uText: async (rawUrl: string) => {
      const normalizedM3u = normalizeServerBaseUrl(rawUrl)
        ? rawUrl.replace(/^https:\/\/([^/]+):80(\/|$)/i, 'http://$1$2')
        : rawUrl;
      await validatePublicHttpUrl(normalizedM3u);
      const { response } = await safeFetch(normalizedM3u, { timeoutMs: 20000 });
      if (!response.ok) {
        throw new Error(`نەتوانرا فایلی M3U بهێنرێت (${response.status}).`);
      }
      return readTextWithLimit(response, MAX_M3U_BYTES);
    },
    buildPlayerApiUrl,
    formatFetchError,
    createUpstreamSession: (baseUrl, username, password) => {
      for (const existing of sessions.values()) {
        if (
          existing.baseUrl === baseUrl &&
          existing.username === username &&
          existing.password === password &&
          Date.now() - existing.lastUsedAt <= SESSION_TTL_MS
        ) {
          existing.lastUsedAt = Date.now();
          return existing.id;
        }
      }
      return getOrCreateSession(undefined, baseUrl, username, password).id;
    },
  });
  app.use('/api/my-xtream', express.json({ limit: '5mb' }), panelRouter);
  app.use(xtreamServerRouter);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`IBO iptv server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
