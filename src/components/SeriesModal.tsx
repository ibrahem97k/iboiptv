import { Loader2, Play, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SavedAccount, SeriesEpisode, SeriesItem } from '../types';
import { fetchDeviceSeriesEpisodes, fetchSeriesEpisodes } from '../utils/api';
import { ChannelLogo } from './ChannelLogo';

interface SeriesModalProps {
  series: SeriesItem;
  account: SavedAccount | null;
  deviceAuth?: { deviceId: string; code?: string } | null;
  sessionToken: string | null;
  onClose: () => void;
  onPlayEpisode: (episode: SeriesEpisode, seasonNumber: string) => void;
}

export function SeriesModal({
  series,
  account,
  deviceAuth,
  sessionToken,
  onClose,
  onPlayEpisode,
}: SeriesModalProps) {
  const [seasons, setSeasons] = useState<Record<string, SeriesEpisode[]>>({});
  const [selectedSeason, setSelectedSeason] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const request = account
      ? fetchSeriesEpisodes({
          account,
          sessionToken: sessionToken || undefined,
          seriesId: series.seriesId,
        })
      : deviceAuth
        ? fetchDeviceSeriesEpisodes({
            deviceId: deviceAuth.deviceId,
            code: deviceAuth.code,
            seriesId: series.seriesId,
          })
        : Promise.reject(new Error('پەیوەندی بە سێرڤەر نەکراوە.'));

    request
      .then((data) => {
        if (cancelled) return;
        setSeasons(data);
        const keys = Object.keys(data).sort((a, b) => Number(a) - Number(b));
        if (keys.length > 0) setSelectedSeason(keys[0]);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'هەڵە لە بارکردنی ئەڵقەکان.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [series.seriesId, account, deviceAuth?.deviceId, deviceAuth?.code, sessionToken]);

  const seasonKeys = Object.keys(seasons).sort((a, b) => Number(a) - Number(b));
  const episodes = selectedSeason ? seasons[selectedSeason] || [] : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80">
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-[#0F1218] border border-white/[0.1] rounded-xl overflow-hidden">
        <div className="flex items-start justify-between gap-4 p-5 border-b border-white/[0.08]">
          <div className="flex items-center gap-4 min-w-0">
            <ChannelLogo src={series.cover} name={series.name} aspect="poster" className="w-16 h-24" />
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-[#F1F3F7] truncate">{series.name}</h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#9AA3B2] mt-1">
                {series.releaseDate && <span className="font-mono">{series.releaseDate.slice(0, 4)}</span>}
                {series.rating && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{series.rating}</span>
                  </>
                )}
                {series.genre && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{series.genre}</span>
                  </>
                )}
              </div>
              {series.plot && (
                <p className="text-xs text-[#9AA3B2] mt-2 line-clamp-2 leading-relaxed">{series.plot}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="داخستن"
            className="p-1.5 rounded-md text-[#9AA3B2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 gap-2.5 text-[#9AA3B2]">
              <Loader2 className="w-6 h-6 animate-spin text-[#E59A24]" />
              <span className="text-xs">بارکردنی ئەڵقەکان...</span>
            </div>
          ) : error ? (
            <p className="text-sm text-[#FCA5A5] text-center py-10">{error}</p>
          ) : seasonKeys.length === 0 ? (
            <p className="text-sm text-[#9AA3B2] text-center py-10">هیچ ئەڵقەیەک نەدۆزرایەوە.</p>
          ) : (
            <div className="space-y-4">
              {/* Seasons selector */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {seasonKeys.map((season) => (
                  <button
                    key={season}
                    type="button"
                    onClick={() => setSelectedSeason(season)}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      selectedSeason === season
                        ? 'bg-[#E59A24] text-[#0B0D11]'
                        : 'bg-[#171B23] text-[#B8C0CE] hover:bg-[#222733]'
                    }`}
                  >
                    وەرزی {season}
                  </button>
                ))}
              </div>

              {/* Episode rows */}
              <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-lg overflow-hidden">
                {episodes.map((ep) => (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => onPlayEpisode(ep, selectedSeason)}
                    className="w-full flex items-center justify-between gap-4 px-4 py-3 text-right hover:bg-white/[0.04] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono tabular-nums text-xs text-[#7C8596] w-7 shrink-0">
                        {ep.episodeNum}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#F1F3F7] truncate">{ep.title}</p>
                        {ep.duration && (
                          <p className="text-xs text-[#7C8596] font-mono tabular-nums mt-0.5">{ep.duration}</p>
                        )}
                      </div>
                    </div>
                    <Play className="w-4 h-4 text-[#9AA3B2] group-hover:text-[#E59A24] shrink-0 transition-colors" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
