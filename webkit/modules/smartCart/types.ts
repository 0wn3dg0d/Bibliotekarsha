export interface CartTarget {
  packageId: number;
  appId: number;
  name: string;
  basePriceCents: number;
}

export interface PurchaseCandidate {
  key: string;
  type: 'package' | 'bundle';
  id: number;
  name: string;
  url: string;
  priceCents: number;
  coveredTargetPkgIds: number[];
  bonusCount: number;
  mustPurchaseAsSet: boolean;
  ownedInBundleCount: number;
  totalInBundleCount: number;
  step: 1 | 2;
}

export interface SmartCartResult {
  currencySymbol: string;
  currentTotalCents: number;
  optimalTotalCents: number;
  savingsCents: number;
  targets: CartTarget[];
  plan: PurchaseCandidate[];
  skippedGiftsCount: number;
  source: 'api' | 'dom';
}

export interface PlanStepItem {
  type: 'package' | 'bundle';
  id: number;
  name: string;
  url: string;
  priceCents: number;
  coveredAppIds: number[];
  coveredNames: string[];
  ownedCount: number;
  totalCount: number;
  bonusCount: number;
  step: 1 | 2;
  exactVerified: boolean;
}

export interface ClusterAnalysis {
  id: string;
  appIds: number[];
  appNames: string[];
  retailSumCents: number;
  soloMinSumCents: number;
  bestSingleBundle: {
    bundleId: number;
    name: string;
    url: string;
    priceCents: number;
  } | null;
  optimalTotalCents: number;
  savingsVsRetailCents: number;
  savingsVsSingleBundleCents: number;
  extraDiscountPct: number;
  strategy: 'split' | 'merge' | 'domino';
  plan: PlanStepItem[];
  hasBonusItems: boolean;
}

export interface SoloDeal {
  id: string;
  appId: number;
  appName: string;
  retailPriceCents: number;
  bundleId: number;
  bundleName: string;
  bundleUrl: string;
  bundlePriceCents: number;
  savingsCents: number;
  extraDiscountPct: number;
  ownedCount: number;
  totalCount: number;
  bonusCount: number;
  exactVerified: boolean;
}

export interface ScroogeUnit {
  id: string;
  kind: 'cluster' | 'solo';
  title: string;
  appIds: number[];
  appNames: string[];
  priceCents: number;
  retailSumCents: number;
  savingsCents: number;
  extraDiscountPct: number;
  strategyLabel: string;
  items: PlanStepItem[];
  hasBonusItems: boolean;
}

export interface WishlistGraphResult {
  currencySymbol: string;
  totalWishlistCount: number;
  scannedAppsCount: number;
  onlyDiscounted: boolean;
  clusters: ClusterAnalysis[];
  soloDeals: SoloDeal[];
  scroogeUnits: ScroogeUnit[];
}

export interface SoloOptionRef {
  appId: number;
  appName: string;
  type: 'package' | 'bundle';
  id: number;
  name: string;
  url: string;
  priceCents: number;
  retailCents: number;
}

export interface DominoStepRef {
  step: 1 | 2;
  type: 'package' | 'bundle';
  id: number;
  name: string;
  url: string;
  priceCents: number;
  coveredNames: string[];
}

export interface CartUpsellDeal {
  bundleId: number;
  bundleName: string;
  bundleUrl: string;
  bundlePriceCents: number;
  verdict: 'bundle_cheaper' | 'split_cheaper' | 'domino_cheaper';
  cartAppIds: number[];
  cartAppNames: string[];
  cartBaselineCents: number;
  cartRetailCents: number;
  addedWishlistAppIds: number[];
  addedWishlistNames: string[];
  addedSoloMinCents: number;
  addedRetailCents: number;
  extraCostCents: number;
  realSavingsCents: number;
  realDiscountPct: number;
  splitPlan: SoloOptionRef[];
  dominoPlan?: DominoStepRef[];
  dominoTotalCents?: number;
  ownedCount: number;
  bonusCount: number;
  totalCount: number;
  exactVerified: boolean;
}

export interface CartUpsellResult {
  currencySymbol: string;
  cartGamesCount: number;
  cartTotalCents: number;
  deals: CartUpsellDeal[];
}

export interface RawCartEntry {
  type: 'package' | 'bundle';
  id: number;
  priceCents: number;
}

export interface ResolvedBundlePackage {
  pkgId: number;
  appIds: number[];
  priceCents: number;
  hasPrice: boolean;
  formatted: string;
}

export interface ResolvedBundle {
  bundleid: number;
  name: string;
  packageids: number[];
  appids: number[];
  final_price: number;
  bundle_base_discount: number;
  formatted_final_price: string;
  mustPurchaseAsSet: boolean;
  packages: ResolvedBundlePackage[];
  allPricesKnown: boolean;
  formulaMatches: boolean;
  discountEndDate: number;
}

export type ResolvedBundleMap = Record<number, ResolvedBundle>;

export interface ExactBundleItem {
  pkgId: number;
  appIds: number[];
  finalWithBundleCents: number;
}

export interface ExactBundleData {
  priceCents: number;
  unownedPkgIds: number[];
  unownedAppIds: number[];
  unownedItems: ExactBundleItem[];
  mustPurchaseAsSet: boolean;
}
