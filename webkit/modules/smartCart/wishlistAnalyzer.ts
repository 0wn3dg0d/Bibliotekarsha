import { unescapeHtml } from '../../shared/steamText';
import { DominoCandidate, findBestDominoPair, solveDisjointSetCover } from './solvers';
import {
  applyBundleDiscount,
  detectCurrencySymbol,
  extractSelfPackageOption,
  fetchExactBundleData,
  fetchGetItems,
  fetchUserData,
  resolveBundles,
  resolveCountryCode,
  runConcurrent,
} from './steamApi';
import {
  ClusterAnalysis,
  ExactBundleItem,
  PlanStepItem,
  ScroogeUnit,
  SoloDeal,
  WishlistGraphResult,
} from './types';

interface GraphBundleCandidate {
  bundleId: number;
  name: string;
  url: string;
  priceCents: number;
  coveredAppIds: number[];
  unownedAppIds: number[];
  ownedCount: number;
  bonusCount: number;
  totalCount: number;
  mustPurchaseAsSet: boolean;
  exactVerified: boolean;
  unownedItems?: ExactBundleItem[];
}

export async function analyzeWishlistGraph(
  onlyDiscounted: boolean,
  onProgress?: (msg: string) => void
): Promise<WishlistGraphResult> {
  const cc = await resolveCountryCode();
  onProgress?.('Загружаем список желаемого и библиотеку...');
  const { ownedApps, ownedPackages, wishlistApps } = await fetchUserData();

  const unownedWishlist = wishlistApps.filter((id) => !ownedApps.has(id));
  if (unownedWishlist.length === 0) {
    return {
      currencySymbol: detectCurrencySymbol(undefined, cc),
      totalWishlistCount: wishlistApps.length,
      scannedAppsCount: 0,
      onlyDiscounted,
      clusters: [],
      soloDeals: [],
      scroogeUnits: [],
    };
  }

  onProgress?.(`Загружаем цены для ${unownedWishlist.length} игр желаемого...`);
  const appItems = await fetchGetItems(
    unownedWishlist.map((appid) => ({ appid })),
    cc,
    true,
    (done, total) => onProgress?.(`Загружаем игры желаемого (${done}/${total})...`)
  );

  let sampleFormattedPrice = '';
  const appInfo = new Map<number, { name: string; pkgId: number; priceCents: number; discountPct: number }>();
  const candidateBundleIds = new Set<number>();

  for (const it of appItems) {
    const appId = Number(it?.appid || it?.id || 0);
    if (!appId || ownedApps.has(appId)) continue;

    const selfPkg = extractSelfPackageOption(it);
    if (!sampleFormattedPrice && selfPkg.formatted) sampleFormattedPrice = selfPkg.formatted;
    if (selfPkg.priceCents <= 0) continue;
    if (onlyDiscounted && selfPkg.discountPct <= 0) continue;

    appInfo.set(appId, {
      name: unescapeHtml(it?.name || `App #${appId}`),
      pkgId: selfPkg.pkgId,
      priceCents: selfPkg.priceCents,
      discountPct: selfPkg.discountPct,
    });

    const opts: any[] = Array.isArray(it?.purchase_options) ? it.purchase_options : [];
    for (const o of opts) {
      if (o?.bundleid) candidateBundleIds.add(Number(o.bundleid));
    }
  }

  if (candidateBundleIds.size === 0) {
    return {
      currencySymbol: detectCurrencySymbol(sampleFormattedPrice, cc),
      totalWishlistCount: wishlistApps.length,
      scannedAppsCount: appInfo.size,
      onlyDiscounted,
      clusters: [],
      soloDeals: [],
      scroogeUnits: [],
    };
  }

  const bundleIdsArr = Array.from(candidateBundleIds);
  onProgress?.(`Загружаем состав и цены ${bundleIdsArr.length} наборов...`);
  const bundlesMap = await resolveBundles(bundleIdsArr, cc, (done, total) =>
    onProgress?.(`Загружаем наборы (${done}/${total})...`)
  );

  const graphBundles: GraphBundleCandidate[] = [];
  const toExactVerify: Array<{ cand: GraphBundleCandidate; priority: number; retailSum: number }> = [];

  for (const b of Object.values(bundlesMap)) {
    if (!sampleFormattedPrice && b.formatted_final_price) sampleFormattedPrice = b.formatted_final_price;
    const totalCount = b.packages.length;
    if (totalCount === 0) continue;

    let ownedCount = 0;
    const coveredAppIdsSet = new Set<number>();
    const unownedAppIdsSet = new Set<number>();
    const unownedItems: ExactBundleItem[] = [];
    let bonusCount = 0;
    let retailCoveredSum = 0;
    let computedPriceCents = 0;
    let allUnownedPricesKnown = true;

    for (const p of b.packages) {
      const isOwned =
        (p.pkgId > 0 && ownedPackages.has(p.pkgId)) ||
        (p.appIds.length > 0 && p.appIds.every((aid) => ownedApps.has(aid)));
      if (isOwned) {
        ownedCount++;
        continue;
      }
      p.appIds.forEach((aid) => unownedAppIdsSet.add(aid));
      let matchedWl = false;
      for (const aid of p.appIds) {
        if (appInfo.has(aid)) {
          if (!coveredAppIdsSet.has(aid)) {
            coveredAppIdsSet.add(aid);
            retailCoveredSum += appInfo.get(aid)!.priceCents;
          }
          matchedWl = true;
        }
      }
      if (!matchedWl) bonusCount++;
      if (!p.hasPrice) {
        allUnownedPricesKnown = false;
      } else {
        const discounted = applyBundleDiscount(p.priceCents, b.bundle_base_discount);
        unownedItems.push({ pkgId: p.pkgId, appIds: p.appIds, finalWithBundleCents: discounted });
        computedPriceCents += discounted;
      }
    }

    const coveredAppIds = Array.from(coveredAppIdsSet);
    const unownedAppIds = Array.from(unownedAppIdsSet);
    if (coveredAppIds.length === 0) continue;
    if (b.mustPurchaseAsSet && ownedCount > 0) continue;

    if (ownedCount === 0) {
      const priceCents = Number(b.final_price || 0);
      if (priceCents <= 0 || priceCents >= retailCoveredSum) continue;
      graphBundles.push({
        bundleId: b.bundleid,
        name: b.name,
        url: `https://store.steampowered.com/bundle/${b.bundleid}/`,
        priceCents,
        coveredAppIds,
        unownedAppIds,
        ownedCount: 0,
        bonusCount,
        totalCount,
        mustPurchaseAsSet: b.mustPurchaseAsSet,
        exactVerified: true,
        unownedItems: !b.mustPurchaseAsSet && allUnownedPricesKnown && b.formulaMatches ? unownedItems : undefined,
      });
    } else if (bonusCount <= 3) {
      if (allUnownedPricesKnown && b.formulaMatches) {
        if (computedPriceCents <= 0 || computedPriceCents >= retailCoveredSum) continue;
        graphBundles.push({
          bundleId: b.bundleid,
          name: b.name,
          url: `https://store.steampowered.com/bundle/${b.bundleid}/`,
          priceCents: computedPriceCents,
          coveredAppIds,
          unownedAppIds,
          ownedCount,
          bonusCount,
          totalCount,
          mustPurchaseAsSet: false,
          exactVerified: true,
          unownedItems,
        });
      } else {
        const estPriceCents = allUnownedPricesKnown
          ? computedPriceCents
          : applyBundleDiscount(retailCoveredSum, b.bundle_base_discount);
        if (estPriceCents <= 0) continue;
        if (allUnownedPricesKnown && estPriceCents >= retailCoveredSum) continue;

        const cand: GraphBundleCandidate = {
          bundleId: b.bundleid,
          name: b.name,
          url: `https://store.steampowered.com/bundle/${b.bundleid}/`,
          priceCents: estPriceCents,
          coveredAppIds,
          unownedAppIds,
          ownedCount,
          bonusCount,
          totalCount,
          mustPurchaseAsSet: false,
          exactVerified: false,
        };
        const priority = (coveredAppIds.length > 1 ? 1000000 : 0) + (retailCoveredSum - estPriceCents);
        toExactVerify.push({ cand, priority, retailSum: retailCoveredSum });
      }
    }
  }

  toExactVerify.sort((a, b) => b.priority - a.priority);
  const verifySlice = toExactVerify.slice(0, 40);
  const restClean = toExactVerify
    .slice(40)
    .filter((x) => x.cand.bonusCount === 0 && x.cand.priceCents < x.retailSum)
    .map((x) => x.cand);

  if (verifySlice.length > 0) {
    let done = 0;
    const total = verifySlice.length;
    onProgress?.(`Резервная проверка наборов (0/${total})...`);
    await runConcurrent(verifySlice, 2, async ({ cand, retailSum }) => {
      const exact = await fetchExactBundleData(cand.bundleId, ownedPackages, ownedApps);
      done++;
      onProgress?.(`Резервная проверка наборов (${done}/${total})...`);
      if (!exact) {
        if (cand.bonusCount === 0 && cand.priceCents < retailSum) graphBundles.push(cand);
        return;
      }
      if (exact.mustPurchaseAsSet || exact.priceCents <= 0) return;
      if (exact.priceCents >= retailSum) return;

      cand.priceCents = exact.priceCents;
      cand.exactVerified = true;
      cand.unownedItems = exact.unownedItems;
      graphBundles.push(cand);
    });
  }
  graphBundles.push(...restClean);

  onProgress?.('Строим граф связности и оптимизируем кластеры...');

  const bestSoloBundleByApp = new Map<number, GraphBundleCandidate>();
  for (const gb of graphBundles) {
    if (gb.coveredAppIds.length !== 1) continue;
    const aid = gb.coveredAppIds[0];
    const prev = bestSoloBundleByApp.get(aid);
    if (!prev || gb.priceCents < prev.priceCents) bestSoloBundleByApp.set(aid, gb);
  }

  const adj = new Map<number, Set<number>>();
  for (const gb of graphBundles) {
    if (gb.coveredAppIds.length < 2 || gb.unownedAppIds.length > 8) continue;
    for (let i = 0; i < gb.coveredAppIds.length; i++) {
      for (let j = i + 1; j < gb.coveredAppIds.length; j++) {
        const u = gb.coveredAppIds[i];
        const v = gb.coveredAppIds[j];
        if (!adj.has(u)) adj.set(u, new Set());
        if (!adj.has(v)) adj.set(v, new Set());
        adj.get(u)!.add(v);
        adj.get(v)!.add(u);
      }
    }
  }

  const visited = new Set<number>();
  const clusters: ClusterAnalysis[] = [];

  for (const startApp of adj.keys()) {
    if (visited.has(startApp)) continue;
    const comp: number[] = [];
    const q = [startApp];
    visited.add(startApp);
    while (q.length > 0) {
      const cur = q.shift()!;
      comp.push(cur);
      for (const nxt of adj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          q.push(nxt);
        }
      }
    }
    if (comp.length < 2) continue;

    const compSet = new Set(comp);
    const retailSumCents = comp.reduce((a, id) => a + (appInfo.get(id)?.priceCents || 0), 0);
    const soloMinSumCents = comp.reduce((a, id) => {
      const retail = appInfo.get(id)?.priceCents || 0;
      const soloB = bestSoloBundleByApp.get(id);
      return a + (soloB ? Math.min(retail, soloB.priceCents) : retail);
    }, 0);

    const clusterOptions: Array<{ item: PlanStepItem; coveredIds: number[] }> = [];
    for (const aid of comp) {
      const info = appInfo.get(aid)!;
      clusterOptions.push({
        item: {
          type: 'package',
          id: info.pkgId || aid,
          name: info.name,
          url: `https://store.steampowered.com/app/${aid}/`,
          priceCents: info.priceCents,
          coveredAppIds: [aid],
          coveredNames: [info.name],
          ownedCount: 0,
          totalCount: 1,
          bonusCount: 0,
          step: 1,
          exactVerified: true,
        },
        coveredIds: [aid],
      });
    }

    let bestSingleBundle: ClusterAnalysis['bestSingleBundle'] = null;
    const clusterBundles: GraphBundleCandidate[] = [];

    for (const gb of graphBundles) {
      const coveredInComp = gb.coveredAppIds.filter((id) => compSet.has(id));
      if (coveredInComp.length === 0) continue;
      clusterBundles.push(gb);

      if (coveredInComp.length === comp.length) {
        if (!bestSingleBundle || gb.priceCents < bestSingleBundle.priceCents) {
          bestSingleBundle = { bundleId: gb.bundleId, name: gb.name, url: gb.url, priceCents: gb.priceCents };
        }
      }

      clusterOptions.push({
        item: {
          type: 'bundle',
          id: gb.bundleId,
          name: gb.name,
          url: gb.url,
          priceCents: gb.priceCents,
          coveredAppIds: coveredInComp,
          coveredNames: coveredInComp.map((id) => appInfo.get(id)?.name || `App #${id}`),
          ownedCount: gb.ownedCount,
          totalCount: gb.totalCount,
          bonusCount: gb.bonusCount,
          step: 1,
          exactVerified: gb.exactVerified,
        },
        coveredIds: coveredInComp,
      });
    }

    let optimalPlan = solveDisjointSetCover(comp, clusterOptions);
    let optimalTotalCents = optimalPlan.reduce((a, x) => a + x.priceCents, 0);
    let isDomino = false;

    if (comp.length <= 6) {
      const dominoBundles = clusterBundles.filter((b) => b.unownedAppIds.length > 0);
      const dominoInputs: DominoCandidate[] = dominoBundles.map((b) => ({
        id: b.bundleId,
        priceCents: b.priceCents,
        coveredTargetIds: b.coveredAppIds.filter((id) => compSet.has(id)),
        unownedItemIds: b.unownedAppIds,
        unownedItems: b.unownedItems || [],
        mustPurchaseAsSet: b.mustPurchaseAsSet,
        matchBy: 'app',
      }));
      const dom = findBestDominoPair(comp, dominoInputs, optimalTotalCents);
      if (dom) {
        const a = dominoBundles[dom.firstIndex];
        const b = dominoBundles[dom.secondIndex];
        optimalTotalCents = dom.totalCostCents;
        isDomino = true;
        optimalPlan = [
          {
            type: 'bundle',
            id: a.bundleId,
            name: a.name,
            url: a.url,
            priceCents: a.priceCents,
            coveredAppIds: dom.firstCoveredTargets,
            coveredNames: dom.firstCoveredTargets.map((id) => appInfo.get(id)?.name || `App #${id}`),
            ownedCount: a.ownedCount,
            totalCount: a.totalCount,
            bonusCount: a.bonusCount,
            step: 1,
            exactVerified: a.exactVerified,
          },
          {
            type: 'bundle',
            id: b.bundleId,
            name: b.name,
            url: b.url,
            priceCents: dom.secondPriceAfterFirst,
            coveredAppIds: dom.secondCoveredTargets,
            coveredNames: dom.secondCoveredTargets.map((id) => appInfo.get(id)?.name || `App #${id}`),
            ownedCount: b.ownedCount + dom.sharedCount,
            totalCount: b.totalCount,
            bonusCount: Math.max(0, b.bonusCount - dom.sharedCount),
            step: 2,
            exactVerified: true,
          },
        ];
      }
    }

    if (optimalTotalCents >= retailSumCents) continue;

    const savingsVsRetailCents = retailSumCents - optimalTotalCents;
    const savingsVsSingleBundleCents = bestSingleBundle
      ? Math.max(0, bestSingleBundle.priceCents - optimalTotalCents)
      : 0;
    const strategy: ClusterAnalysis['strategy'] = isDomino
      ? 'domino'
      : optimalPlan.length === 1 && optimalPlan[0].type === 'bundle'
      ? 'merge'
      : 'split';

    clusters.push({
      id: `cl:${comp.slice().sort((a, b) => a - b).join('_')}`,
      appIds: comp,
      appNames: comp.map((id) => appInfo.get(id)?.name || `App #${id}`),
      retailSumCents,
      soloMinSumCents,
      bestSingleBundle,
      optimalTotalCents,
      savingsVsRetailCents,
      savingsVsSingleBundleCents,
      extraDiscountPct: Math.round((savingsVsRetailCents / retailSumCents) * 100),
      strategy,
      plan: optimalPlan,
      hasBonusItems: optimalPlan.some((p) => p.bonusCount > 0),
    });
  }

  clusters.sort(
    (a, b) =>
      b.savingsVsSingleBundleCents - a.savingsVsSingleBundleCents ||
      b.savingsVsRetailCents - a.savingsVsRetailCents
  );

  const soloDeals: SoloDeal[] = [];
  for (const [aid, gb] of bestSoloBundleByApp.entries()) {
    const info = appInfo.get(aid);
    if (!info || gb.priceCents >= info.priceCents) continue;
    const sav = info.priceCents - gb.priceCents;
    soloDeals.push({
      id: `solo:${aid}:${gb.bundleId}`,
      appId: aid,
      appName: info.name,
      retailPriceCents: info.priceCents,
      bundleId: gb.bundleId,
      bundleName: gb.name,
      bundleUrl: gb.url,
      bundlePriceCents: gb.priceCents,
      savingsCents: sav,
      extraDiscountPct: Math.round((sav / info.priceCents) * 100),
      ownedCount: gb.ownedCount,
      totalCount: gb.totalCount,
      bonusCount: gb.bonusCount,
      exactVerified: gb.exactVerified,
    });
  }
  soloDeals.sort((a, b) => b.savingsCents - a.savingsCents);

  const scroogeUnits: ScroogeUnit[] = [];
  for (const cl of clusters) {
    scroogeUnits.push({
      id: cl.id,
      kind: 'cluster',
      title: cl.appNames.join(' + '),
      appIds: cl.appIds,
      appNames: cl.appNames,
      priceCents: cl.optimalTotalCents,
      retailSumCents: cl.retailSumCents,
      savingsCents: cl.savingsVsRetailCents,
      extraDiscountPct: cl.extraDiscountPct,
      strategyLabel:
        cl.strategy === 'split'
          ? 'ВРАЗБИВКУ ДЕШЕВЛЕ'
          : cl.strategy === 'domino'
          ? 'ДОМИНО (2 ЗАХОДА)'
          : 'ОБЩИЙ НАБОР',
      items: cl.plan,
      hasBonusItems: cl.hasBonusItems,
    });
  }
  for (const sd of soloDeals) {
    scroogeUnits.push({
      id: sd.id,
      kind: 'solo',
      title: sd.bundleName,
      appIds: [sd.appId],
      appNames: [sd.appName],
      priceCents: sd.bundlePriceCents,
      retailSumCents: sd.retailPriceCents,
      savingsCents: sd.savingsCents,
      extraDiscountPct: sd.extraDiscountPct,
      strategyLabel: sd.ownedCount > 0 ? `ДОБИТЬ (${sd.ownedCount}/${sd.totalCount})` : 'СОЛО-НАБОР',
      items: [
        {
          type: 'bundle',
          id: sd.bundleId,
          name: sd.bundleName,
          url: sd.bundleUrl,
          priceCents: sd.bundlePriceCents,
          coveredAppIds: [sd.appId],
          coveredNames: [sd.appName],
          ownedCount: sd.ownedCount,
          totalCount: sd.totalCount,
          bonusCount: sd.bonusCount,
          step: 1,
          exactVerified: sd.exactVerified,
        },
      ],
      hasBonusItems: sd.bonusCount > 0,
    });
  }

  return {
    currencySymbol: detectCurrencySymbol(sampleFormattedPrice, cc),
    totalWishlistCount: wishlistApps.length,
    scannedAppsCount: appInfo.size,
    onlyDiscounted,
    clusters,
    soloDeals,
    scroogeUnits,
  };
}
