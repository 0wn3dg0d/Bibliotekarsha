import { ExactBundleItem, ScroogeUnit } from './types';

export function solveDisjointSetCover<T extends { priceCents: number }>(
  targetIds: number[],
  options: Array<{ item: T; coveredIds: number[] }>
): T[] {
  const n = targetIds.length;
  if (n === 0) return [];
  const idxMap = new Map<number, number>();
  targetIds.forEach((id, i) => idxMap.set(id, i));

  const valid = options
    .map((o) => {
      let mask = 0;
      for (const id of o.coveredIds) {
        const idx = idxMap.get(id);
        if (idx !== undefined) mask |= 1 << idx;
      }
      return { item: o.item, mask, coveredIds: o.coveredIds };
    })
    .filter((x) => x.mask > 0 && x.item.priceCents > 0);

  if (n <= 14) {
    const fullMask = (1 << n) - 1;
    const INF = Number.MAX_SAFE_INTEGER;
    const dp = new Array<number>(fullMask + 1).fill(INF);
    const parentMask = new Array<number>(fullMask + 1).fill(-1);
    const parentItem = new Array<T | null>(fullMask + 1).fill(null);
    dp[0] = 0;

    for (let mask = 0; mask <= fullMask; mask++) {
      if (dp[mask] === INF) continue;
      for (const v of valid) {
        if ((mask & v.mask) !== 0) continue;
        const next = mask | v.mask;
        const nextCost = dp[mask] + v.item.priceCents;
        if (nextCost < dp[next]) {
          dp[next] = nextCost;
          parentMask[next] = mask;
          parentItem[next] = v.item;
        }
      }
    }

    if (dp[fullMask] < INF) {
      const plan: T[] = [];
      let cur = fullMask;
      while (cur > 0 && parentItem[cur]) {
        plan.push(parentItem[cur]!);
        cur = parentMask[cur];
      }
      return plan.reverse();
    }
  }

  const remaining = new Set(targetIds);
  const plan: T[] = [];
  while (remaining.size > 0) {
    let best: { item: T; coveredIds: number[] } | null = null;
    let bestScore = Infinity;
    for (const o of valid) {
      if (o.coveredIds.some((id) => !remaining.has(id))) continue;
      const newly = o.coveredIds.filter((id) => remaining.has(id)).length;
      if (newly === 0) continue;
      const score = o.item.priceCents / newly;
      if (score < bestScore) {
        bestScore = score;
        best = o;
      }
    }
    if (!best) break;
    plan.push(best.item);
    best.coveredIds.forEach((id) => remaining.delete(id));
  }
  return plan;
}

export interface DominoCandidate {
  id: number;
  priceCents: number;
  coveredTargetIds: number[];
  unownedItemIds: number[];
  unownedItems: ExactBundleItem[];
  mustPurchaseAsSet?: boolean;
  matchBy: 'app' | 'pkg';
}

export interface DominoResult {
  firstIndex: number;
  secondIndex: number;
  secondPriceAfterFirst: number;
  sharedCount: number;
  totalCostCents: number;
  firstCoveredTargets: number[];
  secondCoveredTargets: number[];
}

export function findBestDominoPair(
  targetIds: number[],
  candidates: DominoCandidate[],
  currentBestCents: number
): DominoResult | null {
  if (targetIds.length < 2 || candidates.length < 2) return null;
  const targetSet = new Set(targetIds);
  let best: DominoResult | null = null;
  let bestCost = currentBestCents;

  for (let i = 0; i < candidates.length; i++) {
    for (let j = 0; j < candidates.length; j++) {
      if (i === j) continue;
      const a = candidates[i];
      const b = candidates[j];

      if (b.mustPurchaseAsSet || !Array.isArray(b.unownedItems) || b.unownedItems.length === 0) continue;

      const union = new Set<number>();
      a.coveredTargetIds.forEach((id) => { if (targetSet.has(id)) union.add(id); });
      b.coveredTargetIds.forEach((id) => { if (targetSet.has(id)) union.add(id); });
      if (union.size !== targetIds.length) continue;

      const ownedAfterA = new Set(a.unownedItemIds);
      let bCostAfterA = 0;
      let sharedCount = 0;

      for (const it of b.unownedItems) {
        const coveredByA =
          b.matchBy === 'pkg'
            ? ownedAfterA.has(it.pkgId)
            : it.appIds.length > 0 && it.appIds.every((aid) => ownedAfterA.has(aid));
        if (coveredByA) sharedCount++;
        else bCostAfterA += it.finalWithBundleCents;
      }

      if (sharedCount === 0 || bCostAfterA <= 0) continue;

      const firstCov = a.coveredTargetIds.filter((id) => targetSet.has(id));
      const secondCov = b.coveredTargetIds.filter((id) => targetSet.has(id) && !ownedAfterA.has(id));
      if (firstCov.length === 0 || secondCov.length === 0) continue;

      const totalCost = a.priceCents + bCostAfterA;
      if (totalCost < bestCost) {
        bestCost = totalCost;
        best = {
          firstIndex: i,
          secondIndex: j,
          secondPriceAfterFirst: bCostAfterA,
          sharedCount,
          totalCostCents: totalCost,
          firstCoveredTargets: firstCov,
          secondCoveredTargets: secondCov,
        };
      }
    }
  }
  return best;
}

export function solveScroogeUnits(
  units: ScroogeUnit[],
  budgetCents: number,
  objective: 'savings' | 'games'
): ScroogeUnit[] {
  if (budgetCents <= 0 || units.length === 0) return [];
  const eligible = units.filter((u) => u.priceCents > 0 && u.priceCents <= budgetCents);
  if (eligible.length === 0) return [];

  const n = eligible.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  const appOwner = new Map<number, number>();
  eligible.forEach((u, idx) => {
    for (const aid of u.appIds) {
      const prev = appOwner.get(aid);
      if (prev !== undefined) unite(prev, idx);
      else appOwner.set(aid, idx);
    }
  });

  const groupsMap = new Map<number, ScroogeUnit[]>();
  eligible.forEach((u, idx) => {
    const r = find(idx);
    if (!groupsMap.has(r)) groupsMap.set(r, []);
    groupsMap.get(r)!.push(u);
  });

  interface GroupOption {
    units: ScroogeUnit[];
    costCents: number;
    value: number;
    tieBreaker: number;
  }

  const scoreOf = (arr: ScroogeUnit[]) => {
    const sav = arr.reduce((a, u) => a + u.savingsCents, 0);
    const games = arr.reduce((a, u) => a + u.appIds.length, 0);
    return objective === 'savings' ? { value: sav, tie: games } : { value: games, tie: sav };
  };

  const groups: GroupOption[][] = [];
  for (const gUnits of groupsMap.values()) {
    const opts: GroupOption[] = [];
    for (const u of gUnits) {
      const s = scoreOf([u]);
      opts.push({ units: [u], costCents: u.priceCents, value: s.value, tieBreaker: s.tie });
    }
    const solos = gUnits.filter((u) => u.kind === 'solo');
    if (solos.length >= 2 && solos.length <= 5) {
      const lim = 1 << solos.length;
      for (let mask = 1; mask < lim; mask++) {
        if ((mask & (mask - 1)) === 0) continue;
        const sub: ScroogeUnit[] = [];
        let cost = 0;
        for (let i = 0; i < solos.length; i++) {
          if (mask & (1 << i)) {
            sub.push(solos[i]);
            cost += solos[i].priceCents;
          }
        }
        if (cost <= budgetCents) {
          const s = scoreOf(sub);
          opts.push({ units: sub, costCents: cost, value: s.value, tieBreaker: s.tie });
        }
      }
    }
    groups.push(opts);
  }

  const MAX_SLOTS = 900;
  const step = Math.max(100, Math.ceil(budgetCents / MAX_SLOTS));
  const B = Math.floor(budgetCents / step);

  let dpVal = new Float64Array(B + 1).fill(-1);
  let dpTie = new Float64Array(B + 1).fill(0);
  let dpExactCost = new Float64Array(B + 1).fill(0);
  let dpPick: Array<ScroogeUnit[] | null> = new Array(B + 1).fill(null);

  dpVal[0] = 0;
  dpPick[0] = [];

  for (const opts of groups) {
    const nextVal = Float64Array.from(dpVal);
    const nextTie = Float64Array.from(dpTie);
    const nextCost = Float64Array.from(dpExactCost);
    const nextPick = dpPick.slice();

    for (let w = 0; w <= B; w++) {
      if (dpVal[w] < 0) continue;
      const basePick = dpPick[w]!;
      const baseCost = dpExactCost[w];

      for (const opt of opts) {
        const newExactCost = baseCost + opt.costCents;
        if (newExactCost > budgetCents) continue;
        const nw = Math.min(B, Math.floor(newExactCost / step));
        const nv = dpVal[w] + opt.value;
        const nt = dpTie[w] + opt.tieBreaker;

        if (
          nv > nextVal[nw] ||
          (nv === nextVal[nw] && nt > nextTie[nw]) ||
          (nv === nextVal[nw] && nt === nextTie[nw] && newExactCost < nextCost[nw])
        ) {
          nextVal[nw] = nv;
          nextTie[nw] = nt;
          nextCost[nw] = newExactCost;
          nextPick[nw] = [...basePick, ...opt.units];
        }
      }
    }

    dpVal = nextVal;
    dpTie = nextTie;
    dpExactCost = nextCost;
    dpPick = nextPick;
  }

  let bestW = 0;
  for (let w = 1; w <= B; w++) {
    if (
      dpVal[w] > dpVal[bestW] ||
      (dpVal[w] === dpVal[bestW] && dpTie[w] > dpTie[bestW]) ||
      (dpVal[w] === dpVal[bestW] && dpTie[w] === dpTie[bestW] && dpExactCost[w] < dpExactCost[bestW])
    ) {
      bestW = w;
    }
  }

  return (dpPick[bestW] || []).sort((a, b) => b.savingsCents - a.savingsCents);
}
