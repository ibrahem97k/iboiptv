import {
  AlertCircle,
  Grid2X2,
  LayoutGrid,
  List,
  Loader2,
  Menu,
  MessageCircle,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChannelLogo } from './components/ChannelLogo';
import { ActivatedDevicePayload, ConnectModal } from './components/ConnectModal';
import { CustomChannelModal } from './components/CustomChannelModal';
import { MultiScreenPlayer } from './components/MultiScreenPlayer';
import { MyXtreamPanel } from './components/MyXtreamPanel';
import { SeriesModal } from './components/SeriesModal';
import { VideoPlayer } from './components/VideoPlayer';
import {
  CategoryItem,
  CustomChannelInput,
  EpgListing,
  LiveChannel,
  MediaSection,
  PlayableItem,
  SavedAccount,
  SeriesEpisode,
  SeriesItem,
  VodItem,
} from './types';
import {
  connectXtream,
  fetchDeviceShortEpg,
  fetchDeviceXtreamCatalog,
  fetchM3uFromUrl,
  fetchShortEpg,
  fetchXtreamCatalog,
  formatExpDate,
} from './utils/api';
import { buildWhatsAppSubscribeUrl, WHATSAPP_DISPLAY_NUMBER } from './utils/contact';
import { parseM3uPlaylist } from './utils/m3u';
import {
  getOrCreateDeviceId,
  loadAccounts,
  loadActiveAccountId,
  loadAliases,
  loadCustomChannels,
  loadFavorites,
  loadRecents,
  loadSavedActivationCode,
  loadUseProxy,
  saveAccounts,
  saveActiveAccountId,
  saveAliases,
  saveCustomChannels,
  saveFavorites,
  saveRecents,
  saveSavedActivationCode,
  saveUseProxy,
} from './utils/storage';

const ALL_CAT = '__ALL__';
const RECENTS_CAT = '__RECENTS__';
const CUSTOM_CAT = '__CUSTOM__';
const VISIBLE_STEP = 160;
const SLOT_NUM_LABELS = ['١', '٢', '٣', '٤'];

function AutoScrollSentinel({ onLoadMore }: { onLoadMore: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const callbackRef = useRef(onLoadMore);
  callbackRef.current = onLoadMore;

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          callbackRef.current();
        }
      },
      { rootMargin: '500px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className="py-4 flex justify-center" aria-hidden="true">
      <Loader2 className="w-4 h-4 animate-spin text-[#E59A24]/70" />
    </div>
  );
}

export default function App() {
  const [accounts, setAccounts] = useState<SavedAccount[]>(() => loadAccounts());
  const [activeAccountId, setActiveAccountId] = useState<string | null>(() => loadActiveAccountId());
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [showConnectModal, setShowConnectModal] = useState(false);

  const [section, setSection] = useState<MediaSection>('live');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(ALL_CAT);
  const [categorySearch, setCategorySearch] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [mobileCatOpen, setMobileCatOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(VISIBLE_STEP);

  const [liveCategories, setLiveCategories] = useState<CategoryItem[]>([]);
  const [liveChannels, setLiveChannels] = useState<LiveChannel[]>([]);
  const [vodCategories, setVodCategories] = useState<CategoryItem[]>([]);
  const [vodItems, setVodItems] = useState<VodItem[]>([]);
  const [seriesCategories, setSeriesCategories] = useState<CategoryItem[]>([]);
  const [seriesItems, setSeriesItems] = useState<SeriesItem[]>([]);

  const [vodLoadedFor, setVodLoadedFor] = useState<string | null>(null);
  const [seriesLoadedFor, setSeriesLoadedFor] = useState<string | null>(null);

  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [favorites, setFavorites] = useState<string[]>(() => loadFavorites());
  const [recents, setRecents] = useState<string[]>(() => loadRecents());
  const [aliases, setAliases] = useState<Record<string, string>>(() => loadAliases());
  const [customChannels, setCustomChannels] = useState<LiveChannel[]>(() => loadCustomChannels());
  const [useProxy, setUseProxy] = useState<boolean>(() => loadUseProxy());

  const [activePlayable, setActivePlayable] = useState<PlayableItem | null>(null);
  const [isMultiScreen, setIsMultiScreen] = useState(false);
  const [multiSlots, setMultiSlots] = useState<(PlayableItem | null)[]>([null, null, null, null]);
  const [activeSlotIndex, setActiveSlotIndex] = useState(0);
  const [unmutedSlotIndex, setUnmutedSlotIndex] = useState(0);
  const [epgListings, setEpgListings] = useState<EpgListing[]>([]);
  const [epgLoading, setEpgLoading] = useState(false);

  const [channelModalMode, setChannelModalMode] = useState<'add' | 'rename' | null>(null);
  const [renameTarget, setRenameTarget] = useState<LiveChannel | null>(null);
  const [selectedSeries, setSelectedSeries] = useState<SeriesItem | null>(null);
  const [activeDeviceSub, setActiveDeviceSub] = useState<ActivatedDevicePayload['subscription'] | null>(null);
  const [deviceUpstreamActive, setDeviceUpstreamActive] = useState(false);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeAccountId) || null,
    [accounts, activeAccountId]
  );

  const didAutoBoot = useRef(false);
  const deviceCatalogVersionRef = useRef<string | null>(null);

  const loadXtreamData = useCallback(
    async (account: SavedAccount, token?: string, type: 'live' | 'vod' | 'series' = 'live') => {
      setLoadingCatalog(true);
      setCatalogError(null);
      try {
        const res = await fetchXtreamCatalog({
          account,
          sessionToken: token,
          type,
        });
        setSessionToken(res.sessionToken);
        if (type === 'live') {
          setLiveCategories(res.categories);
          setLiveChannels(res.liveChannels || []);
        } else if (type === 'vod') {
          setVodCategories(res.categories);
          setVodItems(res.vodItems || []);
          setVodLoadedFor(account.id);
        } else {
          setSeriesCategories(res.categories);
          setSeriesItems(res.seriesItems || []);
          setSeriesLoadedFor(account.id);
        }
      } catch (err) {
        setCatalogError(err instanceof Error ? err.message : 'هەڵە لە بارکردنی کەناڵەکان.');
      } finally {
        setLoadingCatalog(false);
      }
    },
    []
  );

  const applyM3uContent = useCallback((rawM3u: string, token?: string) => {
    const parsed = parseM3uPlaylist(rawM3u);
    if (token) setSessionToken(token);
    setLiveCategories(parsed.categories);
    setLiveChannels(parsed.channels);
    setVodCategories([]);
    setVodItems([]);
    setSeriesCategories([]);
    setSeriesItems([]);
    setVodLoadedFor(null);
    setSeriesLoadedFor(null);
    setSelectedCategoryId(ALL_CAT);
    setCatalogError(parsed.channels.length === 0 ? 'هیچ کەناڵێک لەم لیستەدا نەدۆزرایەوە.' : null);
  }, []);

  const loadDeviceUpstream = useCallback(
    async (
      deviceId: string,
      code: string | undefined,
      type: 'live' | 'vod' | 'series',
      baseLiveCats?: CategoryItem[],
      baseLiveChs?: LiveChannel[],
      baseVodCats?: CategoryItem[],
      baseVodItems?: VodItem[]
    ) => {
      try {
        const res = await fetchDeviceXtreamCatalog({ deviceId, code, type });
        if (res.sessionToken) setSessionToken(res.sessionToken);
        if (type === 'live') {
          const personalCats = baseLiveCats || [];
          const personalChs = baseLiveChs || [];
          setLiveCategories([...personalCats, ...res.categories]);
          setLiveChannels([...personalChs, ...(res.liveChannels || [])]);
        } else if (type === 'vod') {
          setVodCategories((prev) => {
            const base = baseVodCats ?? prev.filter((c) => c.category_id.startsWith('ibo_vod_cat_'));
            return [...base, ...res.categories];
          });
          setVodItems((prev) => {
            const base = baseVodItems ?? prev.filter((v) => v.id.startsWith('ibo_vod:'));
            return [...base, ...(res.vodItems || [])];
          });
          setVodLoadedFor(`device:${deviceId}`);
        } else {
          setSeriesCategories(res.categories);
          setSeriesItems(res.seriesItems || []);
          setSeriesLoadedFor(`device:${deviceId}`);
        }
      } catch (err) {
        setCatalogError(err instanceof Error ? err.message : 'هەڵە لە بارکردنی کەناڵەکان.');
      }
    },
    []
  );

  const mapPersonalDeviceItems = (payload: ActivatedDevicePayload) => {
    const liveCats: CategoryItem[] = (payload.categories || []).map((c) => ({
      category_id: `ibo_cat_${c.id}`,
      category_name: c.name,
    }));
    const vodCats: CategoryItem[] = (payload.vodCategories || []).map((c) => ({
      category_id: `ibo_vod_cat_${c.id}`,
      category_name: c.name,
    }));
    const liveChs: LiveChannel[] = (payload.channels || [])
      .filter((c) => c.type !== 'vod')
      .map((c, idx) => ({
        id: `ibo:${c.id}`,
        num: c.num || idx + 1,
        streamId: String(c.id),
        name: c.name,
        icon: c.logo,
        categoryId: `ibo_cat_${c.categoryId}`,
        categoryName: c.categoryName || 'گشتی',
        source: 'm3u',
        directUrl: c.url,
      }));
    const vodList: VodItem[] = (payload.channels || [])
      .filter((c) => c.type === 'vod')
      .map((c, idx) => ({
        id: `ibo_vod:${c.id}`,
        num: c.num || idx + 1,
        streamId: String(c.id),
        name: c.name,
        icon: c.logo,
        categoryId: `ibo_vod_cat_${c.categoryId}`,
        containerExtension: c.containerExtension || 'mp4',
        source: 'm3u',
        directUrl: c.url,
      }));
    return { liveCats, vodCats, liveChs, vodList };
  };

  const applyDevicePayload = useCallback(
    (payload: ActivatedDevicePayload) => {
      if (payload.catalogVersion) {
        deviceCatalogVersionRef.current = payload.catalogVersion;
      }
      saveSavedActivationCode(payload.subscription.code);
      setActiveDeviceSub(payload.subscription);
      setActiveAccountId(null);
      saveActiveAccountId(null);

      const { liveCats, vodCats, liveChs, vodList } = mapPersonalDeviceItems(payload);
      setLiveCategories(liveCats);
      setLiveChannels(liveChs);
      setVodCategories(vodCats);
      setVodItems(vodList);
      setSeriesCategories([]);
      setSeriesItems([]);
      setVodLoadedFor(null);
      setSeriesLoadedFor(null);
      setSelectedCategoryId(ALL_CAT);
      setCatalogError(null);
      setShowConnectModal(false);
      setSection('live');

      const hasUpstream = Boolean(payload.hasUpstreamSource);
      setDeviceUpstreamActive(hasUpstream);
      if (hasUpstream) {
        if (payload.upstreamSessionToken) {
          setSessionToken(payload.upstreamSessionToken);
        }
        setLoadingCatalog(true);
        loadDeviceUpstream(
          payload.subscription.deviceId || getOrCreateDeviceId(),
          payload.subscription.code,
          'live',
          liveCats,
          liveChs,
          vodCats,
          vodList
        ).finally(() => setLoadingCatalog(false));
      } else {
        setSessionToken(null);
      }
    },
    [loadDeviceUpstream]
  );

  const refreshDeviceCatalog = useCallback(async (background = false) => {
    const code = activeDeviceSub?.code || loadSavedActivationCode();
    const deviceId = activeDeviceSub?.deviceId || getOrCreateDeviceId();
    if (!code && !activeDeviceSub) return;
    if (!background) {
      setLoadingCatalog(true);
      setCatalogError(null);
    }
    try {
      const res = await fetch('/api/my-xtream/device/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: code || undefined,
          deviceId,
          knownVersion: background ? deviceCatalogVersionRef.current || undefined : undefined,
        }),
      });
      const data = (await res.json()) as ActivatedDevicePayload & { error?: string };
      if (!res.ok) {
        if (!background) {
          setCatalogError(data.error || 'نەتوانرا لیستی کەناڵەکان نوێ بکرێتەوە.');
        }
        return;
      }
      if (data.unchanged) {
        return;
      }
      if (data.catalogVersion) {
        deviceCatalogVersionRef.current = data.catalogVersion;
      }
      setActiveDeviceSub(data.subscription);
      const { liveCats, vodCats, liveChs, vodList } = mapPersonalDeviceItems(data);
      setLiveCategories(liveCats);
      setLiveChannels(liveChs);
      setVodCategories(vodCats);
      setVodItems(vodList);
      setVodLoadedFor(null);
      setSeriesLoadedFor(null);

      const hasUpstream = Boolean(data.hasUpstreamSource);
      setDeviceUpstreamActive(hasUpstream);
      if (hasUpstream) {
        if (data.upstreamSessionToken) {
          setSessionToken(data.upstreamSessionToken);
        }
        await loadDeviceUpstream(
          data.subscription.deviceId || deviceId,
          data.subscription.code,
          'live',
          liveCats,
          liveChs,
          vodCats,
          vodList
        );
      } else {
        setSessionToken(null);
      }
    } catch {
      if (!background) {
        setCatalogError('هەڵە لە پەیوەندیکردن بە سێرڤەرەوە.');
      }
    } finally {
      if (!background) {
        setLoadingCatalog(false);
      }
    }
  }, [activeDeviceSub, loadDeviceUpstream]);

  // Kobani 4K-style live push sync:
  // - If activated device has 0 channels yet, check every 5s.
  // - Once channels are loaded, lightly check catalogVersion every 15s so any new Xtream or channel update pushed by the admin appears on the TV automatically without interrupting playback.
  useEffect(() => {
    if (!activeDeviceSub || activeAccount || section === 'panel') {
      return;
    }
    const intervalMs = liveChannels.length === 0 ? 5000 : 15000;
    const timer = window.setInterval(() => {
      if (!loadingCatalog) {
        refreshDeviceCatalog(liveChannels.length > 0);
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [activeDeviceSub, activeAccount, liveChannels.length, loadingCatalog, section, refreshDeviceCatalog]);

  // Auto-reconnect last active account, activated device, or 1-click ?code= magic activation link on initial load
  useEffect(() => {
    if (didAutoBoot.current) return;
    didAutoBoot.current = true;

    const params = new URLSearchParams(window.location.search);
    const linkCode = (params.get('code') || '').trim().toUpperCase();
    if (linkCode) {
      params.delete('code');
      const nextQuery = params.toString();
      const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
      setLoadingCatalog(true);
      fetch('/api/my-xtream/device/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: linkCode, deviceId: getOrCreateDeviceId() }),
      })
        .then(async (res) => {
          const payload = (await res.json()) as ActivatedDevicePayload & { error?: string };
          if (!res.ok) {
            setCatalogError(payload.error || 'کۆدی چالاککردن هەڵەیە.');
            setLoadingCatalog(false);
            return;
          }
          applyDevicePayload(payload);
          if (!payload.hasUpstreamSource) {
            setLoadingCatalog(false);
          }
        })
        .catch(() => {
          setLoadingCatalog(false);
        });
      return;
    }

    const savedCode = loadSavedActivationCode();
    if (!activeAccount && savedCode) {
      setLoadingCatalog(true);
      fetch('/api/my-xtream/device/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: savedCode, deviceId: getOrCreateDeviceId() }),
      })
        .then(async (res) => {
          if (!res.ok) {
            saveSavedActivationCode(null);
            setLoadingCatalog(false);
            return;
          }
          const payload = (await res.json()) as ActivatedDevicePayload;
          applyDevicePayload(payload);
          if (!payload.hasUpstreamSource) {
            setLoadingCatalog(false);
          }
        })
        .catch(() => {
          setLoadingCatalog(false);
        });
      return;
    }

    if (!activeAccount) return;

    if (activeAccount.type === 'xtream') {
      setLoadingCatalog(true);
      connectXtream({
        serverUrl: activeAccount.serverUrl,
        username: activeAccount.username,
        password: activeAccount.password,
      })
        .then((res) => {
          const updated: SavedAccount = {
            ...activeAccount,
            serverUrl: res.normalizedServerUrl || activeAccount.serverUrl,
            userInfo: res.userInfo,
            serverInfo: res.serverInfo,
            lastConnectedAt: Date.now(),
          };
          setAccounts((prev) => {
            const next = prev.map((a) => (a.id === updated.id ? updated : a));
            saveAccounts(next);
            return next;
          });
          setSessionToken(res.sessionToken);
          return loadXtreamData(updated, res.sessionToken, 'live');
        })
        .catch((err) => {
          setCatalogError(err instanceof Error ? err.message : 'نەتوانرا دووبارە پەیوەندی بکرێت.');
          setLoadingCatalog(false);
        });
    } else if (activeAccount.type === 'm3u' && activeAccount.m3uUrl) {
      setLoadingCatalog(true);
      fetchM3uFromUrl(activeAccount.m3uUrl)
        .then((res) => applyM3uContent(res.content, res.sessionToken))
        .catch((err) => setCatalogError(err instanceof Error ? err.message : 'هەڵە لە هێنانی لیستی M3U.'))
        .finally(() => setLoadingCatalog(false));
    }
  }, [activeAccount, applyM3uContent, applyDevicePayload, loadXtreamData]);

  // Lazy load VOD or Series when tab switched; refresh device catalog when returning from admin panel
  const prevSectionRef = useRef<MediaSection>(section);
  useEffect(() => {
    const prev = prevSectionRef.current;
    prevSectionRef.current = section;
    if (prev === 'panel' && (section === 'live' || section === 'vod') && activeDeviceSub && !activeAccount) {
      refreshDeviceCatalog();
      return;
    }
    if (deviceUpstreamActive && activeDeviceSub && !activeAccount) {
      const deviceId = activeDeviceSub.deviceId || getOrCreateDeviceId();
      const loadedKey = `device:${deviceId}`;
      if (section === 'vod' && vodLoadedFor !== loadedKey && !loadingCatalog) {
        setLoadingCatalog(true);
        loadDeviceUpstream(deviceId, activeDeviceSub.code, 'vod').finally(() => setLoadingCatalog(false));
      } else if (section === 'series' && seriesLoadedFor !== loadedKey && !loadingCatalog) {
        setLoadingCatalog(true);
        loadDeviceUpstream(deviceId, activeDeviceSub.code, 'series').finally(() => setLoadingCatalog(false));
      }
      return;
    }
    if (!activeAccount || activeAccount.type !== 'xtream' || !sessionToken) return;
    if (section === 'vod' && vodLoadedFor !== activeAccount.id && !loadingCatalog) {
      loadXtreamData(activeAccount, sessionToken, 'vod');
    } else if (section === 'series' && seriesLoadedFor !== activeAccount.id && !loadingCatalog) {
      loadXtreamData(activeAccount, sessionToken, 'series');
    }
  }, [
    section,
    activeAccount,
    activeDeviceSub,
    deviceUpstreamActive,
    sessionToken,
    vodLoadedFor,
    seriesLoadedFor,
    loadingCatalog,
    loadXtreamData,
    loadDeviceUpstream,
    refreshDeviceCatalog,
  ]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleLimit(VISIBLE_STEP);
  }, [section, selectedCategoryId, searchQuery]);

  // Fetch EPG for active live Xtream channel (personal account or activated device)
  useEffect(() => {
    if (
      !activePlayable ||
      activePlayable.kind !== 'live' ||
      activePlayable.source !== 'xtream' ||
      !activePlayable.streamId
    ) {
      setEpgListings([]);
      return;
    }

    const canUseAccount = Boolean(activeAccount && activeAccount.type === 'xtream');
    const canUseDevice = Boolean(deviceUpstreamActive && activeDeviceSub && !activeAccount);
    if (!canUseAccount && !canUseDevice) {
      setEpgListings([]);
      return;
    }

    let cancelled = false;
    setEpgLoading(true);
    const req = canUseAccount
      ? fetchShortEpg({
          account: activeAccount!,
          sessionToken: sessionToken || undefined,
          streamId: activePlayable.streamId,
        })
      : fetchDeviceShortEpg({
          deviceId: activeDeviceSub!.deviceId || getOrCreateDeviceId(),
          code: activeDeviceSub!.code,
          streamId: activePlayable.streamId,
        });
    req
      .then((list) => {
        if (!cancelled) setEpgListings(list);
      })
      .finally(() => {
        if (!cancelled) setEpgLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activePlayable?.key, activeAccount, activeDeviceSub, deviceUpstreamActive, sessionToken]);

  const handleXtreamConnected = useCallback(
    (account: SavedAccount, token: string) => {
      setAccounts((prev) => {
        const filtered = prev.filter(
          (a) => !(a.type === 'xtream' && a.serverUrl === account.serverUrl && a.username === account.username)
        );
        const next = [account, ...filtered];
        saveAccounts(next);
        return next;
      });
      setActiveDeviceSub(null);
      setDeviceUpstreamActive(false);
      saveSavedActivationCode(null);
      setActiveAccountId(account.id);
      saveActiveAccountId(account.id);
      setSessionToken(token);
      setShowConnectModal(false);
      setSection('live');
      setSelectedCategoryId(ALL_CAT);
      setActivePlayable(null);
      setVodLoadedFor(null);
      setSeriesLoadedFor(null);
      setVodItems([]);
      setVodCategories([]);
      setSeriesItems([]);
      setSeriesCategories([]);
      loadXtreamData(account, token, 'live');
    },
    [loadXtreamData]
  );

  const handleM3uImported = useCallback(
    (account: SavedAccount, rawM3u: string, token?: string) => {
      setActiveDeviceSub(null);
      setDeviceUpstreamActive(false);
      saveSavedActivationCode(null);
      setAccounts((prev) => {
        const next = [account, ...prev];
        saveAccounts(next);
        return next;
      });
      setActiveAccountId(account.id);
      saveActiveAccountId(account.id);
      setShowConnectModal(false);
      setSection('live');
      setActivePlayable(null);
      applyM3uContent(rawM3u, token);
    },
    [applyM3uContent]
  );

  const handleSelectSavedAccount = useCallback(
    async (account: SavedAccount) => {
      setActiveDeviceSub(null);
      setDeviceUpstreamActive(false);
      saveSavedActivationCode(null);
      setActiveAccountId(account.id);
      saveActiveAccountId(account.id);
      setShowConnectModal(false);
      setSection('live');
      setSelectedCategoryId(ALL_CAT);
      setActivePlayable(null);
      setVodLoadedFor(null);
      setSeriesLoadedFor(null);

      if (account.type === 'xtream') {
        setLoadingCatalog(true);
        setCatalogError(null);
        try {
          const res = await connectXtream({
            serverUrl: account.serverUrl,
            username: account.username,
            password: account.password,
          });
          const updated: SavedAccount = {
            ...account,
            serverUrl: res.normalizedServerUrl || account.serverUrl,
            userInfo: res.userInfo,
            serverInfo: res.serverInfo,
            lastConnectedAt: Date.now(),
          };
          setAccounts((prev) => {
            const next = prev.map((a) => (a.id === updated.id ? updated : a));
            saveAccounts(next);
            return next;
          });
          setSessionToken(res.sessionToken);
          await loadXtreamData(updated, res.sessionToken, 'live');
        } catch (err) {
          setCatalogError(err instanceof Error ? err.message : 'هەڵە لە پەیوەندیکردن.');
          setLoadingCatalog(false);
        }
      } else if (account.type === 'm3u' && account.m3uUrl) {
        setLoadingCatalog(true);
        setCatalogError(null);
        try {
          const res = await fetchM3uFromUrl(account.m3uUrl);
          applyM3uContent(res.content, res.sessionToken);
        } catch (err) {
          setCatalogError(err instanceof Error ? err.message : 'هەڵە لە هێنانی لیستی M3U.');
        } finally {
          setLoadingCatalog(false);
        }
      }
    },
    [applyM3uContent, loadXtreamData]
  );

  const handleDeleteSavedAccount = useCallback(
    (id: string) => {
      setAccounts((prev) => {
        const next = prev.filter((a) => a.id !== id);
        saveAccounts(next);
        return next;
      });
      if (activeAccountId === id) {
        setActiveAccountId(null);
        saveActiveAccountId(null);
        setSessionToken(null);
        setLiveChannels([]);
        setLiveCategories([]);
        setVodItems([]);
        setSeriesItems([]);
        setActivePlayable(null);
      }
    },
    [activeAccountId]
  );

  const displayChannelName = useCallback(
    (ch: LiveChannel) => aliases[ch.id] || ch.name,
    [aliases]
  );

  const allCombinedLiveChannels = useMemo(() => {
    return [...customChannels, ...liveChannels];
  }, [customChannels, liveChannels]);

  const toggleFavorite = useCallback((id: string) => {
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev];
      saveFavorites(next);
      return next;
    });
  }, []);

  const recordRecent = useCallback((id: string) => {
    setRecents((prev) => {
      const next = [id, ...prev.filter((x) => x !== id)].slice(0, 40);
      saveRecents(next);
      return next;
    });
  }, []);

  const playLiveChannel = useCallback(
    (ch: LiveChannel) => {
      recordRecent(ch.id);
      const playable: PlayableItem = {
        key: ch.id,
        kind: ch.source === 'xtream' ? 'live' : 'custom',
        title: displayChannelName(ch),
        subtitle: ch.categoryName || 'گشتی',
        icon: ch.icon,
        streamId: ch.source === 'xtream' ? ch.streamId : undefined,
        directUrl: ch.directUrl,
        source: ch.source,
        channelRef: ch,
      };
      if (isMultiScreen) {
        const next = [...multiSlots];
        next[activeSlotIndex] = playable;
        const nextEmpty = next.findIndex((s, idx) => idx !== activeSlotIndex && s === null);
        setMultiSlots(next);
        setUnmutedSlotIndex(activeSlotIndex);
        setActiveSlotIndex(nextEmpty !== -1 ? nextEmpty : (activeSlotIndex + 1) % 4);
        setActivePlayable(playable);
        return;
      }
      setActivePlayable(playable);
    },
    [displayChannelName, recordRecent, isMultiScreen, multiSlots, activeSlotIndex]
  );

  const toggleMultiScreen = useCallback(() => {
    if (!isMultiScreen) {
      const hasAny = multiSlots.some(Boolean);
      if (!hasAny && activePlayable && (activePlayable.kind === 'live' || activePlayable.kind === 'custom')) {
        setMultiSlots([activePlayable, null, null, null]);
        setActiveSlotIndex(1);
        setUnmutedSlotIndex(0);
      }
      setIsMultiScreen(true);
      return;
    }
    const fallback = multiSlots[activeSlotIndex] || multiSlots.find(Boolean) || null;
    if (fallback) setActivePlayable(fallback);
    setIsMultiScreen(false);
  }, [isMultiScreen, activePlayable, multiSlots, activeSlotIndex]);

  const loadMoreItems = useCallback(() => {
    setVisibleLimit((l) => l + VISIBLE_STEP);
  }, []);

  const playVodItem = useCallback((vod: VodItem) => {
    setActivePlayable({
      key: vod.id,
      kind: 'movie',
      title: vod.name,
      subtitle: vod.rating ? `هەڵسەنگاندن ${vod.rating}` : 'فیلم',
      icon: vod.icon,
      streamId: vod.source === 'm3u' || vod.source === 'custom' ? undefined : vod.streamId,
      directUrl: vod.directUrl,
      containerExtension: vod.containerExtension,
      source: vod.source || 'xtream',
    });
  }, []);

  const playSeriesEpisode = useCallback((series: SeriesItem, ep: SeriesEpisode, season: string) => {
    setSelectedSeries(null);
    setActivePlayable({
      key: `ep:${ep.id}`,
      kind: 'series',
      title: `${series.name} — وەرزی ${season} · ئەڵقەی ${ep.episodeNum}`,
      subtitle: ep.title,
      icon: ep.image || series.cover,
      streamId: ep.id,
      containerExtension: ep.containerExtension,
      source: 'xtream',
    });
  }, []);

  const handleAddCustomChannel = useCallback((input: CustomChannelInput) => {
    const newCh: LiveChannel = {
      id: `custom:${Date.now()}`,
      num: customChannels.length + 1,
      streamId: String(Date.now()),
      name: input.name,
      icon: input.icon || '',
      categoryId: CUSTOM_CAT,
      categoryName: input.categoryName,
      source: 'custom',
      directUrl: input.url,
    };
    setCustomChannels((prev) => {
      const next = [newCh, ...prev];
      saveCustomChannels(next);
      return next;
    });
    playLiveChannel(newCh);
  }, [customChannels.length, playLiveChannel]);

  const handleRenameChannel = useCallback((channelId: string, newName: string) => {
    setAliases((prev) => {
      const next = { ...prev, [channelId]: newName };
      saveAliases(next);
      return next;
    });
    setActivePlayable((prev) => (prev && prev.key === channelId ? { ...prev, title: newName } : prev));
  }, []);

  const handleDeleteCustomChannel = useCallback((channelId: string) => {
    setCustomChannels((prev) => {
      const next = prev.filter((c) => c.id !== channelId);
      saveCustomChannels(next);
      return next;
    });
    setActivePlayable((prev) => (prev && prev.key === channelId ? null : prev));
  }, []);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    const list = section === 'vod' ? vodItems : section === 'series' ? seriesItems : liveChannels;
    for (const item of list) {
      map.set(item.categoryId, (map.get(item.categoryId) || 0) + 1);
    }
    return map;
  }, [section, liveChannels, vodItems, seriesItems]);

  const activeCategories = useMemo(() => {
    const source = section === 'vod' ? vodCategories : section === 'series' ? seriesCategories : liveCategories;
    const q = categorySearch.trim().toLowerCase();
    if (!q) return source;
    return source.filter((c) => c.category_name.toLowerCase().includes(q));
  }, [section, liveCategories, vodCategories, seriesCategories, categorySearch]);

  const filteredLiveChannels = useMemo(() => {
    let base: LiveChannel[] = allCombinedLiveChannels;
    if (section === 'favorites') {
      const favSet = new Set(favorites);
      base = base.filter((c) => favSet.has(c.id));
    } else if (selectedCategoryId === RECENTS_CAT) {
      const byId = new Map(base.map((c) => [c.id, c]));
      base = recents.map((id) => byId.get(id)).filter((c): c is LiveChannel => Boolean(c));
    } else if (selectedCategoryId === CUSTOM_CAT) {
      base = customChannels;
    } else if (selectedCategoryId !== ALL_CAT) {
      base = liveChannels.filter((c) => c.categoryId === selectedCategoryId);
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((c) => {
      const display = (aliases[c.id] || c.name).toLowerCase();
      return display.includes(q) || c.name.toLowerCase().includes(q) || String(c.num).includes(q);
    });
  }, [
    allCombinedLiveChannels,
    liveChannels,
    customChannels,
    section,
    selectedCategoryId,
    favorites,
    recents,
    searchQuery,
    aliases,
  ]);

  const filteredVod = useMemo(() => {
    let base = vodItems;
    if (selectedCategoryId !== ALL_CAT) {
      base = base.filter((v) => v.categoryId === selectedCategoryId);
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((v) => v.name.toLowerCase().includes(q));
  }, [vodItems, selectedCategoryId, searchQuery]);

  const filteredSeries = useMemo(() => {
    let base = seriesItems;
    if (selectedCategoryId !== ALL_CAT) {
      base = base.filter((s) => s.categoryId === selectedCategoryId);
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((s) => s.name.toLowerCase().includes(q));
  }, [seriesItems, selectedCategoryId, searchQuery]);

  // Prev / Next live channel navigation
  const activeChannelIndex = useMemo(() => {
    if (!activePlayable || !activePlayable.channelRef) return -1;
    return filteredLiveChannels.findIndex((c) => c.id === activePlayable.key);
  }, [activePlayable, filteredLiveChannels]);

  const handlePrevChannel = useCallback(() => {
    if (filteredLiveChannels.length === 0) return;
    const nextIdx = activeChannelIndex <= 0 ? filteredLiveChannels.length - 1 : activeChannelIndex - 1;
    playLiveChannel(filteredLiveChannels[nextIdx]);
  }, [activeChannelIndex, filteredLiveChannels, playLiveChannel]);

  const handleNextChannel = useCallback(() => {
    if (filteredLiveChannels.length === 0) return;
    const nextIdx = activeChannelIndex < 0 || activeChannelIndex >= filteredLiveChannels.length - 1 ? 0 : activeChannelIndex + 1;
    playLiveChannel(filteredLiveChannels[nextIdx]);
  }, [activeChannelIndex, filteredLiveChannels, playLiveChannel]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (showConnectModal || channelModalMode || selectedSeries) return;
      if (section === 'live' || section === 'favorites') {
        if (e.key === 'ArrowDown' || e.key === 'PageDown') {
          e.preventDefault();
          handleNextChannel();
        } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
          e.preventDefault();
          handlePrevChannel();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [section, showConnectModal, channelModalMode, selectedSeries, handleNextChannel, handlePrevChannel]);

  // If no active account, no activated device, and no custom channels, show clean full-page onboarding connect screen
  if (!activeAccount && !activeDeviceSub && customChannels.length === 0 && section !== 'panel') {
    return (
      <ConnectModal
        isFullPage
        savedAccounts={accounts}
        activeAccountId={activeAccountId}
        onXtreamConnected={handleXtreamConnected}
        onM3uImported={handleM3uImported}
        onSelectSavedAccount={handleSelectSavedAccount}
        onDeleteSavedAccount={handleDeleteSavedAccount}
        onOpenPersonalPanel={() => setSection('panel')}
        onDeviceActivated={applyDevicePayload}
      />
    );
  }

  const navItems: { id: MediaSection; label: string }[] = [
    { id: 'live', label: 'تەلفزیۆن' },
    { id: 'vod', label: 'فیلم' },
    { id: 'series', label: 'زنجیرە' },
    { id: 'favorites', label: 'دڵخوازەکان' },
    { id: 'panel', label: 'پانێڵی بەڕێوەبەر' },
  ];

  const handlePlayPersonalChannel = (ch: { name: string; url: string; logo: string; categoryName: string; type: 'live' | 'vod' }) => {
    setActivePlayable({
      key: `personal:${ch.url}`,
      kind: ch.type === 'vod' ? 'movie' : 'custom',
      title: ch.name,
      subtitle: ch.categoryName,
      icon: ch.logo,
      directUrl: ch.url,
      source: 'custom',
    });
    setSection('live');
  };

  const handlePlayAllPersonalChannels = (
    list: { id: number; num: number; name: string; url: string; logo: string; categoryName: string }[],
    cats?: { category_id: string; category_name: string }[]
  ) => {
    const catIdByName = new Map((cats || []).map((c) => [c.category_name, c.category_id]));
    const mapped: LiveChannel[] = list.map((c) => ({
      id: `personal:${c.id}`,
      num: c.num,
      streamId: String(c.id),
      name: c.name,
      icon: c.logo,
      categoryId: catIdByName.get(c.categoryName) || CUSTOM_CAT,
      categoryName: c.categoryName,
      source: 'custom',
      directUrl: c.url,
    }));
    if (cats && cats.length > 0) {
      setLiveCategories(cats);
      setLiveChannels(mapped);
      setSelectedCategoryId(ALL_CAT);
    } else {
      setCustomChannels(mapped);
      saveCustomChannels(mapped);
      setSelectedCategoryId(CUSTOM_CAT);
    }
    setSection('live');
    if (mapped.length > 0) {
      playLiveChannel(mapped[0]);
    }
  };

  const isPlayerWorkspace = section === 'live' || section === 'favorites' || activePlayable !== null;

  const sidebarContent = (
    <div className="flex flex-col h-full min-h-0">
      <div className="p-3 border-b border-white/[0.08]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#7C8596] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={categorySearch}
            onChange={(e) => setCategorySearch(e.target.value)}
            placeholder="گەڕان لە پۆلەکان..."
            className="w-full pr-8 pl-3 py-1.5 text-xs bg-[#14171E] border border-white/[0.08] rounded-md text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5">
        <button
          type="button"
          onClick={() => {
            setSelectedCategoryId(ALL_CAT);
            setMobileCatOpen(false);
          }}
          className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-md transition-colors cursor-pointer ${
            selectedCategoryId === ALL_CAT
              ? 'bg-[#E59A24]/15 text-[#F5B74F] font-semibold'
              : 'text-[#C4CBD6] hover:bg-white/[0.05] hover:text-white'
          }`}
        >
          <span className="truncate">
            {section === 'vod' ? 'هەموو فیلمەکان' : section === 'series' ? 'هەموو زنجیرەکان' : 'هەموو کەناڵەکان'}
          </span>
          <span className="font-mono tabular-nums text-[11px] opacity-75">
            {section === 'vod' ? vodItems.length : section === 'series' ? seriesItems.length : allCombinedLiveChannels.length}
          </span>
        </button>

        {(section === 'live') && (
          <>
            <button
              type="button"
              onClick={() => {
                setSelectedCategoryId(RECENTS_CAT);
                setMobileCatOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-md transition-colors cursor-pointer ${
                selectedCategoryId === RECENTS_CAT
                  ? 'bg-[#E59A24]/15 text-[#F5B74F] font-semibold'
                  : 'text-[#C4CBD6] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="truncate">دوایین بینراوەکان</span>
              <span className="font-mono tabular-nums text-[11px] opacity-75">{recents.length}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedCategoryId(CUSTOM_CAT);
                setMobileCatOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-md transition-colors cursor-pointer ${
                selectedCategoryId === CUSTOM_CAT
                  ? 'bg-[#E59A24]/15 text-[#F5B74F] font-semibold'
                  : 'text-[#C4CBD6] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="truncate">زیادکراوەکانی من</span>
              <span className="font-mono tabular-nums text-[11px] opacity-75">{customChannels.length}</span>
            </button>
          </>
        )}

        <div className="my-2 border-t border-white/[0.06]" />

        {activeCategories.map((cat) => {
          const isActive = selectedCategoryId === cat.category_id;
          return (
            <button
              key={cat.category_id}
              type="button"
              onClick={() => {
                setSelectedCategoryId(cat.category_id);
                setMobileCatOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-md transition-colors cursor-pointer text-right ${
                isActive
                  ? 'bg-[#E59A24]/15 text-[#F5B74F] font-semibold'
                  : 'text-[#B8C0CE] hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="truncate">{cat.category_name}</span>
              <span className="font-mono tabular-nums text-[11px] opacity-65 shrink-0">
                {categoryCounts.get(cat.category_id) || 0}
              </span>
            </button>
          );
        })}
      </div>

      {activeDeviceSub ? (
        <div className="p-3 border-t border-white/[0.08] text-[11px] text-[#7C8596] space-y-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[#E59A24] font-medium">IBO iptv</span>
              <span className="font-mono tabular-nums shrink-0">
                {activeDeviceSub.expiresAt ? new Date(activeDeviceSub.expiresAt * 1000).toLocaleDateString('en-CA') : 'بێ سنوور'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[#86EFAC]">چالاکە</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono truncate" dir="ltr">{activeDeviceSub.deviceId}</span>
            </div>
          </div>
          <a
            href={buildWhatsAppSubscribeUrl(activeDeviceSub.deviceId)}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-1.5 px-2.5 rounded-md bg-[#22C55E]/15 hover:bg-[#22C55E]/25 text-[#86EFAC] text-[11px] font-medium transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <MessageCircle className="w-3.5 h-3.5 shrink-0" />
            <span>واتسئەپ</span>
            <span className="font-mono" dir="ltr">{WHATSAPP_DISPLAY_NUMBER}</span>
          </a>
        </div>
      ) : (
        <div className="p-3 border-t border-white/[0.08] text-[11px] text-[#7C8596] space-y-2">
          {activeAccount?.userInfo && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[#B8C0CE] font-medium">{activeAccount.label}</span>
                <span className="font-mono tabular-nums shrink-0">{formatExpDate(activeAccount.userInfo.expDate)}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span>{activeAccount.userInfo.status === 'Active' ? 'چالاک' : activeAccount.userInfo.status}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {activeAccount.userInfo.activeCons}/{activeAccount.userInfo.maxConnections}
                </span>
              </div>
            </div>
          )}
          <a
            href={buildWhatsAppSubscribeUrl(getOrCreateDeviceId())}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-1.5 px-2.5 rounded-md bg-[#22C55E]/15 hover:bg-[#22C55E]/25 text-[#86EFAC] text-[11px] font-medium transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <MessageCircle className="w-3.5 h-3.5 shrink-0" />
            <span>اشتراک</span>
            <span className="font-mono" dir="ltr">{WHATSAPP_DISPLAY_NUMBER}</span>
          </a>
        </div>
      )}
    </div>
  );

  return (
    <div className="h-dvh w-full max-w-full flex flex-col bg-[#0B0D11] text-[#F1F3F7] overflow-hidden">
      {/* Top Bar — clean 3-zone contract on desktop/TV, all 5 tabs visible on mobile */}
      <header className="shrink-0 border-b border-white/[0.08] bg-[#0D1015]">
        <div className="h-14 min-[1920px]:h-16 flex items-center justify-between gap-2.5 sm:gap-6 lg:gap-8 px-3 sm:px-6 min-[1920px]:px-8">
          {/* Zone 1: Brand wordmark */}
          <button
            type="button"
            onClick={() => {
              setSection('live');
              setSelectedCategoryId(ALL_CAT);
            }}
            dir="ltr"
            className="text-base sm:text-lg font-bold tracking-tight text-[#F1F3F7] whitespace-nowrap shrink-0 cursor-pointer"
          >
            IBO iptv
          </button>

          {/* Zone 2: Desktop / Smart TV single-line nav links */}
          <nav className="hidden md:flex items-center gap-6 lg:gap-7 min-w-0">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSection(item.id);
                    setSelectedCategoryId(ALL_CAT);
                    setSearchQuery('');
                  }}
                  className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-[#F1F3F7]' : 'text-[#8E98A8] hover:text-[#D1D7E2]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 -bottom-[15px] h-[2px] bg-[#E59A24]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setShowConnectModal(true)}
              className="px-3 sm:px-4 py-1.5 sm:py-2 text-xs font-semibold rounded-md bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              سێرڤەرەکان
            </button>
          </div>
        </div>

        {/* Mobile compact nav row so all sections including Admin Panel are always visible */}
        <nav className="md:hidden grid grid-cols-5 border-t border-white/[0.06] bg-[#0B0E13]">
          {navItems.map((item) => {
            const active = section === item.id;
            const mobileLabel = item.id === 'panel' ? 'بەڕێوەبەر' : item.id === 'favorites' ? 'دڵخواز' : item.label;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setSelectedCategoryId(ALL_CAT);
                  setSearchQuery('');
                }}
                className={`relative py-2 px-1 text-[11px] font-medium transition-colors text-center truncate cursor-pointer ${
                  active ? 'text-[#F5B74F]' : 'text-[#8E98A8]'
                }`}
              >
                {mobileLabel}
                {active && (
                  <span className="absolute inset-x-2 bottom-0 h-[2px] bg-[#E59A24] rounded-full" />
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main workspace body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Desktop & Smart TV Categories Sidebar (Right side in RTL) */}
        {section !== 'favorites' && section !== 'panel' && (
          <aside className="hidden lg:flex w-60 min-[1600px]:w-72 min-[2200px]:w-80 shrink-0 flex-col bg-[#0F1218] border-l border-white/[0.08] min-h-0">
            {sidebarContent}
          </aside>
        )}

        {/* Mobile Categories Drawer */}
        {mobileCatOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div className="w-72 max-w-[82vw] bg-[#0F1218] border-l border-white/[0.1] h-full flex flex-col">
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08]">
                <span className="text-sm font-semibold">پۆلەکان</span>
                <button
                  type="button"
                  onClick={() => setMobileCatOpen(false)}
                  aria-label="داخستن"
                  className="p-1.5 rounded hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0">{sidebarContent}</div>
            </div>
            <button
              type="button"
              onClick={() => setMobileCatOpen(false)}
              aria-label="داخستن"
              className="flex-1 bg-black/60"
            />
          </div>
        )}

        {/* Content Region */}
        {section === 'panel' ? (
          <MyXtreamPanel
            activeAccount={activeAccount}
            activeLiveChannels={liveChannels}
            onPlayPersonalChannel={handlePlayPersonalChannel}
            onPlayAllPersonalChannels={handlePlayAllPersonalChannels}
          />
        ) : isPlayerWorkspace && (section === 'live' || section === 'favorites') ? (
          <main className="flex-1 flex flex-col xl:flex-row min-w-0 min-h-0 overflow-hidden">
            {/* Player Stage — shrink-0 on mobile so full screen is always visible */}
            <section className="w-full shrink-0 xl:flex-1 xl:min-w-0 xl:overflow-y-auto p-0 sm:p-4 xl:p-5 bg-[#07080B] xl:bg-transparent border-b xl:border-b-0 border-white/[0.08]">
              {isMultiScreen ? (
                <MultiScreenPlayer
                  slots={multiSlots}
                  activeSlotIndex={activeSlotIndex}
                  unmutedSlotIndex={unmutedSlotIndex}
                  sessionToken={sessionToken}
                  useProxy={useProxy}
                  onSelectSlot={setActiveSlotIndex}
                  onSetUnmutedSlot={setUnmutedSlotIndex}
                  onClearSlot={(idx) => {
                    setMultiSlots((prev) => {
                      const next = [...prev];
                      next[idx] = null;
                      return next;
                    });
                    setActiveSlotIndex(idx);
                  }}
                  onExpandSingle={(idx) => {
                    const target = multiSlots[idx];
                    if (target) setActivePlayable(target);
                    setIsMultiScreen(false);
                  }}
                  onExitMultiScreen={toggleMultiScreen}
                  onStreamSessionUpdate={setSessionToken}
                />
              ) : (
                <VideoPlayer
                  item={activePlayable}
                  sessionToken={sessionToken}
                  useProxy={useProxy}
                  onToggleProxy={() =>
                    setUseProxy((prev) => {
                      const next = !prev;
                      saveUseProxy(next);
                      return next;
                    })
                  }
                  isFavorite={activePlayable ? favorites.includes(activePlayable.key) : false}
                  onToggleFavorite={() => activePlayable && toggleFavorite(activePlayable.key)}
                  onPrevChannel={filteredLiveChannels.length > 1 ? handlePrevChannel : undefined}
                  onNextChannel={filteredLiveChannels.length > 1 ? handleNextChannel : undefined}
                  epgListings={epgListings}
                  epgLoading={epgLoading}
                  onStreamSessionUpdate={setSessionToken}
                  onRenameClick={
                    activePlayable?.channelRef
                      ? () => {
                          setRenameTarget(activePlayable.channelRef!);
                          setChannelModalMode('rename');
                        }
                      : undefined
                  }
                />
              )}
            </section>

            {/* Channel Directory Column */}
            <section className="w-full xl:w-[370px] min-[1600px]:w-[420px] min-[2200px]:w-[480px] flex-1 xl:flex-none xl:shrink-0 flex flex-col bg-[#0E1116] xl:border-r border-white/[0.08] min-h-0 overflow-hidden">
              {/* Toolbar */}
              <div className="p-3 border-b border-white/[0.08] space-y-2.5 shrink-0">
                <div className="flex items-center gap-2">
                  {section !== 'favorites' && (
                    <button
                      type="button"
                      onClick={() => setMobileCatOpen(true)}
                      aria-label="پۆلەکان"
                      className="lg:hidden p-2 rounded-md bg-[#161A22] border border-white/[0.08] text-[#D1D7E2] cursor-pointer shrink-0"
                    >
                      <Menu className="w-4 h-4" />
                    </button>
                  )}

                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-[#7C8596] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="گەڕان بەدوای کەناڵ..."
                      className="w-full pr-8 pl-3 py-2 text-xs bg-[#151921] border border-white/[0.08] rounded-md text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setChannelModalMode('add')}
                    title="زیادکردنی کەناڵ بە دەستی"
                    className="p-2 rounded-md bg-[#161A22] hover:bg-[#1E232E] border border-white/[0.08] text-[#D1D7E2] transition-colors cursor-pointer shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={toggleMultiScreen}
                    title={isMultiScreen ? 'گەڕانەوە بۆ ١ شاشە' : 'کردنەوەی ٤ شاشە پێکەوە'}
                    className={`inline-flex items-center gap-1 px-2 py-2 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isMultiScreen
                        ? 'bg-[#E59A24] border-[#E59A24] text-[#0B0D11] font-semibold'
                        : 'bg-[#161A22] hover:bg-[#1E232E] border-white/[0.08] text-[#D1D7E2]'
                    }`}
                  >
                    <Grid2X2 className="w-3.5 h-3.5" />
                    <span>٤ شاشە</span>
                  </button>

                  <div className="flex items-center p-0.5 bg-[#151921] border border-white/[0.08] rounded-md shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewMode('list')}
                      aria-label="لیست"
                      className={`p-1.5 rounded transition-colors cursor-pointer ${
                        viewMode === 'list' ? 'bg-[#252B37] text-white' : 'text-[#7C8596] hover:text-white'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      aria-label="تۆڕ"
                      className={`p-1.5 rounded transition-colors cursor-pointer ${
                        viewMode === 'grid' ? 'bg-[#252B37] text-white' : 'text-[#7C8596] hover:text-white'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-[#8E98A8] px-0.5">
                  <span className="truncate">
                    {section === 'favorites'
                      ? 'کەناڵە دڵخوازەکان'
                      : selectedCategoryId === ALL_CAT
                        ? 'هەموو کەناڵەکان'
                        : selectedCategoryId === RECENTS_CAT
                          ? 'دوایین بینراوەکان'
                          : selectedCategoryId === CUSTOM_CAT
                            ? 'زیادکراوەکانی من'
                            : liveCategories.find((c) => c.category_id === selectedCategoryId)?.category_name || 'کەناڵەکان'}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono tabular-nums">{filteredLiveChannels.length} کەناڵ</span>
                    {(activeAccount?.type === 'xtream' || activeDeviceSub) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (activeAccount?.type === 'xtream') {
                            loadXtreamData(activeAccount, sessionToken || undefined, 'live');
                          } else {
                            refreshDeviceCatalog();
                          }
                        }}
                        title="نوێکردنەوەی لیستی کەناڵەکان"
                        className="text-[#8E98A8] hover:text-[#E59A24] transition-colors cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${loadingCatalog ? 'animate-spin' : ''}`} />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Channel List */}
              <div className="flex-1 overflow-y-auto min-h-0">
                {loadingCatalog && liveChannels.length === 0 ? (
                  <div className="p-3 space-y-2">
                    {Array.from({ length: 10 }).map((_, i) => (
                      <div key={i} className="h-12 rounded-md bg-white/[0.04] animate-pulse" />
                    ))}
                  </div>
                ) : catalogError && filteredLiveChannels.length === 0 ? (
                  <div className="p-6 text-center space-y-3">
                    <AlertCircle className="w-7 h-7 text-[#EF4444] mx-auto" />
                    <p className="text-xs text-[#FCA5A5] leading-relaxed">{catalogError}</p>
                    {(activeAccount?.type === 'xtream' || activeDeviceSub) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (activeAccount?.type === 'xtream') {
                            loadXtreamData(activeAccount, sessionToken || undefined, 'live');
                          } else {
                            refreshDeviceCatalog();
                          }
                        }}
                        className="px-4 py-2 text-xs font-semibold rounded-md bg-[#E59A24] text-[#0B0D11] cursor-pointer"
                      >
                        هەوڵدانەوە
                      </button>
                    )}
                  </div>
                ) : filteredLiveChannels.length === 0 ? (
                  <div className="p-8 text-center space-y-3">
                    <p className="text-sm font-medium text-[#D1D7E2]">
                      {activeDeviceSub && liveChannels.length === 0 && section !== 'favorites'
                        ? 'ئامێرەکەت چالاکە، بەڵام هیچ کەناڵێک لە پانێڵدا نییە'
                        : 'هیچ کەناڵێک نەدۆزرایەوە'}
                    </p>
                    <p className="text-xs text-[#7C8596] leading-relaxed">
                      {section === 'favorites'
                        ? 'ئەستێرەی تەنیشت هەر کەناڵێک کلیک بکە بۆ زیادکردنی بۆ دڵخوازەکان.'
                        : activeDeviceSub && liveChannels.length === 0
                          ? 'تکایە بەڕێوەبەر لە «پانێڵی بەڕێوەبەر» → «کەناڵەکان» کەناڵەکان زیاد بکات یان لیستی M3U هاوردە بکات، پاشان دوگمەی نوێکردنەوە دابگرە.'
                          : 'گەڕانەکەت بگۆڕە یان کەناڵێکی نوێ بە دەستی زیاد بکە.'}
                    </p>
                    {activeDeviceSub && liveChannels.length === 0 && section !== 'favorites' && (
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => refreshDeviceCatalog(false)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-[#E59A24] text-[#0B0D11] cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${loadingCatalog ? 'animate-spin' : ''}`} />
                          <span>نوێکردنەوە</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSection('panel')}
                          className="px-3.5 py-2 text-xs font-medium rounded-md border border-white/[0.12] text-[#D1D7E2] hover:bg-white/[0.06] cursor-pointer"
                        >
                          کردنەوەی پانێڵی بەڕێوەبەر
                        </button>
                      </div>
                    )}
                  </div>
                ) : viewMode === 'list' ? (
                  <div className="divide-y divide-white/[0.05]">
                    {filteredLiveChannels.slice(0, visibleLimit).map((ch) => {
                      const slotIdx = isMultiScreen ? multiSlots.findIndex((s) => s?.key === ch.id) : -1;
                      const isActive = isMultiScreen ? slotIdx !== -1 : activePlayable?.key === ch.id;
                      const isFav = favorites.includes(ch.id);
                      const label = displayChannelName(ch);
                      return (
                        <div
                          key={ch.id}
                          className={`group flex items-center gap-3 px-3 py-2.5 transition-colors ${
                            isActive ? 'bg-[#E59A24]/12' : 'hover:bg-white/[0.04]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => playLiveChannel(ch)}
                            className="flex-1 flex items-center gap-3 min-w-0 text-right cursor-pointer"
                          >
                            <span
                              className={`font-mono tabular-nums text-[11px] w-7 shrink-0 text-center ${
                                slotIdx !== -1 ? 'font-bold text-[#0B0D11] bg-[#E59A24] rounded py-0.5' : 'text-[#667085]'
                              }`}
                            >
                              {slotIdx !== -1 ? SLOT_NUM_LABELS[slotIdx] : ch.num}
                            </span>
                            <ChannelLogo src={ch.icon} name={label} className="w-9 h-9" />
                            <div className="min-w-0 flex-1">
                              <p
                                className={`text-sm truncate ${
                                  isActive ? 'text-[#F5B74F] font-semibold' : 'text-[#E6E9EF] font-medium'
                                }`}
                              >
                                {label}
                              </p>
                              <p className="text-[11px] text-[#7C8596] truncate">
                                {ch.categoryName || 'گشتی'}
                              </p>
                            </div>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setRenameTarget(ch);
                                setChannelModalMode('rename');
                              }}
                              title="گۆڕینی ناو"
                              className="p-1.5 rounded text-[#667085] hover:text-white opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {ch.source === 'custom' && (
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomChannel(ch.id)}
                                title="سڕینەوە"
                                className="p-1.5 rounded text-[#667085] hover:text-[#EF4444] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleFavorite(ch.id)}
                              title={isFav ? 'لابردن لە دڵخوازەکان' : 'زیادکردن بۆ دڵخوازەکان'}
                              className={`p-1.5 rounded transition-colors cursor-pointer ${
                                isFav ? 'text-[#E59A24]' : 'text-[#555E70] hover:text-[#D1D7E2]'
                              }`}
                            >
                              <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5 p-3">
                    {filteredLiveChannels.slice(0, visibleLimit).map((ch) => {
                      const slotIdx = isMultiScreen ? multiSlots.findIndex((s) => s?.key === ch.id) : -1;
                      const isActive = isMultiScreen ? slotIdx !== -1 : activePlayable?.key === ch.id;
                      const label = displayChannelName(ch);
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => playLiveChannel(ch)}
                          className={`relative flex flex-col items-center gap-2 p-3 rounded-lg border text-center transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-[#E59A24]/12 border-[#E59A24]/45'
                              : 'bg-[#14171E] border-white/[0.06] hover:border-white/20'
                          }`}
                        >
                          {slotIdx !== -1 && (
                            <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded bg-[#E59A24] text-[#0B0D11] text-[10px] font-bold flex items-center justify-center">
                              {SLOT_NUM_LABELS[slotIdx]}
                            </span>
                          )}
                          <ChannelLogo src={ch.icon} name={label} className="w-12 h-12" />
                          <span className={`text-xs truncate w-full ${isActive ? 'text-[#F5B74F] font-semibold' : 'text-[#E6E9EF]'}`}>
                            {label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {filteredLiveChannels.length > visibleLimit && (
                  <AutoScrollSentinel onLoadMore={loadMoreItems} />
                )}
              </div>
            </section>
          </main>
        ) : (
          /* VOD & Series Browser */
          <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
            {/* Inline Player overlay when watching VOD/Series */}
            {activePlayable && (
              <div className="p-0 sm:p-4 border-b border-white/[0.08] bg-[#07080B] shrink-0 max-h-[75vh] overflow-y-auto">
                <div className="flex items-center justify-between px-3 py-2 sm:px-0 sm:mb-2">
                  <span className="text-xs sm:text-sm font-semibold text-[#F1F3F7] truncate">{activePlayable.title}</span>
                  <button
                    type="button"
                    onClick={() => setActivePlayable(null)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-[#D1D7E2] bg-[#171B23] hover:bg-[#222733] rounded-md cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>داخستن</span>
                  </button>
                </div>
                <div className="max-w-4xl mx-auto">
                  <VideoPlayer
                    item={activePlayable}
                    sessionToken={sessionToken}
                    useProxy={useProxy}
                    onToggleProxy={() =>
                      setUseProxy((p) => {
                        const next = !p;
                        saveUseProxy(next);
                        return next;
                      })
                    }
                    isFavorite={false}
                    onToggleFavorite={() => {}}
                    epgListings={[]}
                    epgLoading={false}
                    onStreamSessionUpdate={setSessionToken}
                  />
                </div>
              </div>
            )}

            {/* Search toolbar */}
            <div className="px-4 sm:px-6 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-2.5 flex-1 max-w-md">
                <button
                  type="button"
                  onClick={() => setMobileCatOpen(true)}
                  aria-label="پۆلەکان"
                  className="lg:hidden p-2 rounded-md bg-[#161A22] border border-white/[0.08] text-[#D1D7E2] cursor-pointer shrink-0"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[#7C8596] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={section === 'vod' ? 'گەڕان بەدوای فیلم...' : 'گەڕان بەدوای زنجیرە...'}
                    className="w-full pr-8 pl-3 py-2 text-xs bg-[#14171E] border border-white/[0.08] rounded-md text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                  />
                </div>
              </div>
              <span className="text-xs font-mono tabular-nums text-[#8E98A8] shrink-0">
                {section === 'vod' ? `${filteredVod.length} فیلم` : `${filteredSeries.length} زنجیرە`}
              </span>
            </div>

            {/* Poster grid */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              {activeAccount?.type !== 'xtream' && !deviceUpstreamActive && !(section === 'vod' && activeDeviceSub) ? (
                <div className="max-w-md mx-auto text-center py-16 space-y-2">
                  <p className="text-sm font-medium text-[#F1F3F7]">ئەم بەشە تایبەتە بە هەژماری Xtream Codes</p>
                  <p className="text-xs text-[#8E98A8]">
                    بۆ بینینی فیلم و زنجیرەکان، لە بەشی «سێرڤەرەکان» زانیاری Xtream داخل بکە.
                  </p>
                </div>
              ) : loadingCatalog ? (
                <div className="flex flex-col items-center justify-center py-20 gap-3 text-[#9AA3B2]">
                  <Loader2 className="w-7 h-7 animate-spin text-[#E59A24]" />
                  <span className="text-xs">بارکردنی {section === 'vod' ? 'فیلمەکان' : 'زنجیرەکان'}...</span>
                </div>
              ) : section === 'vod' ? (
                filteredVod.length === 0 ? (
                  <p className="text-sm text-[#8E98A8] text-center py-16">هیچ فیلمێک نەدۆزرایەوە.</p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 min-[1600px]:grid-cols-7 min-[2200px]:grid-cols-8 gap-3 sm:gap-4">
                      {filteredVod.slice(0, visibleLimit).map((vod) => (
                        <button
                          key={vod.id}
                          type="button"
                          onClick={() => playVodItem(vod)}
                          className="group text-right flex flex-col gap-2 cursor-pointer"
                        >
                          <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#14171E]">
                            <ChannelLogo src={vod.icon} name={vod.name} aspect="poster" className="w-full h-full border-0" />
                            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                              <Play className="w-8 h-8 text-[#E59A24] fill-current" />
                            </div>
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-[#E6E9EF] truncate group-hover:text-[#F5B74F] transition-colors">
                              {vod.name}
                            </p>
                            <div className="flex items-center gap-1.5 text-[11px] text-[#7C8596] mt-0.5">
                              <span className="font-mono uppercase">{vod.containerExtension}</span>
                              {vod.rating && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">{vod.rating}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                    {filteredVod.length > visibleLimit && (
                      <AutoScrollSentinel onLoadMore={loadMoreItems} />
                    )}
                  </>
                )
              ) : filteredSeries.length === 0 ? (
                <p className="text-sm text-[#8E98A8] text-center py-16">هیچ زنجیرەیەک نەدۆزرایەوە.</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 min-[1600px]:grid-cols-7 min-[2200px]:grid-cols-8 gap-3 sm:gap-4">
                    {filteredSeries.slice(0, visibleLimit).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedSeries(s)}
                        className="group text-right flex flex-col gap-2 cursor-pointer"
                      >
                        <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#14171E]">
                          <ChannelLogo src={s.cover} name={s.name} aspect="poster" className="w-full h-full border-0" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#E6E9EF] truncate group-hover:text-[#F5B74F] transition-colors">
                            {s.name}
                          </p>
                          <div className="flex items-center gap-1.5 text-[11px] text-[#7C8596] mt-0.5">
                            {s.releaseDate && <span className="font-mono">{s.releaseDate.slice(0, 4)}</span>}
                            {s.releaseDate && s.rating && <span aria-hidden="true">·</span>}
                            {s.rating && <span className="font-mono tabular-nums">{s.rating}</span>}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                  {filteredSeries.length > visibleLimit && (
                    <AutoScrollSentinel onLoadMore={loadMoreItems} />
                  )}
                </>
              )}
            </div>
          </main>
        )}
      </div>

      {/* Modals */}
      {showConnectModal && (
        <ConnectModal
          isFullPage={false}
          savedAccounts={accounts}
          activeAccountId={activeAccountId}
          onClose={() => setShowConnectModal(false)}
          onXtreamConnected={handleXtreamConnected}
          onM3uImported={handleM3uImported}
          onSelectSavedAccount={handleSelectSavedAccount}
          onDeleteSavedAccount={handleDeleteSavedAccount}
          onDeviceActivated={applyDevicePayload}
        />
      )}

      {channelModalMode && (
        <CustomChannelModal
          mode={channelModalMode}
          targetChannel={renameTarget}
          currentAlias={renameTarget ? aliases[renameTarget.id] : undefined}
          onClose={() => {
            setChannelModalMode(null);
            setRenameTarget(null);
          }}
          onAdd={handleAddCustomChannel}
          onRename={handleRenameChannel}
        />
      )}

      {selectedSeries && (activeAccount || (deviceUpstreamActive && activeDeviceSub)) && (
        <SeriesModal
          series={selectedSeries}
          account={activeAccount}
          deviceAuth={
            !activeAccount && activeDeviceSub
              ? { deviceId: activeDeviceSub.deviceId || getOrCreateDeviceId(), code: activeDeviceSub.code }
              : null
          }
          sessionToken={sessionToken}
          onClose={() => setSelectedSeries(null)}
          onPlayEpisode={(ep, season) => playSeriesEpisode(selectedSeries, ep, season)}
        />
      )}
    </div>
  );
}
