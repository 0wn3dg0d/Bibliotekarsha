const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  trade: '™',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};

export function unescapeHtml(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const str = String(raw);
  if (!str || !str.includes('&')) return str;
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = parseInt(entity.slice(2), 16);
      return !isNaN(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = parseInt(entity.slice(1), 10);
      return !isNaN(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function resolveSteamAssetUrl(
  assets: any,
  dir: 'apps' | 'subs',
  id: number | string,
  assetKey: string
): string | null {
  const filename = assets?.[assetKey];
  if (!filename || typeof filename !== 'string') return null;
  if (/^https?:\/\//i.test(filename)) return filename;
  const fmt = assets?.asset_url_format;
  if (fmt && typeof fmt === 'string' && fmt.includes('${FILENAME}')) {
    const rel = fmt.replace('${FILENAME}', filename).replace(/^\/+/, '');
    return `https://shared.cloudflare.steamstatic.com/store_item_assets/${rel}`;
  }
  return `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/${dir}/${id}/${filename}`;
}

export function buildSteamAssetUrl(
  assets: any,
  dir: 'apps' | 'subs',
  id: number | string,
  assetKey: string,
  fallbackFile = 'header.jpg'
): string {
  return (
    resolveSteamAssetUrl(assets, dir, id, assetKey) ||
    `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/${dir}/${id}/${fallbackFile}`
  );
}

export function resolveStoredHeaderUrl(appid: number | string, storedHeader?: string | null): string {
  if (storedHeader) {
    if (/^https?:\/\//i.test(storedHeader)) return storedHeader;
    return `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/${storedHeader}`;
  }
  return `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`;
}
