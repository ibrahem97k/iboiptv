import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response, Router } from 'express';
import fs from 'fs';
import path from 'path';

export type SubscriptionPlan =
  | '1_day'
  | '1_month'
  | '3_months'
  | '6_months'
  | '1_year'
  | 'custom'
  | 'unlimited';

export interface MyCategory {
  id: number;
  name: string;
  type: 'live' | 'vod';
  createdAt: number;
}

export interface MyChannel {
  id: number;
  num: number;
  name: string;
  url: string;
  logo: string;
  categoryId: number;
  type: 'live' | 'vod';
  containerExtension: string;
  createdAt: number;
}

export interface MyAccount {
  id: number;
  label: string;
  username: string;
  passwordHash: string;
  active: boolean;
  expDate: number | null; // unix seconds or null for unlimited
  maxConnections: number;
  createdAt: number;
}

export interface ActivationCode {
  id: number;
  code: string;
  plan: SubscriptionPlan;
  durationDays?: number | null;
  customExpiresAt?: number | null; // unix seconds set explicitly by admin
  label: string;
  status: 'unused' | 'active' | 'disabled';
  boundDeviceId: string | null;
  createdAt: number;
  activatedAt: number | null;
  expiresAt: number | null; // unix seconds or null for unlimited
  upstreamSource?: UpstreamSourceMeta | null;
}

export interface UpstreamSourceMeta {
  label: string;
  serverUrl: string;
  username: string;
  passwordEnc?: string | null;
  updatedAt: number;
}

export interface UpstreamSourceDeps {
  normalizeServerBaseUrl: (raw: string) => string | null;
  getCandidateServerUrls: (baseUrl: string) => string[];
  validatePublicHttpUrl: (rawUrl: string) => Promise<URL>;
  fetchXtreamJson: (url: string) => Promise<unknown>;
  fetchM3uText?: (url: string) => Promise<string>;
  buildPlayerApiUrl: (
    baseUrl: string,
    username: string,
    password: string,
    action?: string,
    extra?: Record<string, string>
  ) => string;
  createUpstreamSession: (baseUrl: string, username: string, password: string) => string;
  formatFetchError: (err: unknown) => string;
}

interface ResolvedUpstreamCreds {
  label: string;
  serverUrl: string;
  username: string;
  password: string;
  updatedAt: number;
  fromEnv: boolean;
  persistent: boolean;
}

interface StoreData {
  adminUsername: string | null;
  adminPasswordHash: string | null;
  upstreamSource: UpstreamSourceMeta | null;
  nextCategoryId: number;
  nextChannelId: number;
  nextAccountId: number;
  nextActivationId: number;
  categories: MyCategory[];
  channels: MyChannel[];
  accounts: MyAccount[];
  activationCodes: ActivationCode[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'my-xtream.json');
const ADMIN_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CATEGORIES = 200;
const MAX_CHANNELS = 5000;
const MAX_ACCOUNTS = 200;
const MAX_ACTIVATION_CODES = 2000;

export const PLAN_DURATION_SECONDS: Record<SubscriptionPlan, number | null> = {
  '1_day': 86400,
  '1_month': 30 * 86400,
  '3_months': 90 * 86400,
  '6_months': 180 * 86400,
  '1_year': 365 * 86400,
  custom: null,
  unlimited: null,
};

const adminSessions = new Map<string, { username: string; expiresAt: number }>();

function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(plain: string, storedHash: string): boolean {
  if (!plain || !storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(plain, salt, 64);
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const UPSTREAM_KEY_PATH = path.join(DATA_DIR, '.upstream.key');

function getUpstreamEncryptionKey(): { key: Buffer; envBacked: boolean } {
  const secret = (process.env.STREAM_TOKEN_SECRET || '').trim();
  if (secret) {
    return {
      key: crypto.createHash('sha256').update(`ibo-upstream:${secret}`).digest(),
      envBacked: true,
    };
  }
  try {
    if (fs.existsSync(UPSTREAM_KEY_PATH)) {
      const hex = fs.readFileSync(UPSTREAM_KEY_PATH, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        return { key: Buffer.from(hex, 'hex'), envBacked: false };
      }
    }
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(UPSTREAM_KEY_PATH, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    return { key: generated, envBacked: false };
  } catch {
    return {
      key: crypto.createHash('sha256').update(`ibo-upstream-fallback:${process.cwd()}`).digest(),
      envBacked: false,
    };
  }
}

function encryptUpstreamPassword(plain: string): string | null {
  if (!plain) return null;
  const { key } = getUpstreamEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

function decryptUpstreamPassword(blob: string | null | undefined): string | null {
  if (!blob) return null;
  const parts = blob.split('.');
  if (parts.length !== 3) return null;
  const { key } = getUpstreamEncryptionKey();
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const enc = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function extractXtreamCredsFromUrl(rawUrl: string): {
  serverUrl: string;
  username?: string;
  password?: string;
} {
  const cleaned = stripInvisibleChars(rawUrl);
  try {
    const parsed = new URL(cleaned);
    const u = parsed.searchParams.get('username')?.trim() || '';
    const p = parsed.searchParams.get('password')?.trim() || '';
    const origin = parsed.origin;
    if (u || p) {
      return {
        serverUrl: origin,
        username: u || undefined,
        password: p || undefined,
      };
    }
  } catch {
    // ignore malformed URL; normalized later
  }
  return { serverUrl: cleaned };
}

function defaultStore(): StoreData {
  return {
    adminUsername: null,
    adminPasswordHash: null,
    upstreamSource: null,
    nextCategoryId: 2,
    nextChannelId: 1,
    nextAccountId: 1,
    nextActivationId: 1,
    categories: [
      { id: 1, name: 'کەناڵە گشتییەکان', type: 'live', createdAt: Date.now() },
    ],
    channels: [],
    accounts: [],
    activationCodes: [],
  };
}

let store: StoreData = loadStore();
let runtimeUpstreamSource: {
  label: string;
  serverUrl: string;
  username: string;
  password: string;
  updatedAt: number;
} | null = null;
const runtimeDeviceUpstreams = new Map<
  number,
  {
    label: string;
    serverUrl: string;
    username: string;
    password: string;
    updatedAt: number;
  }
>();

const UPSTREAM_CACHE_TTL_MS = 60 * 1000;
const upstreamCatalogCache = new Map<
  string,
  { expiresAt: number; categories: unknown[]; items: unknown[] }
>();

function clearUpstreamCatalogCache() {
  upstreamCatalogCache.clear();
}

function loadStore(): StoreData {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return defaultStore();
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    const rawUpstream = parsed.upstreamSource;
    const upstreamSource: UpstreamSourceMeta | null =
      rawUpstream &&
      typeof rawUpstream === 'object' &&
      typeof rawUpstream.serverUrl === 'string' &&
      typeof rawUpstream.username === 'string'
        ? {
            label: typeof rawUpstream.label === 'string' ? rawUpstream.label : '',
            serverUrl: rawUpstream.serverUrl,
            username: rawUpstream.username,
            passwordEnc: typeof rawUpstream.passwordEnc === 'string' ? rawUpstream.passwordEnc : null,
            updatedAt: Number(rawUpstream.updatedAt) || Date.now(),
          }
        : null;
    return {
      adminUsername: typeof parsed.adminUsername === 'string' ? parsed.adminUsername : null,
      adminPasswordHash: typeof parsed.adminPasswordHash === 'string' ? parsed.adminPasswordHash : null,
      upstreamSource,
      nextCategoryId: Number(parsed.nextCategoryId) || 2,
      nextChannelId: Number(parsed.nextChannelId) || 1,
      nextAccountId: Number(parsed.nextAccountId) || 1,
      nextActivationId: Number(parsed.nextActivationId) || 1,
      categories: Array.isArray(parsed.categories) ? parsed.categories : [],
      channels: Array.isArray(parsed.channels) ? parsed.channels : [],
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      activationCodes: Array.isArray(parsed.activationCodes) ? parsed.activationCodes : [],
    };
  } catch {
    return defaultStore();
  }
}

function resolveUpstreamSource(deps?: UpstreamSourceDeps): ResolvedUpstreamCreds | null {
  const envUrlRaw = (process.env.UPSTREAM_XTREAM_URL || '').trim();
  const envUser = stripInvisibleChars(process.env.UPSTREAM_XTREAM_USERNAME || '');
  const envPass = stripInvisibleChars(process.env.UPSTREAM_XTREAM_PASSWORD || '');
  if (envUrlRaw && envUser && envPass) {
    const normalized = deps ? deps.normalizeServerBaseUrl(envUrlRaw) : validateStreamUrl(envUrlRaw);
    if (normalized) {
      let hostLabel = '';
      try {
        hostLabel = new URL(normalized).hostname;
      } catch {
        hostLabel = 'Xtream';
      }
      return {
        label: stripInvisibleChars(process.env.UPSTREAM_XTREAM_LABEL || '') || hostLabel,
        serverUrl: normalized,
        username: envUser,
        password: envPass,
        updatedAt: Date.now(),
        fromEnv: true,
        persistent: true,
      };
    }
  }

  if (runtimeUpstreamSource) {
    return {
      ...runtimeUpstreamSource,
      fromEnv: false,
      persistent: Boolean(store.upstreamSource?.passwordEnc),
    };
  }

  if (store.upstreamSource?.passwordEnc) {
    const decrypted = decryptUpstreamPassword(store.upstreamSource.passwordEnc);
    if (decrypted) {
      runtimeUpstreamSource = {
        label: store.upstreamSource.label,
        serverUrl: store.upstreamSource.serverUrl,
        username: store.upstreamSource.username,
        password: decrypted,
        updatedAt: store.upstreamSource.updatedAt,
      };
      return {
        ...runtimeUpstreamSource,
        fromEnv: false,
        persistent: true,
      };
    }
  }

  return null;
}

function serializeUpstreamMeta(deps?: UpstreamSourceDeps) {
  const resolved = resolveUpstreamSource(deps);
  if (resolved) {
    const liveCache = upstreamCatalogCache.get(`${resolved.serverUrl}|${resolved.username}|live`);
    return {
      connected: true,
      fromEnv: resolved.fromEnv,
      persistent: resolved.persistent,
      label: resolved.label,
      serverUrl: resolved.serverUrl,
      username: resolved.username,
      updatedAt: resolved.updatedAt,
      liveCount: liveCache ? liveCache.items.length : null,
      categoryCount: liveCache ? liveCache.categories.length : null,
    };
  }
  if (store.upstreamSource) {
    return {
      connected: false,
      fromEnv: false,
      persistent: false,
      label: store.upstreamSource.label,
      serverUrl: store.upstreamSource.serverUrl,
      username: store.upstreamSource.username,
      updatedAt: store.upstreamSource.updatedAt,
      liveCount: null,
      categoryCount: null,
    };
  }
  return null;
}

function saveStore(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, STORE_PATH);
}

function stripInvisibleChars(raw: string): string {
  return raw.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').trim();
}

function validateStreamUrl(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = stripInvisibleChars(raw);
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function guessContainerExt(url: string, type: 'live' | 'vod'): string {
  const lower = url.split('?')[0].toLowerCase();
  if (lower.endsWith('.mp4')) return 'mp4';
  if (lower.endsWith('.mkv')) return 'mkv';
  if (lower.endsWith('.avi')) return 'avi';
  if (lower.endsWith('.m3u8')) return 'm3u8';
  if (lower.endsWith('.ts')) return 'ts';
  return type === 'vod' ? 'mp4' : 'm3u8';
}

function getBaseUrlFromReq(req: Request): string {
  const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && /^https?:\/\//i.test(envUrl) && !envUrl.includes('MY_APP_URL')) {
    return envUrl;
  }
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

function authenticateXtreamSubscriber(username: string, password: string): MyAccount | null {
  if (!username || !password) return null;
  const account = store.accounts.find((a) => a.username === username);
  if (!account) return null;
  if (!verifyPassword(password, account.passwordHash)) return null;
  return account;
}

function isAccountUsable(account: MyAccount): boolean {
  if (!account.active) return false;
  if (account.expDate && account.expDate * 1000 < Date.now()) return false;
  return true;
}

function isValidPlan(plan: unknown): plan is SubscriptionPlan {
  return (
    plan === '1_day' ||
    plan === '1_month' ||
    plan === '3_months' ||
    plan === '6_months' ||
    plan === '1_year' ||
    plan === 'custom' ||
    plan === 'unlimited'
  );
}

function parseCustomDays(raw: unknown): number | null {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.min(3650, Math.max(1, Math.floor(num)));
}

function parseExpiryTimestamp(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  const sec = num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
  return sec > 0 ? sec : null;
}

function computeActivationExpiry(entry: ActivationCode, nowSec: number): number | null {
  if (entry.customExpiresAt && entry.customExpiresAt > nowSec) {
    return entry.customExpiresAt;
  }
  if (entry.plan === 'unlimited') return null;
  if (entry.durationDays && entry.durationDays > 0) {
    return nowSec + entry.durationDays * 86400;
  }
  const duration = PLAN_DURATION_SECONDS[entry.plan];
  return duration ? nowSec + duration : null;
}

function generateActivationCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const makePart = (len: number) => {
    const bytes = crypto.randomBytes(len);
    let out = '';
    for (let i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
    return out;
  };
  let code = `IBO-${makePart(4)}-${makePart(4)}`;
  while (store.activationCodes.some((c) => c.code === code)) {
    code = `IBO-${makePart(4)}-${makePart(4)}`;
  }
  return code;
}

function normalizeDeviceId(raw: string): string {
  return stripInvisibleChars(raw).toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 32);
}

function normalizeActivationCode(raw: string): string {
  return stripInvisibleChars(raw).toUpperCase().replace(/\s+/g, '');
}

function isCodeExpired(c: ActivationCode): boolean {
  if (c.status !== 'active') return false;
  if (!c.expiresAt) return false;
  return c.expiresAt * 1000 <= Date.now();
}

function randomCode(prefix: string, len = 8): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return `${prefix}${out}`;
}

function parseM3uLines(rawText: string): { name: string; url: string; logo: string; group: string }[] {
  const lines = rawText.split(/\r?\n/);
  const out: { name: string; url: string; logo: string; group: string }[] = [];
  let pendingName = '';
  let pendingLogo = '';
  let pendingGroup = '';

  const getAttr = (line: string, attr: string) => {
    const m = line.match(new RegExp(`${attr}="([^"]*)"`, 'i'));
    return m ? m[1].trim() : '';
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF')) {
      pendingLogo = getAttr(line, 'tvg-logo');
      pendingGroup = getAttr(line, 'group-title') || '';
      const comma = line.lastIndexOf(',');
      pendingName = comma >= 0 ? line.slice(comma + 1).trim() : getAttr(line, 'tvg-name');
      continue;
    }

    if (line.startsWith('#')) continue;

    if (/^https?:\/\//i.test(line)) {
      const valid = validateStreamUrl(line);
      if (valid) {
        out.push({
          name: pendingName || `کەناڵی ${out.length + 1}`,
          url: valid,
          logo: validateStreamUrl(pendingLogo) || '',
          group: pendingGroup || '',
        });
      }
      pendingName = '';
      pendingLogo = '';
      pendingGroup = '';
      continue;
    }

    const sepMatch = line.match(/^(.+?)\s*[|,]\s*(https?:\/\/\S+)$/i);
    if (sepMatch) {
      const valid = validateStreamUrl(sepMatch[2]);
      if (valid) {
        out.push({
          name: sepMatch[1].trim(),
          url: valid,
          logo: '',
          group: '',
        });
      }
    }
  }
  return out;
}

function getOrCreateCategoryId(name: string, type: 'live' | 'vod'): number {
  const clean = name.trim() || (type === 'vod' ? 'فیلمەکان' : 'کەناڵە گشتییەکان');
  const existing = store.categories.find(
    (c) => c.type === type && c.name.toLowerCase() === clean.toLowerCase()
  );
  if (existing) return existing.id;
  if (store.categories.length >= MAX_CATEGORIES) {
    return store.categories[0]?.id || 1;
  }
  const cat: MyCategory = {
    id: store.nextCategoryId++,
    name: clean,
    type,
    createdAt: Date.now(),
  };
  store.categories.push(cat);
  return cat.id;
}

function serializeAccount(a: MyAccount) {
  return {
    id: a.id,
    label: a.label,
    username: a.username,
    active: a.active,
    expDate: a.expDate,
    maxConnections: a.maxConnections,
    createdAt: a.createdAt,
  };
}

function pruneAdminSessions() {
  const now = Date.now();
  for (const [token, session] of adminSessions.entries()) {
    if (now > session.expiresAt) adminSessions.delete(token);
  }
}

function getEnvAdminCreds(): { username: string; password: string } | null {
  const envPass = (process.env.PANEL_ADMIN_PASSWORD || '').trim();
  if (!envPass) return null;
  const envUser = (process.env.PANEL_ADMIN_USERNAME || '').trim() || 'admin';
  return { username: envUser, password: envPass };
}

function isAdminConfigured(): boolean {
  return Boolean(getEnvAdminCreds() || store.adminPasswordHash);
}

function createAdminSession(username: string): string {
  pruneAdminSessions();
  const token = crypto.randomBytes(24).toString('base64url');
  adminSessions.set(token, { username, expiresAt: Date.now() + ADMIN_TOKEN_TTL_MS });
  return token;
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  pruneAdminSessions();
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) {
    res.status(401).json({ error: 'تکایە سەرەتا بچۆ ژوورەوەی پانێڵەکە.' });
    return;
  }
  const token = auth.slice(7).trim();
  const session = adminSessions.get(token);
  if (!session || Date.now() > session.expiresAt) {
    adminSessions.delete(token);
    res.status(401).json({ error: 'دەستپێگەیشتنەکەت بەسەرچووە، تکایە دووبارە بچۆ ژوورەوە.' });
    return;
  }
  next();
}

function resolveDeviceSpecificUpstream(entry: ActivationCode): ResolvedUpstreamCreds | null {
  const mem = runtimeDeviceUpstreams.get(entry.id);
  if (mem) {
    return {
      ...mem,
      fromEnv: false,
      persistent: Boolean(entry.upstreamSource?.passwordEnc),
    };
  }
  if (entry.upstreamSource?.passwordEnc) {
    const decrypted = decryptUpstreamPassword(entry.upstreamSource.passwordEnc);
    if (decrypted) {
      const hydrated = {
        label: entry.upstreamSource.label,
        serverUrl: entry.upstreamSource.serverUrl,
        username: entry.upstreamSource.username,
        password: decrypted,
        updatedAt: entry.upstreamSource.updatedAt,
      };
      runtimeDeviceUpstreams.set(entry.id, hydrated);
      return {
        ...hydrated,
        fromEnv: false,
        persistent: true,
      };
    }
  }
  return null;
}

function resolveUpstreamForEntry(entry: ActivationCode, deps?: UpstreamSourceDeps): ResolvedUpstreamCreds | null {
  return resolveDeviceSpecificUpstream(entry) || resolveUpstreamSource(deps);
}

function serializeActivationCode(entry: ActivationCode) {
  const { upstreamSource, ...rest } = entry;
  const resolved = resolveDeviceSpecificUpstream(entry);
  let serializedUpstream: {
    connected: boolean;
    label: string;
    serverUrl: string;
    username: string;
    updatedAt: number;
    liveCount: number | null;
    categoryCount: number | null;
  } | null = null;
  if (resolved) {
    const liveCache = upstreamCatalogCache.get(`${resolved.serverUrl}|${resolved.username}|live`);
    serializedUpstream = {
      connected: true,
      label: resolved.label,
      serverUrl: resolved.serverUrl,
      username: resolved.username,
      updatedAt: resolved.updatedAt,
      liveCount: liveCache ? liveCache.items.length : null,
      categoryCount: liveCache ? liveCache.categories.length : null,
    };
  } else if (upstreamSource) {
    serializedUpstream = {
      connected: false,
      label: upstreamSource.label,
      serverUrl: upstreamSource.serverUrl,
      username: upstreamSource.username,
      updatedAt: upstreamSource.updatedAt,
      liveCount: null,
      categoryCount: null,
    };
  }
  return {
    ...rest,
    upstreamSource: serializedUpstream,
  };
}

function computeDeviceCatalogVersion(codeEntry: ActivationCode, deps?: UpstreamSourceDeps): string {
  const upstream = resolveUpstreamForEntry(codeEntry, deps);
  const lastChId = store.channels.length > 0 ? store.channels[store.channels.length - 1].id : 0;
  const raw = [
    codeEntry.status,
    codeEntry.expiresAt ?? 'unlimited',
    store.channels.length,
    store.categories.length,
    lastChId,
    upstream ? `${upstream.updatedAt}:${upstream.label}:${upstream.serverUrl.length}:${upstream.username.length}` : 'none',
  ].join('|');
  return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 12);
}

function buildDeviceCatalogPayload(codeEntry: ActivationCode, deps?: UpstreamSourceDeps) {
  const catMap = new Map(store.categories.map((c) => [c.id, c.name]));
  const upstream = resolveUpstreamForEntry(codeEntry, deps);
  return {
    catalogVersion: computeDeviceCatalogVersion(codeEntry, deps),
    subscription: {
      code: codeEntry.code,
      plan: codeEntry.plan,
      deviceId: codeEntry.boundDeviceId,
      activatedAt: codeEntry.activatedAt,
      expiresAt: codeEntry.expiresAt,
      label: codeEntry.label,
    },
    categories: store.categories.filter((c) => c.type === 'live'),
    vodCategories: store.categories.filter((c) => c.type === 'vod'),
    channels: store.channels.map((ch) => ({
      ...ch,
      categoryName: catMap.get(ch.categoryId) || 'گشتی',
    })),
    hasUpstreamSource: Boolean(upstream && deps),
    upstreamLabel: upstream ? upstream.label : null,
    upstreamSessionToken:
      upstream && deps
        ? deps.createUpstreamSession(upstream.serverUrl, upstream.username, upstream.password)
        : null,
  };
}

function resolveAuthorizedDevice(body: { code?: string; deviceId?: string }): {
  entry?: ActivationCode;
  status?: number;
  error?: string;
} {
  const deviceId = normalizeDeviceId(String(body.deviceId || ''));
  const code = normalizeActivationCode(String(body.code || ''));

  if (!deviceId) {
    return { status: 400, error: 'ناسنامەی ئامێر پێویستە.' };
  }

  let entry: ActivationCode | undefined;
  if (code) {
    entry = store.activationCodes.find(
      (c) => c.code.toUpperCase() === code && c.boundDeviceId === deviceId
    );
  } else {
    entry = store.activationCodes.find(
      (c) => c.boundDeviceId === deviceId && c.status === 'active' && !isCodeExpired(c)
    );
  }

  if (!entry) {
    return { status: 401, error: 'ئەم ئامێرە چالاک نەکراوە.' };
  }
  if (entry.status === 'disabled') {
    return { status: 403, error: 'اشتراکەکەت ڕاگیراوە.' };
  }
  if (isCodeExpired(entry)) {
    return { status: 403, error: 'ماوەی اشتراکەکەت تەواو بووە.' };
  }
  return { entry };
}

export function createMyXtreamRouter(deps?: UpstreamSourceDeps): {
  panelRouter: Router;
  xtreamServerRouter: Router;
} {
  const panelRouter = express.Router();
  const xtreamServerRouter = express.Router();

  // ---------------- Panel Auth (Username + Password) ----------------
  panelRouter.get('/auth/status', (req: Request, res: Response) => {
    pruneAdminSessions();
    const envCreds = getEnvAdminCreds();
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const session = token ? adminSessions.get(token) : undefined;
    const isAuthenticated = Boolean(session && Date.now() <= session.expiresAt);
    res.json({
      isConfigured: isAdminConfigured(),
      usesEnvPassword: Boolean(envCreds),
      isAuthenticated,
      username: isAuthenticated ? session?.username : null,
      serverUrl: getBaseUrlFromReq(req),
    });
  });

  panelRouter.post('/auth/setup', (req: Request, res: Response) => {
    if (getEnvAdminCreds() || store.adminPasswordHash) {
      res.status(403).json({ error: 'پێشتر هەژماری بەڕێوەبەر دانراوە.' });
      return;
    }
    const body = req.body as { username?: string; password?: string };
    const username = stripInvisibleChars(String(body.username || ''));
    const password = stripInvisibleChars(String(body.password || ''));
    if (username.length < 3) {
      res.status(400).json({ error: 'ناوی بەکارهێنەر دەبێت لانیکەم ٣ پیت بێت.' });
      return;
    }
    if (password.length < 4) {
      res.status(400).json({ error: 'وشەی نهێنی دەبێت لانیکەم ٤ پیت یان ژمارە بێت.' });
      return;
    }
    store.adminUsername = username;
    store.adminPasswordHash = hashPassword(password);
    saveStore();
    const token = createAdminSession(username);
    res.json({ token, username });
  });

  panelRouter.post('/auth/login', (req: Request, res: Response) => {
    const body = req.body as { username?: string; password?: string };
    const username = stripInvisibleChars(String(body.username || ''));
    const password = stripInvisibleChars(String(body.password || ''));
    const envCreds = getEnvAdminCreds();

    if (!envCreds && !store.adminPasswordHash) {
      res.status(400).json({ error: 'هێشتا هەژماری بەڕێوەبەر دانەنراوە.' });
      return;
    }

    let valid = false;
    let resolvedUsername = username;
    if (envCreds) {
      const userOk = !username || safeStringEqual(username.toLowerCase(), envCreds.username.toLowerCase());
      const passOk = safeStringEqual(password, envCreds.password);
      valid = userOk && passOk;
      resolvedUsername = envCreds.username;
    } else if (store.adminPasswordHash) {
      const storedUser = store.adminUsername || '';
      const userOk = !storedUser || safeStringEqual(username.toLowerCase(), storedUser.toLowerCase());
      const passOk = verifyPassword(password, store.adminPasswordHash);
      valid = userOk && passOk;
      resolvedUsername = storedUser || username;
    }

    if (!valid) {
      res.status(401).json({ error: 'ناوی بەکارهێنەر یان وشەی نهێنی هەڵەیە.' });
      return;
    }
    const token = createAdminSession(resolvedUsername);
    res.json({ token, username: resolvedUsername });
  });

  panelRouter.post('/auth/logout', (req: Request, res: Response) => {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) {
      adminSessions.delete(auth.slice(7).trim());
    }
    res.json({ ok: true });
  });

  // ---------------- Public Device Activation Endpoints ----------------
  panelRouter.post('/device/activate', (req: Request, res: Response) => {
    const body = req.body as { code?: string; deviceId?: string };
    const code = normalizeActivationCode(String(body.code || ''));
    const deviceId = normalizeDeviceId(String(body.deviceId || ''));

    if (!code) {
      res.status(400).json({ error: 'تکایە کۆدی چالاککردن بنووسە.' });
      return;
    }
    if (!deviceId || deviceId.length < 4) {
      res.status(400).json({ error: 'ناسنامەی ئامێرەکە نەدۆزرایەوە.' });
      return;
    }

    const entry = store.activationCodes.find((c) => c.code.toUpperCase() === code);
    if (!entry) {
      res.status(404).json({ error: 'ئەم کۆدە هەڵەیە یان بوونی نییە.' });
      return;
    }
    if (entry.status === 'disabled') {
      res.status(403).json({ error: 'ئەم کۆدە لە لایەن بەڕێوەبەرەوە ڕاگیراوە.' });
      return;
    }

    if (entry.status === 'unused') {
      const nowSec = Math.floor(Date.now() / 1000);
      entry.status = 'active';
      entry.boundDeviceId = deviceId;
      entry.activatedAt = nowSec;
      entry.expiresAt = computeActivationExpiry(entry, nowSec);
      saveStore();
    } else if (entry.boundDeviceId && entry.boundDeviceId !== deviceId) {
      res.status(403).json({ error: 'ئەم کۆدە پێشتر لەسەر ئامێرێکی تر چالاک کراوە.' });
      return;
    } else if (isCodeExpired(entry)) {
      res.status(403).json({ error: 'ماوەی اشتراکەکەت تەواو بووە. تکایە کۆدێکی نوێ وەربگرە.' });
      return;
    }

    res.json(buildDeviceCatalogPayload(entry, deps));
  });

  panelRouter.post('/device/catalog', (req: Request, res: Response) => {
    const body = req.body as { code?: string; deviceId?: string; knownVersion?: string };
    const resolved = resolveAuthorizedDevice(body);
    if (!resolved.entry) {
      res.status(resolved.status || 401).json({ error: resolved.error || 'ئەم ئامێرە چالاک نەکراوە.' });
      return;
    }
    const version = computeDeviceCatalogVersion(resolved.entry, deps);
    if (body.knownVersion && body.knownVersion === version) {
      res.json({ unchanged: true, catalogVersion: version });
      return;
    }
    res.json(buildDeviceCatalogPayload(resolved.entry, deps));
  });

  panelRouter.post('/device/xtream-catalog', async (req: Request, res: Response) => {
    const body = req.body as { code?: string; deviceId?: string; type?: string };
    const resolved = resolveAuthorizedDevice(body);
    if (!resolved.entry) {
      res.status(resolved.status || 401).json({ error: resolved.error || 'ئەم ئامێرە چالاک نەکراوە.' });
      return;
    }
    const upstream = resolveUpstreamForEntry(resolved.entry, deps);
    if (!upstream || !deps) {
      res.json({ sessionToken: null, type: 'live', categories: [], items: [] });
      return;
    }
    const type = body.type === 'vod' || body.type === 'series' ? body.type : 'live';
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
    try {
      const cacheKey = `${upstream.serverUrl}|${upstream.username}|${type}`;
      const cached = upstreamCatalogCache.get(cacheKey);
      let categories: unknown[];
      let items: unknown[];
      if (cached && cached.expiresAt > Date.now()) {
        categories = cached.categories;
        items = cached.items;
      } else {
        const [categoriesRaw, itemsRaw] = await Promise.all([
          deps.fetchXtreamJson(deps.buildPlayerApiUrl(upstream.serverUrl, upstream.username, upstream.password, catAction)),
          deps.fetchXtreamJson(deps.buildPlayerApiUrl(upstream.serverUrl, upstream.username, upstream.password, streamAction)),
        ]);
        categories = Array.isArray(categoriesRaw) ? categoriesRaw : [];
        items = Array.isArray(itemsRaw) ? itemsRaw : [];
        if (categories.length > 0 || items.length > 0) {
          upstreamCatalogCache.set(cacheKey, {
            expiresAt: Date.now() + UPSTREAM_CACHE_TTL_MS,
            categories,
            items,
          });
        }
      }
      const sessionToken = deps.createUpstreamSession(upstream.serverUrl, upstream.username, upstream.password);
      res.json({
        sessionToken,
        type,
        categories,
        items,
      });
    } catch (err) {
      res.status(502).json({ error: deps.formatFetchError(err) });
    }
  });

  panelRouter.post('/device/epg', async (req: Request, res: Response) => {
    const body = req.body as { code?: string; deviceId?: string; streamId?: string | number };
    const resolved = resolveAuthorizedDevice(body);
    if (!resolved.entry) {
      res.status(resolved.status || 401).json({ error: resolved.error || 'ئەم ئامێرە چالاک نەکراوە.' });
      return;
    }
    const upstream = resolveUpstreamForEntry(resolved.entry, deps);
    const streamId = String(body.streamId || '').trim();
    if (!upstream || !deps || !/^\d+$/.test(streamId)) {
      res.json({ listings: [] });
      return;
    }
    try {
      const data = await deps.fetchXtreamJson(
        deps.buildPlayerApiUrl(upstream.serverUrl, upstream.username, upstream.password, 'get_short_epg', {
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

  panelRouter.post('/device/series-info', async (req: Request, res: Response) => {
    const body = req.body as { code?: string; deviceId?: string; seriesId?: string | number };
    const resolved = resolveAuthorizedDevice(body);
    if (!resolved.entry) {
      res.status(resolved.status || 401).json({ error: resolved.error || 'ئەم ئامێرە چالاک نەکراوە.' });
      return;
    }
    const upstream = resolveUpstreamForEntry(resolved.entry, deps);
    if (!upstream || !deps) {
      res.status(404).json({ error: 'سەرچاوەی زنجیرەکان نەبەستراوەتەوە.' });
      return;
    }
    const seriesId = String(body.seriesId || '').trim();
    if (!/^\d+$/.test(seriesId)) {
      res.status(400).json({ error: 'ناسنامەی زنجیرە هەڵەیە.' });
      return;
    }
    try {
      const data = await deps.fetchXtreamJson(
        deps.buildPlayerApiUrl(upstream.serverUrl, upstream.username, upstream.password, 'get_series_info', {
          series_id: seriesId,
        })
      );
      res.json({ data });
    } catch (err) {
      res.status(502).json({ error: deps.formatFetchError(err) });
    }
  });

  // ---------------- Protected Panel Management ----------------
  panelRouter.get('/overview', requireAdmin, (req: Request, res: Response) => {
    res.json({
      serverUrl: getBaseUrlFromReq(req),
      categories: store.categories,
      channels: store.channels,
      accounts: store.accounts.map(serializeAccount),
      activationCodes: store.activationCodes.map(serializeActivationCode),
      upstreamSource: serializeUpstreamMeta(deps),
    });
  });

  const verifyAndWarmUpstream = async (body: {
    serverUrl?: string;
    username?: string;
    password?: string;
    label?: string;
  }): Promise<
    | { ok: true; meta: UpstreamSourceMeta; password: string }
    | { ok: false; status: number; error: string }
  > => {
    if (!deps) {
      return { ok: false, status: 500, error: 'پشتگیری بەستنەوەی Xtream کارا نییە.' };
    }
    const extracted = extractXtreamCredsFromUrl(String(body.serverUrl || ''));
    const baseUrl = deps.normalizeServerBaseUrl(extracted.serverUrl);
    const username = stripInvisibleChars(String(body.username || extracted.username || ''));
    const password = stripInvisibleChars(String(body.password || extracted.password || ''));
    if (!baseUrl || !username || !password) {
      return {
        ok: false,
        status: 400,
        error: 'تکایە ناونیشانی سێرڤەر، ناوی بەکارهێنەر و وشەی نهێنی بە دروستی بنووسە.',
      };
    }

    try {
      const candidates = deps.getCandidateServerUrls(baseUrl);
      let workingBaseUrl = baseUrl;
      let data: { user_info?: Record<string, unknown> } | null = null;
      let lastError: unknown = null;

      for (const candidate of candidates) {
        try {
          await deps.validatePublicHttpUrl(candidate);
          const apiUrl = deps.buildPlayerApiUrl(candidate, username, password);
          const result = (await deps.fetchXtreamJson(apiUrl)) as { user_info?: Record<string, unknown> };
          workingBaseUrl = candidate;
          data = result;
          break;
        } catch (err) {
          lastError = err;
          const msg = err instanceof Error ? err.message : '';
          if (msg.includes('ڕێگەپێدراو نییە')) {
            throw err;
          }
        }
      }

      if (!data) {
        throw lastError || new Error('نەتوانرا پەیوەندی بە سێرڤەری Xtream بکرێت.');
      }
      if (!data.user_info || Number(data.user_info.auth) === 0) {
        return { ok: false, status: 401, error: 'ناوی بەکارهێنەر یان وشەی نهێنی Xtream هەڵەیە.' };
      }

      let defaultLabel = 'Xtream';
      try {
        defaultLabel = new URL(workingBaseUrl).hostname;
      } catch {
        defaultLabel = 'Xtream';
      }
      const label = stripInvisibleChars(String(body.label || '')) || defaultLabel;
      const updatedAt = Date.now();
      const passwordEnc = encryptUpstreamPassword(password);

      try {
        const [categoriesRaw, itemsRaw] = await Promise.all([
          deps.fetchXtreamJson(deps.buildPlayerApiUrl(workingBaseUrl, username, password, 'get_live_categories')),
          deps.fetchXtreamJson(deps.buildPlayerApiUrl(workingBaseUrl, username, password, 'get_live_streams')),
        ]);
        const categories = Array.isArray(categoriesRaw) ? categoriesRaw : [];
        const items = Array.isArray(itemsRaw) ? itemsRaw : [];
        if (categories.length > 0 || items.length > 0) {
          upstreamCatalogCache.set(`${workingBaseUrl}|${username}|live`, {
            expiresAt: Date.now() + UPSTREAM_CACHE_TTL_MS,
            categories,
            items,
          });
        }
      } catch {
        // Live catalog will be fetched on device request if pre-warm times out
      }

      return {
        ok: true,
        meta: { label, serverUrl: workingBaseUrl, username, passwordEnc, updatedAt },
        password,
      };
    } catch (err) {
      return { ok: false, status: 400, error: deps.formatFetchError(err) };
    }
  };

  // Link/unlink owner's Xtream source so activated devices get all channels without entering Xtream
  panelRouter.put('/upstream-source', requireAdmin, async (req: Request, res: Response) => {
    const body = req.body as {
      serverUrl?: string;
      username?: string;
      password?: string;
      label?: string;
    };
    const verified = await verifyAndWarmUpstream(body);
    if (!verified.ok) {
      res.status(verified.status).json({ error: verified.error });
      return;
    }
    runtimeUpstreamSource = {
      label: verified.meta.label,
      serverUrl: verified.meta.serverUrl,
      username: verified.meta.username,
      password: verified.password,
      updatedAt: verified.meta.updatedAt,
    };
    store.upstreamSource = verified.meta;
    saveStore();
    res.json({ upstreamSource: serializeUpstreamMeta(deps) });
  });


  panelRouter.delete('/upstream-source', requireAdmin, (_req: Request, res: Response) => {
    runtimeUpstreamSource = null;
    store.upstreamSource = null;
    clearUpstreamCatalogCache();
    saveStore();
    res.json({ ok: true, upstreamSource: serializeUpstreamMeta(deps) });
  });

  // Activation Codes CRUD
  panelRouter.post('/activation-codes', requireAdmin, (req: Request, res: Response) => {
    if (store.activationCodes.length >= MAX_ACTIVATION_CODES) {
      res.status(400).json({ error: 'ژمارەی کۆدەکان گەیشتووەتە سنوور.' });
      return;
    }
    const body = req.body as {
      plan?: SubscriptionPlan;
      customDays?: number | null;
      customExpiresAt?: number | null;
      label?: string;
      deviceId?: string;
      count?: number;
    };
    const plan: SubscriptionPlan = isValidPlan(body.plan) ? body.plan : '1_month';
    const customDays = plan === 'custom' ? parseCustomDays(body.customDays) : null;
    const customExpiresAt = plan === 'custom' ? parseExpiryTimestamp(body.customExpiresAt) : null;
    const nowSec = Math.floor(Date.now() / 1000);

    if (plan === 'custom' && !customDays && (!customExpiresAt || customExpiresAt <= nowSec)) {
      res.status(400).json({ error: 'تکایە ژمارەی ڕۆژ یان بەروارێکی داهاتوو دیاری بکە.' });
      return;
    }

    const label = String(body.label || '').trim();
    const boundDevice = body.deviceId ? normalizeDeviceId(String(body.deviceId)) : '';
    const count = boundDevice ? 1 : Math.min(20, Math.max(1, Number(body.count) || 1));

    const created: ActivationCode[] = [];

    for (let i = 0; i < count; i++) {
      const entry: ActivationCode = {
        id: store.nextActivationId++,
        code: generateActivationCode(),
        plan,
        durationDays: customDays,
        customExpiresAt,
        label: count > 1 ? `${label || 'ئامێر'} #${i + 1}` : label || 'ئامێر',
        status: boundDevice ? 'active' : 'unused',
        boundDeviceId: boundDevice || null,
        createdAt: Date.now(),
        activatedAt: boundDevice ? nowSec : null,
        expiresAt: null,
      };
      if (boundDevice) {
        entry.expiresAt = computeActivationExpiry(entry, nowSec);
      } else if (customExpiresAt) {
        entry.expiresAt = customExpiresAt;
      }
      store.activationCodes.unshift(entry);
      created.push(entry);
    }

    saveStore();
    res.status(201).json({
      created: created.map(serializeActivationCode),
      activationCodes: store.activationCodes.map(serializeActivationCode),
      serverUrl: getBaseUrlFromReq(req),
    });
  });

  panelRouter.patch('/activation-codes/:id', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const entry = store.activationCodes.find((c) => c.id === id);
    if (!entry) {
      res.status(404).json({ error: 'کۆد نەدۆزرایەوە.' });
      return;
    }
    const body = req.body as {
      status?: 'active' | 'disabled' | 'unused';
      extendPlan?: SubscriptionPlan;
      extendDays?: number;
      setExpiresAt?: number | null;
      unbindDevice?: boolean;
      label?: string;
    };
    if (typeof body.label === 'string' && body.label.trim()) {
      entry.label = body.label.trim();
    }
    if (body.unbindDevice) {
      entry.boundDeviceId = null;
      if (entry.status === 'active') entry.status = 'unused';
    }
    if (body.status === 'disabled') {
      entry.status = 'disabled';
    } else if (body.status === 'active') {
      entry.status = entry.boundDeviceId ? 'active' : 'unused';
    }
    if (body.setExpiresAt !== undefined) {
      if (body.setExpiresAt === null) {
        entry.plan = 'unlimited';
        entry.durationDays = null;
        entry.customExpiresAt = null;
        entry.expiresAt = null;
      } else {
        const ts = parseExpiryTimestamp(body.setExpiresAt);
        if (!ts) {
          res.status(400).json({ error: 'بەرواری بەسەرچوون هەڵەیە.' });
          return;
        }
        entry.plan = 'custom';
        entry.durationDays = null;
        entry.customExpiresAt = ts;
        entry.expiresAt = ts;
        if (entry.status === 'disabled' && entry.boundDeviceId) {
          entry.status = 'active';
        }
      }
    } else if (body.extendDays !== undefined) {
      const days = parseCustomDays(body.extendDays);
      if (!days) {
        res.status(400).json({ error: 'ژمارەی ڕۆژ هەڵەیە.' });
        return;
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const base = entry.expiresAt && entry.expiresAt > nowSec ? entry.expiresAt : nowSec;
      entry.plan = 'custom';
      entry.customExpiresAt = null;
      entry.durationDays = (entry.durationDays || 0) + days;
      entry.expiresAt = base + days * 86400;
      if (!entry.activatedAt) entry.activatedAt = nowSec;
      if (entry.status === 'disabled' && entry.boundDeviceId) {
        entry.status = 'active';
      }
    } else if (body.extendPlan && isValidPlan(body.extendPlan)) {
      entry.plan = body.extendPlan;
      entry.customExpiresAt = null;
      entry.durationDays = null;
      const duration = PLAN_DURATION_SECONDS[body.extendPlan];
      if (!duration && body.extendPlan === 'unlimited') {
        entry.expiresAt = null;
      } else if (duration) {
        const nowSec = Math.floor(Date.now() / 1000);
        const base = entry.expiresAt && entry.expiresAt > nowSec ? entry.expiresAt : nowSec;
        entry.expiresAt = base + duration;
        if (!entry.activatedAt) entry.activatedAt = nowSec;
      }
      if (entry.status === 'disabled' && entry.boundDeviceId) {
        entry.status = 'active';
      }
    }
    saveStore();
    res.json({ code: serializeActivationCode(entry) });
  });

  // Assign or clear a dedicated Xtream upstream account for a specific device/code
  panelRouter.put('/activation-codes/:id/upstream', requireAdmin, async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const entry = store.activationCodes.find((c) => c.id === id);
    if (!entry) {
      res.status(404).json({ error: 'کۆد نەدۆزرایەوە.' });
      return;
    }
    const body = req.body as {
      serverUrl?: string;
      username?: string;
      password?: string;
      label?: string;
    };
    const verified = await verifyAndWarmUpstream(body);
    if (!verified.ok) {
      res.status(verified.status).json({ error: verified.error });
      return;
    }
    runtimeDeviceUpstreams.set(entry.id, {
      label: verified.meta.label,
      serverUrl: verified.meta.serverUrl,
      username: verified.meta.username,
      password: verified.password,
      updatedAt: verified.meta.updatedAt,
    });
    entry.upstreamSource = verified.meta;
    saveStore();
    res.json({ code: serializeActivationCode(entry) });
  });

  panelRouter.delete('/activation-codes/:id/upstream', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const entry = store.activationCodes.find((c) => c.id === id);
    if (!entry) {
      res.status(404).json({ error: 'کۆد نەدۆزرایەوە.' });
      return;
    }
    runtimeDeviceUpstreams.delete(entry.id);
    entry.upstreamSource = null;
    saveStore();
    res.json({ code: serializeActivationCode(entry) });
  });

  panelRouter.delete('/activation-codes/:id', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const idx = store.activationCodes.findIndex((c) => c.id === id);
    if (idx < 0) {
      res.status(404).json({ error: 'کۆد نەدۆزرایەوە.' });
      return;
    }
    runtimeDeviceUpstreams.delete(id);
    store.activationCodes.splice(idx, 1);
    saveStore();
    res.json({ ok: true });
  });

  // Categories CRUD
  panelRouter.post('/categories', requireAdmin, (req: Request, res: Response) => {
    if (store.categories.length >= MAX_CATEGORIES) {
      res.status(400).json({ error: 'ژمارەی کۆمەڵەکان گەیشتووەتە سنوور.' });
      return;
    }
    const body = req.body as { name?: string; type?: string };
    const name = String(body.name || '').trim();
    const type = body.type === 'vod' ? 'vod' : 'live';
    if (!name) {
      res.status(400).json({ error: 'تکایە ناوی کۆمەڵە بنووسە.' });
      return;
    }
    const existing = store.categories.find((c) => c.type === type && c.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      res.status(409).json({ error: 'ئەم کۆمەڵەیە پێشتر هەیە.' });
      return;
    }
    const cat: MyCategory = {
      id: store.nextCategoryId++,
      name,
      type,
      createdAt: Date.now(),
    };
    store.categories.push(cat);
    saveStore();
    res.status(201).json({ category: cat });
  });

  panelRouter.put('/categories/:id', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cat = store.categories.find((c) => c.id === id);
    if (!cat) {
      res.status(404).json({ error: 'کۆمەڵە نەدۆزرایەوە.' });
      return;
    }
    const name = String((req.body as { name?: string }).name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'ناوی کۆمەڵە بەتاڵە.' });
      return;
    }
    cat.name = name;
    saveStore();
    res.json({ category: cat });
  });

  panelRouter.delete('/categories/:id', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const idx = store.categories.findIndex((c) => c.id === id);
    if (idx < 0) {
      res.status(404).json({ error: 'کۆمەڵە نەدۆزرایەوە.' });
      return;
    }
    const fallbackCat = store.categories.find((c) => c.id !== id && c.type === store.categories[idx].type);
    const fallbackId = fallbackCat?.id || 0;
    store.channels = store.channels.map((ch) => (ch.categoryId === id ? { ...ch, categoryId: fallbackId } : ch));
    store.categories.splice(idx, 1);
    saveStore();
    res.json({ ok: true });
  });

  // Channels CRUD + bulk assign to group
  panelRouter.post('/channels', requireAdmin, (req: Request, res: Response) => {
    if (store.channels.length >= MAX_CHANNELS) {
      res.status(400).json({ error: 'ژمارەی کەناڵەکان گەیشتووەتە سنوور.' });
      return;
    }
    const body = req.body as {
      name?: string;
      url?: string;
      logo?: string;
      categoryId?: number;
      categoryName?: string;
      type?: string;
    };
    const name = String(body.name || '').trim();
    const url = validateStreamUrl(String(body.url || ''));
    const logo = body.logo ? validateStreamUrl(String(body.logo)) || '' : '';
    const type = body.type === 'vod' ? 'vod' : 'live';

    if (!name) {
      res.status(400).json({ error: 'تکایە ناوی کەناڵ بنووسە.' });
      return;
    }
    if (!url) {
      res.status(400).json({ error: 'تکایە بەستەری پەخش بە http:// یان https:// بنووسە.' });
      return;
    }

    let categoryId = Number(body.categoryId) || 0;
    if (!categoryId || !store.categories.some((c) => c.id === categoryId)) {
      categoryId = getOrCreateCategoryId(String(body.categoryName || ''), type);
    }

    const ch: MyChannel = {
      id: store.nextChannelId++,
      num: store.channels.length + 1,
      name,
      url,
      logo,
      categoryId,
      type,
      containerExtension: guessContainerExt(url, type),
      createdAt: Date.now(),
    };
    store.channels.push(ch);
    saveStore();
    res.status(201).json({ channel: ch, categories: store.categories });
  });

  panelRouter.post('/channels/bulk-move', requireAdmin, (req: Request, res: Response) => {
    const body = req.body as { channelIds?: number[]; categoryId?: number };
    const categoryId = Number(body.categoryId);
    if (!store.categories.some((c) => c.id === categoryId)) {
      res.status(400).json({ error: 'کۆمەڵەی هەڵبژێردراو بوونی نییە.' });
      return;
    }
    const ids = Array.isArray(body.channelIds) ? new Set(body.channelIds.map(Number)) : new Set<number>();
    if (ids.size === 0) {
      res.status(400).json({ error: 'هیچ کەناڵێک هەڵنەبژێردراوە.' });
      return;
    }
    let moved = 0;
    for (const ch of store.channels) {
      if (ids.has(ch.id)) {
        ch.categoryId = categoryId;
        moved++;
      }
    }
    saveStore();
    res.json({ moved, channels: store.channels });
  });

  panelRouter.put('/channels/:id', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const ch = store.channels.find((c) => c.id === id);
    if (!ch) {
      res.status(404).json({ error: 'کەناڵ نەدۆزرایەوە.' });
      return;
    }
    const body = req.body as {
      name?: string;
      url?: string;
      logo?: string;
      categoryId?: number;
    };
    if (typeof body.name === 'string' && body.name.trim()) ch.name = body.name.trim();
    if (typeof body.url === 'string') {
      const valid = validateStreamUrl(body.url);
      if (!valid) {
        res.status(400).json({ error: 'بەستەری پەخش هەڵەیە.' });
        return;
      }
      ch.url = valid;
      ch.containerExtension = guessContainerExt(valid, ch.type);
    }
    if (typeof body.logo === 'string') {
      ch.logo = body.logo.trim() ? validateStreamUrl(body.logo) || '' : '';
    }
    if (typeof body.categoryId === 'number' && store.categories.some((c) => c.id === body.categoryId)) {
      ch.categoryId = body.categoryId;
    }
    saveStore();
    res.json({ channel: ch });
  });

  panelRouter.delete('/channels/:id', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const idx = store.channels.findIndex((c) => c.id === id);
    if (idx < 0) {
      res.status(404).json({ error: 'کەناڵ نەدۆزرایەوە.' });
      return;
    }
    store.channels.splice(idx, 1);
    store.channels.forEach((c, i) => {
      c.num = i + 1;
    });
    saveStore();
    res.json({ ok: true });
  });

  const appendParsedM3uChannels = (
    parsed: { name: string; url: string; logo: string; group: string }[],
    defaultCategoryName: string,
    type: 'live' | 'vod'
  ): MyChannel[] => {
    const existingUrls = new Set(store.channels.map((c) => c.url));
    const added: MyChannel[] = [];
    for (const item of parsed) {
      if (store.channels.length >= MAX_CHANNELS) break;
      if (existingUrls.has(item.url)) continue;
      const catName = item.group || defaultCategoryName.trim() || 'کەناڵە گشتییەکان';
      const categoryId = getOrCreateCategoryId(catName, type);
      const ch: MyChannel = {
        id: store.nextChannelId++,
        num: store.channels.length + 1,
        name: item.name,
        url: item.url,
        logo: item.logo,
        categoryId,
        type,
        containerExtension: guessContainerExt(item.url, type),
        createdAt: Date.now(),
      };
      store.channels.push(ch);
      existingUrls.add(item.url);
      added.push(ch);
    }
    return added;
  };

  panelRouter.post('/channels/bulk', requireAdmin, (req: Request, res: Response) => {
    const body = req.body as { text?: string; defaultCategoryName?: string; type?: string };
    const text = String(body.text || '');
    const type = body.type === 'vod' ? 'vod' : 'live';
    const parsed = parseM3uLines(text);
    if (parsed.length === 0) {
      res.status(400).json({ error: 'هیچ کەناڵێکی دروست لە دەقەکەدا نەدۆزرایەوە.' });
      return;
    }

    const added = appendParsedM3uChannels(parsed, String(body.defaultCategoryName || ''), type);
    saveStore();
    res.status(201).json({ addedCount: added.length, channels: store.channels, categories: store.categories });
  });

  panelRouter.post('/channels/import-url', requireAdmin, async (req: Request, res: Response) => {
    if (!deps?.fetchM3uText) {
      res.status(500).json({ error: 'پشتگیری هێنانی M3U کارا نییە.' });
      return;
    }
    const body = req.body as { url?: string; defaultCategoryName?: string; type?: string };
    const rawUrl = stripInvisibleChars(String(body.url || ''));
    if (!rawUrl) {
      res.status(400).json({ error: 'تکایە بەستەری M3U بنووسە.' });
      return;
    }
    const type = body.type === 'vod' ? 'vod' : 'live';
    try {
      const text = await deps.fetchM3uText(rawUrl);
      const parsed = parseM3uLines(text);
      if (parsed.length === 0) {
        res.status(400).json({ error: 'هیچ کەناڵێکی دروست لەم بەستەرەدا نەدۆزرایەوە.' });
        return;
      }
      const added = appendParsedM3uChannels(parsed, String(body.defaultCategoryName || ''), type);
      saveStore();
      res.status(201).json({ addedCount: added.length, channels: store.channels, categories: store.categories });
    } catch (err) {
      res.status(400).json({ error: deps.formatFetchError(err) });
    }
  });

  // Xtream Subscriber Accounts CRUD
  panelRouter.post('/accounts', requireAdmin, (req: Request, res: Response) => {
    if (store.accounts.length >= MAX_ACCOUNTS) {
      res.status(400).json({ error: 'ژمارەی ئەکاونتەکان گەیشتووەتە سنوور.' });
      return;
    }
    const body = req.body as {
      label?: string;
      username?: string;
      password?: string;
      daysValid?: number | null;
      customExpiresAt?: number | null;
      maxConnections?: number;
    };
    const username = (String(body.username || '').trim() || randomCode('ibo_', 6)).replace(/[^a-zA-Z0-9._-]/g, '');
    const plainPassword = String(body.password || '').trim() || randomCode('', 10);
    if (!username || username.length < 3) {
      res.status(400).json({ error: 'ناوی بەکارهێنەر دەبێت لانیکەم ٣ پیت بێت.' });
      return;
    }
    if (plainPassword.length < 4) {
      res.status(400).json({ error: 'وشەی نهێنی دەبێت لانیکەم ٤ پیت بێت.' });
      return;
    }
    if (store.accounts.some((a) => a.username.toLowerCase() === username.toLowerCase())) {
      res.status(409).json({ error: 'ئەم ناوی بەکارهێنەرە پێشتر بەکارهاتووە.' });
      return;
    }

    let expDate: number | null = null;
    if (body.customExpiresAt !== undefined && body.customExpiresAt !== null) {
      const ts = parseExpiryTimestamp(body.customExpiresAt);
      if (!ts) {
        res.status(400).json({ error: 'بەرواری بەسەرچوون هەڵەیە.' });
        return;
      }
      expDate = ts;
    } else if (body.daysValid !== null && body.daysValid !== undefined) {
      const days = parseCustomDays(body.daysValid);
      expDate = days ? Math.floor(Date.now() / 1000) + days * 86400 : null;
    }
    const maxConnections = Math.min(20, Math.max(1, Number(body.maxConnections) || 2));

    const acc: MyAccount = {
      id: store.nextAccountId++,
      label: String(body.label || '').trim() || username,
      username,
      passwordHash: hashPassword(plainPassword),
      active: true,
      expDate,
      maxConnections,
      createdAt: Date.now(),
    };
    store.accounts.push(acc);
    saveStore();

    const serverUrl = getBaseUrlFromReq(req);
    res.status(201).json({
      account: serializeAccount(acc),
      credentials: {
        serverUrl,
        username: acc.username,
        password: plainPassword,
        m3uUrl: `${serverUrl}/get.php?username=${encodeURIComponent(acc.username)}&password=${encodeURIComponent(plainPassword)}&type=m3u_plus&output=m3u8`,
      },
    });
  });

  panelRouter.patch('/accounts/:id', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const acc = store.accounts.find((a) => a.id === id);
    if (!acc) {
      res.status(404).json({ error: 'ئەکاونت نەدۆزرایەوە.' });
      return;
    }
    const body = req.body as {
      active?: boolean;
      label?: string;
      maxConnections?: number;
      extendDays?: number;
      setExpiresAt?: number | null;
    };
    if (typeof body.active === 'boolean') acc.active = body.active;
    if (typeof body.label === 'string' && body.label.trim()) acc.label = body.label.trim();
    if (typeof body.maxConnections === 'number') {
      acc.maxConnections = Math.min(20, Math.max(1, body.maxConnections));
    }
    if (body.setExpiresAt !== undefined) {
      if (body.setExpiresAt === null) {
        acc.expDate = null;
      } else {
        const ts = parseExpiryTimestamp(body.setExpiresAt);
        if (!ts) {
          res.status(400).json({ error: 'بەرواری بەسەرچوون هەڵەیە.' });
          return;
        }
        acc.expDate = ts;
      }
    } else if (typeof body.extendDays === 'number' && body.extendDays > 0) {
      const days = parseCustomDays(body.extendDays);
      if (days) {
        const nowSec = Math.floor(Date.now() / 1000);
        const base = acc.expDate && acc.expDate > nowSec ? acc.expDate : nowSec;
        acc.expDate = base + days * 86400;
      }
    }
    saveStore();
    res.json({ account: serializeAccount(acc) });
  });

  panelRouter.post('/accounts/:id/reset-password', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const acc = store.accounts.find((a) => a.id === id);
    if (!acc) {
      res.status(404).json({ error: 'ئەکاونت نەدۆزرایەوە.' });
      return;
    }
    const customPassword = String((req.body as { password?: string }).password || '').trim();
    const plainPassword = customPassword && customPassword.length >= 4 ? customPassword : randomCode('', 10);
    acc.passwordHash = hashPassword(plainPassword);
    saveStore();

    const serverUrl = getBaseUrlFromReq(req);
    res.json({
      credentials: {
        serverUrl,
        username: acc.username,
        password: plainPassword,
        m3uUrl: `${serverUrl}/get.php?username=${encodeURIComponent(acc.username)}&password=${encodeURIComponent(plainPassword)}&type=m3u_plus&output=m3u8`,
      },
    });
  });

  panelRouter.delete('/accounts/:id', requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const idx = store.accounts.findIndex((a) => a.id === id);
    if (idx < 0) {
      res.status(404).json({ error: 'ئەکاونت نەدۆزرایەوە.' });
      return;
    }
    store.accounts.splice(idx, 1);
    saveStore();
    res.json({ ok: true });
  });

  // ---------------- Public Real Xtream Codes Compatible Server Endpoints ----------------
  xtreamServerRouter.get('/player_api.php', (req: Request, res: Response) => {
    const username = String(req.query.username || '').trim();
    const password = String(req.query.password || '').trim();
    const action = String(req.query.action || '').trim();

    const account = authenticateXtreamSubscriber(username, password);
    if (!account) {
      res.status(401).json({
        user_info: { auth: 0, status: 'Disabled', message: 'Invalid credentials' },
      });
      return;
    }

    const active = isAccountUsable(account);
    const baseUrl = getBaseUrlFromReq(req);
    const parsedBase = new URL(baseUrl);

    if (!action) {
      res.json({
        user_info: {
          username: account.username,
          password,
          message: 'IBO iptv',
          auth: active ? 1 : 0,
          status: !account.active ? 'Disabled' : active ? 'Active' : 'Expired',
          exp_date: account.expDate ? String(account.expDate) : null,
          is_trial: '0',
          active_cons: '0',
          created_at: String(Math.floor(account.createdAt / 1000)),
          max_connections: String(account.maxConnections),
          allowed_output_formats: ['m3u8', 'ts'],
        },
        server_info: {
          url: parsedBase.hostname,
          port: parsedBase.port || (parsedBase.protocol === 'https:' ? '443' : '80'),
          https_port: parsedBase.protocol === 'https:' ? parsedBase.port || '443' : '443',
          server_protocol: parsedBase.protocol.replace(':', ''),
          rtmp_port: '8880',
          timezone: 'Asia/Baghdad',
          timestamp_now: Math.floor(Date.now() / 1000),
          time_now: new Date().toISOString().replace('T', ' ').slice(0, 19),
        },
      });
      return;
    }

    if (!active) {
      res.status(403).json([]);
      return;
    }

    if (action === 'get_live_categories') {
      res.json(
        store.categories
          .filter((c) => c.type === 'live')
          .map((c) => ({ category_id: String(c.id), category_name: c.name, parent_id: 0 }))
      );
      return;
    }

    if (action === 'get_vod_categories') {
      res.json(
        store.categories
          .filter((c) => c.type === 'vod')
          .map((c) => ({ category_id: String(c.id), category_name: c.name, parent_id: 0 }))
      );
      return;
    }

    if (action === 'get_series_categories' || action === 'get_series') {
      res.json([]);
      return;
    }

    if (action === 'get_live_streams') {
      const catFilter = String(req.query.category_id || '').trim();
      const list = store.channels.filter(
        (c) => c.type === 'live' && (!catFilter || String(c.categoryId) === catFilter)
      );
      res.json(
        list.map((c, idx) => ({
          num: idx + 1,
          name: c.name,
          stream_type: 'live',
          stream_id: c.id,
          stream_icon: c.logo || '',
          epg_channel_id: '',
          added: String(Math.floor(c.createdAt / 1000)),
          category_id: String(c.categoryId),
          custom_sid: '',
          tv_archive: 0,
          direct_source: '',
          tv_archive_duration: 0,
        }))
      );
      return;
    }

    if (action === 'get_vod_streams') {
      const catFilter = String(req.query.category_id || '').trim();
      const list = store.channels.filter(
        (c) => c.type === 'vod' && (!catFilter || String(c.categoryId) === catFilter)
      );
      res.json(
        list.map((c, idx) => ({
          num: idx + 1,
          name: c.name,
          stream_type: 'movie',
          stream_id: c.id,
          stream_icon: c.logo || '',
          rating: '',
          added: String(Math.floor(c.createdAt / 1000)),
          category_id: String(c.categoryId),
          container_extension: c.containerExtension || 'mp4',
          direct_source: '',
        }))
      );
      return;
    }

    if (action === 'get_short_epg') {
      res.json({ epg_listings: [] });
      return;
    }

    res.json([]);
  });

  xtreamServerRouter.get('/get.php', (req: Request, res: Response) => {
    const username = String(req.query.username || '').trim();
    const password = String(req.query.password || '').trim();
    const output = String(req.query.output || 'm3u8').trim().toLowerCase() === 'ts' ? 'ts' : 'm3u8';

    const account = authenticateXtreamSubscriber(username, password);
    if (!account || !isAccountUsable(account)) {
      res.status(401).type('text/plain').send('#EXTM3U\n# Unauthorized\n');
      return;
    }

    const baseUrl = getBaseUrlFromReq(req);
    const catMap = new Map(store.categories.map((c) => [c.id, c.name]));
    const lines: string[] = ['#EXTM3U'];

    for (const ch of store.channels) {
      const group = (catMap.get(ch.categoryId) || 'گشتی').replace(/"/g, "'");
      const safeName = ch.name.replace(/[\r\n]/g, ' ');
      const safeLogo = (ch.logo || '').replace(/"/g, '');
      lines.push(`#EXTINF:-1 tvg-id="${ch.id}" tvg-name="${safeName.replace(/"/g, "'")}" tvg-logo="${safeLogo}" group-title="${group}",${safeName}`);
      if (ch.type === 'vod') {
        lines.push(`${baseUrl}/movie/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${ch.id}.${ch.containerExtension || 'mp4'}`);
      } else {
        lines.push(`${baseUrl}/live/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${ch.id}.${output}`);
      }
    }

    res.setHeader('Content-Type', 'audio/x-mpegurl; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="playlist.m3u"');
    res.send(lines.join('\n') + '\n');
  });

  const handleStreamRedirect = (kind: 'live' | 'vod') => (req: Request, res: Response) => {
    const username = String(req.params.username || '');
    const password = String(req.params.password || '');
    const idExt = String(req.params.idExt || '');
    const account = authenticateXtreamSubscriber(username, password);
    if (!account || !isAccountUsable(account)) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const idStr = idExt.split('.')[0];
    const id = Number(idStr);
    const ch = store.channels.find((c) => c.id === id && c.type === kind);
    if (!ch) {
      res.status(404).json({ error: 'Stream not found' });
      return;
    }
    const valid = validateStreamUrl(ch.url);
    if (!valid) {
      res.status(400).json({ error: 'Invalid stream URL' });
      return;
    }
    res.redirect(302, valid);
  };

  xtreamServerRouter.get('/live/:username/:password/:idExt', handleStreamRedirect('live'));
  xtreamServerRouter.get('/movie/:username/:password/:idExt', handleStreamRedirect('vod'));

  return { panelRouter, xtreamServerRouter };
}
