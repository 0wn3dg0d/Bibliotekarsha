import { ExactBundleData, ExactBundleItem, RawCartEntry, ResolvedBundle, ResolvedBundleMap } from './types';

function getCookie(name: string): string {
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : '';
}

export function getSessionId(): string {
  return getCookie('sessionid');
}

let cachedCountryCode = '';

export function getCountryCode(): string {
  if (cachedCountryCode) return cachedCountryCode;
  try {
    const rawCfg = document.getElementById('application_config')?.getAttribute('data-config');
    if (rawCfg) {
      const cfg = JSON.parse(rawCfg);
      if (typeof cfg?.COUNTRY === 'string' && /^[A-Z]{2}$/i.test(cfg.COUNTRY)) {
        cachedCountryCode = cfg.COUNTRY.toUpperCase();
        return cachedCountryCode;
      }
    }
  } catch {}
  const raw = getCookie('steamCountry');
  const m = raw.match(/^([A-Z]{2})/i);
  if (m) {
    cachedCountryCode = m[1].toUpperCase();
    return cachedCountryCode;
  }
  return 'RU';
}

export async function resolveCountryCode(): Promise<string> {
  if (cachedCountryCode) return cachedCountryCode;
  const fromDomOrCookie = getCountryCode();
  if (cachedCountryCode) return fromDomOrCookie;

  for (const url of ['https://store.steampowered.com/account/', 'https://store.steampowered.com/']) {
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) continue;
      const html = await res.text();
      const m =
        html.match(/COUNTRY(?:&quot;|")\s*:\s*(?:&quot;|")([A-Z]{2})(?:&quot;|")/i) ||
        html.match(/country_code(?:&quot;|")\s*:\s*(?:&quot;|")([A-Z]{2})(?:&quot;|")/i);
      if (m?.[1]) {
        cachedCountryCode = m[1].toUpperCase();
        return cachedCountryCode;
      }
    } catch {}
  }

  cachedCountryCode = 'RU';
  return cachedCountryCode;
}

export function getBudgetConfig(symbol: string): { defaultBudget: number; step: number; min: number; presets: number[] } {
  if (symbol === '₸') return { defaultBudget: 10000, step: 500, min: 500, presets: [3000, 6000, 12000, 25000] };
  if (symbol === '₴') return { defaultBudget: 1000, step: 50, min: 50, presets: [300, 600, 1200, 2500] };
  if (symbol === 'руб.') return { defaultBudget: 1500, step: 100, min: 50, presets: [500, 1000, 2000, 3500] };
  if (symbol === '$' || symbol === '€' || symbol === '£') {
    return { defaultBudget: 25, step: 5, min: 5, presets: [10, 25, 50, 100] };
  }
  return { defaultBudget: 1000, step: 50, min: 10, presets: [300, 600, 1200, 2500] };
}

export function formatMoney(cents: number, symbol: string): string {
  const neg = cents < 0;
  const val = Math.abs(cents) / 100;
  const formatted = Number.isInteger(val)
    ? val.toLocaleString('ru-RU')
    : val.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const body = symbol === '$' || symbol === '€' || symbol === '£' ? `${symbol}${formatted}` : `${formatted} ${symbol}`;
  return neg ? `-${body}` : body;
}

export function detectCurrencySymbol(sampleFormatted?: string, ccOverride?: string): string {
  if (sampleFormatted) {
    if (/руб/i.test(sampleFormatted)) return 'руб.';
    if (/₴|uah/i.test(sampleFormatted)) return '₴';
    if (/₸|kzt/i.test(sampleFormatted)) return '₸';
    if (/€/.test(sampleFormatted)) return '€';
    if (/£/.test(sampleFormatted)) return '£';
    if (/\$/.test(sampleFormatted)) return '$';
    const extracted = sampleFormatted.replace(/[\d\s.,\u00A0-]/g, '').trim();
    if (extracted) return extracted;
  }
  const cc = ccOverride || getCountryCode();
  if (cc === 'RU') return 'руб.';
  if (cc === 'UA') return '₴';
  if (cc === 'KZ') return '₸';
  return '$';
}

export function extractSelfPackageOption(item: any): {
  pkgId: number;
  priceCents: number;
  discountPct: number;
  formatted: string;
} {
  const opts: any[] = Array.isArray(item?.purchase_options) ? item.purchase_options : [];
  const selfPkg =
    item?.self_purchase_option ||
    opts.find((o) => o?.packageid && !o?.bundleid && Number(o?.final_price_in_cents || 0) > 0) ||
    opts.find((o) => o?.packageid && !o?.bundleid) ||
    (item?.best_purchase_option?.packageid && !item?.best_purchase_option?.bundleid ? item.best_purchase_option : null);

  return {
    pkgId: Number(selfPkg?.packageid || 0),
    priceCents: Number(selfPkg?.final_price_in_cents || 0),
    discountPct: Number(selfPkg?.discount_pct || 0),
    formatted: String(selfPkg?.formatted_final_price || ''),
  };
}

export async function fetchUserData(): Promise<{
  ownedApps: Set<number>;
  ownedPackages: Set<number>;
  wishlistApps: number[];
}> {
  try {
    const res = await fetch(`https://store.steampowered.com/dynamicstore/userdata/?_t=${Date.now()}`, {
      credentials: 'include',
    });
    if (res.ok) {
      const data = await res.json();
      return {
        ownedApps: new Set<number>((data?.rgOwnedApps || []).map(Number)),
        ownedPackages: new Set<number>((data?.rgOwnedPackages || []).map(Number)),
        wishlistApps: Array.isArray(data?.rgWishlist) ? data.rgWishlist.map(Number) : [],
      };
    }
  } catch {}
  return { ownedApps: new Set(), ownedPackages: new Set(), wishlistApps: [] };
}

async function fetchWebApiToken(): Promise<string> {
  try {
    const res = await fetch('https://store.steampowered.com/account/', { credentials: 'include' });
    if (!res.ok) return '';
    const html = await res.text();
    const m =
      html.match(/data-loyalty_webapi_token="([^"]+)"/) ||
      html.match(/"webapi_token"\s*:\s*"([^"]+)"/);
    if (!m?.[1]) return '';
    const decoded = m[1].replace(/&quot;/g, '"');
    try {
      return JSON.parse(decoded);
    } catch {
      return decoded.replace(/^"|"$/g, '');
    }
  } catch {
    return '';
  }
}

export async function readCartEntries(): Promise<{
  entries: RawCartEntry[];
  currentTotalCents: number;
  skippedGiftsCount: number;
  source: 'api' | 'dom';
}> {
  const token = await fetchWebApiToken();
  if (token) {
    try {
      const res = await fetch(
        `https://api.steampowered.com/IAccountCartService/GetCart/v1/?access_token=${encodeURIComponent(token)}`
      );
      if (res.ok) {
        const json = await res.json();
        const cart = json?.response?.cart;
        const lineItems: any[] = Array.isArray(cart?.line_items) ? cart.line_items : [];
        if (lineItems.length > 0) {
          const entries: RawCartEntry[] = [];
          let skippedGiftsCount = 0;
          let totalCents = 0;

          for (const li of lineItems) {
            if (li?.flags?.is_gift) {
              skippedGiftsCount++;
              continue;
            }
            const cents = Number(li?.price_when_added?.amount_in_cents || 0);
            if (li?.bundleid) {
              entries.push({ type: 'bundle', id: Number(li.bundleid), priceCents: cents });
              totalCents += cents;
            } else if (li?.packageid) {
              entries.push({ type: 'package', id: Number(li.packageid), priceCents: cents });
              totalCents += cents;
            }
          }

          const subtotal = Number(cart?.subtotal?.amount_in_cents || 0);
          return {
            entries,
            currentTotalCents: skippedGiftsCount === 0 && subtotal > 0 ? subtotal : totalCents,
            skippedGiftsCount,
            source: 'api',
          };
        }
      }
    } catch {}
  }

  const entries: RawCartEntry[] = [];
  const seen = new Set<string>();
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/bundle/"], a[href*="/app/"]'));
  for (const a of links) {
    if (a.closest('#global_header, #footer, .responsive_page_menu_ctn, [class*="ImpressionTrackedElement"]')) continue;
    const bundleMatch = a.href.match(/\/bundle\/(\d+)/);
    const appMatch = a.href.match(/\/app\/(\d+)/);
    if (bundleMatch) {
      const id = Number(bundleMatch[1]);
      if (!seen.has(`b:${id}`)) {
        seen.add(`b:${id}`);
        entries.push({ type: 'bundle', id, priceCents: 0 });
      }
    } else if (appMatch) {
      const id = Number(appMatch[1]);
      if (!seen.has(`a:${id}`)) {
        seen.add(`a:${id}`);
        entries.push({ type: 'package', id: -id, priceCents: 0 });
      }
    }
  }
  return { entries, currentTotalCents: 0, skippedGiftsCount: 0, source: 'dom' };
}

export async function fetchGetItems(
  ids: Array<{ appid?: number; packageid?: number; bundleid?: number }>,
  cc: string,
  includeAllPurchaseOptions = false,
  onChunk?: (done: number, total: number) => void
): Promise<any[]> {
  if (ids.length === 0) return [];
  const out: any[] = [];
  const chunkSize = 50;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const input = JSON.stringify({
      ids: chunk,
      context: { language: 'russian', country_code: cc, steam_realm: 1 },
      data_request: { include_all_purchase_options: includeAllPurchaseOptions },
    });
    try {
      const res = await fetch(
        `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(input)}`
      );
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.response?.store_items)) out.push(...json.response.store_items);
      }
    } catch {}
    onChunk?.(Math.min(i + chunkSize, ids.length), ids.length);
  }
  return out;
}

export async function resolveBundles(
  bundleIds: number[],
  cc: string,
  onChunk?: (done: number, total: number) => void
): Promise<ResolvedBundleMap> {
  const map: ResolvedBundleMap = {};
  const unique = Array.from(new Set(bundleIds.filter((n) => n > 0)));
  const chunkSize = 30;
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    try {
      const res = await fetch(
        `https://store.steampowered.com/actions/ajaxresolvebundles?bundleids=${chunk.join(',')}&cc=${cc}&l=russian`,
        { credentials: 'include' }
      );
      if (res.ok) {
        const arr = await res.json();
        if (Array.isArray(arr)) {
          for (const b of arr) {
            if (b?.bundleid) map[Number(b.bundleid)] = b as ResolvedBundle;
          }
        }
      }
    } catch {}
    onChunk?.(Math.min(i + chunkSize, unique.length), unique.length);
  }
  return map;
}

export async function fetchExactBundleData(
  bundleId: number,
  ownedPackages: Set<number>,
  ownedApps: Set<number>
): Promise<ExactBundleData | null> {
  try {
    const res = await fetch(`https://store.steampowered.com/bundle/${bundleId}/?l=russian`, {
      credentials: 'include',
    });
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/data-ds-bundle-data="([^"]+)"/);
    if (!m?.[1]) return null;
    const data = JSON.parse(m[1].replace(/&quot;/g, '"'));
    const mustSet = Boolean(data?.m_bMustPurchaseAsSet);
    const items: any[] = Array.isArray(data?.m_rgItems) ? data.m_rgItems : [];
    if (items.length === 0) return null;

    let sumCents = 0;
    const unownedPkgIds: number[] = [];
    const unownedAppIds: number[] = [];
    const unownedItems: ExactBundleItem[] = [];

    for (const it of items) {
      const pkgId = Number(it.m_nPackageID || 0);
      const appIds: number[] = Array.isArray(it.m_rgIncludedAppIDs) ? it.m_rgIncludedAppIDs.map(Number) : [];
      const isOwned =
        (pkgId > 0 && ownedPackages.has(pkgId)) ||
        (appIds.length > 0 && appIds.every((a) => ownedApps.has(a)));
      if (!isOwned) {
        const raw = it.m_nFinalPriceWithBundleDiscount ?? it.m_nFinalPriceInCents ?? 0;
        const cents = Number(raw);
        unownedPkgIds.push(pkgId);
        appIds.forEach((a) => unownedAppIds.push(a));
        unownedItems.push({ pkgId, appIds, finalWithBundleCents: cents });
        sumCents += cents;
      }
    }
    return { priceCents: sumCents, unownedPkgIds, unownedAppIds, unownedItems, mustPurchaseAsSet: mustSet };
  } catch {
    return null;
  }
}

export async function runConcurrent<T>(
  items: T[],
  limit: number,
  workerFn: (item: T) => Promise<void>
): Promise<void> {
  const queue = [...items];
  const count = Math.min(limit, queue.length);
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (queue.length > 0) {
        const next = queue.shift()!;
        await workerFn(next);
      }
    })
  );
}

export async function addCandidateToCart(cand: { type: 'package' | 'bundle'; id: number }): Promise<boolean> {
  const sessionid = getSessionId();
  if (!sessionid) return false;
  const body = new URLSearchParams();
  body.set('action', 'add_to_cart');
  body.set('sessionid', sessionid);
  if (cand.type === 'bundle') body.set('bundleid', String(cand.id));
  else body.set('subid', String(cand.id));

  const res = await fetch('https://store.steampowered.com/cart/addtocart', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  return res.ok;
}
