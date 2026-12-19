import { X } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { CustomChannelInput, LiveChannel } from '../types';

interface CustomChannelModalProps {
  mode: 'add' | 'rename';
  targetChannel?: LiveChannel | null;
  currentAlias?: string;
  onClose: () => void;
  onAdd: (input: CustomChannelInput) => void;
  onRename: (channelId: string, newName: string) => void;
}

export function CustomChannelModal({
  mode,
  targetChannel,
  currentAlias,
  onClose,
  onAdd,
  onRename,
}: CustomChannelModalProps) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [categoryName, setCategoryName] = useState('کەناڵە زیادکراوەکان');
  const [icon, setIcon] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode === 'rename' && targetChannel) {
      setName(currentAlias || targetChannel.name);
    } else {
      setName('');
      setUrl('');
      setIcon('');
      setCategoryName('کەناڵە زیادکراوەکان');
    }
    setError(null);
  }, [mode, targetChannel, currentAlias]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('تکایە ناوی کەناڵ بنووسە.');
      return;
    }

    if (mode === 'rename' && targetChannel) {
      onRename(targetChannel.id, trimmedName);
      onClose();
      return;
    }

    const trimmedUrl = url.trim();
    if (!/^https?:\/\//i.test(trimmedUrl)) {
      setError('تکایە بەستەری پەخش بە http:// یان https:// بنووسە.');
      return;
    }

    onAdd({
      name: trimmedName,
      url: trimmedUrl,
      categoryName: categoryName.trim() || 'کەناڵە زیادکراوەکان',
      icon: icon.trim() || undefined,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
      <div className="w-full max-w-md bg-[#0F1218] border border-white/[0.1] rounded-xl p-6">
        <div className="flex items-center justify-between gap-4 mb-5">
          <h2 className="text-lg font-semibold text-[#F1F3F7]">
            {mode === 'rename' ? 'گۆڕینی ناوی کەناڵ' : 'زیادکردنی کەناڵی نوێ'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="داخستن"
            className="p-1.5 rounded-md text-[#9AA3B2] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <p className="text-xs text-[#FCA5A5] bg-[#EF4444]/10 border border-[#EF4444]/30 rounded-md px-3 py-2">
              {error}
            </p>
          )}

          <div>
            <label htmlFor="ch-name" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
              ناوی کەناڵ
            </label>
            <input
              id="ch-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="بۆ نموونە: Rudaw HD"
              required
              autoFocus
              className="w-full px-3.5 py-2.5 text-sm bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] placeholder:text-[#667085] focus:outline-none focus:border-[#E59A24]"
            />
          </div>

          {mode === 'add' && (
            <>
              <div>
                <label htmlFor="ch-url" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
                  بەستەری پەخش (M3U8 / TS)
                </label>
                <input
                  id="ch-url"
                  type="text"
                  dir="ltr"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://example.com/live/stream.m3u8"
                  required
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] placeholder:text-[#667085] text-left focus:outline-none focus:border-[#E59A24]"
                />
              </div>

              <div>
                <label htmlFor="ch-cat" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
                  پۆل / گرووپ
                </label>
                <input
                  id="ch-cat"
                  type="text"
                  value={categoryName}
                  onChange={(e) => setCategoryName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] focus:outline-none focus:border-[#E59A24]"
                />
              </div>

              <div>
                <label htmlFor="ch-icon" className="block text-xs font-medium text-[#B8C0CE] mb-1.5">
                  بەستەری لۆگۆ (ئارەزوومەندانە)
                </label>
                <input
                  id="ch-icon"
                  type="text"
                  dir="ltr"
                  value={icon}
                  onChange={(e) => setIcon(e.target.value)}
                  placeholder="https://example.com/logo.png"
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#14171E] border border-white/[0.1] rounded-md text-[#F1F3F7] placeholder:text-[#667085] text-left focus:outline-none focus:border-[#E59A24]"
                />
              </div>
            </>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#D1D7E2] hover:bg-white/10 rounded-md transition-colors cursor-pointer"
            >
              پاشگەزبوونەوە
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold bg-[#E59A24] hover:bg-[#F0A833] text-[#0B0D11] rounded-md transition-colors cursor-pointer"
            >
              {mode === 'rename' ? 'پاشەکەوتکردن' : 'زیادکردنی کەناڵ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
