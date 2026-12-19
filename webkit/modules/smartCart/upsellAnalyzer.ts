import {
  detectCurrencySymbol,
  extractSelfPackageOption,
  fetchExactBundleData,
  fetchGetItems,
  fetchUserData,
  resolveCountryCode,
  readCartEntries,
  resolveBundles,
  runConcurrent,
} from './steamApi';
import { CartUpsellDeal, CartUpsellResult, DominoStepRef, ExactBundleData, ResolvedBundle, SoloOptionRef } from './types';

export async function analyzeCartWishlistUpsells(
  onProgress?: (msg: string) => void
): Promise<CartUpsellResult> {
  const cc = await resolveCountryCode();
  onProgress?.('Читаем корзину, библиотеку и список желаемого...');

  const [{ ownedApps, ownedPackages, wishlistApps }, cartData] = await Promise.all([
    fetchUserData(),
    readCartEntries(),
  ]);

  if (cartData.entries.length === 0) {
    return { currencySymbol: detectCurrencySymbol(undefined, cc), cartGamesCount: 0, cartTotalCents: 0, deals: [] };
  }

  const wishlistSet = new Set<number>(wishlistApps.filter((id) => !ownedApps.has(id)));
  const cartBundleIds = cartData.entries.filter((e) => e.type === 'bundle').map((e) => e.id);
  const cartBundlesMap = await resolveBundles(cartBundleIds, cc);

  const cartPkgIds = new Set<number>();
  const cartAppIds = new Set<number>();

  for (const e of cartData.entries) {
    if (e.type === 'package') {
      if (e.id > 0) cartPkgIds.add(e.id);
      else cartAppIds.add(-e.id);
    } else {
      const b = cartBundlesMap[e.id];
      if (b) {
        b.packageids.forEach((pid, idx) => {
          const aid = Number(b.appids[idx] || 0);
          if (!ownedPackages.has(pid) && !(aid && ownedApps.has(aid))) {
            cartPkgIds.add(pid);
            if (aid > 0) cartAppIds.add(aid);
          }
        });
      }
    }
  }

  if (cartPkgIds.size > 0) {
    const pkgItems = await fetchGetItems(Array.from(cartPkgIds).map((packageid) => ({ packageid })), cc, false);
    for (const it of pkgItems) {
      const aid = Number(it?.appid || it?.included_appids?.[0] || 0);
      if (aid > 0) cartAppIds.add(aid);
    }
  }

  if (cartAppIds.size === 0) {
    return {
      currencySymbol: detectCurrencySymbol(undefined, cc),
      cartGamesCount: 0,
      cartTotalCents: cartData.currentTotalCents,
      deals: [],
    };
  }

  onProgress?.(`Ищем наборы для ${cartAppIds.size} игр из корзины...`);
  const cartAppItems = await fetchGetItems(Array.from(cartAppIds).map((appid) => ({ appid })), cc, true);

  let sampleFormattedPrice = '';
  const appMeta: Record<number, { name: string; pkgId: number; retailCents: number; bundleIds: number[] }> = {};
  const cartCandidateBundleIds = new Set<number>(cartBundleIds);
  const bundleMustSetMap: Record<number, boolean> = {};

  const registerAppItem = (it: any) => {
    const aid = Number(it?.appid || it?.id || 0);
    if (!aid) return;
    const selfPkg = extractSelfPackageOption(it);
    if (!sampleFormattedPrice && selfPkg.formatted) sampleFormattedPrice = selfPkg.formatted;

    const bIds: number[] = [];
    const opts: any[] = Array.isArray(it?.purchase_options) ? it.purchase_options : [];
    for (const o of opts) {
      if (o?.bundleid) {
        const bid = Number(o.bundleid);
        bIds.push(bid);
        bundleMustSetMap[bid] = Boolean(o.must_purchase_as_set);
      }
    }
    appMeta[aid] = {
      name: String(it?.name || `App #${aid}`),
      pkgId: selfPkg.pkgId,
      retailCents: selfPkg.priceCents,
      bundleIds: bIds,
    };
  };

  for (const it of cartAppItems) {
    registerAppItem(it);
    const aid = Number(it?.appid || it?.id || 0);
    appMeta[aid]?.bundleIds.forEach((bid) => cartCandidateBundleIds.add(bid));
  }

  const cartRelatedBundles = await resolveBundles(Array.from(cartCandidateBundleIds), cc);

  const synergyBundles: Array<{
    b: ResolvedBundle;
    cartApps: number[];
    addedWishlistApps: number[];
    ownedCount: number;
    bonusCount: number;
  }> = [];
  const needWishlistApps = new Set<number>();

  for (const b of Object.values(cartRelatedBundles)) {
    const mustSet = bundleMustSetMap[b.bundleid] ?? false;
    let ownedCount = 0;
    const cApps: number[] = [];
    const wApps: number[] = [];
    let bonusCount = 0;

    b.packageids.forEach((pid, idx) => {
      const aid = Number(b.appids[idx] || 0);
      const isOwned = ownedPackages.has(pid) || (aid > 0 && ownedApps.has(aid));
      if (isOwned) ownedCount++;
      else if (aid > 0 && cartAppIds.has(aid)) cApps.push(aid);
      else if (aid > 0 && wishlistSet.has(aid)) wApps.push(aid);
      else bonusCount++;
    });

    if (mustSet && ownedCount > 0) continue;
    if (cApps.length === 0 || wApps.length === 0) continue;

    wApps.forEach((aid) => needWishlistApps.add(aid));
    synergyBundles.push({ b, cartApps: cApps, addedWishlistApps: wApps, ownedCount, bonusCount });
  }

  if (synergyBundles.length === 0) {
    return {
      currencySymbol: detectCurrencySymbol(sampleFormattedPrice, cc),
      cartGamesCount: cartAppIds.size,
      cartTotalCents: cartData.currentTotalCents,
      deals: [],
    };
  }

  onProgress?.(`Пробиваем лучшие соло-варианты для ${needWishlistApps.size} игр желаемого...`);
  const wlItems = await fetchGetItems(Array.from(needWishlistApps).map((appid) => ({ appid })), cc, true);
  const soloCheckBundleIds = new Set<number>();

  for (const it of wlItems) {
    registerAppItem(it);
    const aid = Number(it?.appid || it?.id || 0);
    appMeta[aid]?.bundleIds.forEach((bid) => {
      if (!cartRelatedBundles[bid]) soloCheckBundleIds.add(bid);
    });
  }

  const extraSoloBundles = await resolveBundles(Array.from(soloCheckBundleIds), cc);
  const allBundles: Record<number, ResolvedBundle> = { ...cartRelatedBundles, ...extraSoloBundles };

  const involvedApps = new Set<number>([...cartAppIds, ...needWishlistApps]);
  const toExactVerifyIds = new Set<number>();

  for (const s of synergyBundles) {
    if (s.ownedCount > 0) toExactVerifyIds.add(s.b.bundleid);
  }

  const soloBestByApp: Record<number, SoloOptionRef> = {};
  for (const aid of involvedApps) {
    const meta = appMeta[aid];
    if (meta && meta.retailCents > 0) {
      soloBestByApp[aid] = {
        appId: aid,
        appName: meta.name,
        type: 'package',
        id: meta.pkgId || aid,
        name: meta.name,
        url: `https://store.steampowered.com/app/${aid}/`,
        priceCents: meta.retailCents,
        retailCents: meta.retailCents,
      };
    }
  }

  const soloBundlesToCheck: Array<{ b: ResolvedBundle; aid: number }> = [];
  for (const b of Object.values(allBundles)) {
    const mustSet = bundleMustSetMap[b.bundleid] ?? false;
    let ownedCount = 0;
    const unownedApps: number[] = [];

    b.packageids.forEach((pid, idx) => {
      const aid = Number(b.appids[idx] || 0);
      const isOwned = ownedPackages.has(pid) || (aid > 0 && ownedApps.has(aid));
      if (isOwned) ownedCount++;
      else if (aid > 0) unownedApps.push(aid);
    });

    if (mustSet && ownedCount > 0) continue;

    if (ownedCount === 0) {
      const fullPrice = Number(b.final_price || 0);
      if (fullPrice > 0) {
        for (const aid of unownedApps) {
          if (involvedApps.has(aid) && soloBestByApp[aid] && fullPrice < soloBestByApp[aid].priceCents) {
            soloBestByApp[aid] = {
              appId: aid,
              appName: soloBestByApp[aid].appName,
              type: 'bundle',
              id: b.bundleid,
              name: b.name,
              url: `https://store.steampowered.com/bundle/${b.bundleid}/`,
              priceCents: fullPrice,
              retailCents: soloBestByApp[aid].retailCents,
            };
          }
        }
      }
    } else if (unownedApps.length === 1 && involvedApps.has(unownedApps[0])) {
      toExactVerifyIds.add(b.bundleid);
      soloBundlesToCheck.push({ b, aid: unownedApps[0] });
    }
  }

  const exactMap: Record<number, ExactBundleData> = {};
  const verifyArr = Array.from(toExactVerifyIds);
  if (verifyArr.length > 0) {
    let done = 0;
    const total = verifyArr.length;
    onProgress?.(`Уточняем точные цены наборов (0/${total})...`);
    await runConcurrent(verifyArr, 2, async (bid) => {
      const ex = await fetchExactBundleData(bid, ownedPackages, ownedApps);
      done++;
      onProgress?.(`Уточняем точные цены наборов (${done}/${total})...`);
      if (ex && !ex.mustPurchaseAsSet && ex.priceCents > 0) exactMap[bid] = ex;
    });
  }

  for (const { b, aid } of soloBundlesToCheck) {
    const cur = soloBestByApp[aid];
    if (!cur) continue;
    const ex = exactMap[b.bundleid];
    const priceCents = ex
      ? ex.priceCents
      : Math.round(cur.retailCents * (1 - Number(b.bundle_base_discount || 0) / 100));
    if (priceCents > 0 && priceCents < cur.priceCents) {
      soloBestByApp[aid] = {
        appId: aid,
        appName: cur.appName,
        type: 'bundle',
        id: b.bundleid,
        name: b.name,
        url: `https://store.steampowered.com/bundle/${b.bundleid}/`,
        priceCents,
        retailCents: cur.retailCents,
      };
    }
  }

  const deals: CartUpsellDeal[] = [];
  for (const s of synergyBundles) {
    const cartRetailCents = s.cartApps.reduce((a, id) => a + (appMeta[id]?.retailCents || 0), 0);
    const addedRetailCents = s.addedWishlistApps.reduce((a, id) => a + (appMeta[id]?.retailCents || 0), 0);
    if (addedRetailCents <= 0) continue;

    let bundlePriceCents = 0;
    let exactVerified = false;
    if (s.ownedCount === 0) {
      bundlePriceCents = Number(s.b.final_price || 0);
      exactVerified = true;
    } else if (exactMap[s.b.bundleid]) {
      bundlePriceCents = exactMap[s.b.bundleid].priceCents;
      exactVerified = true;
    } else if (s.bonusCount === 0) {
      bundlePriceCents = Math.round(
        (cartRetailCents + addedRetailCents) * (1 - Number(s.b.bundle_base_discount || 0) / 100)
      );
    }
    if (bundlePriceCents <= 0) continue;

    if (bundlePriceCents >= cartRetailCents + addedRetailCents) continue;

    const splitPlan: SoloOptionRef[] = [...s.cartApps, ...s.addedWishlistApps]
      .map((id) => soloBestByApp[id])
      .filter((x): x is SoloOptionRef => Boolean(x));

    const cartBaselineCents = s.cartApps.reduce(
      (a, id) => a + (soloBestByApp[id]?.priceCents ?? appMeta[id]?.retailCents ?? 0),
      0
    );
    const addedSoloMinCents = s.addedWishlistApps.reduce(
      (a, id) => a + (soloBestByApp[id]?.priceCents ?? appMeta[id]?.retailCents ?? 0),
      0
    );

    const separateBestCents = cartBaselineCents + addedSoloMinCents;
    const extraCostCents = bundlePriceCents - cartBaselineCents;
    let realSavingsCents = addedSoloMinCents - extraCostCents;
    let verdict: CartUpsellDeal['verdict'] = realSavingsCents > 0 ? 'bundle_cheaper' : 'split_cheaper';
    let dominoPlan: DominoStepRef[] | undefined;
    let dominoTotalCents: number | undefined;

    const exData = exactMap[s.b.bundleid];
    if (exData && !exData.mustPurchaseAsSet && exData.unownedItems.length >= 2) {
      let bestDominoTotal = Math.min(bundlePriceCents, separateBestCents);
      for (const step1 of splitPlan) {
        if (step1.type !== 'bundle') continue;
        let remCents = 0;
        let matched = false;
        const remNames: string[] = [];
        for (const it of exData.unownedItems) {
          if (it.appIds.includes(step1.appId)) {
            matched = true;
          } else {
            remCents += it.finalWithBundleCents;
            it.appIds.forEach((aid) => {
              const nm = appMeta[aid]?.name;
              if (nm && !remNames.includes(nm)) remNames.push(nm);
            });
          }
        }
        if (!matched || remCents <= 0) continue;
        const total = step1.priceCents + remCents;
        if (total < bestDominoTotal) {
          bestDominoTotal = total;
          dominoTotalCents = total;
          dominoPlan = [
            {
              step: 1,
              type: step1.type,
              id: step1.id,
              name: step1.name,
              url: step1.url,
              priceCents: step1.priceCents,
              coveredNames: [step1.appName],
            },
            {
              step: 2,
              type: 'bundle',
              id: s.b.bundleid,
              name: s.b.name,
              url: `https://store.steampowered.com/bundle/${s.b.bundleid}/`,
              priceCents: remCents,
              coveredNames: remNames.length > 0 ? remNames : ['остаток набора'],
            },
          ];
        }
      }
      if (dominoPlan && dominoTotalCents !== undefined) {
        verdict = 'domino_cheaper';
        realSavingsCents = separateBestCents - dominoTotalCents;
      }
    }

    const realDiscountPct =
      addedSoloMinCents > 0 ? Math.round((Math.abs(realSavingsCents) / addedSoloMinCents) * 100) : 0;

    deals.push({
      bundleId: s.b.bundleid,
      bundleName: s.b.name,
      bundleUrl: `https://store.steampowered.com/bundle/${s.b.bundleid}/`,
      bundlePriceCents,
      verdict,
      dominoPlan,
      dominoTotalCents,
      cartAppIds: s.cartApps,
      cartAppNames: s.cartApps.map((id) => appMeta[id]?.name || `App #${id}`),
      cartBaselineCents,
      cartRetailCents,
      addedWishlistAppIds: s.addedWishlistApps,
      addedWishlistNames: s.addedWishlistApps.map((id) => appMeta[id]?.name || `App #${id}`),
      addedSoloMinCents,
      addedRetailCents,
      extraCostCents,
      realSavingsCents,
      realDiscountPct,
      splitPlan,
      ownedCount: s.ownedCount,
      bonusCount: s.bonusCount,
      totalCount: s.b.packageids.length,
      exactVerified,
    });
  }

  deals.sort((a, b) => {
    const rank = (v: CartUpsellDeal['verdict']) => (v === 'domino_cheaper' ? 0 : v === 'bundle_cheaper' ? 1 : 2);
    if (a.verdict !== b.verdict) return rank(a.verdict) - rank(b.verdict);
    return b.realSavingsCents - a.realSavingsCents;
  });

  return {
    currencySymbol: detectCurrencySymbol(sampleFormattedPrice, cc),
    cartGamesCount: cartAppIds.size,
    cartTotalCents: cartData.currentTotalCents,
    deals,
  };
}
