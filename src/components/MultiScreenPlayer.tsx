import Hls from 'hls.js';
import {
  AlertCircle,
  Loader2,
  Maximize,
  Maximize2,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PlayableItem } from '../types';
import { registerCustomStream } from '../utils/api';

const SLOT_LABELS = ['١', '٢', '٣', '٤'];

interface MultiScreenTileProps {
  slotIndex: number;
  item: PlayableItem | null;
  isSelected: boolean;
  isMuted: boolean;
  sessionToken: string | null;
  useProxy: boolean;
  onSelect: () => void;
  onToggleMute: () => void;
  onRemove: () => void;
  onExpandSingle: () => void;
  onStreamSessionUpdate?: (token: string) => void;
}

function MultiScreenTile({
  slotIndex,
  item,
  isSelected,
  isMuted,
  sessionToken,
  useProxy,
  onSelect,
  onToggleMute,
  onRemove,
  onExpandSingle,
  onStreamSessionUpdate,
}: MultiScreenTileProps) {
  const tileRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const sessionTokenRef = useRef<string | null>(sessionToken);
  sessionTokenRef.current = sessionToken;

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [extMode, setExtMode] = useState<'m3u8' | 'ts'>('m3u8');

  const destroyHls = useCallback(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
  }, []);

  useEffect(() => {
    setExtMode('m3u8');
    setErrorMsg(null);
  }, [item?.key]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) {
      video.muted = isMuted;
    }
  }, [isMuted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !item) {
      destroyHls();
      setIsPlaying(false);
      setIsBuffering(false);
      setErrorMsg(null);
      return;
    }

    let cancelled = false;
    setErrorMsg(null);
    setIsBuffering(true);
    destroyHls();

    async function load() {
      if (!video || !item) return;

      let playbackUrl = '';
      let isHls = false;

      if (item.source === 'xtream' && item.streamId) {
        const token = sessionTokenRef.current;
        if (!token) {
          setErrorMsg('پەیوەندی نییە.');
          setIsBuffering(false);
          return;
        }
        playbackUrl = `/api/xtream/play/${encodeURIComponent(token)}/live/${encodeURIComponent(item.streamId)}.${extMode}`;
        isHls = extMode === 'm3u8';
      } else if (item.directUrl) {
        const cleanDirect = item.directUrl.trim();
        isHls = cleanDirect.split('?')[0].toLowerCase().endsWith('.m3u8');
        if (useProxy) {
          try {
            const currentToken = sessionTokenRef.current;
            const registered = await registerCustomStream(cleanDirect, currentToken || undefined);
            if (cancelled) return;
            sessionTokenRef.current = registered.sessionToken;
            if (onStreamSessionUpdate && registered.sessionToken !== currentToken) {
              onStreamSessionUpdate(registered.sessionToken);
            }
            playbackUrl = registered.playUrl;
          } catch {
            if (!cancelled) {
              setErrorMsg('هەڵە لە پەخش.');
              setIsBuffering(false);
            }
            return;
          }
        } else {
          playbackUrl = cleanDirect;
        }
      }

      if (cancelled || !playbackUrl) return;
      video.muted = isMuted;

      if (isHls && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          backBufferLength: 15,
          maxBufferLength: 15,
          manifestLoadingMaxRetry: 2,
          fragLoadingMaxRetry: 2,
        });
        hlsRef.current = hls;
        hls.loadSource(playbackUrl);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled) return;
          setIsBuffering(false);
          video.play().catch(() => {
            if (!cancelled) setIsPlaying(false);
          });
        });

        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (cancelled || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            if (item.source === 'xtream' && extMode === 'm3u8') {
              destroyHls();
              setExtMode('ts');
              return;
            }
            setErrorMsg('پەخش بەردەست نییە.');
            setIsBuffering(false);
            setIsPlaying(false);
            destroyHls();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            setErrorMsg('هەڵە لە پەخش.');
            setIsBuffering(false);
            setIsPlaying(false);
            destroyHls();
          }
        });
      } else {
        video.src = playbackUrl;
        video.load();
        video.play().catch(() => {
          if (!cancelled) {
            setIsPlaying(false);
            setIsBuffering(false);
          }
        });
      }
    }

    load();
    return () => {
      cancelled = true;
      destroyHls();
    };
  }, [item?.key, item?.source === 'xtream' ? sessionToken : null, useProxy, retryCount, extMode]);

  const handleFullscreen = () => {
    const el = tileRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen().catch(() => {});
    }
  };

  return (
    <div
      ref={tileRef}
      onClick={onSelect}
      className={`relative w-full aspect-video min-h-[120px] sm:min-h-[170px] bg-black overflow-hidden rounded-md border-2 transition-colors cursor-pointer select-none group ${
        isSelected
          ? 'border-[#E59A24]'
          : 'border-white/[0.1] hover:border-white/25'
      }`}
    >
      {!item ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 p-2 text-center bg-[#0D1016]">
          <span
            className={`w-7 h-7 rounded-md flex items-center justify-center text-xs font-bold ${
              isSelected ? 'bg-[#E59A24] text-[#0B0D11]' : 'bg-white/[0.08] text-[#9AA3B2]'
            }`}
          >
            {SLOT_LABELS[slotIndex]}
          </span>
          <p className="text-[11px] sm:text-xs font-medium text-[#B8C0CE]">
            {isSelected ? 'کەناڵێک هەڵبژێرە' : `شاشەی ${SLOT_LABELS[slotIndex]}`}
          </p>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted={isMuted}
            onPlay={() => {
              setIsPlaying(true);
              setIsBuffering(false);
            }}
            onPause={() => setIsPlaying(false)}
            onWaiting={() => setIsBuffering(true)}
            onPlaying={() => {
              setIsBuffering(false);
              setErrorMsg(null);
            }}
            onCanPlay={() => setIsBuffering(false)}
            onLoadedMetadata={() => setIsBuffering(false)}
            onError={() => {
              if (item.source === 'xtream' && extMode === 'm3u8') {
                setExtMode('ts');
                return;
              }
              setIsBuffering(false);
              setIsPlaying(false);
              setErrorMsg('پەخش بەردەست نییە.');
            }}
            className="w-full h-full object-contain bg-black block"
          />

          {/* Center play button when paused */}
          {!isPlaying && !isBuffering && !errorMsg && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect();
                videoRef.current?.play().catch(() => {});
              }}
              aria-label="پەخشکردن"
              className="absolute inset-0 z-10 flex items-center justify-center bg-black/35 cursor-pointer"
            >
              <span className="w-10 h-10 rounded-full bg-[#E59A24] text-[#0B0D11] flex items-center justify-center shadow">
                <Play className="w-4 h-4 fill-current mr-[-1px]" />
              </span>
            </button>
          )}

          {/* Buffering */}
          {isBuffering && !errorMsg && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/40">
              <Loader2 className="w-5 h-5 animate-spin text-[#E59A24]" />
            </div>
          )}

          {/* Error */}
          {errorMsg && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-1.5 bg-[#0B0D11]/90 p-2 text-center">
              <AlertCircle className="w-5 h-5 text-[#EF4444]" />
              <span className="text-[11px] text-[#FCA5A5]">{errorMsg}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setErrorMsg(null);
                  setExtMode((m) => (m === 'm3u8' ? 'ts' : 'm3u8'));
                  setRetryCount((c) => c + 1);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold rounded bg-[#E59A24] text-[#0B0D11] cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>هەوڵدانەوە</span>
              </button>
            </div>
          )}

          {/* Top overlay bar */}
          <div className="absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-2 py-1.5 flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`w-4 h-4 rounded text-[10px] font-bold flex items-center justify-center shrink-0 ${
                  isSelected ? 'bg-[#E59A24] text-[#0B0D11]' : 'bg-white/20 text-white'
                }`}
              >
                {SLOT_LABELS[slotIndex]}
              </span>
              <span className="text-[11px] font-medium text-white truncate">{item.title}</span>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMute();
                }}
                title={isMuted ? 'کردنەوەی دەنگ' : 'بێدەنگکردن'}
                className={`p-1 rounded transition-colors cursor-pointer ${
                  !isMuted ? 'bg-[#E59A24] text-[#0B0D11]' : 'text-white/80 hover:bg-white/15'
                }`}
              >
                {isMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onExpandSingle();
                }}
                title="کردنەوە بە تاک شاشە"
                className="p-1 rounded text-white/80 hover:bg-white/15 hidden sm:inline-flex cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleFullscreen();
                }}
                title="شاشەی پڕ"
                className="p-1 rounded text-white/80 hover:bg-white/15 cursor-pointer"
              >
                <Maximize className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove();
                }}
                title="لابردن"
                className="p-1 rounded text-white/80 hover:bg-[#EF4444]/80 hover:text-white cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

interface MultiScreenPlayerProps {
  slots: (PlayableItem | null)[];
  activeSlotIndex: number;
  unmutedSlotIndex: number;
  sessionToken: string | null;
  useProxy: boolean;
  onSelectSlot: (index: number) => void;
  onSetUnmutedSlot: (index: number) => void;
  onClearSlot: (index: number) => void;
  onExpandSingle: (index: number) => void;
  onExitMultiScreen: () => void;
  onStreamSessionUpdate?: (token: string) => void;
}

export function MultiScreenPlayer({
  slots,
  activeSlotIndex,
  unmutedSlotIndex,
  sessionToken,
  useProxy,
  onSelectSlot,
  onSetUnmutedSlot,
  onClearSlot,
  onExpandSingle,
  onExitMultiScreen,
  onStreamSessionUpdate,
}: MultiScreenPlayerProps) {
  const filledCount = slots.filter(Boolean).length;

  return (
    <div className="flex flex-col w-full gap-2 p-2 sm:p-0">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 min-w-0 text-xs text-[#B8C0CE]">
          <span className="font-semibold text-[#F1F3F7]">٤ شاشە پێکەوە</span>
          <span className="text-[#667085]" aria-hidden="true">·</span>
          <span className="font-mono tabular-nums text-[#E59A24]">{filledCount}/4</span>
          <span className="text-[11px] text-[#7C8596] truncate hidden sm:inline">
            کەناڵێک لە لیستەکە کلیک بکە بۆ خستنە ناو شاشەی {SLOT_LABELS[activeSlotIndex]}
          </span>
        </div>
        <button
          type="button"
          onClick={onExitMultiScreen}
          className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#161A22] hover:bg-[#1E232E] border border-white/[0.1] text-[#D1D7E2] whitespace-nowrap shrink-0 cursor-pointer"
        >
          گەڕانەوە بۆ ١ شاشە
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5 sm:gap-2.5">
        {slots.map((slotItem, idx) => (
          <MultiScreenTile
            key={idx}
            slotIndex={idx}
            item={slotItem}
            isSelected={activeSlotIndex === idx}
            isMuted={unmutedSlotIndex !== idx}
            sessionToken={sessionToken}
            useProxy={useProxy}
            onSelect={() => {
              onSelectSlot(idx);
              if (slotItem) onSetUnmutedSlot(idx);
            }}
            onToggleMute={() => {
              if (unmutedSlotIndex === idx) {
                onSetUnmutedSlot(-1);
              } else {
                onSetUnmutedSlot(idx);
              }
            }}
            onRemove={() => onClearSlot(idx)}
            onExpandSingle={() => onExpandSingle(idx)}
            onStreamSessionUpdate={onStreamSessionUpdate}
          />
        ))}
      </div>
    </div>
  );
}
