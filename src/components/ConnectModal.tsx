import { AlertCircle, Check, CheckCircle2, Copy, Loader2, MessageCircle, Trash2, Upload, X } from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { SavedAccount } from '../types';
import { connectXtream, fetchM3uFromUrl, formatExpDate, isExpired } from '../utils/api';
import {
  buildWhatsAppSubscribeUrl,
  REQUESTABLE_PLANS,
  SUBSCRIPTION_PLAN_LABELS,
  SubscriptionPlanId,
  WHATSAPP_DISPLAY_NUMBER,
} from '../utils/contact';
import { getOrCreateDeviceId } from '../utils/storage';

const BACKDROP_SRC = '/src/assets/images/cinema_broadcast_backdrop_1797713434905.jpg';

export interface ActivatedDevicePayload {
  subscription: {
    code: string;
    plan: string;
    deviceId: string;
    activatedAt: number | null;
    expiresAt: number | null;
    label: string;
  };
  categories: { id: number; name: string; type: 'live' | 'vod' }[];
  vodCategories: { id: number; name: string; type: 'live' | 'vod' }[];
  channels: {
    id: number;
    num: number;
    name: string;
    url: string;
    logo: string;
    categoryId: number;
    categoryName: string;
    type: 'live' | 'vod';
    containerExtension: string;
  }[];
  hasUpstreamSource?: boolean;
  upstreamLabel?: string | null;
  upstreamSessionToken?: string | null;
  catalogVersion?: string | null;
  unchanged?: boolean;
}

interface ConnectModalProps {
  isFullPage: boolean;
  savedAccounts: SavedAccount[];
  activeAccountId: string | null;
  onClose?: () => void;
  onXtreamConnected: (account: SavedAccount, sessionToken: string) => void;
  onM3uImported: (account: SavedAccount, rawM3u: string, sessionToken?: string) => void;
  onSelectSavedAccount: (account: SavedAccount) => void;
  onDeleteSavedAccount: (id: string) => void;
  onOpenPersonalPanel?: () => void;
  onDeviceActivated?: (payload: ActivatedDevicePayload) => void;
}

export function ConnectModal({
  isFullPage,
  savedAccounts,
  activeAccountId,
  onClose,
  onXtreamConnected,
  onM3uImported,
  onSelectSavedAccount,
  onDeleteSavedAccount,
  onOpenPersonalPanel,
  onDeviceActivated,
}: ConnectModalProps) {
  const [tab, setTab] = useState<'activate' | 'xtream' | 'm3u'>(onDeviceActivated ? 'activate' : 'xtream');
  const [deviceId] = useState(() => getOrCreateDeviceId());
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlanId>('1_month');
  const [activationCode, setActivationCode] = useState('');
  const [copiedDevice, setCopiedDevice] = useState(false);

  const [label, setLabel] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [m3uUrl, setM3uUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Automatically unlock and open channels the instant the admin activates this Device ID (no refresh or clicks needed)
  useEffect(() => {
    if (!isFullPage || !onDeviceActivated) return;
    let cancelled = false;
    let inFlight = false;

    const checkActivation = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const res = await fetch('/api/my-xtream/device/catalog', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId }),
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as ActivatedDevicePayload;
        if (!cancelled && data?.subscription) {
          onDeviceActivated(data);
        }
      } catch {
        // silent check only
      } finally {
        inFlight = false;
      }
    };

    checkActivation();
    const timer = window.setInterval(checkActivation, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isFullPage, onDeviceActivated, deviceId]);

  const stripInvisible = (s: string) =>
    s.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').trim();

  const handleCopyDevice = async () => {
    try {
      await navigator.clipboard.writeText(deviceId);
      setCopiedDevice(true);
      setTimeout(() => setCopiedDevice(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleActivateDevice = async (e: FormEvent) => {
    e.preventDefault();
    if (!onDeviceActivated) return;
    setError(null);
    const cleanedCode = stripInvisible(activationCode).toUpperCase();
    if (!cleanedCode) {
      setError('تکایە کۆدی چالاککردن بنووسە.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/my-xtream/device/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleanedCode, deviceId }),
      });
      const data = (await res.json()) as ActivatedDevicePayload & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'کۆدی چالاککردن هەڵەیە.');
      }
      onDeviceActivated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'هەڵە لە چالاککردنی ئامێر.');
    } finally {
      setLoading(false);
    }
  };

  const handleCheckDirectDevice = async () => {
    if (!onDeviceActivated) return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/my-xtream/device/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId }),
      });
      const data = (await res.json()) as ActivatedDevicePayload & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'ئەم ئامێرە هێشتا چالاک نەکراوە.');
      }
      onDeviceActivated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'هەڵە لە پشکنینی ئامێر.');
    } finally {
      setLoading(false);
    }
  };

  const handleXtreamSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedUrl = stripInvisible(serverUrl);
    const trimmedUser = stripInvisible(username);
    const trimmedPass = stripInvisible(password);
    if (!trimmedUrl || !trimmedUser || !trimmedPass) {
      setError('تکایە هەموو خانەکان پڕ بکەرەوە (سێرڤەر، ناوی بەکارهێنەر، وشەی نهێنی).');
      return;
    }
    setLoading(true);
    try {
      const res = await connectXtream({
        serverUrl: trimmedUrl,
        username: trimmedUser,
        password: trimmedPass,
      });
      const now = Date.now();
      const account: SavedAccount = {
        id: `xt_${now}`,
        type: 'xtream',
        label: label.trim() || new URL(res.normalizedServerUrl).hostname,
        serverUrl: res.normalizedServerUrl,
        username: trimmedUser,
        password: trimmedPass,
        userInfo: res.userInfo,
        serverInfo: res.serverInfo,
        createdAt: now,
        lastConnectedAt: now,
      };
      onXtreamConnected(account, res.sessionToken);
      setLabel('');
      setServerUrl('');
      setUsername('');
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'نەتوانرا پەیوەندی بە سێرڤەرەوە بکرێت.');
    } finally {
      setLoading(false);
    }
  };

  const handleM3uUrlSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedUrl = stripInvisible(m3uUrl);
    if (!trimmedUrl) {
      setError('تکایە بەستەری M3U بنووسە.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetchM3uFromUrl(trimmedUrl);
      const now = Date.now();
      const account: SavedAccount = {
        id: `m3u_${now}`,
        type: 'm3u',
        label: label.trim() || 'لیستی M3U',
        serverUrl: '',
        username: '',
        password: '',
        m3uUrl: trimmedUrl,
        createdAt: now,
        lastConnectedAt: now,
      };
      onM3uImported(account, res.content, res.sessionToken);
      setLabel('');
      setM3uUrl('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'نەتوانرا لیستی M3U بهێنرێت.');
    } finally {
      setLoading(false);
    }
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const text = await file.text();
      if (!text.includes('#EXTINF') && !/https?:\/\//i.test(text)) {
        setError('ئەم فایلە لیستی دروستی M3U نییە.');
        return;
      }
      const now = Date.now();
      const account: SavedAccount = {
        id: `m3u_file_${now}`,
        type: 'm3u',
        label: label.trim() || file.name.replace(/\.(m3u8?|txt)$/i, ''),
        serverUrl: '',
        username: '',
        password: '',
        createdAt: now,
        lastConnectedAt: now,
      };
      onM3uImported(account, text);
    } catch {
      setError('نەتوانرا فایلەکە بخوێنرێتەوە.');
    }
  };

  const formContent = (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#F1F3F7] text-balance">
            {isFullPage ? 'بەخێربێیت بۆ IBO iptv' : 'بەڕێوەبردنی سێرڤەر و چالاککردن'}
          </h1>
          <p className="text-sm text-[#9AA3B2] mt-1.5 leading-relaxed">
            ئامێرەکەت بە کۆدی چالاککردن کارا بکە یان زانیارییەکانی Xtream Codes و M3U دابنێ.
          </p>
        </div>
        {!isFullPage && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="داخستن"
            className="p-2 rounded-md text-[#9AA3B2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Mode segmented switch */}
      <div className={`grid ${onDeviceActivated ? 'grid-cols-3' : 'grid-cols-2'} gap-1 p-1 bg-[#14171E] border border-white/[0.08] rounded-lg`}>
        {onDeviceActivated && (
          <button
            type="button"
            onClick={() => {
              setTab('activate');
              setError(null);
            }}
            className={`py-2 px-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'activate'
                ? 'bg-[#232833] text-[#F1F3F7]'
                : 'text-[#9AA3B2] hover:text-[#F1F3F7]'
            }`}
          >
            کۆدی ئامێر
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setTab('xtream');
            setError(null);
          }}
          className={`py-2 px-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            tab === 'xtream'
              ? 'bg-[#232833] text-[#F1F3F7]'
              : 'text-[#9AA3B2] hover:text-[#F1F3F7]'
          }`}
        >
          Xtream
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('m3u');
            setError(null);
          }}
          className={`py-2 px-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            tab === 'm3u'
              ? 'bg-[#232833] text-[#F1F3F7]'
              : 'text-[#9AA3B2] hover:text-[#F1F3F7]'
          }`}
        >
          M3U
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-md bg-[#EF4444]/10 border border-[#EF4444]/30 text-sm text-[#FCA5A5]">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {tab === 'activate' && onDeviceActivated ? (
        <div className="space-y-4">
          <div className="bg-[#14171E] border border-white/[0.1] rounded-lg p-4 space-y-1.5">
            <span className="text-xs text-[#9AA3B2] block">کۆدی ئامێرەکەت (Device ID)</span>
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-xl sm:text-2xl font-bold tracking-wider text-[#F5B74F]" dir="ltr">
                {deviceId}
              </span>
              <button
                type="button"
                onClick={handleCopyDevice}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#232833] hover:bg-[#2F3645] text-xs font-medium text-[#F1F3F7] cursor-pointer shrink-0"
              >
                {copiedDevice ? <Check className="w-3.5 h-3.5 text-[#86EFAC]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedDevice ? 'کۆپی کرا' : 'کۆپی'}</span>
              </button>
            </div>
            <p className="text-[11px] text-[#9AA3B2] pt-1 leading-relaxed">
              تەنها ئەم کۆدە بنێرە — هەرکە لە لایەن بەڕێوەبەرەوە چالاک کرا، هەموو کەناڵەکان خۆکارانە دێنە سەر تەلەفزیۆنەکەت.
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 pt-1.5">
              {REQUESTABLE_PLANS.map((plan) => (
                <button
                  key={plan}
                  type="button"
                  onClick={() => setSelectedPlan(plan)}
                  className={`py-1.5 px-1.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                    selectedPlan === plan
                      ? 'bg-[#E59A24]/15 border-[#E59A24] text-[#F5B74F]'
                      : 'bg-[#0E1116] border-white/[0.08] text-[#9AA3B2] hover:text-white'
                  }`}
                >
                  {SUBSCRIPTION_PLAN_LABELS[plan]}
                </button>
              ))}
            </div>
            <a
              href={buildWhatsAppSubscribeUrl(deviceId, selectedPlan)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2.5 w-full py-2.5 px-4 rounded-md bg-[#22C55E] hover:bg-[#16A34A] text-[#06210E] text-xs font-bold transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>داواکردنی اشتراک لە واتسئەپ</span>
              <span className="font-mono font-semibold" dir="ltr">
                {WHATSAPP_DISPLAY_NUMBER}
              </span>
            </a>
          </div>

          <form onSubmit={handleActivateDevice} className="space-y-3.5">
            <div>
              <label htmlFor="act-code" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
                کۆدی چالاککردن (Activation Code)
              </label>
              <input
                id="act-code"
                type="text"
                dir="ltr"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                value={activationCode}
                onChange={(e) => setActivationCode(e.target.value)}
                placeholder="IBO-XXXX-XXXX"
                required
                className="w-full px-3.5 py-2.5 text-sm font-mono tracking-wider bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] placeholder:text-[#667085] text-center focus:outline-none focus:border-[#E59A24]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-5 rounded-md bg-[#E59A24] hover:bg-[#F0A833] disabled:opacity-60 text-[#0B0D11] text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{loading ? 'چالاککردن...' : 'چالاککردنی ئامێر'}</span>
            </button>
          </form>

          <button
            type="button"
            disabled={loading}
            onClick={handleCheckDirectDevice}
            className="w-full py-2.5 px-4 rounded-md border border-white/[0.12] hover:bg-white/[0.05] text-xs font-medium text-[#D1D7E2] transition-colors cursor-pointer"
          >
            ئامێرەکەم لە لایەن بەڕێوەبەرەوە چالاک کراوە — پشکنین
          </button>
        </div>
      ) : tab === 'xtream' ? (
        <form onSubmit={handleXtreamSubmit} className="space-y-4">
          <div>
            <label htmlFor="xt-label" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
              ناوی لیست (ئارەزوومەندانە)
            </label>
            <input
              id="xt-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="بۆ نموونە: کەناڵەکانی ماڵەوە"
              className="w-full px-3.5 py-2.5 text-sm bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24] transition-colors"
            />
          </div>

          <div>
            <label htmlFor="xt-url" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
              ناونیشانی سێرڤەر (Server URL)
            </label>
            <input
              id="xt-url"
              type="text"
              dir="ltr"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="http://example.com:80"
              required
              className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] placeholder:text-[#667085] text-left focus:outline-none focus:border-[#E59A24] transition-colors"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="xt-user" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
                ناوی بەکارهێنەر (Username)
              </label>
              <input
                id="xt-user"
                type="text"
                dir="ltr"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="username"
                required
                autoComplete="off"
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] placeholder:text-[#667085] text-left focus:outline-none focus:border-[#E59A24] transition-colors"
              />
            </div>

            <div>
              <label htmlFor="xt-pass" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
                وشەی نهێنی (Password)
              </label>
              <input
                id="xt-pass"
                type="password"
                dir="ltr"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                autoComplete="off"
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] placeholder:text-[#667085] text-left focus:outline-none focus:border-[#E59A24] transition-colors"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 px-5 rounded-md bg-[#E59A24] hover:bg-[#F0A833] disabled:opacity-60 text-[#0B0D11] text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{loading ? 'پەیوەندیکردن و بارکردنی کەناڵەکان...' : 'پەیوەندی و زیادکردنی کەناڵەکان'}</span>
          </button>
        </form>
      ) : (
        <div className="space-y-4">
          <form onSubmit={handleM3uUrlSubmit} className="space-y-4">
            <div>
              <label htmlFor="m3u-label" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
                ناوی لیست (ئارەزوومەندانە)
              </label>
              <input
                id="m3u-label"
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="بۆ نموونە: کەناڵە کوردییەکان"
                className="w-full px-3.5 py-2.5 text-sm bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24] transition-colors"
              />
            </div>

            <div>
              <label htmlFor="m3u-url" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
                بەستەری M3U یان M3U8
              </label>
              <input
                id="m3u-url"
                type="text"
                dir="ltr"
                value={m3uUrl}
                onChange={(e) => setM3uUrl(e.target.value)}
                placeholder="http://example.com/playlist.m3u"
                required
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] placeholder:text-[#667085] text-left focus:outline-none focus:border-[#E59A24] transition-colors"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-5 rounded-md bg-[#E59A24] hover:bg-[#F0A833] disabled:opacity-60 text-[#0B0D11] text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{loading ? 'هێنانی کەناڵەکان...' : 'هێنانی کەناڵەکان لە لینکەوە'}</span>
            </button>
          </form>

          <div className="pt-3 border-t border-white/[0.08]">
            <input
              ref={fileInputRef}
              type="file"
              accept=".m3u,.m3u8,.txt"
              onChange={(e) => handleFileChange(e.target.files?.[0])}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-2.5 px-4 rounded-md border border-dashed border-white/20 hover:border-[#E59A24]/60 text-sm text-[#D1D7E2] hover:text-white transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>یان فایلێکی M3U لە ئامێرەکەت هەڵبژێرە</span>
            </button>
          </div>
        </div>
      )}

      {/* Saved accounts */}
      {savedAccounts.length > 0 && (
        <div className="pt-4 border-t border-white/[0.08]">
          <h2 className="text-xs font-semibold text-[#9AA3B2] mb-2.5">سێرڤەرە پاشەکەوتکراوەکان</h2>
          <div className="space-y-2 max-h-44 overflow-y-auto pl-1">
            {savedAccounts.map((acc) => {
              const expired = isExpired(acc.userInfo?.expDate);
              const isActive = acc.id === activeAccountId;
              return (
                <div
                  key={acc.id}
                  className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-md border transition-colors ${
                    isActive
                      ? 'bg-[#E59A24]/10 border-[#E59A24]/40'
                      : 'bg-[#14171E] border-white/[0.07] hover:border-white/20'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSavedAccount(acc)}
                    className="flex-1 text-right min-w-0 cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-[#F1F3F7] truncate">{acc.label}</span>
                      {isActive && <CheckCircle2 className="w-3.5 h-3.5 text-[#E59A24] shrink-0" />}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-[#8E98A8] mt-0.5 truncate">
                      <span>{acc.type === 'xtream' ? 'Xtream' : 'M3U'}</span>
                      {acc.userInfo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className={expired ? 'text-[#F87171]' : ''}>
                            {expired ? 'بەسەرچووە' : `تا ${formatExpDate(acc.userInfo.expDate)}`}
                          </span>
                        </>
                      )}
                      {acc.username && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono truncate">{acc.username}</span>
                        </>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSavedAccount(acc.id)}
                    title="سڕینەوەی سێرڤەر"
                    className="p-1.5 rounded text-[#7C8596] hover:text-[#EF4444] hover:bg-[#EF4444]/10 transition-colors cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {onOpenPersonalPanel && (
        <div className="pt-4 border-t border-white/[0.08]">
          <button
            type="button"
            onClick={onOpenPersonalPanel}
            className="w-full py-2.5 px-4 rounded-md bg-[#161A22] hover:bg-[#1E232E] border border-white/[0.1] text-sm font-medium text-[#F5B74F] transition-colors cursor-pointer"
          >
            چوونەژوورەوەی بەڕێوەبەر (پانێڵی IBO iptv)
          </button>
        </div>
      )}

      <p className="text-xs text-[#7C8596] leading-relaxed">
        زانیارییەکانی هەژمارەکەت تەنها لەناو وێبگەڕی ئامێرەکەی خۆتدا پاشەکەوت دەبن.
      </p>
    </div>
  );

  if (isFullPage) {
    return (
      <div className="min-h-dvh w-full bg-[#0B0D11] grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-5 xl:col-span-5 flex flex-col justify-between p-5 sm:p-10 lg:p-12 border-b lg:border-b-0 lg:border-l border-white/[0.08]">
          <div className="mb-8">
            <span className="text-xl font-bold tracking-tight text-[#F1F3F7]" dir="ltr">IBO iptv</span>
          </div>
          <div className="max-w-md w-full mx-auto lg:mx-0 my-auto">{formContent}</div>
          <div className="mt-8 text-xs text-[#667085]">
            IBO iptv · کۆدی ئامێر · Xtream Codes · M3U
          </div>
        </div>

        <div className="hidden lg:block lg:col-span-7 xl:col-span-7 relative overflow-hidden">
          <img
            src={BACKDROP_SRC}
            alt="ستۆدیۆی پەخشی IBO iptv"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D11]/90 via-[#0B0D11]/35 to-[#0B0D11]/20 flex flex-col justify-end p-12">
            <h2 className="text-3xl font-bold text-[#F1F3F7] max-w-lg text-balance leading-snug">
              هەموو کەناڵ و کۆمەڵەکان لە IBO iptv بە خێرایی و ڕوونی بەرز
            </h2>
            <p className="text-sm text-[#C4CBD6] max-w-md mt-3 leading-relaxed">
              چالاککردنی ئامێر بە کۆدی اشتراکی ١ ڕۆژ، ١ مانگ، ٣ مانگ، ٦ مانگ و ١ ساڵ لەگەڵ بەڕێوەبردنی تەواوی کۆمەڵە و کەناڵەکان.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#0F1218] border border-white/[0.1] rounded-xl p-6 sm:p-7">
        {formContent}
      </div>
    </div>
  );
}
