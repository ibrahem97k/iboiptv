import { LiveChannel, SavedAccount } from '../types';

const KEYS = {
  accounts: 'kurdtv_accounts_v1',
  activeAccountId: 'kurdtv_active_account_v1',
  favorites: 'kurdtv_favorites_v1',
  recents: 'kurdtv_recents_v1',
  aliases: 'kurdtv_aliases_v1',
  customChannels: 'kurdtv_custom_channels_v1',
  useProxy: 'kurdtv_use_proxy_v1',
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export function loadAccounts(): SavedAccount[] {
  const list = readJson<SavedAccount[]>(KEYS.accounts, []);
  return Array.isArray(list) ? list : [];
}

export function saveAccounts(accounts: SavedAccount[]): void {
  writeJson(KEYS.accounts, accounts);
}

export function loadActiveAccountId(): string | null {
  try {
    return localStorage.getItem(KEYS.activeAccountId);
  } catch {
    return null;
  }
}

export function saveActiveAccountId(id: string | null): void {
  try {
    if (id) localStorage.setItem(KEYS.activeAccountId, id);
    else localStorage.removeItem(KEYS.activeAccountId);
  } catch {
    // ignore
  }
}

export function loadFavorites(): string[] {
  const list = readJson<string[]>(KEYS.favorites, []);
  return Array.isArray(list) ? list : [];
}

export function saveFavorites(ids: string[]): void {
  writeJson(KEYS.favorites, ids);
}

export function loadRecents(): string[] {
  const list = readJson<string[]>(KEYS.recents, []);
  return Array.isArray(list) ? list : [];
}

export function saveRecents(ids: string[]): void {
  writeJson(KEYS.recents, ids.slice(0, 40));
}

export function loadAliases(): Record<string, string> {
  const obj = readJson<Record<string, string>>(KEYS.aliases, {});
  return obj && typeof obj === 'object' ? obj : {};
}

export function saveAliases(aliases: Record<string, string>): void {
  writeJson(KEYS.aliases, aliases);
}

export function loadCustomChannels(): LiveChannel[] {
  const list = readJson<LiveChannel[]>(KEYS.customChannels, []);
  return Array.isArray(list) ? list : [];
}

export function saveCustomChannels(channels: LiveChannel[]): void {
  writeJson(KEYS.customChannels, channels);
}

export function loadUseProxy(): boolean {
  try {
    const raw = localStorage.getItem(KEYS.useProxy);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function saveUseProxy(value: boolean): void {
  try {
    localStorage.setItem(KEYS.useProxy, String(value));
  } catch {
    // ignore
  }
}

const DEVICE_ID_KEY = 'iboiptv_device_id_v1';
const ACTIVATION_CODE_KEY = 'iboiptv_activation_code_v1';

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && /^IBO-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(existing)) {
      return existing;
    }
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const arr = new Uint8Array(8);
    crypto.getRandomValues(arr);
    const part1 = Array.from(arr.slice(0, 4), (b) => chars[b % chars.length]).join('');
    const part2 = Array.from(arr.slice(4, 8), (b) => chars[b % chars.length]).join('');
    const created = `IBO-${part1}-${part2}`;
    localStorage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    return 'IBO-0000-0000';
  }
}

export function loadSavedActivationCode(): string | null {
  try {
    return localStorage.getItem(ACTIVATION_CODE_KEY);
  } catch {
    return null;
  }
}

export function saveSavedActivationCode(code: string | null): void {
  try {
    if (code) localStorage.setItem(ACTIVATION_CODE_KEY, code);
    else localStorage.removeItem(ACTIVATION_CODE_KEY);
  } catch {
    // ignore
  }
}
