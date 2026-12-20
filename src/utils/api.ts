import {
  CategoryItem,
  EpgListing,
  LiveChannel,
  SavedAccount,
  SeriesEpisode,
  SeriesItem,
  VodItem,
  XtreamServerInfo,
  XtreamUserInfo,
} from '../types';

export interface ConnectResponse {
  sessionToken: string;
  normalizedServerUrl: string;
  userInfo: XtreamUserInfo;
  serverInfo: XtreamServerInfo;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `هەڵەی سێرڤەر (${res.status})`);
  }
  return data;
}

export async function connectXtream(params: {
  serverUrl: string;
  username: string;
  password: string;
  sessionToken?: string;
}): Promise<ConnectResponse> {
  return postJson<ConnectResponse>('/api/xtream/connect', params);
}

function mapCatalogPayload(
  type: 'live' | 'vod' | 'series',
  payload: {
    sessionToken: string | null;
    categories: Record<string, unknown>[];
    items: Record<string, unknown>[];
  }
): {
  sessionToken: string;
  categories: CategoryItem[];
  liveChannels?: LiveChannel[];
  vodItems?: VodItem[];
  seriesItems?: SeriesItem[];
} {
  const categories: CategoryItem[] = (payload.categories || []).map((c, idx) => ({
    category_id: String(c.category_id ?? idx),
    category_name: String(c.category_name ?? 'بێ پۆل').trim() || 'بێ پۆل',
  }));

  const catNameById = new Map(categories.map((c) => [c.category_id, c.category_name]));
  const sessionToken = payload.sessionToken || '';

  if (type === 'live') {
    const liveChannels: LiveChannel[] = (payload.items || []).map((item, idx) => {
      const streamId = String(item.stream_id ?? idx);
      const categoryId = String(item.category_id ?? '');
      return {
        id: `live:${streamId}`,
        num: Number(item.num) || idx + 1,
        streamId,
        name: String(item.name ?? `کەناڵی ${idx + 1}`).trim(),
        icon: sanitizeImageUrl(String(item.stream_icon ?? '')),
        categoryId,
        categoryName: catNameById.get(categoryId) || 'گشتی',
        source: 'xtream',
        epgChannelId: item.epg_channel_id ? String(item.epg_channel_id) : undefined,
      };
    });
    return { sessionToken, categories, liveChannels };
  }

  if (type === 'vod') {
    const vodItems: VodItem[] = (payload.items || []).map((item, idx) => {
      const streamId = String(item.stream_id ?? idx);
      return {
        id: `vod:${streamId}`,
        num: Number(item.num) || idx + 1,
        streamId,
        name: String(item.name ?? `فیلمی ${idx + 1}`).trim(),
        icon: sanitizeImageUrl(String(item.stream_icon ?? '')),
        categoryId: String(item.category_id ?? ''),
        rating: item.rating ? String(item.rating) : undefined,
        containerExtension: String(item.container_extension || 'mp4').replace(/[^a-zA-Z0-9]/g, '') || 'mp4',
        added: item.added ? String(item.added) : undefined,
      };
    });
    return { sessionToken, categories, vodItems };
  }

  const seriesItems: SeriesItem[] = (payload.items || []).map((item, idx) => {
    const seriesId = String(item.series_id ?? idx);
    return {
      id: `series:${seriesId}`,
      seriesId,
      name: String(item.name ?? `زنجیرەی ${idx + 1}`).trim(),
      cover: sanitizeImageUrl(String(item.cover ?? '')),
      categoryId: String(item.category_id ?? ''),
      rating: item.rating ? String(item.rating) : undefined,
      plot: item.plot ? String(item.plot) : undefined,
      releaseDate: item.releaseDate ? String(item.releaseDate) : undefined,
      genre: item.genre ? String(item.genre) : undefined,
      cast: item.cast ? String(item.cast) : undefined,
    };
  });
  return { sessionToken, categories, seriesItems };
}

export async function fetchXtreamCatalog(params: {
  account: SavedAccount;
  sessionToken?: string;
  type: 'live' | 'vod' | 'series';
}): Promise<{
  sessionToken: string;
  categories: CategoryItem[];
  liveChannels?: LiveChannel[];
  vodItems?: VodItem[];
  seriesItems?: SeriesItem[];
}> {
  const payload = await postJson<{
    sessionToken: string;
    categories: Record<string, unknown>[];
    items: Record<string, unknown>[];
  }>('/api/xtream/catalog', {
    serverUrl: params.account.serverUrl,
    username: params.account.username,
    password: params.account.password,
    sessionToken: params.sessionToken,
    type: params.type,
  });

  return mapCatalogPayload(params.type, payload);
}

export async function fetchDeviceXtreamCatalog(params: {
  deviceId: string;
  code?: string;
  type: 'live' | 'vod' | 'series';
}): Promise<{
  sessionToken: string;
  categories: CategoryItem[];
  liveChannels?: LiveChannel[];
  vodItems?: VodItem[];
  seriesItems?: SeriesItem[];
}> {
  const payload = await postJson<{
    sessionToken: string | null;
    categories: Record<string, unknown>[];
    items: Record<string, unknown>[];
  }>('/api/my-xtream/device/xtream-catalog', {
    deviceId: params.deviceId,
    code: params.code,
    type: params.type,
  });

  return mapCatalogPayload(params.type, payload);
}

export async function fetchShortEpg(params: {
  account: SavedAccount;
  sessionToken?: string;
  streamId: string;
}): Promise<EpgListing[]> {
  try {
    const data = await postJson<{ listings: EpgListing[] }>('/api/xtream/epg', {
      serverUrl: params.account.serverUrl,
      username: params.account.username,
      password: params.account.password,
      sessionToken: params.sessionToken,
      streamId: params.streamId,
    });
    return Array.isArray(data.listings) ? data.listings : [];
  } catch {
    return [];
  }
}

export async function fetchDeviceShortEpg(params: {
  deviceId: string;
  code?: string;
  streamId: string;
}): Promise<EpgListing[]> {
  try {
    const data = await postJson<{ listings: EpgListing[] }>('/api/my-xtream/device/epg', params);
    return Array.isArray(data.listings) ? data.listings : [];
  } catch {
    return [];
  }
}

function mapSeriesEpisodes(rawEpisodes: Record<string, Record<string, unknown>[]>): Record<string, SeriesEpisode[]> {
  const result: Record<string, SeriesEpisode[]> = {};

  for (const [season, list] of Object.entries(rawEpisodes)) {
    if (!Array.isArray(list)) continue;
    result[season] = list.map((ep, idx) => {
      const info = (ep.info || {}) as Record<string, unknown>;
      return {
        id: String(ep.id ?? idx),
        episodeNum: Number(ep.episode_num) || idx + 1,
        title: String(ep.title ?? `ئەڵقەی ${idx + 1}`).trim(),
        containerExtension: String(ep.container_extension || 'mp4').replace(/[^a-zA-Z0-9]/g, '') || 'mp4',
        duration: info.duration ? String(info.duration) : undefined,
        plot: info.plot ? String(info.plot) : undefined,
        image: sanitizeImageUrl(String(info.movie_image ?? '')),
      };
    });
  }
  return result;
}

export async function fetchSeriesEpisodes(params: {
  account: SavedAccount;
  sessionToken?: string;
  seriesId: string;
}): Promise<Record<string, SeriesEpisode[]>> {
  const res = await postJson<{
    data?: {
      episodes?: Record<string, Record<string, unknown>[]>;
    };
  }>('/api/xtream/series-info', {
    serverUrl: params.account.serverUrl,
    username: params.account.username,
    password: params.account.password,
    sessionToken: params.sessionToken,
    seriesId: params.seriesId,
  });

  return mapSeriesEpisodes(res.data?.episodes || {});
}

export async function fetchDeviceSeriesEpisodes(params: {
  deviceId: string;
  code?: string;
  seriesId: string;
}): Promise<Record<string, SeriesEpisode[]>> {
  const res = await postJson<{
    data?: {
      episodes?: Record<string, Record<string, unknown>[]>;
    };
  }>('/api/my-xtream/device/series-info', params);

  return mapSeriesEpisodes(res.data?.episodes || {});
}

export async function fetchM3uFromUrl(url: string, sessionToken?: string): Promise<{ sessionToken: string; content: string }> {
  return postJson<{ sessionToken: string; content: string }>('/api/xtream/m3u', { url, sessionToken });
}

export async function registerCustomStream(url: string, sessionToken?: string): Promise<{ sessionToken: string; playUrl: string }> {
  return postJson<{ sessionToken: string; playUrl: string }>('/api/xtream/register-stream', { url, sessionToken });
}

export function sanitizeImageUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return '';
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function getProxiedLogoUrl(rawUrl: string): string {
  const safe = sanitizeImageUrl(rawUrl);
  if (!safe) return '';
  if (safe.startsWith('http://')) {
    return `/api/xtream/image?u=${encodeURIComponent(toBase64Url(safe))}`;
  }
  return safe;
}

export function decodeBase64Safe(value?: string): string {
  if (!value) return '';
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return value;
  }
}

export function formatExpDate(expDate: string | null | undefined): string {
  if (!expDate) return 'بێ سنوور';
  const num = Number(expDate);
  if (!Number.isFinite(num) || num <= 0) return 'بێ سنوور';
  const d = new Date(num * 1000);
  if (Number.isNaN(d.getTime())) return 'نادیار';
  return d.toLocaleDateString('en-CA');
}

export function isExpired(expDate: string | null | undefined): boolean {
  if (!expDate) return false;
  const num = Number(expDate);
  if (!Number.isFinite(num) || num <= 0) return false;
  return num * 1000 < Date.now();
}
