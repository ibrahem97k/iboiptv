import Hls from 'hls.js';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Star,
  Volume2,
  VolumeX,
  AlertCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EpgListing, PlayableItem } from '../types';
import { decodeBase64Safe, registerCustomStream } from '../utils/api';
import { ChannelLogo } from './ChannelLogo';

const BACKDROP_SRC = '/src/assets/images/cinema_broadcast_backdrop_1797713434905.jpg';

interface VideoPlayerProps {
  item: PlayableItem | null;
  sessionToken: string | null;
  useProxy: boolean;
  onToggleProxy: () => void;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onPrevChannel?: () => void;
  onNextChannel?: () => void;
  epgListings: EpgListing[];
  epgLoading: boolean;
  onStreamSessionUpdate?: (newToken: string) => void;
  onRenameClick?: () => void;
}

export function VideoPlayer({
  item,
  sessionToken,
  useProxy,
  onToggleProxy,
  isFavorite,
  onToggleFavorite,
  onPrevChannel,
  onNextChannel,
  epgListings,
  epgLoading,
  onStreamSessionUpdate,
  onRenameClick,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideControlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [fallbackExtMode, setFallbackExtMode] = useState<'m3u8' | 'ts'>('m3u8');
  const sessionTokenRef = useRef<string | null>(sessionToken);
  sessionTokenRef.current = sessionToken;

  const destroyHls = useCallback(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
  }, []);

  const scheduleHideControls = useCallback(() => {
    if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
    setShowControls(true);
    if (isPlaying) {
      hideControlsTimer.current = setTimeout(() => {
        setShowControls(false);
      }, 3000);
    }
  }, [isPlaying]);

  useEffect(() => {
    setFallbackExtMode('m3u8');
    setErrorMsg(null);
    setCurrentTime(0);
    setDuration(0);
  }, [item?.key]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !item) {
      destroyHls();
      setIsPlaying(false);
      setIsBuffering(false);
      return;
    }

    let cancelled = false;
    setErrorMsg(null);
    setIsBuffering(true);
    destroyHls();

    async function loadStream() {
      if (!video || !item) return;

      let playbackUrl = '';
      let isHls = false;

      if (item.source === 'xtream' && item.streamId) {
        const activeToken = sessionTokenRef.current;
        if (!activeToken) {
          setErrorMsg('پەیوەندی بە سێرڤەری Xtream نەکراوە.');
          setIsBuffering(false);
          return;
        }
        const kind = item.kind === 'movie' ? 'movie' : item.kind === 'series' ? 'series' : 'live';
        const ext =
          kind === 'live'
            ? fallbackExtMode
            : (item.containerExtension || 'mp4').toLowerCase();
        playbackUrl = `/api/xtream/play/${encodeURIComponent(activeToken)}/${kind}/${encodeURIComponent(item.streamId)}.${ext}`;
        isHls = ext === 'm3u8';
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
          } catch (err) {
            if (!cancelled) {
              setErrorMsg(err instanceof Error ? err.message : 'هەڵە لە ئامادەکردنی پەخش.');
              setIsBuffering(false);
            }
            return;
          }
        } else {
          playbackUrl = cleanDirect;
        }
      }

      if (cancelled || !playbackUrl) return;

      video.volume = volume;
      video.muted = isMuted;

      if (isHls && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          backBufferLength: 30,
          maxBufferLength: 30,
          manifestLoadingMaxRetry: 3,
          fragLoadingMaxRetry: 3,
        });
        hlsRef.current = hls;
        hls.loadSource(playbackUrl);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled) return;
          setIsBuffering(false);
          video.play().catch(() => {
            setIsPlaying(false);
          });
        });

        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (cancelled || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            if (item.source === 'xtream' && item.kind === 'live' && fallbackExtMode === 'm3u8') {
              destroyHls();
              setFallbackExtMode('ts');
              return;
            }
            setErrorMsg('نەتوانرا پەخشی ئەم کەناڵە بهێنرێت. لەوانەیە لە کاردابەزێنرابێت یان سێرڤەر سنووردار بێت.');
            setIsBuffering(false);
            setIsPlaying(false);
            destroyHls();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            setErrorMsg('هەڵە لە لێدانی پەخشی کەناڵەکە ڕوویدا.');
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

    loadStream();

    return () => {
      cancelled = true;
      destroyHls();
    };
  }, [item?.key, item?.source === 'xtream' ? sessionToken : null, useProxy, retryCount, fallbackExtMode]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || !item) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [item]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const next = !video.muted;
    video.muted = next;
    setIsMuted(next);
  }, []);

  const handleVolumeChange = (val: number) => {
    const video = videoRef.current;
    setVolume(val);
    if (video) {
      video.volume = val;
      if (val > 0 && video.muted) {
        video.muted = false;
        setIsMuted(false);
      }
    }
  };

  const toggleFullscreen = useCallback(async () => {
    const container = containerRef.current;
    if (!container) return;
    try {
      if (!document.fullscreenElement) {
        await container.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore fullscreen errors
    }
  }, []);

  const togglePip = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await video.requestPictureInPicture();
      }
    } catch {
      // ignore pip errors
    }
  };

  const handleCopyLink = async () => {
    if (!item) return;
    const textToCopy = item.directUrl || `${item.title} (ID: ${item.streamId || ''})`;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const parsedEpg = useMemo(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    return epgListings
      .map((entry) => {
        const startTs = Number(entry.start_timestamp) || 0;
        const stopTs = Number(entry.stop_timestamp) || 0;
        const title = decodeBase64Safe(entry.title).trim();
        const description = decodeBase64Safe(entry.description).trim();
        const startTime = startTs
          ? new Date(startTs * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
          : entry.start?.slice(11, 16) || '';
        const endTime = stopTs
          ? new Date(stopTs * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
          : entry.end?.slice(11, 16) || '';
        const isCurrent = startTs > 0 && stopTs > 0 && nowSec >= startTs && nowSec <= stopTs;
        const progress =
          isCurrent && stopTs > startTs
            ? Math.min(100, Math.max(0, Math.round(((nowSec - startTs) / (stopTs - startTs)) * 100)))
            : 0;
        return { title, description, startTime, endTime, isCurrent, progress };
      })
      .filter((e) => e.title);
  }, [epgListings]);

  const currentProgram = parsedEpg[0];
  const nextPrograms = parsedEpg.slice(1, 4);

  const formatDuration = (sec: number) => {
    if (!Number.isFinite(sec) || sec <= 0) return '00:00';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="flex flex-col w-full min-w-0">
      {/* Main video stage — shrink-0 guarantees full 16:9 screen never collapses */}
      <div
        ref={containerRef}
        onMouseMove={scheduleHideControls}
        onMouseLeave={() => isPlaying && setShowControls(false)}
        onTouchStart={scheduleHideControls}
        className="relative w-full shrink-0 aspect-video min-h-[210px] sm:min-h-[280px] xl:max-h-[calc(100dvh-13.5rem)] bg-black overflow-hidden sm:border sm:border-white/[0.08] sm:rounded-lg select-none group"
      >
        {!item ? (
          <div className="absolute inset-0">
            <img
              src={BACKDROP_SRC}
              alt="ستۆدیۆی پەخش"
              className="w-full h-full object-cover opacity-55"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D11] via-[#0B0D11]/65 to-[#0B0D11]/35 flex flex-col items-center justify-center p-5 text-center">
              <p className="text-base sm:text-lg font-semibold text-[#F1F3F7] mb-1.5">
                کەناڵێک هەڵبژێرە بۆ پەخشکردن
              </p>
              <p className="text-xs sm:text-sm text-[#9AA3B2] max-w-md">
                لە لیستی کەناڵەکان کەناڵێک کلیک بکە بۆ ئەوەی ڕاستەوخۆ لێرەدا پەخش بێت.
              </p>
            </div>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              controls={false}
              onClick={togglePlay}
              onPlay={() => {
                setIsPlaying(true);
                setIsBuffering(false);
                scheduleHideControls();
              }}
              onPause={() => {
                setIsPlaying(false);
                setShowControls(true);
              }}
              onWaiting={() => setIsBuffering(true)}
              onPlaying={() => {
                setIsBuffering(false);
                setErrorMsg(null);
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration);
                setIsBuffering(false);
              }}
              onCanPlay={() => setIsBuffering(false)}
              onError={() => {
                if (item.source === 'xtream' && item.kind === 'live' && fallbackExtMode === 'm3u8') {
                  setFallbackExtMode('ts');
                  return;
                }
                setIsBuffering(false);
                setIsPlaying(false);
                setErrorMsg('پەخشی ئەم کەناڵە ئێستا بەردەست نییە یان فۆرماتەکەی لەم وێبگەڕەدا پشتگیری ناکرێت.');
              }}
              className="relative z-0 block w-full h-full object-contain bg-black cursor-pointer"
            />

            {/* Prominent center Play button when paused (helps on mobile autoplay blocks) */}
            {!isPlaying && !isBuffering && !errorMsg && (
              <button
                type="button"
                onClick={togglePlay}
                aria-label="پەخشکردن"
                className="absolute inset-0 z-10 flex items-center justify-center bg-black/35 cursor-pointer"
              >
                <span className="w-16 h-16 rounded-full bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] flex items-center justify-center shadow-lg transition-transform active:scale-95">
                  <Play className="w-7 h-7 fill-current mr-[-2px]" />
                </span>
              </button>
            )}

            {/* Buffering spinner */}
            {isBuffering && !errorMsg && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/35">
                <div className="flex flex-col items-center gap-2.5 text-[#F1F3F7]">
                  <Loader2 className="w-8 h-8 animate-spin text-[#E59A24]" />
                  <span className="text-xs font-medium tracking-wide">بارکردنی پەخش...</span>
                </div>
              </div>
            )}

            {/* Error state */}
            {errorMsg && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0B0D11]/92 p-5">
                <div className="max-w-sm text-center flex flex-col items-center gap-3">
                  <AlertCircle className="w-8 h-8 text-[#EF4444]" />
                  <p className="text-xs sm:text-sm font-medium text-[#F1F3F7] leading-relaxed">{errorMsg}</p>
                  <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setFallbackExtMode((m) => (m === 'm3u8' ? 'ts' : 'm3u8'));
                        setRetryCount((c) => c + 1);
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-[#E59A24] text-[#0B0D11] hover:bg-[#F0A833] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>هەوڵدانەوە</span>
                    </button>
                    {item.directUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          onToggleProxy();
                          setErrorMsg(null);
                          setRetryCount((c) => c + 1);
                        }}
                        className="px-4 py-2 text-xs font-medium rounded-md border border-white/15 text-[#F1F3F7] hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {useProxy ? 'پەخشی ڕاستەوخۆ' : 'لە ڕێگەی سێرڤەرەوە'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Top scrim overlay */}
            <div
              className={`absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-3.5 py-2.5 flex items-center justify-between gap-3 transition-opacity duration-200 ${
                showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <ChannelLogo src={item.icon} name={item.title} className="w-8 h-8" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-white truncate">
                    <span className="truncate">{item.title}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-white/70 truncate">
                    {item.kind === 'live' && isPlaying && (
                      <span className="inline-flex items-center gap-1.5 text-[#F59E0B] font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#EF4444]" />
                        ڕاستەوخۆ
                      </span>
                    )}
                    {item.kind === 'live' && isPlaying && item.subtitle && <span aria-hidden="true">·</span>}
                    {item.subtitle && <span className="truncate">{item.subtitle}</span>}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {item.kind === 'live' && (
                  <button
                    type="button"
                    onClick={onToggleFavorite}
                    title={isFavorite ? 'لابردن لە دڵخوازەکان' : 'زیادکردن بۆ دڵخوازەکان'}
                    className={`p-2 rounded-md transition-colors cursor-pointer ${
                      isFavorite ? 'text-[#E59A24] bg-white/10' : 'text-white/80 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Star className={`w-4 h-4 ${isFavorite ? 'fill-current' : ''}`} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyLink}
                  title="کۆپیکردنی زانیاری کەناڵ"
                  className="p-2 rounded-md text-white/80 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                >
                  {copied ? <Check className="w-4 h-4 text-[#22C55E]" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Bottom controls overlay */}
            <div
              className={`absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3.5 pt-7 pb-2.5 transition-opacity duration-200 ${
                showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              {/* VOD Seek bar */}
              {item.kind !== 'live' && duration > 0 && Number.isFinite(duration) && (
                <div className="flex items-center gap-3 mb-2">
                  <span className="text-[11px] font-mono tabular-nums text-white/80">
                    {formatDuration(currentTime)}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={duration}
                    value={currentTime}
                    onChange={(e) => {
                      const t = Number(e.target.value);
                      if (videoRef.current) videoRef.current.currentTime = t;
                      setCurrentTime(t);
                    }}
                    className="flex-1 h-1 accent-[#E59A24] cursor-pointer"
                    aria-label="کات"
                  />
                  <span className="text-[11px] font-mono tabular-nums text-white/80">
                    {formatDuration(duration)}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1">
                  {onPrevChannel && (
                    <button
                      type="button"
                      onClick={onPrevChannel}
                      title="کەناڵی پێشوو"
                      className="p-2 rounded-md text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={togglePlay}
                    title={isPlaying ? 'ڕاگرتن' : 'پەخشکردن'}
                    className="p-2 rounded-md bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  </button>
                  {onNextChannel && (
                    <button
                      type="button"
                      onClick={onNextChannel}
                      title="کەناڵی دواتر"
                      className="p-2 rounded-md text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  )}

                  <div className="flex items-center gap-1.5 mr-1">
                    <button
                      type="button"
                      onClick={toggleMute}
                      title={isMuted ? 'کردنەوەی دەنگ' : 'بێدەنگکردن'}
                      className="p-2 rounded-md text-white/85 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                    >
                      {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onChange={(e) => handleVolumeChange(Number(e.target.value))}
                      className="w-20 h-1 accent-[#E59A24] cursor-pointer hidden sm:block"
                      aria-label="دەنگ"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setRetryCount((c) => c + 1);
                    }}
                    title="نوێکردنەوەی پەخش"
                    className="p-2 rounded-md text-white/80 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={togglePip}
                    title="پەنجەرەی بچووک"
                    className="p-2 rounded-md text-white/80 hover:bg-white/10 hover:text-white transition-colors cursor-pointer hidden sm:inline-flex"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    title={isFullscreen ? 'دەرچوون لە شاشەی پڕ' : 'شاشەی پڕ'}
                    className="p-2 rounded-md text-white/80 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                  >
                    {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Info & EPG strip below player */}
      {item && (
        <div className="px-3.5 py-2.5 sm:px-0 sm:mt-4 sm:pb-2 bg-[#0D1015] sm:bg-transparent">
          <div className="flex items-center justify-between gap-3 sm:pb-4 sm:border-b sm:border-white/[0.08]">
            <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
              <ChannelLogo src={item.icon} name={item.title} className="w-9 h-9 sm:w-12 sm:h-12" />
              <div className="min-w-0">
                <h2 className="text-sm sm:text-lg font-semibold text-[#F1F3F7] truncate">{item.title}</h2>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs text-[#9AA3B2]">
                  <span className="truncate">{item.subtitle || (item.kind === 'live' ? 'پەخشی ڕاستەوخۆ' : 'ڤیدیۆ')}</span>
                  {item.source === 'xtream' && item.kind === 'live' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono uppercase">{fallbackExtMode}</span>
                    </>
                  )}
                  {item.channelRef && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">#{item.channelRef.num}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={toggleFullscreen}
                title="شاشەی پڕ"
                className="sm:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-[#0B0D11] bg-[#E59A24] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Maximize className="w-3.5 h-3.5" />
                <span>شاشەی پڕ</span>
              </button>
              {item.kind === 'live' && onRenameClick && (
                <button
                  type="button"
                  onClick={onRenameClick}
                  className="hidden sm:inline-flex px-3.5 py-2 text-xs font-medium text-[#D1D7E2] bg-[#161A22] hover:bg-[#1E232E] border border-white/[0.08] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  گۆڕینی ناو
                </button>
              )}
              {item.kind === 'live' && (
                <button
                  type="button"
                  onClick={onToggleFavorite}
                  className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isFavorite
                      ? 'bg-[#E59A24]/15 border-[#E59A24]/40 text-[#F5B74F]'
                      : 'bg-[#161A22] border-white/[0.08] text-[#D1D7E2] hover:bg-[#1E232E]'
                  }`}
                >
                  <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
                  <span className="hidden sm:inline">{isFavorite ? 'دڵخوازە' : 'دڵخواز'}</span>
                </button>
              )}
            </div>
          </div>

          {/* EPG Program Guide (desktop/tablet) */}
          {item.kind === 'live' && item.source === 'xtream' && (
            <div className="hidden sm:block pt-4">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="text-xs font-semibold text-[#9AA3B2]">خشتەی بەرنامەکان</h3>
              </div>

              {epgLoading ? (
                <div className="space-y-2">
                  <div className="h-4 w-2/3 bg-white/[0.06] rounded animate-pulse" />
                  <div className="h-3 w-1/2 bg-white/[0.04] rounded animate-pulse" />
                </div>
              ) : currentProgram ? (
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-4 text-sm">
                      <span className="font-medium text-[#F1F3F7] truncate">{currentProgram.title}</span>
                      {(currentProgram.startTime || currentProgram.endTime) && (
                        <span className="font-mono tabular-nums text-xs text-[#9AA3B2] whitespace-nowrap shrink-0">
                          {currentProgram.startTime} - {currentProgram.endTime}
                        </span>
                      )}
                    </div>
                    {currentProgram.progress > 0 && (
                      <div className="mt-2 h-1 w-full bg-white/[0.08] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#E59A24]"
                          style={{ width: `${currentProgram.progress}%` }}
                        />
                      </div>
                    )}
                    {currentProgram.description && (
                      <p className="mt-1.5 text-xs text-[#9AA3B2] leading-relaxed line-clamp-2">
                        {currentProgram.description}
                      </p>
                    )}
                  </div>

                  {nextPrograms.length > 0 && (
                    <div className="pt-2 border-t border-white/[0.06] space-y-2">
                      {nextPrograms.map((prog, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-4 text-xs">
                          <span className="text-[#B8C0CE] truncate">{prog.title}</span>
                          {(prog.startTime || prog.endTime) && (
                            <span className="font-mono tabular-nums text-[#7C8596] whitespace-nowrap shrink-0">
                              {prog.startTime} - {prog.endTime}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[#7C8596]">زانیاری خشتەی بەرنامە بۆ ئەم کەناڵە بەردەست نییە.</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
