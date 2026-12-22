import { unescapeHtml } from '../../shared/steamText';
import { DominoCandidate, findBestDominoPair, solveDisjointSetCover } from './solvers';
import {
  applyBundleDiscount,
  detectCurrencySymbol,
  extractSelfPackageOption,
  fetchExactBundleData,
  fetchGetItems,
  fetchUserData,
  readCartEntries,
  resolveBundles,
  resolveCountryCode,
  runConcurrent,
} from './steamApi';
import { CartTarget, ExactBundleItem, PurchaseCandidate, ResolvedBundle, SmartCartResult } from './types';

export async function analyzeSmartCart(onProgress?: (msg: string) => void): Promise<SmartCartResult> {
  const cc = await resolveCountryCode();
  onProgress?.('Читаем библиотеку и корзину...');

  const [{ ownedApps, ownedPackages }, cartData] = await Promise.all([
    fetchUserData(),
    readCartEntries(),
  ]);

  if (cartData.entries.length === 0) {
    return {
      currencySymbol: detectCurrencySymbol(undefined, cc),
      currentTotalCents: 0,
      optimalTotalCents: 0,
      savingsCents: 0,
      targets: [],
      plan: [],
      skippedGiftsCount: cartData.skippedGiftsCount,
      source: cartData.source,
    };
  }

  const cartBundleIds = cartData.entries.filter((e) => e.type === 'bundle').map((e) => e.id);
  const cartBundlesMap = await resolveBundles(cartBundleIds, cc);

  const targetPkgIdsSet = new Set<number>();
  const bundleIncludedApps = new Set<number>();
  const rawDomAppIds: number[] = [];

  for (const e of cartData.entries) {
    if (e.type === 'bundle') {
      const b = cartBundlesMap[e.id];
      if (b) {
        for (const p of b.packages) {
          p.appIds.forEach((aid) => bundleIncludedApps.add(aid));
          const isOwned =
            (p.pkgId > 0 && ownedPackages.has(p.pkgId)) ||
            (p.appIds.length > 0 && p.appIds.every((aid) => ownedApps.has(aid)));
          if (!isOwned) targetPkgIdsSet.add(p.pkgId);
        }
      }
    } else if (e.id > 0) {
      targetPkgIdsSet.add(e.id);
    } else {
      rawDomAppIds.push(-e.id);
    }
  }

  const domAppIds =
    cartData.source === 'dom'
      ? rawDomAppIds.filter((aid) => !bundleIncludedApps.has(aid))
      : rawDomAppIds;
  const domAppToPkg = new Map<number, number>();

  if (domAppIds.length > 0) {
    const appItems = await fetchGetItems(domAppIds.map((appid) => ({ appid })), cc, true);
    for (const it of appItems) {
      const aid = Number(it?.appid || it?.id || 0);
      const selfPkg = extractSelfPackageOption(it);
      if (selfPkg.pkgId > 0) {
        targetPkgIdsSet.add(selfPkg.pkgId);
        if (aid > 0) domAppToPkg.set(aid, selfPkg.pkgId);
      }
    }
  }

  const targetPkgIds = Array.from(targetPkgIdsSet);
  if (targetPkgIds.length === 0) {
    return {
      currencySymbol: detectCurrencySymbol(undefined, cc),
      currentTotalCents: cartData.currentTotalCents,
      optimalTotalCents: cartData.currentTotalCents,
      savingsCents: 0,
      targets: [],
      plan: [],
      skippedGiftsCount: cartData.skippedGiftsCount,
      source: cartData.source,
    };
  }

  onProgress?.(`Загружаем данные по ${targetPkgIds.length} товарам...`);
  const pkgItems = await fetchGetItems(targetPkgIds.map((packageid) => ({ packageid })), cc, true);

  let sampleFormattedPrice = '';
  const targets: CartTarget[] = [];
  const targetAppIds = new Set<number>();
  const candidates: PurchaseCandidate[] = [];

  for (const it of pkgItems) {
    const pkgId = Number(it?.id || 0);
    if (!pkgId) continue;
    const appId = Number(it?.appid || it?.included_appids?.[0] || 0);
    if (appId > 0) targetAppIds.add(appId);
    if (Array.isArray(it?.included_appids)) {
      it.included_appids.forEach((a: any) => {
        const aid = Number(a || 0);
        if (aid > 0) targetAppIds.add(aid);
      });
    }

    const selfOpt = extractSelfPackageOption(it);
    if (!sampleFormattedPrice && selfOpt.formatted) sampleFormattedPrice = selfOpt.formatted;

    const name = unescapeHtml(it?.name || `Package #${pkgId}`);
    targets.push({ packageId: pkgId, appId, name, basePriceCents: selfOpt.priceCents });

    if (selfOpt.priceCents > 0) {
      candidates.push({
        key: `pkg:${pkgId}`,
        type: 'package',
        id: pkgId,
        name,
        url: appId > 0 ? `https://store.steampowered.com/app/${appId}/` : `https://store.steampowered.com/sub/${pkgId}/`,
        priceCents: selfOpt.priceCents,
        coveredTargetPkgIds: [pkgId],
        bonusCount: 0,
        mustPurchaseAsSet: false,
        ownedInBundleCount: 0,
        totalInBundleCount: 1,
        step: 1,
      });
    }
  }

  onProgress?.('Ищем все наборы для игр в корзине...');
  const appItems = await fetchGetItems(Array.from(targetAppIds).map((appid) => ({ appid })), cc, true);

  const candidateBundleIds = new Set<number>(cartBundleIds);
  for (const it of appItems) {
    const opts: any[] = Array.isArray(it?.purchase_options) ? it.purchase_options : [];
    for (const o of opts) {
      if (o?.bundleid) candidateBundleIds.add(Number(o.bundleid));
      if (!sampleFormattedPrice && o?.formatted_final_price) sampleFormattedPrice = o.formatted_final_price;
    }
  }

  const allBundlesMap = await resolveBundles(Array.from(candidateBundleIds), cc);
  const partiallyOwnedToFetch: ResolvedBundle[] = [];
  const exactItemsByBundle = new Map<number, { unownedPkgIds: number[]; unownedItems: ExactBundleItem[] }>();

  for (const b of Object.values(allBundlesMap)) {
    if (!sampleFormattedPrice && b.formatted_final_price) sampleFormattedPrice = b.formatted_final_price;

    let ownedCount = 0;
    const unownedPkgs: number[] = [];
    const exactItems: ExactBundleItem[] = [];
    let sumCents = 0;
    let allKnown = b.packages.length > 0;

    for (const p of b.packages) {
      const isOwned =
        (p.pkgId > 0 && ownedPackages.has(p.pkgId)) ||
        (p.appIds.length > 0 && p.appIds.every((aid) => ownedApps.has(aid)));
      if (isOwned) {
        ownedCount++;
      } else {
        unownedPkgs.push(p.pkgId);
        if (!p.hasPrice) {
          allKnown = false;
        } else {
          const withDisc = applyBundleDiscount(p.priceCents, b.bundle_base_discount);
          exactItems.push({ pkgId: p.pkgId, appIds: p.appIds, finalWithBundleCents: withDisc });
          sumCents += withDisc;
        }
      }
    }

    const coveredTargets = unownedPkgs.filter((pid) => targetPkgIdsSet.has(pid));
    if (coveredTargets.length === 0) continue;

    if (b.mustPurchaseAsSet && ownedCount > 0) continue;

    if (ownedCount === 0) {
      if (b.final_price > 0) {
        candidates.push({
          key: `bundle:${b.bundleid}`,
          type: 'bundle',
          id: b.bundleid,
          name: b.name,
          url: `https://store.steampowered.com/bundle/${b.bundleid}/`,
          priceCents: b.final_price,
          coveredTargetPkgIds: coveredTargets,
          bonusCount: Math.max(0, unownedPkgs.length - coveredTargets.length),
          mustPurchaseAsSet: b.mustPurchaseAsSet,
          ownedInBundleCount: 0,
          totalInBundleCount: b.packages.length,
          step: 1,
        });
        if (b.mustPurchaseAsSet || (allKnown && b.formulaMatches)) {
          exactItemsByBundle.set(b.bundleid, {
            unownedPkgIds: unownedPkgs,
            unownedItems: !b.mustPurchaseAsSet && allKnown && b.formulaMatches ? exactItems : [],
          });
        }
      }
    } else if (allKnown && b.formulaMatches && sumCents > 0) {
      exactItemsByBundle.set(b.bundleid, {
        unownedPkgIds: unownedPkgs,
        unownedItems: exactItems,
      });
      candidates.push({
        key: `bundle:${b.bundleid}`,
        type: 'bundle',
        id: b.bundleid,
        name: b.name,
        url: `https://store.steampowered.com/bundle/${b.bundleid}/`,
        priceCents: sumCents,
        coveredTargetPkgIds: coveredTargets,
        bonusCount: Math.max(0, unownedPkgs.length - coveredTargets.length),
        mustPurchaseAsSet: false,
        ownedInBundleCount: ownedCount,
        totalInBundleCount: b.packages.length,
        step: 1,
      });
    } else {
      partiallyOwnedToFetch.push(b);
    }
  }

  if (partiallyOwnedToFetch.length > 0) {
    let done = 0;
    const total = partiallyOwnedToFetch.length;
    onProgress?.(`Уточняем цены наборов (0/${total})...`);
    await runConcurrent(partiallyOwnedToFetch, 4, async (b) => {
      const exact = await fetchExactBundleData(b.bundleid, ownedPackages, ownedApps);
      done++;
      onProgress?.(`Уточняем цены наборов (${done}/${total})...`);
      if (!exact || exact.priceCents <= 0 || exact.mustPurchaseAsSet) return;

      const coveredTargets = exact.unownedPkgIds.filter((pid) => targetPkgIdsSet.has(pid));
      if (coveredTargets.length === 0) return;

      exactItemsByBundle.set(b.bundleid, {
        unownedPkgIds: exact.unownedPkgIds,
        unownedItems: exact.unownedItems,
      });

      candidates.push({
        key: `bundle:${b.bundleid}`,
        type: 'bundle',
        id: b.bundleid,
        name: b.name,
        url: `https://store.steampowered.com/bundle/${b.bundleid}/`,
        priceCents: exact.priceCents,
        coveredTargetPkgIds: coveredTargets,
        bonusCount: Math.max(0, exact.unownedPkgIds.length - coveredTargets.length),
        mustPurchaseAsSet: false,
        ownedInBundleCount: Math.max(0, b.packages.length - exact.unownedPkgIds.length),
        totalInBundleCount: b.packages.length,
        step: 1,
      });
    });
  }

  onProgress?.('Подбираем оптимальную комбинацию...');
  let plan = solveDisjointSetCover(
    targetPkgIds,
    candidates.map((c) => ({ item: c, coveredIds: c.coveredTargetPkgIds }))
  );
  let optimalTotalCents = plan.reduce((acc, c) => acc + c.priceCents, 0);

  const dominoBundleCands = candidates.filter(
    (c) => c.type === 'bundle' && exactItemsByBundle.has(c.id)
  );
  if (dominoBundleCands.length >= 2 && targetPkgIds.length >= 2) {
    const dominoInputs: DominoCandidate[] = dominoBundleCands.map((c) => {
      const ex = exactItemsByBundle.get(c.id)!;
      return {
        id: c.id,
        priceCents: c.priceCents,
        coveredTargetIds: c.coveredTargetPkgIds,
        unownedItemIds: ex.unownedPkgIds,
        unownedItems: ex.unownedItems,
        mustPurchaseAsSet: c.mustPurchaseAsSet,
        matchBy: 'pkg',
      };
    });
    const dom = findBestDominoPair(targetPkgIds, dominoInputs, optimalTotalCents);
    if (dom) {
      const first = dominoBundleCands[dom.firstIndex];
      const second = dominoBundleCands[dom.secondIndex];
      optimalTotalCents = dom.totalCostCents;
      plan = [
        { ...first, coveredTargetPkgIds: dom.firstCoveredTargets, step: 1 },
        {
          ...second,
          priceCents: dom.secondPriceAfterFirst,
          coveredTargetPkgIds: dom.secondCoveredTargets,
          ownedInBundleCount: second.ownedInBundleCount + dom.sharedCount,
          bonusCount: Math.max(0, second.bonusCount - dom.sharedCount),
          step: 2,
        },
      ];
    }
  }

  let currentTotalCents = cartData.currentTotalCents;
  if (currentTotalCents <= 0) {
    for (const e of cartData.entries) {
      if (e.type === 'package' && e.id < 0) {
        const aid = -e.id;
        if (cartData.source === 'dom' && bundleIncludedApps.has(aid)) continue;
        const pid = domAppToPkg.get(aid);
        const found = pid ? candidates.find((c) => c.key === `pkg:${pid}`) : undefined;
        if (found) currentTotalCents += found.priceCents;
      } else {
        const k = e.type === 'bundle' ? `bundle:${e.id}` : `pkg:${e.id}`;
        const found = candidates.find((c) => c.key === k);
        if (found) currentTotalCents += found.priceCents;
      }
    }
    if (currentTotalCents <= 0) currentTotalCents = targets.reduce((acc, t) => acc + t.basePriceCents, 0);
  }

  return {
    currencySymbol: detectCurrencySymbol(sampleFormattedPrice, cc),
    currentTotalCents,
    optimalTotalCents,
    savingsCents: Math.max(0, currentTotalCents - optimalTotalCents),
    targets,
    plan,
    skippedGiftsCount: cartData.skippedGiftsCount,
    source: cartData.source,
  };
}
