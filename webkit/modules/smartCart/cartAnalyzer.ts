import { DominoCandidate, findBestDominoPair, solveDisjointSetCover } from './solvers';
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
        b.packageids.forEach((pid, idx) => {
          const aid = Number(b.appids[idx] || 0);
          if (aid > 0) bundleIncludedApps.add(aid);
          if (!ownedPackages.has(pid) && !(aid && ownedApps.has(aid))) targetPkgIdsSet.add(pid);
        });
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

    const selfOpt = extractSelfPackageOption(it);
    if (!sampleFormattedPrice && selfOpt.formatted) sampleFormattedPrice = selfOpt.formatted;

    const name = String(it?.name || `Package #${pkgId}`);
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
  const bundleMustSetMap = new Map<number, boolean>();

  for (const it of appItems) {
    const opts: any[] = Array.isArray(it?.purchase_options) ? it.purchase_options : [];
    for (const o of opts) {
      if (o?.bundleid) {
        const bid = Number(o.bundleid);
        candidateBundleIds.add(bid);
        bundleMustSetMap.set(bid, Boolean(o.must_purchase_as_set));
      }
      if (!sampleFormattedPrice && o?.formatted_final_price) sampleFormattedPrice = o.formatted_final_price;
    }
  }

  const allBundlesMap = await resolveBundles(Array.from(candidateBundleIds), cc);
  const partiallyOwnedToFetch: ResolvedBundle[] = [];
  const exactItemsByBundle = new Map<number, { unownedPkgIds: number[]; unownedItems: ExactBundleItem[] }>();

  for (const b of Object.values(allBundlesMap)) {
    const coveredTargets = b.packageids.filter((pid) => targetPkgIdsSet.has(pid));
    if (coveredTargets.length === 0) continue;

    let ownedCount = 0;
    const unownedPkgs: number[] = [];
    b.packageids.forEach((pid, idx) => {
      const aid = b.appids[idx];
      const isOwned = ownedPackages.has(pid) || Boolean(aid && ownedApps.has(aid));
      if (isOwned) ownedCount++;
      else unownedPkgs.push(pid);
    });

    const mustSet = bundleMustSetMap.get(b.bundleid) ?? false;
    if (mustSet && ownedCount > 0) continue;

    if (ownedCount === 0) {
      candidates.push({
        key: `bundle:${b.bundleid}`,
        type: 'bundle',
        id: b.bundleid,
        name: b.name,
        url: `https://store.steampowered.com/bundle/${b.bundleid}/`,
        priceCents: Number(b.final_price || 0),
        coveredTargetPkgIds: coveredTargets,
        bonusCount: Math.max(0, unownedPkgs.length - coveredTargets.length),
        mustPurchaseAsSet: mustSet,
        ownedInBundleCount: 0,
        totalInBundleCount: b.packageids.length,
        step: 1,
      });
    } else {
      partiallyOwnedToFetch.push(b);
    }
  }

  if (partiallyOwnedToFetch.length > 0) {
    let done = 0;
    const total = partiallyOwnedToFetch.length;
    onProgress?.(`Уточняем персональные цены наборов (0/${total})...`);
    await runConcurrent(partiallyOwnedToFetch, 4, async (b) => {
      const exact = await fetchExactBundleData(b.bundleid, ownedPackages, ownedApps);
      done++;
      onProgress?.(`Уточняем персональные цены наборов (${done}/${total})...`);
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
        ownedInBundleCount: b.packageids.length - exact.unownedPkgIds.length,
        totalInBundleCount: b.packageids.length,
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

  const ctsBundleCands = candidates.filter(
    (c) => c.type === 'bundle' && !c.mustPurchaseAsSet && exactItemsByBundle.has(c.id)
  );
  if (ctsBundleCands.length >= 2 && targetPkgIds.length >= 2) {
    const dominoInputs: DominoCandidate[] = ctsBundleCands.map((c) => {
      const ex = exactItemsByBundle.get(c.id)!;
      return {
        id: c.id,
        priceCents: c.priceCents,
        coveredTargetIds: c.coveredTargetPkgIds,
        unownedItemIds: ex.unownedPkgIds,
        unownedItems: ex.unownedItems,
        matchBy: 'pkg',
      };
    });
    const dom = findBestDominoPair(targetPkgIds, dominoInputs, optimalTotalCents);
    if (dom) {
      const first = ctsBundleCands[dom.firstIndex];
      const second = ctsBundleCands[dom.secondIndex];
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
