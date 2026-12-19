import { CategoryItem, LiveChannel } from '../types';

function extractAttr(line: string, attr: string): string {
  const regex = new RegExp(`${attr}="([^"]*)"`, 'i');
  const match = line.match(regex);
  return match ? match[1].trim() : '';
}

export function parseM3uPlaylist(rawText: string): {
  categories: CategoryItem[];
  channels: LiveChannel[];
} {
  const lines = rawText.split(/\r?\n/);
  const channels: LiveChannel[] = [];
  const categoryMap = new Map<string, string>();

  let currentName = '';
  let currentIcon = '';
  let currentGroup = '';
  let currentEpgId = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF')) {
      currentIcon = extractAttr(line, 'tvg-logo');
      currentGroup = extractAttr(line, 'group-title') || 'گشتی';
      currentEpgId = extractAttr(line, 'tvg-id');
      const commaIdx = line.lastIndexOf(',');
      currentName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      if (!currentName) {
        currentName = extractAttr(line, 'tvg-name') || `کەناڵی ${channels.length + 1}`;
      }
      continue;
    }

    if (line.startsWith('#')) continue;

    if (/^https?:\/\//i.test(line)) {
      const groupName = currentGroup || 'گشتی';
      let categoryId = categoryMap.get(groupName);
      if (!categoryId) {
        categoryId = `m3u_cat_${categoryMap.size + 1}`;
        categoryMap.set(groupName, categoryId);
      }

      const idx = channels.length + 1;
      channels.push({
        id: `m3u:${idx}:${line.slice(-24)}`,
        num: idx,
        streamId: String(idx),
        name: currentName || `کەناڵی ${idx}`,
        icon: currentIcon,
        categoryId,
        categoryName: groupName,
        source: 'm3u',
        directUrl: line,
        epgChannelId: currentEpgId || undefined,
      });

      currentName = '';
      currentIcon = '';
      currentGroup = '';
      currentEpgId = '';
    }
  }

  const categories: CategoryItem[] = Array.from(categoryMap.entries()).map(([name, id]) => ({
    category_id: id,
    category_name: name,
  }));

  return { categories, channels };
}
