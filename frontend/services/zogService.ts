import { smartFetch } from './net';

export interface ZogCatalogEntry {
  title: string;
  path: string;
}

export interface ZogMatch {
  title: string;
  path: string;
  percentage: number;
  startsWith: boolean;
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

const ALPHA_DB_NAME = 'BibliotekarshaZogAlphaDB_v1';
const ALPHA_STORE_NAME = 'kv';
const ALPHA_TTL_MS = 24 * 60 * 60 * 1000;

interface AlphaCacheBucket {
  updatedAt: number;
  entries: ZogCatalogEntry[];
}

const memoryAlphaCache = new Map<string, AlphaCacheBucket>();

function openAlphaDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(ALPHA_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(ALPHA_STORE_NAME)) {
        req.result.createObjectStore(ALPHA_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readAlphaBucket(key: string): Promise<AlphaCacheBucket | undefined> {
  const mem = memoryAlphaCache.get(key);
  if (mem) return mem;
  try {
    const db = await openAlphaDB();
    const val = await new Promise<AlphaCacheBucket | undefined>((resolve) => {
      const tx = db.transaction(ALPHA_STORE_NAME, 'readonly');
      const req = tx.objectStore(ALPHA_STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    });
    if (val) memoryAlphaCache.set(key, val);
    return val;
  } catch {
    return undefined;
  }
}

async function writeAlphaBucket(key: string, bucket: AlphaCacheBucket): Promise<void> {
  memoryAlphaCache.set(key, bucket);
  try {
    const db = await openAlphaDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(ALPHA_STORE_NAME, 'readwrite');
      tx.objectStore(ALPHA_STORE_NAME).put(bucket, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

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

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 100;
  const maxLen = Math.max(a.length, b.length);
  return Math.round(((maxLen - levenshtein(a, b)) / maxLen) * 100);
}

async function fetchAlphabetPage(
  cacheKey: string,
  url: string,
  forceRefresh = false
): Promise<{ ok: boolean; entries: ZogCatalogEntry[] }> {
  const cached = await readAlphaBucket(cacheKey);
  if (
    !forceRefresh &&
    cached &&
    Array.isArray(cached.entries) &&
    cached.entries.length > 0 &&
    Date.now() - cached.updatedAt < ALPHA_TTL_MS
  ) {
    return { ok: true, entries: cached.entries };
  }

  const res = await smartFetch(url, { headers: { Referer: 'https://www.zoneofgames.ru/' } });
  if (res.ok && res.text) {
    const doc = new DOMParser().parseFromString(res.text, 'text/html');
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
      await writeAlphaBucket(cacheKey, { updatedAt: Date.now(), entries });
      return { ok: true, entries };
    }
  }

  if (cached?.entries?.length) {
    return { ok: true, entries: cached.entries };
  }
  return { ok: false, entries: [] };
}

export async function searchGamesOnZog(gameName: string, forceRefresh = false): Promise<ZogMatch[]> {
  const trimmed = String(gameName || '')
    .replace(/^[^a-zа-яё0-9]+/i, '')
    .trim();
  if (!trimmed) return [];

  const isRussian = /[а-яё]/i.test(trimmed.charAt(0));
  const activeMap = isRussian ? RUS_ALPHABET_MAP : ENG_ALPHABET_MAP;
  const articles = ['the', 'a', 'an'];
  const words = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  const searchLetters = new Set<string>();
  const rawFirstChar = String(gameName || '').trim().toLowerCase().charAt(0);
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

  const tasks: Array<Promise<{ ok: boolean; entries: ZogCatalogEntry[] }>> = [];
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

  const pageResults = await Promise.all(tasks);
  if (tasks.length > 0 && !pageResults.some((r) => r.ok)) {
    throw new Error('ZOG network error');
  }

  const allGames: ZogCatalogEntry[] = [];
  const seenPaths = new Set<string>();
  for (const r of pageResults) {
    for (const entry of r.entries) {
      if (!seenPaths.has(entry.path)) {
        seenPaths.add(entry.path);
        allGames.push(entry);
      }
    }
  }

  const cleanFull = normalizeStr(gameName, false);
  const cleanNoArt = normalizeStr(gameName, true) || cleanFull;

  return allGames
    .map((item) => {
      const itemFull = normalizeStr(item.title, false);
      const itemNoArt = normalizeStr(item.title, true) || itemFull;
      let pct = Math.max(similarity(cleanFull, itemFull), similarity(cleanNoArt, itemNoArt));
      const startsWith =
        itemFull.startsWith(cleanFull) ||
        cleanFull.startsWith(itemFull) ||
        itemNoArt.startsWith(cleanNoArt) ||
        cleanNoArt.startsWith(itemNoArt);
      const includes =
        (itemNoArt.includes(cleanNoArt) && cleanNoArt.length >= 4) ||
        (cleanNoArt.includes(itemNoArt) && itemNoArt.length >= 4);

      if (startsWith && pct < 85) pct = 85;
      else if (includes && pct < 74) pct = 74;

      return {
        title: item.title,
        path: item.path,
        percentage: pct,
        startsWith,
      };
    })
    .filter((item) => item.percentage >= 45 || item.startsWith)
    .sort((a, b) => {
      if (b.percentage !== a.percentage) return b.percentage - a.percentage;
      if (a.startsWith && !b.startsWith) return -1;
      if (!a.startsWith && b.startsWith) return 1;
      return 0;
    })
    .slice(0, 15);
}

export async function fetchZogLocalizations(gamePath: string): Promise<ZogGameDetails> {
  const fullUrl = normalizeZogHref(gamePath);
  const res = await smartFetch(fullUrl, { headers: { Referer: 'https://www.zoneofgames.ru/' } });
  if (!res.ok || !res.text) {
    throw new Error(`HTTP ${res.status}`);
  }

  const doc = new DOMParser().parseFromString(res.text, 'text/html');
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

  // 1. Классическая таблица с <b>Переводы:</b> (сохраняет размер из td:last-child)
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

  // 3. Резервный сбор прямых ссылок /files/*.html, похожих на русификаторы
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

  // Извлечение заголовка игры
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
    title: gameTitle || 'Страница игры на ZOG',
    url: fullUrl,
    localizations: Array.from(locsMap.values()),
  };
}
