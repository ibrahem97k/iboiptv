export type MediaSection = 'live' | 'vod' | 'series' | 'favorites' | 'panel';

export type AccountType = 'xtream' | 'm3u';

export interface XtreamUserInfo {
  username: string;
  status: string;
  expDate: string | null;
  activeCons: string;
  maxConnections: string;
  isTrial: boolean;
  allowedOutputFormats: string[];
}

export interface XtreamServerInfo {
  url: string;
  port: string;
  httpsPort: string;
  timezone: string;
  serverProtocol: string;
}

export interface SavedAccount {
  id: string;
  type: AccountType;
  label: string;
  serverUrl: string;
  username: string;
  password: string;
  m3uUrl?: string;
  userInfo?: XtreamUserInfo;
  serverInfo?: XtreamServerInfo;
  createdAt: number;
  lastConnectedAt: number;
}

export interface CategoryItem {
  category_id: string;
  category_name: string;
  parent_id?: number;
}

export interface LiveChannel {
  id: string; // unique key e.g. live:123 or custom:... or m3u:...
  num: number;
  streamId: string;
  name: string;
  icon: string;
  categoryId: string;
  categoryName?: string;
  source: 'xtream' | 'm3u' | 'custom';
  directUrl?: string;
  epgChannelId?: string;
}

export interface VodItem {
  id: string;
  num: number;
  streamId: string;
  name: string;
  icon: string;
  categoryId: string;
  rating?: string;
  containerExtension: string;
  added?: string;
  source?: 'xtream' | 'm3u' | 'custom';
  directUrl?: string;
}

export interface SeriesItem {
  id: string;
  seriesId: string;
  name: string;
  cover: string;
  categoryId: string;
  rating?: string;
  plot?: string;
  releaseDate?: string;
  genre?: string;
  cast?: string;
}

export interface SeriesEpisode {
  id: string;
  episodeNum: number;
  title: string;
  containerExtension: string;
  duration?: string;
  plot?: string;
  image?: string;
}

export interface EpgListing {
  id?: string;
  title?: string;
  description?: string;
  start?: string;
  end?: string;
  start_timestamp?: string | number;
  stop_timestamp?: string | number;
}

export interface PlayableItem {
  key: string;
  kind: 'live' | 'movie' | 'series' | 'custom';
  title: string;
  subtitle?: string;
  icon?: string;
  streamId?: string;
  containerExtension?: string;
  directUrl?: string;
  source: 'xtream' | 'm3u' | 'custom';
  channelRef?: LiveChannel;
}

export interface CustomChannelInput {
  name: string;
  url: string;
  categoryName: string;
  icon?: string;
}
