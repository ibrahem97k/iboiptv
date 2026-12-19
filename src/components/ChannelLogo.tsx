import { useState } from 'react';
import { getProxiedLogoUrl } from '../utils/api';

interface ChannelLogoProps {
  src?: string;
  name: string;
  className?: string;
  aspect?: 'square' | 'poster';
}

const FALLBACK_TONES = [
  'bg-[#1D2330] text-[#D7DEE9]',
  'bg-[#251F1B] text-[#E8C590]',
  'bg-[#1B2624] text-[#9DD3C4]',
  'bg-[#261E26] text-[#D5B4D4]',
  'bg-[#1C2229] text-[#A8C4E0]',
];

function getTone(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_TONES[hash % FALLBACK_TONES.length];
}

function getInitials(name: string): string {
  const cleaned = name.replace(/[^\p{L}\p{N}\s]/gu, '').trim();
  if (!cleaned) return 'TV';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function ChannelLogo({ src, name, className = '', aspect = 'square' }: ChannelLogoProps) {
  const [failed, setFailed] = useState(false);
  const proxied = src ? getProxiedLogoUrl(src) : '';

  const showFallback = !proxied || failed;

  return (
    <div
      className={`relative shrink-0 overflow-hidden flex items-center justify-center border border-white/[0.06] ${
        aspect === 'poster' ? 'rounded-md' : 'rounded-md'
      } ${showFallback ? getTone(name) : 'bg-[#0F1218]'} ${className}`}
    >
      {showFallback ? (
        <span className="font-semibold tracking-tight select-none text-xs">
          {getInitials(name)}
        </span>
      ) : (
        <img
          src={proxied}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`w-full h-full ${aspect === 'poster' ? 'object-cover' : 'object-contain p-1'}`}
        />
      )}
    </div>
  );
}
