import {
  AlertCircle,
  Calendar,
  Check,
  Copy,
  FolderPlus,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LiveChannel, SavedAccount } from '../types';
import {
  buildWhatsAppShareUrl,
  SUBSCRIPTION_PLAN_LABELS,
  SubscriptionPlanId,
} from '../utils/contact';
import { ChannelLogo } from './ChannelLogo';

type SubscriptionPlan = SubscriptionPlanId;

interface MyCategory {
  id: number;
  name: string;
  type: 'live' | 'vod';
  createdAt: number;
}

interface MyChannel {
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

interface MyAccount {
  id: number;
  label: string;
  username: string;
  active: boolean;
  expDate: number | null;
  maxConnections: number;
  createdAt: number;
}

interface ActivationCode {
  id: number;
  code: string;
  plan: SubscriptionPlan;
  durationDays?: number | null;
  customExpiresAt?: number | null;
  label: string;
  status: 'unused' | 'active' | 'disabled';
  boundDeviceId: string | null;
  createdAt: number;
  activatedAt: number | null;
  expiresAt: number | null;
  upstreamSource?: {
    connected: boolean;
    label: string;
    serverUrl: string;
    username: string;
    updatedAt: number;
    liveCount?: number | null;
    categoryCount?: number | null;
  } | null;
}

interface GeneratedCredentials {
  serverUrl: string;
  username: string;
  password: string;
  m3uUrl: string;
}

interface UpstreamSourceInfo {
  connected: boolean;
  fromEnv: boolean;
  persistent: boolean;
  label: string;
  serverUrl: string;
  username: string;
  updatedAt: number;
  liveCount?: number | null;
  categoryCount?: number | null;
}

interface MyXtreamPanelProps {
  activeAccount?: SavedAccount | null;
  activeLiveChannels?: LiveChannel[];
  onPlayPersonalChannel: (channel: {
    name: string;
    url: string;
    logo: string;
    categoryName: string;
    type: 'live' | 'vod';
  }) => void;
  onPlayAllPersonalChannels: (
    channels: { id: number; num: number; name: string; url: string; logo: string; categoryName: string }[],
    categories?: { category_id: string; category_name: string }[]
  ) => void;
}

const PLAN_LABELS: Record<SubscriptionPlan, string> = SUBSCRIPTION_PLAN_LABELS;

const PLAN_OPTIONS: SubscriptionPlan[] = [
  '1_day',
  '1_month',
  '3_months',
  '6_months',
  '1_year',
  'custom',
  'unlimited',
];

function endOfDayUnixSeconds(dateStr: string): number | null {
  if (!dateStr) return null;
  const parsed = new Date(`${dateStr}T23:59:59`);
  const ms = parsed.getTime();
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 1000);
}

function unixToDateInput(unixSec: number | null): string {
  if (!unixSec) return '';
  return new Date(unixSec * 1000).toISOString().slice(0, 10);
}

export function MyXtreamPanel({
  activeAccount,
  activeLiveChannels,
  onPlayPersonalChannel,
  onPlayAllPersonalChannels,
}: MyXtreamPanelProps) {
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [adminUserLabel, setAdminUserLabel] = useState<string | null>(null);
  const [isConfigured, setIsConfigured] = useState<boolean>(true);
  const [checkingAuth, setCheckingAuth] = useState<boolean>(true);
  const [serverUrl, setServerUrl] = useState<string>('');
  const [authUsername, setAuthUsername] = useState<string>('');
  const [authPassword, setAuthPassword] = useState<string>('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(false);

  const [tab, setTab] = useState<'codes' | 'channels' | 'groups' | 'accounts'>('codes');
  const [categories, setCategories] = useState<MyCategory[]>([]);
  const [channels, setChannels] = useState<MyChannel[]>([]);
  const [accounts, setAccounts] = useState<MyAccount[]>([]);
  const [activationCodes, setActivationCodes] = useState<ActivationCode[]>([]);
  const [upstreamSource, setUpstreamSource] = useState<UpstreamSourceInfo | null>(null);
  const [syncingUpstream, setSyncingUpstream] = useState<boolean>(false);
  const [upLabel, setUpLabel] = useState('');
  const [upServerUrl, setUpServerUrl] = useState('');
  const [upUsername, setUpUsername] = useState('');
  const [upPassword, setUpPassword] = useState('');
  const [showInlineUpstreamForm, setShowInlineUpstreamForm] = useState(false);
  const [showInlineM3uForm, setShowInlineM3uForm] = useState(false);
  const [m3uImportUrl, setM3uImportUrl] = useState('');
  const [importingM3u, setImportingM3u] = useState(false);
  const autoLinkAttemptedRef = useRef<string | null>(null);
  const autoM3uSyncRef = useRef<string | null>(null);
  const [loadingData, setLoadingData] = useState<boolean>(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [panelNotice, setPanelNotice] = useState<string | null>(null);

  // Activation code generator state
  const [codePlan, setCodePlan] = useState<SubscriptionPlan>('1_month');
  const [codeCustomMode, setCodeCustomMode] = useState<'days' | 'date'>('days');
  const [codeCustomDays, setCodeCustomDays] = useState('15');
  const [codeCustomDate, setCodeCustomDate] = useState('');
  const [codeLabel, setCodeLabel] = useState('');
  const [codeDeviceId, setCodeDeviceId] = useState('');
  const [codeCount, setCodeCount] = useState('1');
  const [savingCode, setSavingCode] = useState(false);
  const [freshCodes, setFreshCodes] = useState<ActivationCode[]>([]);
  const [codeSearch, setCodeSearch] = useState('');
  const [editingCodeExpiryId, setEditingCodeExpiryId] = useState<number | null>(null);
  const [editingCodeExpiryDate, setEditingCodeExpiryDate] = useState('');
  const [editingCodeUpstreamId, setEditingCodeUpstreamId] = useState<number | null>(null);
  const [devUpLabel, setDevUpLabel] = useState('');
  const [devUpServerUrl, setDevUpServerUrl] = useState('');
  const [devUpUsername, setDevUpUsername] = useState('');
  const [devUpPassword, setDevUpPassword] = useState('');
  const [savingDevUpstream, setSavingDevUpstream] = useState(false);

  // Optional per-device Xtream while creating a new code/device
  const [attachXtreamOnCreate, setAttachXtreamOnCreate] = useState(false);
  const [newCodeUpServerUrl, setNewCodeUpServerUrl] = useState('');
  const [newCodeUpUsername, setNewCodeUpUsername] = useState('');
  const [newCodeUpPassword, setNewCodeUpPassword] = useState('');

  // Channel form state
  const [chName, setChName] = useState('');
  const [chUrl, setChUrl] = useState('');
  const [chLogo, setChLogo] = useState('');
  const [chCatId, setChCatId] = useState<number>(0);
  const [chType, setChType] = useState<'live' | 'vod'>('live');
  const [editingChId, setEditingChId] = useState<number | null>(null);
  const [showBulk, setShowBulk] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkCatName, setBulkCatName] = useState('');
  const [chSearch, setChSearch] = useState('');
  const [filterCatId, setFilterCatId] = useState<number>(0);
  const [selectedChannelIds, setSelectedChannelIds] = useState<number[]>([]);
  const [bulkMoveTargetCat, setBulkMoveTargetCat] = useState<number>(0);
  const [quickGroupName, setQuickGroupName] = useState('');
  const [savingCh, setSavingCh] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Groups form state
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<'live' | 'vod'>('live');
  const [editingGroupId, setEditingGroupId] = useState<number | null>(null);
  const [editingGroupName, setEditingGroupName] = useState('');

  // Xtream Account form state
  const [accLabel, setAccLabel] = useState('');
  const [accUsername, setAccUsername] = useState('');
  const [accPassword, setAccPassword] = useState('');
  const [accDays, setAccDays] = useState<string>('30');
  const [accCustomMode, setAccCustomMode] = useState<'days' | 'date'>('days');
  const [accCustomDays, setAccCustomDays] = useState<string>('45');
  const [accCustomDate, setAccCustomDate] = useState<string>('');
  const [accMaxCons, setAccMaxCons] = useState<string>('2');
  const [savingAcc, setSavingAcc] = useState(false);
  const [freshCreds, setFreshCreds] = useState<GeneratedCredentials | null>(null);
  const [editingAccExpiryId, setEditingAccExpiryId] = useState<number | null>(null);
  const [editingAccExpiryDate, setEditingAccExpiryDate] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const authHeaders = useCallback(
    (token?: string | null) => ({
      'Content-Type': 'application/json',
      ...(token || authToken ? { Authorization: `Bearer ${token || authToken}` } : {}),
    }),
    [authToken]
  );

  const showTempNotice = (msg: string) => {
    setPanelNotice(msg);
    setTimeout(() => setPanelNotice((cur) => (cur === msg ? null : cur)), 2800);
  };

  const checkStatus = useCallback(async () => {
    setCheckingAuth(true);
    try {
      const res = await fetch('/api/my-xtream/auth/status', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
      });
      const data = (await res.json()) as {
        isConfigured: boolean;
        isAuthenticated: boolean;
        username?: string | null;
        serverUrl: string;
      };
      setIsConfigured(data.isConfigured);
      if (data.serverUrl) setServerUrl(data.serverUrl);
      if (data.isAuthenticated && data.username) {
        setAdminUserLabel(data.username);
      } else {
        setAuthToken(null);
      }
    } catch {
      setAuthError('نەتوانرا پەیوەندی بە سێرڤەرەوە بکرێت.');
    } finally {
      setCheckingAuth(false);
    }
  }, [authToken]);

  useEffect(() => {
    checkStatus();
  }, []);

  const loadOverview = useCallback(
    async (token: string) => {
      setLoadingData(true);
      setPanelError(null);
      try {
        const res = await fetch('/api/my-xtream/overview', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401) {
          setAuthToken(null);
          return;
        }
        const data = (await res.json()) as {
          serverUrl: string;
          categories: MyCategory[];
          channels: MyChannel[];
          accounts: MyAccount[];
          activationCodes: ActivationCode[];
          upstreamSource?: UpstreamSourceInfo | null;
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'هەڵە لە بارکردنی داتاکان.');
        setServerUrl(data.serverUrl || window.location.origin);
        setCategories(data.categories || []);
        setChannels(data.channels || []);
        setAccounts(data.accounts || []);
        setActivationCodes(data.activationCodes || []);
        setUpstreamSource(data.upstreamSource || null);
        if (data.categories?.length) {
          setChCatId((prev) => prev || data.categories[0].id);
          setBulkMoveTargetCat((prev) => prev || data.categories[0].id);
        }

        // Auto-link the admin's active Xtream account once on panel load so no extra click is needed
        if (
          !data.upstreamSource?.connected &&
          activeAccount?.type === 'xtream' &&
          activeAccount.serverUrl &&
          activeAccount.username &&
          activeAccount.password
        ) {
          const key = `${activeAccount.serverUrl}|${activeAccount.username}`;
          if (autoLinkAttemptedRef.current !== key) {
            autoLinkAttemptedRef.current = key;
            setSyncingUpstream(true);
            fetch('/api/my-xtream/upstream-source', {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                label: activeAccount.label,
                serverUrl: activeAccount.serverUrl,
                username: activeAccount.username,
                password: activeAccount.password,
              }),
            })
              .then(async (linkRes) => {
                if (!linkRes.ok) return;
                const linkData = (await linkRes.json()) as { upstreamSource?: UpstreamSourceInfo | null };
                if (linkData.upstreamSource) {
                  setUpstreamSource(linkData.upstreamSource);
                  showTempNotice('کەناڵەکانی هەژمارەکەت بە شێوەی خۆکار بەستراونەتەوە بۆ هەموو ئامێرەکان.');
                }
              })
              .catch(() => {
                // silent auto-link retry stays available via the button
              })
              .finally(() => setSyncingUpstream(false));
          }
        } else if (
          !data.upstreamSource?.connected &&
          (data.channels?.length ?? 0) === 0 &&
          activeAccount?.type === 'm3u'
        ) {
          const syncKey = activeAccount.m3uUrl
            ? `m3u-url:${activeAccount.m3uUrl}`
            : activeLiveChannels && activeLiveChannels.length > 0
              ? `m3u-mem:${activeAccount.id}:${activeLiveChannels.length}`
              : null;
          if (syncKey && autoM3uSyncRef.current !== syncKey) {
            autoM3uSyncRef.current = syncKey;
            setImportingM3u(true);
            const runSync = activeAccount.m3uUrl
              ? fetch('/api/my-xtream/channels/import-url', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                  },
                  body: JSON.stringify({
                    url: activeAccount.m3uUrl,
                    defaultCategoryName: activeAccount.label,
                    type: 'live',
                  }),
                })
              : (() => {
                  const lines = ['#EXTM3U'];
                  for (const ch of activeLiveChannels || []) {
                    if (!ch.directUrl) continue;
                    const safeName = (ch.name || 'Channel').replace(/[\r\n,]+/g, ' ').trim();
                    const safeGroup = (ch.categoryName || activeAccount.label || 'کەناڵە گشتییەکان')
                      .replace(/[\r\n"]+/g, ' ')
                      .trim();
                    const safeLogo = (ch.icon || '').replace(/[\r\n"]+/g, '').trim();
                    const logoAttr = safeLogo ? ` tvg-logo="${safeLogo}"` : '';
                    lines.push(`#EXTINF:-1${logoAttr} group-title="${safeGroup}",${safeName}`);
                    lines.push(ch.directUrl);
                  }
                  if (lines.length <= 1) return null;
                  return fetch('/api/my-xtream/channels/bulk', {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${token}`,
                    },
                    body: JSON.stringify({
                      text: lines.join('\n'),
                      defaultCategoryName: activeAccount.label,
                      type: 'live',
                    }),
                  });
                })();

            if (runSync) {
              runSync
                .then(async (syncRes) => {
                  if (!syncRes.ok) return;
                  const syncData = (await syncRes.json()) as {
                    addedCount?: number;
                    channels?: MyChannel[];
                    categories?: MyCategory[];
                  };
                  if (syncData.channels) setChannels(syncData.channels);
                  if (syncData.categories) {
                    setCategories(syncData.categories);
                    if (syncData.categories.length) {
                      setChCatId((prev) => prev || syncData.categories![0].id);
                      setBulkMoveTargetCat((prev) => prev || syncData.categories![0].id);
                    }
                  }
                  if ((syncData.addedCount ?? 0) > 0) {
                    showTempNotice(
                      `${syncData.addedCount} کەناڵی M3U بە شێوەی خۆکار بۆ هەموو ئامێرە چالاککراوەکان زیاد کران.`
                    );
                  }
                })
                .catch(() => {
                  // silent auto-sync retry remains available via the button
                })
                .finally(() => setImportingM3u(false));
            } else {
              setImportingM3u(false);
            }
          }
        }
      } catch (err) {
        setPanelError(err instanceof Error ? err.message : 'هەڵە لە بارکردنی پانێڵ.');
      } finally {
        setLoadingData(false);
      }
    },
    [activeAccount, activeLiveChannels]
  );

  useEffect(() => {
    if (authToken) {
      loadOverview(authToken);
    }
  }, [authToken, loadOverview]);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const u = authUsername.trim();
    const p = authPassword.trim();
    if (u.length < 3) {
      setAuthError('ناوی بەکارهێنەر دەبێت لانیکەم ٣ پیت بێت.');
      return;
    }
    if (p.length < 4) {
      setAuthError('وشەی نهێنی دەبێت لانیکەم ٤ پیت یان ژمارە بێت.');
      return;
    }
    setAuthLoading(true);
    try {
      const endpoint = isConfigured ? '/api/my-xtream/auth/login' : '/api/my-xtream/auth/setup';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: u, password: p }),
      });
      const data = (await res.json()) as { token?: string; username?: string; error?: string };
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'هەڵە لە چوونەژوورەوە.');
      }
      setIsConfigured(true);
      setAdminUserLabel(data.username || u);
      setAuthPassword('');
      setAuthToken(data.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'هەڵە لە چوونەژوورەوە.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/my-xtream/auth/logout', { method: 'POST', headers: authHeaders() });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setFreshCreds(null);
    setFreshCodes([]);
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore
    }
  };

  const formatCodePlanLabel = (c: ActivationCode) => {
    if (c.plan === 'custom') {
      if (c.customExpiresAt) return `تا ${formatDate(c.customExpiresAt)}`;
      if (c.durationDays) return `${c.durationDays} ڕۆژ`;
    }
    return PLAN_LABELS[c.plan] || c.plan;
  };

  const buildShareMessage = (c: ActivationCode) => {
    const base = (serverUrl || window.location.origin).replace(/\/+$/, '');
    const directLink = `${base}/?code=${encodeURIComponent(c.code)}`;
    return `کۆدی چالاککردنی IBO iptv\nکۆد: ${c.code}\nماوە: ${formatCodePlanLabel(c)}\nبەستەری چالاککردنی ڕاستەوخۆ:\n${directLink}`;
  };

  const linkUpstreamFromAccount = useCallback(
    async (acc: SavedAccount, quiet = false): Promise<boolean> => {
      if (acc.type !== 'xtream' || !acc.serverUrl || !acc.username || !acc.password) {
        return false;
      }
      setSyncingUpstream(true);
      if (!quiet) setPanelError(null);
      try {
        const res = await fetch('/api/my-xtream/upstream-source', {
          method: 'PUT',
          headers: authHeaders(),
          body: JSON.stringify({
            label: acc.label,
            serverUrl: acc.serverUrl,
            username: acc.username,
            password: acc.password,
          }),
        });
        const data = (await res.json()) as { upstreamSource?: UpstreamSourceInfo | null; error?: string };
        if (!res.ok) {
          if (!quiet) setPanelError(data.error || 'نەتوانرا هەژماری Xtream ببەسترێتەوە.');
          return false;
        }
        setUpstreamSource(data.upstreamSource || null);
        if (!quiet) {
          const count = data.upstreamSource?.liveCount;
          showTempNotice(
            typeof count === 'number' && count > 0
              ? `هەژماری Xtream بەسترایەوە — ${count.toLocaleString('en-US')} کەناڵ ئامادەن بۆ هەموو ئامێرە چالاککراوەکان.`
              : 'هەژماری Xtream بەسترایەوە — هەموو کەناڵ و فیلمەکان لای ئامێرە چالاککراوەکان دەردەکەون.'
          );
        }
        return true;
      } catch {
        if (!quiet) setPanelError('هەڵە لە بەستنەوەی سێرڤەر.');
        return false;
      } finally {
        setSyncingUpstream(false);
      }
    },
    [authHeaders]
  );

  const syncM3uToPanel = useCallback(
    async (overrideUrl?: string, quiet = false): Promise<number> => {
      const targetUrl = (overrideUrl ?? activeAccount?.m3uUrl ?? '').trim();
      setImportingM3u(true);
      if (!quiet) setPanelError(null);
      try {
        let res: Response;
        if (targetUrl) {
          res = await fetch('/api/my-xtream/channels/import-url', {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({
              url: targetUrl,
              defaultCategoryName: activeAccount?.label || 'کەناڵە گشتییەکان',
              type: 'live',
            }),
          });
        } else if (activeLiveChannels && activeLiveChannels.length > 0) {
          const lines = ['#EXTM3U'];
          for (const ch of activeLiveChannels) {
            if (!ch.directUrl) continue;
            const safeName = (ch.name || 'Channel').replace(/[\r\n,]+/g, ' ').trim();
            const safeGroup = (ch.categoryName || activeAccount?.label || 'کەناڵە گشتییەکان')
              .replace(/[\r\n"]+/g, ' ')
              .trim();
            const safeLogo = (ch.icon || '').replace(/[\r\n"]+/g, '').trim();
            const logoAttr = safeLogo ? ` tvg-logo="${safeLogo}"` : '';
            lines.push(`#EXTINF:-1${logoAttr} group-title="${safeGroup}",${safeName}`);
            lines.push(ch.directUrl);
          }
          if (lines.length <= 1) {
            if (!quiet) setPanelError('هیچ کەناڵێکی پەیوەست بە بەستەر نەدۆزرایەوە.');
            return 0;
          }
          res = await fetch('/api/my-xtream/channels/bulk', {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({
              text: lines.join('\n'),
              defaultCategoryName: activeAccount?.label || 'کەناڵە گشتییەکان',
              type: 'live',
            }),
          });
        } else {
          if (!quiet) setPanelError('تکایە بەستەری M3U بنووسە.');
          return 0;
        }
        const data = (await res.json()) as {
          addedCount?: number;
          channels?: MyChannel[];
          categories?: MyCategory[];
          error?: string;
        };
        if (!res.ok) {
          if (!quiet) setPanelError(data.error || 'نەتوانرا کەناڵەکانی M3U بهێنرێن.');
          return 0;
        }
        if (data.channels) setChannels(data.channels);
        if (data.categories) {
          setCategories(data.categories);
          if (data.categories.length) {
            setChCatId((prev) => prev || data.categories![0].id);
            setBulkMoveTargetCat((prev) => prev || data.categories![0].id);
          }
        }
        const added = data.addedCount ?? 0;
        if (!quiet) {
          showTempNotice(
            added > 0
              ? `${added} کەناڵی نوێ زیاد کران — ئێستا لای هەموو ئامێرە چالاککراوەکان دەردەکەون.`
              : 'هەموو کەناڵەکانی ئەم بەستەرە پێشتر زیاد کراون.'
          );
        }
        return added;
      } catch {
        if (!quiet) setPanelError('هەڵە لە هاوردەکردنی بەستەری M3U.');
        return 0;
      } finally {
        setImportingM3u(false);
      }
    },
    [activeAccount, activeLiveChannels, authHeaders]
  );

  const handleInlineM3uImportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = m3uImportUrl.trim();
    if (!cleaned) {
      setPanelError('تکایە بەستەری M3U بنووسە.');
      return;
    }
    const added = await syncM3uToPanel(cleaned, false);
    if (added > 0) {
      setM3uImportUrl('');
      setShowInlineM3uForm(false);
    }
  };

  const splitXtreamUrl = (value: string): { serverUrl: string; username?: string; password?: string } => {
    const cleaned = value.trim();
    if (!cleaned.includes('username=') && !cleaned.includes('password=')) {
      return { serverUrl: value };
    }
    try {
      const parsed = new URL(cleaned);
      const u = parsed.searchParams.get('username')?.trim();
      const p = parsed.searchParams.get('password')?.trim();
      if (u || p) {
        return { serverUrl: parsed.origin, username: u || undefined, password: p || undefined };
      }
    } catch {
      // ignore incomplete URL while typing
    }
    return { serverUrl: value };
  };

  const handleUpstreamServerUrlChange = (value: string) => {
    const parts = splitXtreamUrl(value);
    setUpServerUrl(parts.serverUrl);
    if (parts.username) setUpUsername(parts.username);
    if (parts.password) setUpPassword(parts.password);
  };

  const handleDevUpServerUrlChange = (value: string) => {
    const parts = splitXtreamUrl(value);
    setDevUpServerUrl(parts.serverUrl);
    if (parts.username) setDevUpUsername(parts.username);
    if (parts.password) setDevUpPassword(parts.password);
  };

  const handleNewCodeUpServerUrlChange = (value: string) => {
    const parts = splitXtreamUrl(value);
    setNewCodeUpServerUrl(parts.serverUrl);
    if (parts.username) setNewCodeUpUsername(parts.username);
    if (parts.password) setNewCodeUpPassword(parts.password);
  };

  const handleSaveDeviceUpstream = async (codeId: number) => {
    setPanelError(null);
    const parsed = splitXtreamUrl(devUpServerUrl);
    const serverUrlClean = parsed.serverUrl.trim();
    const userClean = (devUpUsername.trim() || parsed.username || '').trim();
    const passClean = (devUpPassword.trim() || parsed.password || '').trim();
    if (!serverUrlClean || !userClean || !passClean) {
      setPanelError('تکایە ناونیشانی سێرڤەر، ناوی بەکارهێنەر و وشەی نهێنی Xtream بنووسە (یان بەستەری get.php لێرە دابنێ).');
      return;
    }
    setSavingDevUpstream(true);
    try {
      const res = await fetch(`/api/my-xtream/activation-codes/${codeId}/upstream`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({
          label: devUpLabel.trim(),
          serverUrl: serverUrlClean,
          username: userClean,
          password: passClean,
        }),
      });
      const data = (await res.json()) as { code?: ActivationCode; error?: string };
      if (!res.ok || !data.code) throw new Error(data.error || 'نەتوانرا Xtream بۆ ئەم ئامێرە زیاد بکرێت.');
      setActivationCodes((prev) => prev.map((c) => (c.id === codeId ? data.code! : c)));
      setEditingCodeUpstreamId(null);
      setDevUpLabel('');
      setDevUpServerUrl('');
      setDevUpUsername('');
      setDevUpPassword('');
      const count = data.code.upstreamSource?.liveCount;
      showTempNotice(
        typeof count === 'number' && count > 0
          ? `Xtream بۆ ئەم ئامێرە زیاد کرا — ${count.toLocaleString('en-US')} کەناڵ راستەوخۆ دەچێتە لای.`
          : 'Xtream بە سەرکەوتوویی بۆ ئەم ئامێرە زیاد کرا.'
      );
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە زیادکردنی Xtream بۆ ئامێر.');
    } finally {
      setSavingDevUpstream(false);
    }
  };

  const handleRemoveDeviceUpstream = async (codeId: number) => {
    setSavingDevUpstream(true);
    setPanelError(null);
    try {
      const res = await fetch(`/api/my-xtream/activation-codes/${codeId}/upstream`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = (await res.json()) as { code?: ActivationCode; error?: string };
      if (!res.ok || !data.code) throw new Error(data.error || 'نەتوانرا Xtreamـی ئامێر لاببرێت.');
      setActivationCodes((prev) => prev.map((c) => (c.id === codeId ? data.code! : c)));
      setEditingCodeUpstreamId(null);
      showTempNotice('Xtreamـی تایبەتی ئەم ئامێرە لابرا.');
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە لابردنی Xtream.');
    } finally {
      setSavingDevUpstream(false);
    }
  };

  const handleInlineUpstreamSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPanelError(null);
    let serverUrlClean = upServerUrl.trim();
    let userClean = upUsername.trim();
    let passClean = upPassword.trim();
    if (serverUrlClean.includes('username=') || serverUrlClean.includes('password=')) {
      try {
        const parsed = new URL(serverUrlClean);
        userClean = userClean || parsed.searchParams.get('username')?.trim() || '';
        passClean = passClean || parsed.searchParams.get('password')?.trim() || '';
        serverUrlClean = parsed.origin;
      } catch {
        // leave for server validation
      }
    }
    if (!serverUrlClean || !userClean || !passClean) {
      setPanelError('تکایە ناونیشانی سێرڤەر، ناوی بەکارهێنەر و وشەی نهێنی Xtream بنووسە (یان بەستەری تەواوی get.php لێرە دابنێ).');
      return;
    }
    setSyncingUpstream(true);
    try {
      const res = await fetch('/api/my-xtream/upstream-source', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({
          label: upLabel.trim(),
          serverUrl: serverUrlClean,
          username: userClean,
          password: passClean,
        }),
      });
      const data = (await res.json()) as { upstreamSource?: UpstreamSourceInfo | null; error?: string };
      if (!res.ok) throw new Error(data.error || 'نەتوانرا هەژماری Xtream ببەسترێتەوە.');
      setUpstreamSource(data.upstreamSource || null);
      setUpLabel('');
      setUpServerUrl('');
      setUpUsername('');
      setUpPassword('');
      setShowInlineUpstreamForm(false);
      const count = data.upstreamSource?.liveCount;
      showTempNotice(
        typeof count === 'number' && count > 0
          ? `هەژماری Xtream بەسترایەوە — ${count.toLocaleString('en-US')} کەناڵ ئێستا بۆ هەموو ئامێرە چالاککراوەکان ئامادەن.`
          : 'هەژماری Xtream بەسترایەوە — ئێستا هەموو کەناڵ و فیلم و زنجیرەکان لای ئامێرە چالاککراوەکان دەردەکەون.'
      );
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە بەستنەوەی هەژماری Xtream.');
    } finally {
      setSyncingUpstream(false);
    }
  };

  const handleUnlinkUpstream = async () => {
    setSyncingUpstream(true);
    setPanelError(null);
    try {
      const res = await fetch('/api/my-xtream/upstream-source', {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = (await res.json()) as { upstreamSource?: UpstreamSourceInfo | null; error?: string };
      if (!res.ok) throw new Error(data.error || 'نەتوانرا پچڕاندنەکە ئەنجام بدرێت.');
      setUpstreamSource(data.upstreamSource || null);
      showTempNotice('بەستنەوەی هەژماری Xtream پچڕێنرا.');
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە پچڕاندن.');
    } finally {
      setSyncingUpstream(false);
    }
  };

  // ---------------- Activation Codes handlers ----------------
  const handleCreateActivationCode = async (e: FormEvent) => {
    e.preventDefault();
    setPanelError(null);

    let customDays: number | undefined;
    let customExpiresAt: number | undefined;
    if (codePlan === 'custom') {
      if (codeCustomMode === 'date') {
        const ts = endOfDayUnixSeconds(codeCustomDate);
        if (!ts || ts <= Math.floor(Date.now() / 1000)) {
          setPanelError('تکایە بەروارێکی داهاتوو هەڵبژێرە.');
          return;
        }
        customExpiresAt = ts;
      } else {
        const days = Math.floor(Number(codeCustomDays));
        if (!Number.isFinite(days) || days < 1) {
          setPanelError('تکایە ژمارەی ڕۆژەکان بە دروستی بنووسە.');
          return;
        }
        customDays = days;
      }
    }

    setSavingCode(true);
    try {
      let autoLinked = false;
      let autoImportedCount = 0;
      if (!upstreamSource?.connected && activeAccount?.type === 'xtream') {
        autoLinked = await linkUpstreamFromAccount(activeAccount, true);
      } else if (
        !upstreamSource?.connected &&
        channels.length === 0 &&
        activeAccount?.type === 'm3u'
      ) {
        autoImportedCount = await syncM3uToPanel(undefined, true);
      }

      const res = await fetch('/api/my-xtream/activation-codes', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          plan: codePlan,
          customDays,
          customExpiresAt,
          label: codeLabel.trim(),
          deviceId: codeDeviceId.trim() || undefined,
          count: Number(codeCount) || 1,
        }),
      });
      const data = (await res.json()) as {
        created?: ActivationCode[];
        activationCodes?: ActivationCode[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'هەڵە لە دروستکردنی کۆد.');

      let updatedCodes = data.activationCodes || [];
      let assignedXtreamCount: number | null = null;
      const createParsed = attachXtreamOnCreate ? splitXtreamUrl(newCodeUpServerUrl) : null;
      const createServer = createParsed?.serverUrl.trim() || '';
      const createUser = (newCodeUpUsername.trim() || createParsed?.username || '').trim();
      const createPass = (newCodeUpPassword.trim() || createParsed?.password || '').trim();

      if (attachXtreamOnCreate && createServer && createUser && createPass && data.created?.length) {
        const results = await Promise.all(
          data.created.map(async (fc) => {
            const upRes = await fetch(`/api/my-xtream/activation-codes/${fc.id}/upstream`, {
              method: 'PUT',
              headers: authHeaders(),
              body: JSON.stringify({
                label: codeLabel.trim(),
                serverUrl: createServer,
                username: createUser,
                password: createPass,
              }),
            });
            if (!upRes.ok) {
              const upErr = (await upRes.json().catch(() => ({}))) as { error?: string };
              throw new Error(upErr.error || 'کۆدەکە دروست کرا، بەڵام نەتوانرا Xtreamـەکە ببەسترێتەوە.');
            }
            const upData = (await upRes.json()) as { code?: ActivationCode };
            return upData.code || fc;
          })
        );
        const byId = new Map(results.map((r) => [r.id, r]));
        updatedCodes = updatedCodes.map((c) => byId.get(c.id) || c);
        assignedXtreamCount = results[0]?.upstreamSource?.liveCount ?? null;
        if (data.created) setFreshCodes(results);
        setNewCodeUpServerUrl('');
        setNewCodeUpUsername('');
        setNewCodeUpPassword('');
        setAttachXtreamOnCreate(false);
      } else if (data.created) {
        setFreshCodes(data.created);
      }

      setActivationCodes(updatedCodes);
      setCodeLabel('');
      setCodeDeviceId('');
      setCodeCount('1');
      showTempNotice(
        attachXtreamOnCreate && createServer && createUser && createPass
          ? typeof assignedXtreamCount === 'number' && assignedXtreamCount > 0
            ? `ئامێرەکە چالاک کرا و ${assignedXtreamCount.toLocaleString('en-US')} کەناڵی Xtream بۆ زیاد کرا.`
            : 'ئامێرەکە چالاک کرا و Xtream بۆ زیاد کرا.'
          : autoLinked
            ? 'کۆدەکە دروست کرا و هەموو کەناڵەکانی هەژمارەکەت بۆ ئەم ئامێرە ئامادە کران.'
            : autoImportedCount > 0
              ? `کۆدەکە دروست کرا و ${autoImportedCount} کەناڵی M3U بۆ هەموو ئامێرەکان ئامادە کران.`
              : data.created?.length === 1
                ? 'کۆدی چالاککردن بە سەرکەوتوویی دروست کرا.'
                : `${data.created?.length || 0} کۆدی چالاککردن دروست کران.`
      );
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە دروستکردنی کۆد.');
    } finally {
      setSavingCode(false);
    }
  };

  const handleUpdateCode = async (
    id: number,
    patch: {
      status?: 'active' | 'disabled' | 'unused';
      extendPlan?: SubscriptionPlan;
      extendDays?: number;
      setExpiresAt?: number | null;
      unbindDevice?: boolean;
    }
  ) => {
    setPanelError(null);
    try {
      const res = await fetch(`/api/my-xtream/activation-codes/${id}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { code?: ActivationCode; error?: string };
      if (!res.ok || !data.code) throw new Error(data.error || 'هەڵە لە نوێکردنەوەی کۆد.');
      setActivationCodes((prev) => prev.map((c) => (c.id === id ? data.code! : c)));
      setEditingCodeExpiryId(null);
      setEditingCodeExpiryDate('');
      showTempNotice('کۆدەکە نوێکرایەوە.');
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە نوێکردنەوەی کۆد.');
    }
  };

  const handleDeleteCode = async (id: number) => {
    try {
      const res = await fetch(`/api/my-xtream/activation-codes/${id}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (res.ok) {
        setActivationCodes((prev) => prev.filter((c) => c.id !== id));
        setFreshCodes((prev) => prev.filter((c) => c.id !== id));
      }
    } catch {
      // ignore
    }
  };

  // ---------------- Channel handlers ----------------
  const handleSaveChannel = async (e: FormEvent) => {
    e.preventDefault();
    setPanelError(null);
    if (!chName.trim() || !chUrl.trim()) {
      setPanelError('تکایە ناوی کەناڵ و بەستەری پەخش بنووسە.');
      return;
    }
    setSavingCh(true);
    try {
      if (editingChId) {
        const res = await fetch(`/api/my-xtream/channels/${editingChId}`, {
          method: 'PUT',
          headers: authHeaders(),
          body: JSON.stringify({
            name: chName.trim(),
            url: chUrl.trim(),
            logo: chLogo.trim(),
            categoryId: chCatId,
          }),
        });
        const data = (await res.json()) as { channel?: MyChannel; error?: string };
        if (!res.ok || !data.channel) throw new Error(data.error || 'هەڵە لە نوێکردنەوەی کەناڵ.');
        setChannels((prev) => prev.map((c) => (c.id === editingChId ? data.channel! : c)));
        showTempNotice('کەناڵ نوێکرایەوە.');
      } else {
        const res = await fetch('/api/my-xtream/channels', {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            name: chName.trim(),
            url: chUrl.trim(),
            logo: chLogo.trim(),
            categoryId: chCatId,
            type: chType,
          }),
        });
        const data = (await res.json()) as { channel?: MyChannel; categories?: MyCategory[]; error?: string };
        if (!res.ok || !data.channel) throw new Error(data.error || 'هەڵە لە زیادکردنی کەناڵ.');
        setChannels((prev) => [...prev, data.channel!]);
        if (data.categories) setCategories(data.categories);
        showTempNotice('کەناڵ زیاد کرا.');
      }
      setChName('');
      setChUrl('');
      setChLogo('');
      setEditingChId(null);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە پاشەکەوتکردنی کەناڵ.');
    } finally {
      setSavingCh(false);
    }
  };

  const handleMoveChannelToGroup = async (channelId: number, categoryId: number) => {
    try {
      const res = await fetch(`/api/my-xtream/channels/${channelId}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ categoryId }),
      });
      const data = (await res.json()) as { channel?: MyChannel; error?: string };
      if (!res.ok || !data.channel) throw new Error(data.error || 'هەڵە لە گواستنەوەی کەناڵ.');
      setChannels((prev) => prev.map((c) => (c.id === channelId ? data.channel! : c)));
      showTempNotice('کەناڵەکە گواسترایەوە بۆ کۆمەڵەی هەڵبژێردراو.');
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە گواستنەوە.');
    }
  };

  const handleBulkMoveSelected = async () => {
    if (selectedChannelIds.length === 0 || !bulkMoveTargetCat) return;
    setPanelError(null);
    try {
      const res = await fetch('/api/my-xtream/channels/bulk-move', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          channelIds: selectedChannelIds,
          categoryId: bulkMoveTargetCat,
        }),
      });
      const data = (await res.json()) as { moved?: number; channels?: MyChannel[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'هەڵە لە گواستنەوە.');
      if (data.channels) setChannels(data.channels);
      setSelectedChannelIds([]);
      showTempNotice(`${data.moved || 0} کەناڵ گواسترانەوە بۆ کۆمەڵە.`);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە گواستنەوە.');
    }
  };

  const handleBulkImport = async (e: FormEvent) => {
    e.preventDefault();
    setPanelError(null);
    if (!bulkText.trim()) {
      setPanelError('تکایە دەقی M3U یان لیستی کەناڵەکان دابنێ.');
      return;
    }
    setSavingCh(true);
    try {
      const res = await fetch('/api/my-xtream/channels/bulk', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          text: bulkText,
          defaultCategoryName: bulkCatName.trim(),
          type: chType,
        }),
      });
      const data = (await res.json()) as {
        addedCount?: number;
        channels?: MyChannel[];
        categories?: MyCategory[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'هەڵە لە هاوردەکردن.');
      if (data.channels) setChannels(data.channels);
      if (data.categories) setCategories(data.categories);
      setBulkText('');
      setBulkCatName('');
      setShowBulk(false);
      showTempNotice(`${data.addedCount || 0} کەناڵ زیاد کران.`);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە هاوردەکردن.');
    } finally {
      setSavingCh(false);
    }
  };

  const handleDeleteChannel = async (id: number) => {
    try {
      const res = await fetch(`/api/my-xtream/channels/${id}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (!res.ok) return;
      setChannels((prev) => prev.filter((c) => c.id !== id));
      setSelectedChannelIds((prev) => prev.filter((x) => x !== id));
    } catch {
      // ignore
    }
  };

  // ---------------- Groups (Categories) handlers ----------------
  const createGroup = async (name: string, type: 'live' | 'vod') => {
    const clean = name.trim();
    if (!clean) return;
    setPanelError(null);
    try {
      const res = await fetch('/api/my-xtream/categories', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: clean, type }),
      });
      const data = (await res.json()) as { category?: MyCategory; error?: string };
      if (!res.ok || !data.category) throw new Error(data.error || 'هەڵە لە زیادکردنی کۆمەڵە.');
      setCategories((prev) => [...prev, data.category!]);
      setChCatId(data.category.id);
      setBulkMoveTargetCat(data.category.id);
      showTempNotice(`کۆمەڵەی «${clean}» زیاد کرا.`);
      return true;
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە زیادکردنی کۆمەڵە.');
      return false;
    }
  };

  const handleRenameGroup = async (id: number) => {
    const clean = editingGroupName.trim();
    if (!clean) return;
    setPanelError(null);
    try {
      const res = await fetch(`/api/my-xtream/categories/${id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ name: clean }),
      });
      const data = (await res.json()) as { category?: MyCategory; error?: string };
      if (!res.ok || !data.category) throw new Error(data.error || 'هەڵە لە گۆڕینی ناوی کۆمەڵە.');
      setCategories((prev) => prev.map((c) => (c.id === id ? data.category! : c)));
      setEditingGroupId(null);
      setEditingGroupName('');
      showTempNotice('ناوی کۆمەڵە نوێکرایەوە.');
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە گۆڕینی ناوی کۆمەڵە.');
    }
  };

  const handleDeleteCategory = async (id: number) => {
    try {
      const res = await fetch(`/api/my-xtream/categories/${id}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (res.ok && authToken) loadOverview(authToken);
    } catch {
      // ignore
    }
  };

  // ---------------- Xtream Accounts handlers ----------------
  const handleCreateAccount = async (e: FormEvent) => {
    e.preventDefault();
    setPanelError(null);

    let daysValid: number | null | undefined;
    let customExpiresAt: number | undefined;
    if (accDays === 'unlimited') {
      daysValid = null;
    } else if (accDays === 'custom') {
      if (accCustomMode === 'date') {
        const ts = endOfDayUnixSeconds(accCustomDate);
        if (!ts || ts <= Math.floor(Date.now() / 1000)) {
          setPanelError('تکایە بەروارێکی داهاتوو هەڵبژێرە.');
          return;
        }
        customExpiresAt = ts;
      } else {
        const days = Math.floor(Number(accCustomDays));
        if (!Number.isFinite(days) || days < 1) {
          setPanelError('تکایە ژمارەی ڕۆژەکان بە دروستی بنووسە.');
          return;
        }
        daysValid = days;
      }
    } else {
      daysValid = Number(accDays);
    }

    setSavingAcc(true);
    try {
      const res = await fetch('/api/my-xtream/accounts', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          label: accLabel.trim(),
          username: accUsername.trim(),
          password: accPassword.trim(),
          daysValid,
          customExpiresAt,
          maxConnections: Number(accMaxCons) || 2,
        }),
      });
      const data = (await res.json()) as {
        account?: MyAccount;
        credentials?: GeneratedCredentials;
        error?: string;
      };
      if (!res.ok || !data.account) throw new Error(data.error || 'هەڵە لە دروستکردنی ئەکاونت.');
      setAccounts((prev) => [data.account!, ...prev]);
      if (data.credentials) setFreshCreds(data.credentials);
      setAccLabel('');
      setAccUsername('');
      setAccPassword('');
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە دروستکردنی ئەکاونت.');
    } finally {
      setSavingAcc(false);
    }
  };

  const handleToggleAccount = async (acc: MyAccount) => {
    try {
      const res = await fetch(`/api/my-xtream/accounts/${acc.id}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify({ active: !acc.active }),
      });
      const data = (await res.json()) as { account?: MyAccount };
      if (res.ok && data.account) {
        setAccounts((prev) => prev.map((a) => (a.id === acc.id ? data.account! : a)));
      }
    } catch {
      // ignore
    }
  };

  const handleExtendAccount = async (id: number, extendDays: number) => {
    try {
      const res = await fetch(`/api/my-xtream/accounts/${id}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify({ extendDays }),
      });
      const data = (await res.json()) as { account?: MyAccount };
      if (res.ok && data.account) {
        setAccounts((prev) => prev.map((a) => (a.id === id ? data.account! : a)));
        showTempNotice('ماوەی ئەکاونتەکە درێژکرایەوە.');
      }
    } catch {
      // ignore
    }
  };

  const handleSetAccountExpiry = async (id: number, setExpiresAt: number | null) => {
    setPanelError(null);
    try {
      const res = await fetch(`/api/my-xtream/accounts/${id}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify({ setExpiresAt }),
      });
      const data = (await res.json()) as { account?: MyAccount; error?: string };
      if (!res.ok || !data.account) throw new Error(data.error || 'هەڵە لە گۆڕینی بەروار.');
      setAccounts((prev) => prev.map((a) => (a.id === id ? data.account! : a)));
      setEditingAccExpiryId(null);
      setEditingAccExpiryDate('');
      showTempNotice('کاتی بەسەرچوون نوێکرایەوە.');
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە گۆڕینی بەروار.');
    }
  };

  const handleResetPassword = async (id: number) => {
    setPanelError(null);
    try {
      const res = await fetch(`/api/my-xtream/accounts/${id}/reset-password`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as { credentials?: GeneratedCredentials; error?: string };
      if (!res.ok || !data.credentials) throw new Error(data.error || 'هەڵە لە گۆڕینی وشەی نهێنی.');
      setFreshCreds(data.credentials);
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'هەڵە لە گۆڕینی وشەی نهێنی.');
    }
  };

  const handleDeleteAccount = async (id: number) => {
    try {
      const res = await fetch(`/api/my-xtream/accounts/${id}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (res.ok) setAccounts((prev) => prev.filter((a) => a.id !== id));
    } catch {
      // ignore
    }
  };

  const catNameById = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories]
  );

  const filteredChannels = useMemo(() => {
    let list = channels;
    if (filterCatId) {
      list = list.filter((c) => c.categoryId === filterCatId);
    }
    const q = chSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (catNameById.get(c.categoryId) || '').toLowerCase().includes(q)
    );
  }, [channels, filterCatId, chSearch, catNameById]);

  const filteredCodes = useMemo(() => {
    const q = codeSearch.trim().toLowerCase();
    if (!q) return activationCodes;
    return activationCodes.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.label.toLowerCase().includes(q) ||
        (c.boundDeviceId || '').toLowerCase().includes(q)
    );
  }, [activationCodes, codeSearch]);

  const formatDate = (unixSec: number | null) => {
    if (!unixSec) return 'بێ سنوور';
    return new Date(unixSec * 1000).toLocaleDateString('en-CA');
  };

  const getCodeStatusLabel = (c: ActivationCode) => {
    if (c.status === 'disabled') return { text: 'ڕاگیراوە', color: 'text-[#FCA5A5]' };
    if (c.status === 'unused') return { text: 'بەکارنەهاتوو', color: 'text-[#FCD34D]' };
    if (c.expiresAt && c.expiresAt * 1000 <= Date.now()) {
      return { text: 'بەسەرچووە', color: 'text-[#FCA5A5]' };
    }
    return { text: 'چالاکە', color: 'text-[#86EFAC]' };
  };

  const toggleSelectChannel = (id: number) => {
    setSelectedChannelIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = filteredChannels.map((c) => c.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedChannelIds.includes(id));
    if (allSelected) {
      setSelectedChannelIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedChannelIds(Array.from(new Set([...selectedChannelIds, ...visibleIds])));
    }
  };

  if (checkingAuth) {
    return (
      <div className="flex-1 flex items-center justify-center p-12 text-[#9AA3B2]">
        <Loader2 className="w-6 h-6 animate-spin text-[#E59A24]" />
      </div>
    );
  }

  if (!authToken) {
    return (
      <div className="flex-1 overflow-y-auto p-6 sm:p-10 flex items-center justify-center">
        <div className="w-full max-w-md bg-[#0F1218] border border-white/[0.08] rounded-xl p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-lg bg-[#E59A24]/15 text-[#E59A24] flex items-center justify-center mb-3">
              <Lock className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold text-[#F1F3F7]">
              {isConfigured ? 'چوونەژوورەوەی بەڕێوەبەری IBO iptv' : 'دروستکردنی هەژماری بەڕێوەبەری IBO iptv'}
            </h1>
            <p className="text-sm text-[#9AA3B2] leading-relaxed">
              {isConfigured
                ? 'ناوی بەکارهێنەر و وشەی نهێنیی بەڕێوەبەر بنووسە بۆ بەڕێوەبردنی کەناڵ، کۆمەڵە و کۆدەکانی چالاککردن.'
                : 'یەکەمجارە دەچیتە ژوورەوە: ناوی بەکارهێنەر و وشەی نهێنیی خۆت دیاری بکە بۆ قفلکردن و بەڕێوەبردنی IBO iptv.'}
            </p>
          </div>

          {authError && (
            <div className="flex items-start gap-2 px-3 py-2.5 rounded-md bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#FCA5A5]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            <div>
              <label htmlFor="admin-user" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
                ناوی بەکارهێنەر (Username)
              </label>
              <input
                id="admin-user"
                type="text"
                dir="ltr"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={authUsername}
                onChange={(e) => setAuthUsername(e.target.value)}
                placeholder="username"
                required
                autoFocus
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] text-left focus:outline-none focus:border-[#E59A24]"
              />
            </div>

            <div>
              <label htmlFor="admin-pass" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
                وشەی نهێنی (Password)
              </label>
              <input
                id="admin-pass"
                type="password"
                dir="ltr"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="••••••••"
                required
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] text-left focus:outline-none focus:border-[#E59A24]"
              />
            </div>

            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-2.5 px-4 rounded-md bg-[#E59A24] hover:bg-[#F0A833] disabled:opacity-60 text-[#0B0D11] text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              {authLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isConfigured ? 'چوونەژوورەوە' : 'پاشەکەوتکردن و کردنەوەی پانێڵ'}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
      <div className="max-w-6xl min-[1600px]:max-w-[1600px] mx-auto space-y-6">
        {/* Header row */}
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-white/[0.08]">
          <div>
            <h1 className="text-2xl font-bold text-[#F1F3F7]">پانێڵی بەڕێوەبردنی IBO iptv</h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#9AA3B2] mt-1.5">
              {adminUserLabel && (
                <>
                  <span className="font-mono text-[#E59A24]" dir="ltr">{adminUserLabel}</span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span className="font-mono tabular-nums">{activationCodes.length} کۆدی ئامێر</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{channels.length} کەناڵ</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{categories.length} کۆمەڵە</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => handleCopy('server', serverUrl || window.location.origin)}
                className="inline-flex items-center gap-1 font-mono text-[#B8C0CE] hover:text-[#E59A24] cursor-pointer"
              >
                <span dir="ltr">{serverUrl || window.location.origin}</span>
                {copiedKey === 'server' ? <Check className="w-3 h-3 text-[#86EFAC]" /> : <Copy className="w-3 h-3" />}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {channels.some((c) => c.type === 'live') && (
              <button
                type="button"
                onClick={() =>
                  onPlayAllPersonalChannels(
                    channels
                      .filter((c) => c.type === 'live')
                      .map((c) => ({
                        id: c.id,
                        num: c.num,
                        name: c.name,
                        url: c.url,
                        logo: c.logo,
                        categoryName: catNameById.get(c.categoryId) || 'کەناڵەکانم',
                      })),
                    categories
                      .filter((c) => c.type === 'live')
                      .map((c) => ({ category_id: String(c.id), category_name: c.name }))
                  )
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>سەیرکردنی کەناڵەکانم</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              title="چوونەدەرەوە"
              className="p-2 rounded-md border border-white/[0.1] text-[#9AA3B2] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inner tabs */}
        <div className="flex items-center gap-1 p-1 bg-[#14171E] border border-white/[0.08] rounded-lg w-fit overflow-x-auto max-w-full">
          {[
            { id: 'codes' as const, label: 'کۆدەکانی چالاککردن' },
            { id: 'channels' as const, label: 'کەناڵەکان' },
            { id: 'groups' as const, label: 'کۆمەڵەکان' },
            { id: 'accounts' as const, label: 'Xtream Codes' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === item.id ? 'bg-[#232833] text-[#F1F3F7]' : 'text-[#9AA3B2] hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {panelNotice && (
          <div className="flex items-center gap-2 px-4 py-2.5 rounded-md bg-[#22C55E]/10 border border-[#22C55E]/30 text-xs text-[#86EFAC]">
            <Check className="w-4 h-4 shrink-0" />
            <span>{panelNotice}</span>
          </div>
        )}

        {panelError && (
          <div className="flex items-start justify-between gap-3 px-4 py-3 rounded-md bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#FCA5A5]">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{panelError}</span>
            </div>
            <button type="button" onClick={() => setPanelError(null)} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {loadingData ? (
          <div className="py-12 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[#E59A24]" />
          </div>
        ) : tab === 'codes' ? (
          /* ---------------- Device Activation Codes Tab ---------------- */
          <div className="space-y-6">
            {upstreamSource?.connected ? (
              <div className="bg-[#161E18] border border-[#22C55E]/35 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <Check className="w-5 h-5 text-[#86EFAC] shrink-0 mt-0.5" />
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-sm font-semibold text-[#86EFAC]">
                      کەناڵەکانت بەستراونەتەوە: {upstreamSource.label}
                      {typeof upstreamSource.liveCount === 'number' && upstreamSource.liveCount > 0 && (
                        <span className="font-mono text-xs text-[#D1FAE5] mr-2">
                          ({upstreamSource.liveCount.toLocaleString('en-US')} کەناڵ)
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-[#D1FAE5]/80 leading-relaxed">
                      هەر ئامێرێک چالاک بکەیت یەکسەر هەموو کەناڵ، فیلم و زنجیرەکانی ئەم هەژمارەی لای دەردەکەوێت بێ ئەوەی Xtream لێ بدات.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {activeAccount?.type === 'xtream' &&
                    (activeAccount.serverUrl !== upstreamSource.serverUrl ||
                      activeAccount.username !== upstreamSource.username) && (
                      <button
                        type="button"
                        disabled={syncingUpstream}
                        onClick={() => linkUpstreamFromAccount(activeAccount)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] disabled:opacity-60 whitespace-nowrap cursor-pointer"
                      >
                        {syncingUpstream && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>گۆڕین بۆ {activeAccount.label}</span>
                      </button>
                    )}
                  {!upstreamSource.fromEnv && (
                    <button
                      type="button"
                      disabled={syncingUpstream}
                      onClick={handleUnlinkUpstream}
                      className="px-3.5 py-2 text-xs font-medium rounded-md border border-white/[0.15] text-[#D1D7E2] hover:bg-white/[0.06] disabled:opacity-60 whitespace-nowrap cursor-pointer"
                    >
                      پچڕاندن
                    </button>
                  )}
                </div>
              </div>
            ) : activeAccount?.type === 'xtream' ? (
              <div className="bg-[#E59A24]/10 border border-[#E59A24]/35 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <AlertCircle className="w-5 h-5 text-[#E59A24] shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-[#FDE68A]">
                      کەناڵەکانی ({activeAccount.label}) هێشتا نەبەستراونەتەوە بە ئامێرەکانەوە
                    </p>
                    <p className="text-xs text-[#F1F3F7]/80 leading-relaxed">
                      بە کلیکێک هەموو کەناڵ و فیلم و زنجیرەکانت لای هەر ئامێرێک دەردەکەوێت کە چالاکی دەکەیت بێ ئەوەی Xtream لێ بدات (وشەی نهێنیت لەسەر سێرڤەر پارێزراو دەمێنێتەوە).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={syncingUpstream}
                  onClick={() => linkUpstreamFromAccount(activeAccount)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {syncingUpstream && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>بەستنەوەی کەناڵەکانم بۆ ئامێرەکان</span>
                </button>
              </div>
            ) : activeAccount?.type === 'm3u' && channels.length === 0 ? (
              <div className="bg-[#E59A24]/10 border border-[#E59A24]/35 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <AlertCircle className="w-5 h-5 text-[#E59A24] shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-[#FDE68A]">
                      کەناڵەکانی M3U ({activeAccount.label}) ئامادەن بۆ زیادکردن بۆ ئامێرەکان
                    </p>
                    <p className="text-xs text-[#F1F3F7]/80 leading-relaxed">
                      بە کلیکێک هەموو کەناڵەکانی ئەم لیستەی M3U دەخرێنە ناو پانێڵ و لای هەر ئامێرێکی چالاککراو راستەوخۆ دەردەکەون.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={importingM3u}
                  onClick={() => syncM3uToPanel(undefined, false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {importingM3u && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>زیادکردنی کەناڵەکانی M3U بۆ ئامێرەکان</span>
                </button>
              </div>
            ) : (
              <div
                className={
                  channels.length > 0
                    ? 'bg-[#161E18] border border-[#22C55E]/35 rounded-xl p-4 sm:p-5 space-y-4'
                    : 'bg-[#E59A24]/10 border border-[#E59A24]/35 rounded-xl p-4 sm:p-5 space-y-4'
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    {channels.length > 0 ? (
                      <Check className="w-5 h-5 text-[#22C55E] shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-5 h-5 text-[#E59A24] shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-0.5">
                      <p
                        className={`text-sm font-semibold ${
                          channels.length > 0 ? 'text-[#86EFAC]' : 'text-[#FDE68A]'
                        }`}
                      >
                        {channels.length > 0
                          ? `${channels.length} کەناڵ ئامادەن بۆ هەموو ئامێرە چالاککراوەکان`
                          : 'هەژماری Xtream یان بەستەری M3U لێرە ببەستەرەوە بۆ هەموو ئامێرەکان'}
                      </p>
                      <p className="text-xs text-[#F1F3F7]/80 leading-relaxed">
                        {channels.length > 0
                          ? 'هەر کەسێک کۆدەکەت چالاک بکات راستەوخۆ ئەم کەناڵانەی لای دەردەکەوێت. دەتوانیت بەستەری M3U یان Xtream ـیش زیاد بکەیت.'
                          : 'دوای بەستنەوەی یەکجار، هەر کەسێک کۆدەکەت چالاک بکات گشت کەناڵەکانی لای دەردەکەوێت بێ ئەوەی هیچ شتێک داخل بکات.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setShowInlineUpstreamForm((v) => !v);
                        setShowInlineM3uForm(false);
                      }}
                      className="px-4 py-2 text-xs font-semibold rounded-md bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] whitespace-nowrap cursor-pointer"
                    >
                      {showInlineUpstreamForm ? 'داخستن' : 'بەستنەوەی Xtream'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowInlineM3uForm((v) => !v);
                        setShowInlineUpstreamForm(false);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-[#1A202C] hover:bg-[#252D3D] border border-white/[0.15] text-[#F1F3F7] whitespace-nowrap cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{showInlineM3uForm ? 'داخستن' : 'هاوردەکردنی M3U'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('channels')}
                      className="px-3.5 py-2 text-xs font-medium rounded-md border border-white/[0.15] text-[#D1D7E2] hover:bg-white/[0.06] whitespace-nowrap cursor-pointer"
                    >
                      کەناڵەکانی پانێڵ ({channels.length})
                    </button>
                  </div>
                </div>

                {showInlineM3uForm && (
                  <form
                    onSubmit={handleInlineM3uImportSubmit}
                    className="flex flex-col sm:flex-row gap-2.5 pt-3 border-t border-white/[0.12]"
                  >
                    <input
                      type="url"
                      dir="ltr"
                      value={m3uImportUrl}
                      onChange={(e) => setM3uImportUrl(e.target.value)}
                      placeholder="https://example.com/playlist.m3u"
                      required
                      className="flex-1 px-3 py-2 text-xs font-mono bg-[#0E1116] border border-white/[0.12] rounded-md text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                    />
                    <button
                      type="submit"
                      disabled={importingM3u}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#22C55E] hover:bg-[#16A34A] text-[#06210E] disabled:opacity-60 whitespace-nowrap cursor-pointer"
                    >
                      {importingM3u && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>هێنان و زیادکردن بۆ ئامێرەکان</span>
                    </button>
                  </form>
                )}

                {showInlineUpstreamForm && (
                  <form
                    onSubmit={handleInlineUpstreamSubmit}
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-3 border-t border-[#E59A24]/25"
                  >
                    <input
                      type="text"
                      value={upLabel}
                      onChange={(e) => setUpLabel(e.target.value)}
                      placeholder="ناو (ئارەزوومەندانە)"
                      className="px-3 py-2 text-xs bg-[#0E1116] border border-white/[0.12] rounded-md text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={upServerUrl}
                      onChange={(e) => handleUpstreamServerUrlChange(e.target.value)}
                      placeholder="http://server.com:80 یان بەستەری get.php"
                      required
                      className="px-3 py-2 text-xs font-mono bg-[#0E1116] border border-white/[0.12] rounded-md text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={upUsername}
                      onChange={(e) => setUpUsername(e.target.value)}
                      placeholder="Username"
                      required
                      autoComplete="off"
                      className="px-3 py-2 text-xs font-mono bg-[#0E1116] border border-white/[0.12] rounded-md text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                    />
                    <input
                      type="password"
                      dir="ltr"
                      value={upPassword}
                      onChange={(e) => setUpPassword(e.target.value)}
                      placeholder="Password"
                      required
                      autoComplete="off"
                      className="px-3 py-2 text-xs font-mono bg-[#0E1116] border border-white/[0.12] rounded-md text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                    />
                    <button
                      type="submit"
                      disabled={syncingUpstream}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#22C55E] hover:bg-[#16A34A] text-[#06210E] disabled:opacity-60 whitespace-nowrap cursor-pointer"
                    >
                      {syncingUpstream && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>پاشەکەوتکردن و بەستنەوە</span>
                    </button>
                  </form>
                )}
              </div>
            )}

            {freshCodes.length > 0 && (
              <div className="bg-[#161E18] border border-[#22C55E]/35 rounded-xl p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#86EFAC]">کۆدی چالاککردن ئامادەیە بۆ ناردن</h3>
                    <p className="text-xs text-[#A7F3D0]/80 mt-0.5">
                      ئەم کۆدە بنێرە بۆ ئەو ئامێرەی کە دەتەوێت اشتراکی بۆ چالاک بکەیت.
                    </p>
                  </div>
                  <button type="button" onClick={() => setFreshCodes([])} className="p-1 text-[#A7F3D0] hover:text-white cursor-pointer">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-2">
                  {freshCodes.map((fc) => (
                    <div
                      key={fc.id}
                      className="flex flex-wrap items-center justify-between gap-3 bg-[#0B0D11]/60 border border-white/[0.08] rounded-md px-4 py-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-base font-bold text-[#F1F3F7] tracking-wider" dir="ltr">
                          {fc.code}
                        </span>
                        <span className="text-[#9AA3B2]">·</span>
                        <span className="text-[#E59A24] font-medium">{formatCodePlanLabel(fc)}</span>
                        {fc.boundDeviceId && (
                          <>
                            <span className="text-[#9AA3B2]">·</span>
                            <span className="font-mono text-[#86EFAC]" dir="ltr">{fc.boundDeviceId}</span>
                          </>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopy(`code-${fc.id}`, fc.code)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1A202C] hover:bg-[#252D3D] text-[#F1F3F7] cursor-pointer"
                        >
                          {copiedKey === `code-${fc.id}` ? <Check className="w-3.5 h-3.5 text-[#86EFAC]" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>کۆپی کۆد</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopy(`msg-${fc.id}`, buildShareMessage(fc))}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] font-semibold cursor-pointer"
                        >
                          {copiedKey === `msg-${fc.id}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>کۆپی پەیام</span>
                        </button>
                        <a
                          href={buildWhatsAppShareUrl(buildShareMessage(fc))}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#22C55E] hover:bg-[#16A34A] text-[#06210E] font-semibold"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>واتسئەپ</span>
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Generator form */}
              <form
                onSubmit={handleCreateActivationCode}
                className="lg:col-span-4 bg-[#0F1218] border border-white/[0.08] rounded-xl p-5 space-y-4"
              >
                <div className="flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#E59A24]" />
                  <h2 className="text-sm font-semibold text-[#F1F3F7]">دروستکردنی کۆدی اشتراک</h2>
                </div>

                <div>
                  <label className="block text-xs text-[#B8C0CE] mb-2">ماوەی اشتراک</label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 gap-2">
                    {PLAN_OPTIONS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setCodePlan(p)}
                        className={`py-2 px-3 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                          codePlan === p
                            ? 'bg-[#E59A24] border-[#E59A24] text-[#0B0D11] font-semibold'
                            : 'bg-[#14171E] border-white/[0.08] text-[#D1D7E2] hover:border-white/25'
                        }`}
                      >
                        {PLAN_LABELS[p]}
                      </button>
                    ))}
                  </div>

                  {codePlan === 'custom' && (
                    <div className="mt-3 p-3 rounded-md bg-[#14171E] border border-white/[0.08] space-y-2.5">
                      <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#0E1116] rounded">
                        <button
                          type="button"
                          onClick={() => setCodeCustomMode('days')}
                          className={`py-1.5 text-[11px] font-medium rounded cursor-pointer ${
                            codeCustomMode === 'days' ? 'bg-[#232833] text-white' : 'text-[#8E98A8]'
                          }`}
                        >
                          بە ژمارەی ڕۆژ
                        </button>
                        <button
                          type="button"
                          onClick={() => setCodeCustomMode('date')}
                          className={`py-1.5 text-[11px] font-medium rounded cursor-pointer ${
                            codeCustomMode === 'date' ? 'bg-[#232833] text-white' : 'text-[#8E98A8]'
                          }`}
                        >
                          بەرواری بەسەرچوون
                        </button>
                      </div>
                      {codeCustomMode === 'days' ? (
                        <div>
                          <label className="block text-[11px] text-[#9AA3B2] mb-1">چەند ڕۆژ بێت؟</label>
                          <input
                            type="number"
                            min={1}
                            max={3650}
                            value={codeCustomDays}
                            onChange={(e) => setCodeCustomDays(e.target.value)}
                            placeholder="بۆ نموونە: 15 یان 45"
                            className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0E1116] border border-white/[0.1] rounded text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="block text-[11px] text-[#9AA3B2] mb-1">تا چ بەروارێک؟</label>
                          <input
                            type="date"
                            dir="ltr"
                            value={codeCustomDate}
                            onChange={(e) => setCodeCustomDate(e.target.value)}
                            className="w-full px-3 py-2 text-xs font-mono bg-[#0E1116] border border-white/[0.1] rounded text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs text-[#B8C0CE] mb-1">ناوی بەشداربوو / تێبینی</label>
                  <input
                    type="text"
                    value={codeLabel}
                    onChange={(e) => setCodeLabel(e.target.value)}
                    placeholder="بۆ نموونە: ئەحمەد - تەلەفزیۆن"
                    className="w-full px-3 py-2 text-xs bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                  />
                </div>

                <div>
                  <label className="block text-xs text-[#B8C0CE] mb-1">
                    کۆدی ئامێر (ئارەزوومەندانە بۆ چالاککردنی ڕاستەوخۆ)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={codeDeviceId}
                    onChange={(e) => setCodeDeviceId(e.target.value)}
                    placeholder="IBO-XXXX-XXXX"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] text-left focus:outline-none focus:border-[#E59A24]"
                  />
                </div>

                {!codeDeviceId.trim() && (
                  <div>
                    <label className="block text-xs text-[#B8C0CE] mb-1">ژمارەی کۆدەکان</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={codeCount}
                      onChange={(e) => setCodeCount(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                    />
                  </div>
                )}

                <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
                  <button
                    type="button"
                    onClick={() => setAttachXtreamOnCreate((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 text-xs text-[#E59A24] hover:text-[#F5B74F] font-medium cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>زیادکردنی Xtream بۆ ئەم ئامێرە (ئارەزوومەندانە)</span>
                    </span>
                    <span className="text-[11px] shrink-0">{attachXtreamOnCreate ? 'داخستن' : '+ زیادکردن'}</span>
                  </button>

                  {attachXtreamOnCreate && (
                    <div className="space-y-2 p-3 rounded-md bg-[#14171E] border border-[#E59A24]/30">
                      <input
                        type="text"
                        dir="ltr"
                        value={newCodeUpServerUrl}
                        onChange={(e) => handleNewCodeUpServerUrlChange(e.target.value)}
                        placeholder="http://server.com:80 یان get.php"
                        className="w-full px-3 py-2 text-xs font-mono bg-[#0E1116] border border-white/[0.12] rounded text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          dir="ltr"
                          value={newCodeUpUsername}
                          onChange={(e) => setNewCodeUpUsername(e.target.value)}
                          placeholder="Username"
                          autoComplete="off"
                          className="w-full px-3 py-2 text-xs font-mono bg-[#0E1116] border border-white/[0.12] rounded text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                        />
                        <input
                          type="password"
                          dir="ltr"
                          value={newCodeUpPassword}
                          onChange={(e) => setNewCodeUpPassword(e.target.value)}
                          placeholder="Password"
                          autoComplete="off"
                          className="w-full px-3 py-2 text-xs font-mono bg-[#0E1116] border border-white/[0.12] rounded text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={savingCode}
                  className="w-full py-2.5 px-4 text-xs font-semibold rounded-md bg-[#E59A24] hover:bg-[#F0A833] disabled:opacity-60 text-[#0B0D11] cursor-pointer"
                >
                  {savingCode ? 'دروستکردن...' : 'دروستکردنی کۆد'}
                </button>
              </form>

              {/* Codes list */}
              <div className="lg:col-span-8 bg-[#0F1218] border border-white/[0.08] rounded-xl overflow-hidden">
                <div className="p-3.5 border-b border-white/[0.08] flex items-center gap-3">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-[#7C8596] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={codeSearch}
                      onChange={(e) => setCodeSearch(e.target.value)}
                      placeholder="گەڕان بەدوای کۆد، ناو یان ئامێر..."
                      className="w-full pr-8 pl-3 py-2 text-xs bg-[#14171E] border border-white/[0.08] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                    />
                  </div>
                  <span className="text-xs font-mono tabular-nums text-[#8E98A8] shrink-0">
                    {filteredCodes.length}
                  </span>
                </div>

                {filteredCodes.length === 0 ? (
                  <div className="p-10 text-center space-y-1.5">
                    <p className="text-sm font-medium text-[#E6E9EF]">هێشتا هیچ کۆدێک دروست نەکراوە</p>
                    <p className="text-xs text-[#7C8596]">ماوەی اشتراک هەڵبژێرە (١ ڕۆژ / ١ مانگ / ٣ مانگ / ٦ مانگ / ١ ساڵ یان کاتی تایبەت) و کۆد بۆ بەشداربووان بنێرە.</p>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06] max-h-[560px] overflow-y-auto">
                    {filteredCodes.map((c) => {
                      const st = getCodeStatusLabel(c);
                      const isEditingExpiry = editingCodeExpiryId === c.id;
                      const isEditingUpstream = editingCodeUpstreamId === c.id;
                      const devUp = c.upstreamSource;
                      return (
                        <div key={c.id} className="px-4 py-3.5 space-y-2.5 hover:bg-white/[0.02]">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-sm font-bold text-[#F1F3F7] tracking-wide" dir="ltr">
                                  {c.code}
                                </span>
                                <span className="text-xs text-[#9AA3B2]">·</span>
                                <span className="text-xs text-[#E59A24] font-medium">{formatCodePlanLabel(c)}</span>
                                <span className="text-xs text-[#9AA3B2]">·</span>
                                <span className={`text-xs font-medium ${st.color}`}>{st.text}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#7C8596]">
                                <span>{c.label}</span>
                                {c.boundDeviceId && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono text-[#B8C0CE]" dir="ltr">{c.boundDeviceId}</span>
                                  </>
                                )}
                                {c.expiresAt && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums">تا {formatDate(c.expiresAt)}</span>
                                  </>
                                )}
                                {devUp?.connected && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[#86EFAC] font-medium">
                                      Xtream: {devUp.label}
                                      {typeof devUp.liveCount === 'number' && devUp.liveCount > 0
                                        ? ` (${devUp.liveCount.toLocaleString('en-US')})`
                                        : ''}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <a
                                href={buildWhatsAppShareUrl(buildShareMessage(c))}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="ناردن لە واتسئەپ"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] rounded bg-[#22C55E]/15 hover:bg-[#22C55E]/25 text-[#86EFAC]"
                              >
                                <MessageCircle className="w-3 h-3" />
                                <span>واتسئەپ</span>
                              </a>

                              <button
                                type="button"
                                onClick={() => handleCopy(`row-msg-${c.id}`, buildShareMessage(c))}
                                title="کۆپی پەیام بۆ ناردن"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] rounded bg-[#171B23] hover:bg-[#222836] text-[#F1F3F7] cursor-pointer"
                              >
                                {copiedKey === `row-msg-${c.id}` ? <Check className="w-3 h-3 text-[#86EFAC]" /> : <Copy className="w-3 h-3" />}
                                <span>کۆپی</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditingUpstream) {
                                    setEditingCodeUpstreamId(null);
                                  } else {
                                    setEditingCodeExpiryId(null);
                                    setEditingCodeUpstreamId(c.id);
                                    setDevUpLabel(devUp?.label || '');
                                    setDevUpServerUrl(devUp?.serverUrl || '');
                                    setDevUpUsername(devUp?.username || '');
                                    setDevUpPassword('');
                                  }
                                }}
                                title="زیادکردنی Xtream بۆ ئەم ئامێرە"
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded cursor-pointer ${
                                  devUp?.connected
                                    ? 'bg-[#22C55E]/15 hover:bg-[#22C55E]/25 text-[#86EFAC]'
                                    : 'bg-[#E59A24]/15 hover:bg-[#E59A24]/25 text-[#FDE68A]'
                                }`}
                              >
                                <KeyRound className="w-3 h-3" />
                                <span>{devUp?.connected ? 'Xtream ✓' : '+ Xtream'}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditingExpiry) {
                                    setEditingCodeExpiryId(null);
                                  } else {
                                    setEditingCodeUpstreamId(null);
                                    setEditingCodeExpiryId(c.id);
                                    setEditingCodeExpiryDate(unixToDateInput(c.expiresAt));
                                  }
                                }}
                                title="دیاریکردنی کاتی تایبەت"
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] rounded bg-[#171B23] hover:bg-[#222836] text-[#F5B74F] cursor-pointer"
                              >
                                <Calendar className="w-3 h-3" />
                                <span>کات</span>
                              </button>

                              <select
                                value=""
                                onChange={(e) => {
                                  const val = e.target.value as SubscriptionPlan;
                                  if (val) handleUpdateCode(c.id, { extendPlan: val });
                                }}
                                aria-label="درێژکردنەوە"
                                className="px-2 py-1.5 text-[11px] bg-[#171B23] border border-white/[0.08] rounded text-[#D1D7E2] cursor-pointer"
                              >
                                <option value="">+ درێژکردنەوە</option>
                                {PLAN_OPTIONS.filter((p) => p !== 'unlimited' && p !== 'custom').map((p) => (
                                  <option key={p} value={p}>
                                    + {PLAN_LABELS[p]}
                                  </option>
                                ))}
                              </select>

                              {c.boundDeviceId && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateCode(c.id, { unbindDevice: true })}
                                  title="جیاکردنەوە لەم ئامێرە"
                                  className="px-2 py-1.5 text-[11px] rounded bg-[#171B23] hover:bg-[#222836] text-[#D1D7E2] cursor-pointer"
                                >
                                  لادانی ئامێر
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateCode(c.id, {
                                    status: c.status === 'disabled' ? 'active' : 'disabled',
                                  })
                                }
                                className="px-2 py-1.5 text-[11px] rounded bg-[#171B23] hover:bg-[#222836] text-[#D1D7E2] cursor-pointer"
                              >
                                {c.status === 'disabled' ? 'چالاککردن' : 'ڕاگرتن'}
                              </button>

                              <button
                                type="button"
                                onClick={() => handleDeleteCode(c.id)}
                                title="سڕینەوە"
                                className="p-1.5 rounded hover:bg-[#EF4444]/10 text-[#8E98A8] hover:text-[#EF4444] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {isEditingUpstream && (
                            <div className="space-y-2.5 pt-2.5 border-t border-[#E59A24]/25 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[#FDE68A] font-medium">
                                  زیادکردنی Xtream تایبەت بەم ئامێرە ({c.boundDeviceId || c.code})
                                </span>
                                {activeAccount?.type === 'xtream' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDevUpLabel(activeAccount.label || '');
                                      setDevUpServerUrl(activeAccount.serverUrl || '');
                                      setDevUpUsername(activeAccount.username || '');
                                      setDevUpPassword(activeAccount.password || '');
                                    }}
                                    className="text-[11px] text-[#E59A24] hover:text-[#F5B74F] underline cursor-pointer"
                                  >
                                    پڕکردنەوە لە {activeAccount.label}
                                  </button>
                                )}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                                <input
                                  type="text"
                                  value={devUpLabel}
                                  onChange={(e) => setDevUpLabel(e.target.value)}
                                  placeholder="ناو (ئارەزوومەندانە)"
                                  className="px-2.5 py-1.5 text-xs bg-[#14171E] border border-white/[0.12] rounded text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                                />
                                <input
                                  type="text"
                                  dir="ltr"
                                  value={devUpServerUrl}
                                  onChange={(e) => handleDevUpServerUrlChange(e.target.value)}
                                  placeholder="http://server.com:80 یان get.php"
                                  className="px-2.5 py-1.5 text-xs font-mono bg-[#14171E] border border-white/[0.12] rounded text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                                />
                                <input
                                  type="text"
                                  dir="ltr"
                                  value={devUpUsername}
                                  onChange={(e) => setDevUpUsername(e.target.value)}
                                  placeholder="Username"
                                  autoComplete="off"
                                  className="px-2.5 py-1.5 text-xs font-mono bg-[#14171E] border border-white/[0.12] rounded text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                                />
                                <input
                                  type="password"
                                  dir="ltr"
                                  value={devUpPassword}
                                  onChange={(e) => setDevUpPassword(e.target.value)}
                                  placeholder="Password"
                                  autoComplete="off"
                                  className="px-2.5 py-1.5 text-xs font-mono bg-[#14171E] border border-white/[0.12] rounded text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
                                />
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={savingDevUpstream}
                                  onClick={() => handleSaveDeviceUpstream(c.id)}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[11px] font-semibold rounded bg-[#22C55E] hover:bg-[#16A34A] text-[#06210E] disabled:opacity-60 cursor-pointer"
                                >
                                  {savingDevUpstream && <Loader2 className="w-3 h-3 animate-spin" />}
                                  <span>پاشەکەوت و زیادکردن بۆ ئەم ئامێرە</span>
                                </button>
                                {devUp?.connected && (
                                  <button
                                    type="button"
                                    disabled={savingDevUpstream}
                                    onClick={() => handleRemoveDeviceUpstream(c.id)}
                                    className="px-3 py-1.5 text-[11px] rounded bg-[#EF4444]/15 hover:bg-[#EF4444]/25 text-[#FCA5A5] cursor-pointer"
                                  >
                                    لابردنی Xtreamـی ئامێر
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setEditingCodeUpstreamId(null)}
                                  className="px-2.5 py-1.5 text-[11px] text-[#9AA3B2] hover:text-white cursor-pointer"
                                >
                                  داخستن
                                </button>
                              </div>
                            </div>
                          )}

                          {isEditingExpiry && (
                            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06] text-xs">
                              <span className="text-[#9AA3B2]">بەرواری بەسەرچوون:</span>
                              <input
                                type="date"
                                dir="ltr"
                                value={editingCodeExpiryDate}
                                onChange={(e) => setEditingCodeExpiryDate(e.target.value)}
                                className="px-2.5 py-1 text-xs font-mono bg-[#14171E] border border-[#E59A24] rounded text-[#F1F3F7]"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const ts = endOfDayUnixSeconds(editingCodeExpiryDate);
                                  if (!ts) {
                                    setPanelError('تکایە بەروارێکی دروست هەڵبژێرە.');
                                    return;
                                  }
                                  handleUpdateCode(c.id, { setExpiresAt: ts });
                                }}
                                className="px-3 py-1 text-[11px] font-semibold rounded bg-[#E59A24] text-[#0B0D11] cursor-pointer"
                              >
                                پاشەکەوت
                              </button>
                              <button
                                type="button"
                                onClick={() => handleUpdateCode(c.id, { setExpiresAt: null })}
                                className="px-2.5 py-1 text-[11px] rounded bg-[#171B23] text-[#D1D7E2] cursor-pointer"
                              >
                                بێ سنوور
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCodeExpiryId(null)}
                                className="px-2 py-1 text-[11px] text-[#9AA3B2] cursor-pointer"
                              >
                                پاشگەزبوونەوە
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : tab === 'channels' ? (
          /* ---------------- Channels Tab (with inline group assignment & bulk move) ---------------- */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Add/Edit Channel form */}
            <div className="lg:col-span-4 space-y-4">
              <div className="bg-[#0F1218] border border-white/[0.08] rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#F1F3F7]">
                    {editingChId ? 'دەستکاریکردنی کەناڵ' : showBulk ? 'هاوردەکردنی بەکۆمەڵ' : 'زیادکردنی کەناڵ'}
                  </h2>
                  {!editingChId && (
                    <button
                      type="button"
                      onClick={() => setShowBulk((v) => !v)}
                      className="text-xs text-[#E59A24] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      {showBulk ? 'تاک تاک' : 'هاوردەکردنی M3U'}
                    </button>
                  )}
                </div>

                {showBulk ? (
                  <form onSubmit={handleBulkImport} className="space-y-3">
                    <div>
                      <label className="block text-xs text-[#B8C0CE] mb-1">کۆمەڵەی بنەڕەتی (ئارەزوومەندانە)</label>
                      <input
                        type="text"
                        value={bulkCatName}
                        onChange={(e) => setBulkCatName(e.target.value)}
                        placeholder="کەناڵە کوردییەکان"
                        className="w-full px-3 py-2 text-xs bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#B8C0CE] mb-1">دەقی M3U یان هەر دێڕێک: ناو | لینک</label>
                      <textarea
                        rows={6}
                        dir="ltr"
                        value={bulkText}
                        onChange={(e) => setBulkText(e.target.value)}
                        placeholder={'Rudaw HD | https://example.com/rudaw.m3u8\nK24 | https://example.com/k24.m3u8'}
                        className="w-full px-3 py-2 text-xs font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] text-left focus:outline-none focus:border-[#E59A24]"
                      />
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".m3u,.m3u8,.txt"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) setBulkText(await f.text());
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full py-2 px-3 text-xs rounded-md border border-dashed border-white/20 text-[#D1D7E2] hover:border-[#E59A24]/60 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>هەڵبژاردنی فایلی M3U</span>
                    </button>
                    <button
                      type="submit"
                      disabled={savingCh}
                      className="w-full py-2.5 text-xs font-semibold rounded-md bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] cursor-pointer"
                    >
                      {savingCh ? 'هاوردەکردن...' : 'زیادکردنی هەموو کەناڵەکان'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleSaveChannel} className="space-y-3">
                    <div>
                      <label className="block text-xs text-[#B8C0CE] mb-1">ناوی کەناڵ</label>
                      <input
                        type="text"
                        value={chName}
                        onChange={(e) => setChName(e.target.value)}
                        placeholder="بۆ نموونە: Rudaw HD"
                        required
                        className="w-full px-3 py-2 text-xs bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#B8C0CE] mb-1">بەستەری پەخش (URL)</label>
                      <input
                        type="text"
                        dir="ltr"
                        value={chUrl}
                        onChange={(e) => setChUrl(e.target.value)}
                        placeholder="https://example.com/live.m3u8"
                        required
                        className="w-full px-3 py-2 text-xs font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] text-left focus:outline-none focus:border-[#E59A24]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-xs text-[#B8C0CE] mb-1">جۆر</label>
                        <select
                          value={chType}
                          disabled={Boolean(editingChId)}
                          onChange={(e) => setChType(e.target.value === 'vod' ? 'vod' : 'live')}
                          className="w-full px-2.5 py-2 text-xs bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                        >
                          <option value="live">ڕاستەوخۆ</option>
                          <option value="vod">فیلم</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-[#B8C0CE] mb-1">کۆمەڵە</label>
                        <select
                          value={chCatId}
                          onChange={(e) => setChCatId(Number(e.target.value))}
                          className="w-full px-2.5 py-2 text-xs bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                        >
                          {categories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs text-[#B8C0CE] mb-1">لینکی لۆگۆ (ئارەزوومەندانە)</label>
                      <input
                        type="text"
                        dir="ltr"
                        value={chLogo}
                        onChange={(e) => setChLogo(e.target.value)}
                        placeholder="https://example.com/logo.png"
                        className="w-full px-3 py-2 text-xs font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] text-left focus:outline-none focus:border-[#E59A24]"
                      />
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={savingCh}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-semibold rounded-md bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{editingChId ? 'نوێکردنەوە' : 'زیادکردنی کەناڵ'}</span>
                      </button>
                      {editingChId && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingChId(null);
                            setChName('');
                            setChUrl('');
                            setChLogo('');
                          }}
                          className="px-3 py-2.5 text-xs text-[#D1D7E2] bg-[#1A1F28] rounded-md cursor-pointer"
                        >
                          پاشگەزبوونەوە
                        </button>
                      )}
                    </div>
                  </form>
                )}
              </div>

              {/* Quick create group */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await createGroup(quickGroupName, chType);
                  if (ok) setQuickGroupName('');
                }}
                className="bg-[#0F1218] border border-white/[0.08] rounded-xl p-4 space-y-2.5"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F1F3F7]">
                  <FolderPlus className="w-3.5 h-3.5 text-[#E59A24]" />
                  <span>زیادکردنی خێرای کۆمەڵە</span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={quickGroupName}
                    onChange={(e) => setQuickGroupName(e.target.value)}
                    placeholder="بۆ نموونە: کوردی، وەرزش..."
                    className="flex-1 px-3 py-2 text-xs bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-2 text-xs font-semibold bg-[#1E232E] hover:bg-[#2A3140] text-[#F5B74F] rounded-md whitespace-nowrap cursor-pointer"
                  >
                    زیادکردن
                  </button>
                </div>
              </form>
            </div>

            {/* Channel list */}
            <div className="lg:col-span-8 bg-[#0F1218] border border-white/[0.08] rounded-xl overflow-hidden">
              <div className="p-3.5 border-b border-white/[0.08] space-y-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="w-3.5 h-3.5 text-[#7C8596] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={chSearch}
                      onChange={(e) => setChSearch(e.target.value)}
                      placeholder="گەڕان لە کەناڵەکان..."
                      className="w-full pr-8 pl-3 py-2 text-xs bg-[#14171E] border border-white/[0.08] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                    />
                  </div>
                  <select
                    value={filterCatId}
                    onChange={(e) => setFilterCatId(Number(e.target.value))}
                    className="px-3 py-2 text-xs bg-[#14171E] border border-white/[0.08] rounded-md text-[#D1D7E2] focus:outline-none focus:border-[#E59A24]"
                  >
                    <option value={0}>هەموو کۆمەڵەکان ({channels.length})</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name} ({channels.filter((c) => c.categoryId === cat.id).length})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Bulk move bar */}
                {filteredChannels.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-xs">
                    <label className="inline-flex items-center gap-2 text-[#B8C0CE] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={
                          filteredChannels.length > 0 &&
                          filteredChannels.every((c) => selectedChannelIds.includes(c.id))
                        }
                        onChange={toggleSelectAllVisible}
                        className="accent-[#E59A24]"
                      />
                      <span>هەڵبژاردنی هەمووی ({selectedChannelIds.length})</span>
                    </label>
                    {selectedChannelIds.length > 0 && (
                      <div className="flex items-center gap-2">
                        <select
                          value={bulkMoveTargetCat}
                          onChange={(e) => setBulkMoveTargetCat(Number(e.target.value))}
                          className="px-2.5 py-1.5 text-xs bg-[#14171E] border border-white/[0.1] rounded text-[#F1F3F7]"
                        >
                          {categories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={handleBulkMoveSelected}
                          className="px-3 py-1.5 text-xs font-semibold rounded bg-[#E59A24] text-[#0B0D11] cursor-pointer whitespace-nowrap"
                        >
                          گواستنەوە بۆ کۆمەڵە
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {filteredChannels.length === 0 ? (
                <div className="p-10 text-center space-y-1.5">
                  <p className="text-sm font-medium text-[#E6E9EF]">هێشتا هیچ کەناڵێکت زیاد نەکردووە</p>
                  <p className="text-xs text-[#7C8596]">لە فۆرمەکەی تەنیشت کەناڵەکانت بە تاک یان بە فایلی M3U زیاد بکە و بیخەرە ناو هەر کۆمەڵەیەک.</p>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05] max-h-[560px] overflow-y-auto">
                  {filteredChannels.map((ch) => (
                    <div key={ch.id} className="flex flex-wrap sm:flex-nowrap items-center gap-3 px-4 py-3 hover:bg-white/[0.03] transition-colors">
                      <input
                        type="checkbox"
                        checked={selectedChannelIds.includes(ch.id)}
                        onChange={() => toggleSelectChannel(ch.id)}
                        className="accent-[#E59A24] shrink-0"
                        aria-label={`هەڵبژاردنی ${ch.name}`}
                      />
                      <ChannelLogo src={ch.logo} name={ch.name} className="w-9 h-9" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-[#F1F3F7] truncate">{ch.name}</p>
                        <div className="flex items-center gap-2 text-[11px] text-[#7C8596] truncate">
                          <span>{ch.type === 'vod' ? 'فیلم' : 'ڕاستەوخۆ'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono truncate" dir="ltr">
                            {ch.url}
                          </span>
                        </div>
                      </div>

                      {/* One-click group assignment */}
                      <select
                        value={ch.categoryId}
                        onChange={(e) => handleMoveChannelToGroup(ch.id, Number(e.target.value))}
                        aria-label="گۆڕینی کۆمەڵە"
                        className="px-2 py-1.5 text-[11px] bg-[#14171E] border border-white/[0.1] rounded text-[#E6E9EF] shrink-0 max-w-[140px]"
                      >
                        {categories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name}
                          </option>
                        ))}
                      </select>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            onPlayPersonalChannel({
                              name: ch.name,
                              url: ch.url,
                              logo: ch.logo,
                              categoryName: catNameById.get(ch.categoryId) || 'کەناڵەکانم',
                              type: ch.type,
                            })
                          }
                          title="پەخشکردن"
                          className="p-1.5 rounded text-[#E59A24] hover:bg-[#E59A24]/15 cursor-pointer"
                        >
                          <Play className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingChId(ch.id);
                            setChName(ch.name);
                            setChUrl(ch.url);
                            setChLogo(ch.logo);
                            setChCatId(ch.categoryId);
                            setChType(ch.type);
                            setShowBulk(false);
                          }}
                          title="دەستکاری"
                          className="p-1.5 rounded text-[#8E98A8] hover:text-white hover:bg-white/10 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteChannel(ch.id)}
                          title="سڕینەوە"
                          className="p-1.5 rounded text-[#8E98A8] hover:text-[#EF4444] hover:bg-[#EF4444]/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : tab === 'groups' ? (
          /* ---------------- Groups (Categories) Manager ---------------- */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await createGroup(catName, catType);
                if (ok) setCatName('');
              }}
              className="lg:col-span-4 bg-[#0F1218] border border-white/[0.08] rounded-xl p-5 space-y-3.5"
            >
              <h2 className="text-sm font-semibold text-[#F1F3F7]">زیادکردنی کۆمەڵەی نوێ</h2>
              <div>
                <label className="block text-xs text-[#B8C0CE] mb-1">ناوی کۆمەڵە</label>
                <input
                  type="text"
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="بۆ نموونە: کەناڵە کوردییەکان"
                  required
                  className="w-full px-3 py-2 text-xs bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#B8C0CE] mb-1">جۆر</label>
                <select
                  value={catType}
                  onChange={(e) => setCatType(e.target.value === 'vod' ? 'vod' : 'live')}
                  className="w-full px-2.5 py-2 text-xs bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                >
                  <option value="live">تەلفزیۆنی ڕاستەوخۆ</option>
                  <option value="vod">فیلم</option>
                </select>
              </div>
              <button
                type="submit"
                className="w-full py-2.5 px-4 text-xs font-semibold rounded-md bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] cursor-pointer"
              >
                زیادکردنی کۆمەڵە
              </button>
            </form>

            <div className="lg:col-span-8 bg-[#0F1218] border border-white/[0.08] rounded-xl overflow-hidden divide-y divide-white/[0.06]">
              {categories.length === 0 ? (
                <p className="p-8 text-center text-xs text-[#7C8596]">هیچ کۆمەڵەیەک نییە.</p>
              ) : (
                categories.map((cat) => {
                  const count = channels.filter((c) => c.categoryId === cat.id).length;
                  const isEditing = editingGroupId === cat.id;
                  return (
                    <div key={cat.id} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        {isEditing ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={editingGroupName}
                              onChange={(e) => setEditingGroupName(e.target.value)}
                              className="px-2.5 py-1.5 text-xs bg-[#14171E] border border-[#E59A24] rounded text-[#F1F3F7]"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => handleRenameGroup(cat.id)}
                              className="px-3 py-1.5 text-xs font-semibold rounded bg-[#E59A24] text-[#0B0D11] cursor-pointer"
                            >
                              پاشەکەوت
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingGroupId(null)}
                              className="px-2 py-1.5 text-xs text-[#9AA3B2] cursor-pointer"
                            >
                              پاشگەزبوونەوە
                            </button>
                          </div>
                        ) : (
                          <>
                            <p className="text-sm font-medium text-[#F1F3F7] truncate">{cat.name}</p>
                            <div className="flex items-center gap-2 text-xs text-[#7C8596] mt-0.5">
                              <span>{cat.type === 'vod' ? 'فیلم' : 'ڕاستەوخۆ'}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{count} کەناڵ</span>
                            </div>
                          </>
                        )}
                      </div>
                      {!isEditing && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingGroupId(cat.id);
                              setEditingGroupName(cat.name);
                            }}
                            title="گۆڕینی ناو"
                            className="p-1.5 rounded text-[#8E98A8] hover:text-white hover:bg-white/10 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCategory(cat.id)}
                            title="سڕینەوە"
                            className="p-1.5 rounded text-[#8E98A8] hover:text-[#EF4444] hover:bg-[#EF4444]/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          /* ---------------- Xtream Codes Accounts Tab ---------------- */
          <div className="space-y-6">
            {freshCreds && (
              <div className="bg-[#161E18] border border-[#22C55E]/35 rounded-xl p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#86EFAC]">کۆدی Xtream ئامادەیە بۆ بەکارهێنان</h3>
                    <p className="text-xs text-[#A7F3D0]/80 mt-0.5">
                      ئەم زانیارییانە کۆپی بکە و لە IPTV Smarters، TiviMate یان هەر بەرنامەیەکی تردا داینێ.
                    </p>
                  </div>
                  <button type="button" onClick={() => setFreshCreds(null)} className="p-1 text-[#A7F3D0] hover:text-white cursor-pointer">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  {[
                    { k: 'c-url', label: 'Server URL', val: freshCreds.serverUrl },
                    { k: 'c-user', label: 'Username', val: freshCreds.username },
                    { k: 'c-pass', label: 'Password', val: freshCreds.password },
                  ].map((item) => (
                    <div key={item.k} className="bg-[#0B0D11]/60 border border-white/[0.08] rounded-md p-3">
                      <span className="text-[11px] text-[#9AA3B2] block mb-1">{item.label}</span>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[#F1F3F7] truncate" dir="ltr">
                          {item.val}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy(item.k, item.val)}
                          className="text-[#E59A24] hover:text-[#F5B74F] shrink-0 cursor-pointer"
                        >
                          {copiedKey === item.k ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="bg-[#0B0D11]/60 border border-white/[0.08] rounded-md p-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <span className="text-[11px] text-[#9AA3B2] block mb-0.5">بەستەری M3U</span>
                    <span className="font-mono text-[#D1D7E2] block truncate" dir="ltr">
                      {freshCreds.m3uUrl}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy('c-m3u', freshCreds.m3uUrl)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#E59A24] text-[#0B0D11] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedKey === 'c-m3u' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>کۆپیکردنی M3U</span>
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <form
                onSubmit={handleCreateAccount}
                className="lg:col-span-4 bg-[#0F1218] border border-white/[0.08] rounded-xl p-5 space-y-3.5"
              >
                <h2 className="text-sm font-semibold text-[#F1F3F7]">دروستکردنی کۆدی Xtream ـی نوێ</h2>
                <div>
                  <label className="block text-xs text-[#B8C0CE] mb-1">ناوی بەشداربوو / ئامێر</label>
                  <input
                    type="text"
                    value={accLabel}
                    onChange={(e) => setAccLabel(e.target.value)}
                    placeholder="تەلەفزیۆنی هۆڵ"
                    className="w-full px-3 py-2 text-xs bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#B8C0CE] mb-1">Username (بەتاڵ بێت خۆکارانەیە)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={accUsername}
                    onChange={(e) => setAccUsername(e.target.value)}
                    placeholder="ibo_home"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] text-left focus:outline-none focus:border-[#E59A24]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#B8C0CE] mb-1">Password (بەتاڵ بێت خۆکارانەیە)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={accPassword}
                    onChange={(e) => setAccPassword(e.target.value)}
                    placeholder="خۆکارانە"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] text-left focus:outline-none focus:border-[#E59A24]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs text-[#B8C0CE] mb-1">ماوەی اشتراک</label>
                    <select
                      value={accDays}
                      onChange={(e) => setAccDays(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                    >
                      <option value="1">١ ڕۆژ</option>
                      <option value="30">١ مانگ</option>
                      <option value="90">٣ مانگ</option>
                      <option value="180">٦ مانگ</option>
                      <option value="365">١ ساڵ</option>
                      <option value="custom">کاتی تایبەت</option>
                      <option value="unlimited">بێ سنوور</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[#B8C0CE] mb-1">ژمارەی ئامێر</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={accMaxCons}
                      onChange={(e) => setAccMaxCons(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                    />
                  </div>
                </div>
                {accDays === 'custom' && (
                  <div className="p-3 rounded-md bg-[#14171E] border border-white/[0.08] space-y-2.5">
                    <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#0E1116] rounded">
                      <button
                        type="button"
                        onClick={() => setAccCustomMode('days')}
                        className={`py-1.5 text-[11px] font-medium rounded cursor-pointer ${
                          accCustomMode === 'days' ? 'bg-[#232833] text-white' : 'text-[#8E98A8]'
                        }`}
                      >
                        بە ژمارەی ڕۆژ
                      </button>
                      <button
                        type="button"
                        onClick={() => setAccCustomMode('date')}
                        className={`py-1.5 text-[11px] font-medium rounded cursor-pointer ${
                          accCustomMode === 'date' ? 'bg-[#232833] text-white' : 'text-[#8E98A8]'
                        }`}
                      >
                        بەرواری بەسەرچوون
                      </button>
                    </div>
                    {accCustomMode === 'days' ? (
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        value={accCustomDays}
                        onChange={(e) => setAccCustomDays(e.target.value)}
                        placeholder="ژمارەی ڕۆژ (نموونە: 45)"
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0E1116] border border-white/[0.1] rounded text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                      />
                    ) : (
                      <input
                        type="date"
                        dir="ltr"
                        value={accCustomDate}
                        onChange={(e) => setAccCustomDate(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono bg-[#0E1116] border border-white/[0.1] rounded text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                      />
                    )}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={savingAcc}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-semibold rounded-md bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{savingAcc ? 'دروستکردن...' : 'دروستکردنی کۆدی Xtream'}</span>
                </button>
              </form>

              <div className="lg:col-span-8 bg-[#0F1218] border border-white/[0.08] rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between text-xs text-[#9AA3B2]">
                  <span>ئەکاونتە دروستکراوەکان</span>
                  <span className="font-mono tabular-nums">{accounts.length}</span>
                </div>
                {accounts.length === 0 ? (
                  <div className="p-10 text-center space-y-1.5">
                    <p className="text-sm font-medium text-[#E6E9EF]">هیچ ئەکاونتێکی Xtream دروست نەکراوە</p>
                    <p className="text-xs text-[#7C8596]">ئەکاونت دروست بکە بۆ ئەوەی لە IPTV Smarters و TiviMate بەکاری بهێنیت.</p>
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {accounts.map((acc) => {
                      const isEditingAcc = editingAccExpiryId === acc.id;
                      return (
                        <div key={acc.id} className="px-4 py-3.5 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-semibold text-[#F1F3F7] truncate">{acc.label}</span>
                                <span className="font-mono text-xs text-[#9AA3B2]" dir="ltr">
                                  {acc.username}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-xs text-[#7C8596] mt-0.5">
                                <span className={acc.active ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'}>
                                  {acc.active ? 'چالاک' : 'ڕاگیراوە'}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{formatDate(acc.expDate)}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{acc.maxConnections} ئامێر</span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditingAcc) {
                                    setEditingAccExpiryId(null);
                                  } else {
                                    setEditingAccExpiryId(acc.id);
                                    setEditingAccExpiryDate(unixToDateInput(acc.expDate));
                                  }
                                }}
                                title="دیاریکردنی کاتی تایبەت"
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] rounded bg-[#171B23] hover:bg-[#222836] text-[#F5B74F] cursor-pointer"
                              >
                                <Calendar className="w-3 h-3" />
                                <span>کات</span>
                              </button>
                              <select
                                value=""
                                onChange={(e) => {
                                  const days = Number(e.target.value);
                                  if (days) handleExtendAccount(acc.id, days);
                                }}
                                aria-label="درێژکردنەوە"
                                className="px-2 py-1.5 text-[11px] bg-[#171B23] border border-white/[0.08] rounded text-[#D1D7E2] cursor-pointer"
                              >
                                <option value="">+ درێژکردنەوە</option>
                                <option value="1">+ ١ ڕۆژ</option>
                                <option value="30">+ ١ مانگ</option>
                                <option value="90">+ ٣ مانگ</option>
                                <option value="180">+ ٦ مانگ</option>
                                <option value="365">+ ١ ساڵ</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => handleToggleAccount(acc)}
                                className="px-2.5 py-1.5 text-xs rounded-md bg-[#171B23] hover:bg-[#222836] text-[#D1D7E2] cursor-pointer"
                              >
                                {acc.active ? 'ڕاگرتن' : 'چالاککردن'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleResetPassword(acc.id)}
                                title="دروستکردنی وشەی نهێنیی نوێ"
                                className="p-1.5 rounded-md bg-[#171B23] hover:bg-[#222836] text-[#E59A24] cursor-pointer"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteAccount(acc.id)}
                                title="سڕینەوە"
                                className="p-1.5 rounded-md hover:bg-[#EF4444]/10 text-[#8E98A8] hover:text-[#EF4444] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {isEditingAcc && (
                            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06] text-xs">
                              <span className="text-[#9AA3B2]">بەرواری بەسەرچوون:</span>
                              <input
                                type="date"
                                dir="ltr"
                                value={editingAccExpiryDate}
                                onChange={(e) => setEditingAccExpiryDate(e.target.value)}
                                className="px-2.5 py-1 text-xs font-mono bg-[#14171E] border border-[#E59A24] rounded text-[#F1F3F7]"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const ts = endOfDayUnixSeconds(editingAccExpiryDate);
                                  if (!ts) {
                                    setPanelError('تکایە بەروارێکی دروست هەڵبژێرە.');
                                    return;
                                  }
                                  handleSetAccountExpiry(acc.id, ts);
                                }}
                                className="px-3 py-1 text-[11px] font-semibold rounded bg-[#E59A24] text-[#0B0D11] cursor-pointer"
                              >
                                پاشەکەوت
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSetAccountExpiry(acc.id, null)}
                                className="px-2.5 py-1 text-[11px] rounded bg-[#171B23] text-[#D1D7E2] cursor-pointer"
                              >
                                بێ سنوور
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingAccExpiryId(null)}
                                className="px-2 py-1 text-[11px] text-[#9AA3B2] cursor-pointer"
                              >
                                پاشگەزبوونەوە
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
