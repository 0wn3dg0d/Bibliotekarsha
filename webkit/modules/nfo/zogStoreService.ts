import { fetchViaBackend, idbGet, idbSet } from '../../shared/ipc';
import { unescapeHtml } from '../../shared/steamText';

export interface ZogStoreMatch {
  title: string;
  path: string;
  percentage: number;
}

export interface ZogLocalizationItem {
  name: string;
  size: string;
  link: string;
}

export interface ZogGameDetails {
  title: string;
  url: string;
  localizations: ZogLocalizationItem[];
}

interface ZogCatalogEntry {
  title: string;
  path: string;
}

interface AlphaCacheBucket {
  updatedAt: number;
  entries: ZogCatalogEntry[];
}

const ALPHA_CACHE_PREFIX = 'bsh_zog_alpha_v1_';
const ALPHA_CACHE_TTL = 24 * 60 * 60 * 1000;
const memoryAlphaCache = new Map<string, AlphaCacheBucket>();

const ENG_ALPHABET_MAP: Record<string, number> = {
  a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8, i: 9, j: 10,
  k: 11, l: 12, m: 13, n: 14, o: 15, p: 16, q: 17, r: 18, s: 19,
  t: 20, u: 21, v: 22, w: 23, x: 24, y: 25, z: 26, '#': 0,
};

const RUS_ALPHABET_MAP: Record<string, number> = {
  а: 1, б: 2, в: 3, г: 4, д: 5, е: 6, ё: 6, ж: 7, з: 8, и: 9,
  й: 9, к: 10, л: 11, м: 12, н: 13, о: 14, п: 15, р: 16, с: 17,
  т: 18, у: 19, ф: 20, х: 21, ц: 22, ч: 23, ш: 24, щ: 25, э: 26,
  ю: 27, я: 28,
};

function formatDisplayTitle(raw: string): string {
  const title = String(raw || '').trim();
  const articleRegex = /,\s+(The|An|A)\s*$/i;
  const match = title.match(articleRegex);
  return match ? `${match[1]} ${title.replace(articleRegex, '').trim()}` : title;
}

function normalizeZogHref(rawHref: string): string {
  let url = String(rawHref || '')
    .trim()
    .replace('forum.zoneofgames.ru', 'www.zoneofgames.ru')
    .replace('/rd.php?', '')
    .replace(/^\/\//, 'https://');
  if (!url) return '';
  if (url.startsWith('/')) {
    url = `https://www.zoneofgames.ru${url}`;
  }
  return url;
}

function normalizeStr(s: string, stripArticles: boolean): string {
  let res = String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (stripArticles) {
    res = res.replace(/\b(the|a|an)\b/gi, '');
  }
  return res
    .replace(/[^a-zа-яё0-9 _'\-!]/gi, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const chA = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = chA === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function calcSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 100;
  const maxLen = Math.max(a.length, b.length);
  return Math.round(((maxLen - levenshtein(a, b)) / maxLen) * 100);
}

async function fetchAlphabetPage(
  cacheKey: string,
  url: string,
  forceRefresh = false
): Promise<ZogCatalogEntry[]> {
  const fullKey = `${ALPHA_CACHE_PREFIX}${cacheKey}`;
  const cached = memoryAlphaCache.get(cacheKey) || (await idbGet<AlphaCacheBucket>(fullKey));
  if (cached) memoryAlphaCache.set(cacheKey, cached);

  if (
    !forceRefresh &&
    cached &&
    Array.isArray(cached.entries) &&
    cached.entries.length > 0 &&
    Date.now() - cached.updatedAt < ALPHA_CACHE_TTL
  ) {
    return cached.entries;
  }

  const res = await fetchViaBackend(url, { Referer: 'https://www.zoneofgames.ru/' });
  if (res.ok && res.body) {
    const doc = new DOMParser().parseFromString(res.body, 'text/html');
    const entries: ZogCatalogEntry[] = [];
    const seen = new Set<string>();

    doc.querySelectorAll('td.gameinfoblock a').forEach((link) => {
      const path = (link.getAttribute('href') || '').trim();
      if (!path || seen.has(path)) return;
      const rawTitle = (link.textContent || '').trim();
      if (!rawTitle) return;
      seen.add(path);
      entries.push({ title: formatDisplayTitle(rawTitle), path });
    });

    if (entries.length > 0) {
      const bucket: AlphaCacheBucket = { updatedAt: Date.now(), entries };
      memoryAlphaCache.set(cacheKey, bucket);
      await idbSet(fullKey, bucket);
      return entries;
    }
  }

  return cached?.entries || [];
}

export async function getEnglishGameNameFromSteam(appId: string): Promise<string | null> {
  if (!appId) return null;
  const url = `https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json=${encodeURIComponent(
    JSON.stringify({
      ids: [{ appid: parseInt(appId, 10) }],
      context: { language: 'english', country_code: 'US', steam_realm: 1 },
      data_request: { include_basic_info: true },
    })
  )}`;
  const res = await fetchViaBackend(url);
  if (!res.ok || !res.body) return null;
  try {
    const data = JSON.parse(res.body);
    const rawName = data?.response?.store_items?.[0]?.name;
    return rawName ? unescapeHtml(rawName).trim() : null;
  } catch {
    return null;
  }
}

export async function searchGamesOnZogStore(
  appId: string,
  fallbackName: string,
  forceRefresh = false
): Promise<ZogStoreMatch[]> {
  const engName = await getEnglishGameNameFromSteam(appId);
  const queryName = (engName || fallbackName || '').trim();
  const trimmed = queryName.replace(/^[^a-zа-яё0-9]+/i, '').trim();
  if (!trimmed) return [];

  const isRussian = /[а-яё]/i.test(trimmed.charAt(0));
  const activeMap = isRussian ? RUS_ALPHABET_MAP : ENG_ALPHABET_MAP;
  const articles = ['the', 'a', 'an'];
  const words = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  const searchLetters = new Set<string>();
  const rawFirstChar = String(queryName || '').trim().toLowerCase().charAt(0);
  if (rawFirstChar && !/[a-zа-яё]/i.test(rawFirstChar)) {
    searchLetters.add('#');
  }

  if (!isRussian && words.length > 1 && articles.includes(words[0])) {
    searchLetters.add(words[0][0]);
    const secondFirst = words[1].replace(/^[^a-z0-9]+/i, '').charAt(0);
    if (secondFirst) {
      searchLetters.add(Object.prototype.hasOwnProperty.call(activeMap, secondFirst) ? secondFirst : '#');
    }
  } else {
    const firstChar = trimmed.toLowerCase().charAt(0);
    searchLetters.add(Object.prototype.hasOwnProperty.call(activeMap, firstChar) ? firstChar : '#');
  }

  const tasks: Array<Promise<ZogCatalogEntry[]>> = [];
  for (const letter of searchLetters) {
    const pageNum = activeMap[letter];
    if (pageNum === undefined) continue;
    if (letter === '#') {
      tasks.push(fetchAlphabetPage('eng_0_v2', 'https://www.zoneofgames.ru/games/eng/0/', forceRefresh));
    } else if (isRussian) {
      tasks.push(
        fetchAlphabetPage(`rus_${pageNum}`, `https://www.zoneofgames.ru/games/rus/${pageNum}/`, forceRefresh)
      );
    } else {
      tasks.push(
        fetchAlphabetPage(`eng_${pageNum}`, `https://www.zoneofgames.ru/games/eng/${pageNum}/`, forceRefresh)
      );
    }
  }

  const pageLists = await Promise.all(tasks);
  const found: ZogCatalogEntry[] = [];
  const seenPaths = new Set<string>();
  for (const list of pageLists) {
    for (const entry of list) {
      if (!seenPaths.has(entry.path)) {
        seenPaths.add(entry.path);
        found.push(entry);
      }
    }
  }

  const cleanFull = normalizeStr(queryName, false);
  const cleanNoArt = normalizeStr(queryName, true) || cleanFull;

  return found
    .map((item) => {
      const itemFull = normalizeStr(item.title, false);
      const itemNoArt = normalizeStr(item.title, true) || itemFull;
      let pct = Math.max(calcSimilarity(cleanFull, itemFull), calcSimilarity(cleanNoArt, itemNoArt));
      const starts =
        itemFull.startsWith(cleanFull) ||
        cleanFull.startsWith(itemFull) ||
        itemNoArt.startsWith(cleanNoArt) ||
        cleanNoArt.startsWith(itemNoArt);
      const includes =
        (itemNoArt.includes(cleanNoArt) && cleanNoArt.length >= 4) ||
        (cleanNoArt.includes(itemNoArt) && itemNoArt.length >= 4);

      if (starts && pct < 85) pct = 85;
      else if (includes && pct < 74) pct = 74;

      return {
        title: item.title,
        path: item.path,
        percentage: pct,
        _starts: starts,
      };
    })
    .filter((m) => m.percentage >= 45 || m._starts)
    .sort((a, b) => {
      if (b.percentage !== a.percentage) return b.percentage - a.percentage;
      if (a._starts && !b._starts) return -1;
      if (!a._starts && b._starts) return 1;
      return 0;
    })
    .slice(0, 8)
    .map(({ title, path, percentage }) => ({ title, path, percentage }));
}

export async function fetchZogLocalizations(gamePath: string): Promise<ZogGameDetails> {
  const fullUrl = normalizeZogHref(gamePath);
  const res = await fetchViaBackend(fullUrl, { Referer: 'https://www.zoneofgames.ru/' });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status}`);
  }

  const doc = new DOMParser().parseFromString(res.body, 'text/html');
  const locsMap = new Map<string, ZogLocalizationItem>();

  const addLoc = (rawHref: string, rawName: string, rawSize: string) => {
    const link = normalizeZogHref(rawHref);
    if (!link || link === fullUrl) return;
    const name = rawName.replace(/\s+/g, ' ').trim().replace(/(\s)-(\s)/g, ' — ');
    if (!name) return;
    if (!locsMap.has(link)) {
      locsMap.set(link, { name, size: rawSize.trim(), link });
    }
  };

  // 1. Классическая таблица с <b>Переводы:</b>
  const translationLabel = Array.from(doc.querySelectorAll('b')).find(
    (b) => (b.textContent || '').trim() === 'Переводы:'
  );
  if (translationLabel) {
    const table = translationLabel.closest('table');
    table?.querySelectorAll('tr').forEach((row) => {
      const linkEl = row.querySelector('a');
      const href = linkEl?.getAttribute('href');
      if (linkEl && href) {
        const tds = row.querySelectorAll('td');
        const sizeText = tds.length > 1 ? (tds[tds.length - 1].textContent || '').trim() : '';
        addLoc(href, linkEl.textContent || '', sizeText);
      }
    });
  }

  // 2. Самый вложенный td.blockstyle, содержащий "Переводы:"
  if (locsMap.size === 0) {
    let bestEl: Element | null = null;
    let bestLen = Infinity;
    doc.querySelectorAll('td.blockstyle').forEach((el) => {
      const txt = el.textContent || '';
      if (txt.includes('Переводы:') && txt.length < bestLen) {
        bestLen = txt.length;
        bestEl = el;
      }
    });
    if (bestEl) {
      (bestEl as Element)
        .querySelectorAll('a[href^="/games/"], a[href*="zoneofgames.ru/games/"]')
        .forEach((a) => {
          const href = a.getAttribute('href') || '';
          const tr = a.closest('tr');
          const tds = tr ? tr.querySelectorAll('td') : null;
          const sizeText = tds && tds.length > 1 ? (tds[tds.length - 1].textContent || '').trim() : '';
          addLoc(href, a.textContent || '', sizeText);
        });
    }
  }

  // 3. Резервный сбор прямых ссылок /files/*.html
  if (locsMap.size === 0) {
    doc.querySelectorAll('a[href]').forEach((a) => {
      const href = (a.getAttribute('href') || '').trim();
      if (!/\/files\/.+\.html$/i.test(href)) return;
      const text = (a.textContent || '').replace(/\s+/g, ' ').trim();
      if (/русификатор|перевод|локализац|озвуч|субтитр|текстур|шрифт|русск/i.test(text)) {
        addLoc(href, text, '');
      }
    });
  }

  // Извлечение названия игры
  let gameTitle = '';
  const titleBlock = doc.querySelector(
    'td.blockstyle[align="center"], td.blockstyle[style*="text-align: center"]'
  );
  if (titleBlock) {
    const fonts = Array.from(titleBlock.querySelectorAll('font[size]'))
      .map((el) => (el.textContent || '').trim())
      .filter(Boolean);
    if (fonts.length > 0) gameTitle = formatDisplayTitle(fonts.join(' / '));
  }
  if (!gameTitle) {
    const mainFont = (
      doc.querySelector('font[size="4"], font[size="5"], font[size="6"], td.blockstyle > b > font')
        ?.textContent || ''
    ).trim();
    if (mainFont) gameTitle = formatDisplayTitle(mainFont);
  }
  if (!gameTitle) {
    const pageTitle = (doc.querySelector('title')?.textContent || '')
      .replace(/\[.*?\]/g, '')
      .split('|')[0]
      .trim();
    if (pageTitle) gameTitle = formatDisplayTitle(pageTitle);
  }

  return {
    title: gameTitle || 'Выбранная игра',
    url: fullUrl,
    localizations: Array.from(locsMap.values()),
  };
}
