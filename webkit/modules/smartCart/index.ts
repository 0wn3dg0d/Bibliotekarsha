import { StoreWebkitConfig } from '../../shared/ipc';
import { BTN_CLASS, MODAL_ID, injectSmartCartStyles } from './styles';
import { CartTabState, renderCartTabView, renderUpsellTabView } from './uiCart';
import { WishlistTabState, renderWishlistTabView } from './uiWishlist';

const cartState: CartTabState = { cartResult: null, upsellResult: null };
const wishlistState: WishlistTabState = {
  graph: null,
  onlyDiscounted: true,
  mode: 'clusters',
  noBonus: false,
  query: '',
  budget: 1500,
  scroogeObj: 'savings',
  selectedUnitIds: new Set<string>(),
};

function openSmartCartModal(): void {
  document.getElementById(MODAL_ID)?.remove();
  injectSmartCartStyles();

  const overlay = document.createElement('div');
  overlay.id = MODAL_ID;
  overlay.innerHTML = `
    <div class="bsh-sc-dialog" role="dialog" aria-label="Умная корзина">
      <div class="bsh-sc-head">
        <div class="bsh-sc-title">🧠 Умная корзина</div>
        <button type="button" class="bsh-sc-close" aria-label="Закрыть">&times;</button>
      </div>
      <div class="bsh-sc-tabs">
        <button type="button" class="bsh-sc-tab active" data-tab="cart">Текущая корзина</button>
        <button type="button" class="bsh-sc-tab" data-tab="upsell">➕ Добрать к корзине</button>
        <button type="button" class="bsh-sc-tab" data-tab="wishlist">Оптимизатор желаемого</button>
      </div>
      <div class="bsh-sc-body" id="bsh-sc-body"></div>
      <div class="bsh-sc-footer" id="bsh-sc-footer" style="display:none;"></div>
    </div>
  `;

  const close = () => {
    overlay.remove();
    window.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector('.bsh-sc-close')?.addEventListener('click', close);
  window.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);

  const body = overlay.querySelector<HTMLElement>('#bsh-sc-body')!;
  const footer = overlay.querySelector<HTMLElement>('#bsh-sc-footer')!;
  const tabs = Array.from(overlay.querySelectorAll<HTMLButtonElement>('.bsh-sc-tab'));

  const switchTab = (tab: 'cart' | 'upsell' | 'wishlist') => {
    tabs.forEach((x) => x.classList.toggle('active', x.getAttribute('data-tab') === tab));
    footer.style.display = 'none';
    if (tab === 'cart') renderCartTabView(body, cartState);
    else if (tab === 'upsell') renderUpsellTabView(body, cartState);
    else renderWishlistTabView(body, footer, wishlistState);
  };

  tabs.forEach((t) => {
    t.addEventListener('click', () => {
      switchTab(t.getAttribute('data-tab') as 'cart' | 'upsell' | 'wishlist');
    });
  });

  switchTab('cart');
}

export function initSmartCart(cfg: StoreWebkitConfig): void {
  if (!cfg.smartCart) return;
  if (!/^\/cart\/?$/i.test(window.location.pathname)) return;
  injectSmartCartStyles();

  const mount = () => {
    const checkoutLinks = Array.from(
      document.querySelectorAll<HTMLAnchorElement>('a[href*="checkout.steampowered.com/checkout"]')
    );
    for (const link of checkoutLinks) {
      const wrap = link.parentElement;
      const card = wrap?.parentElement;
      if (!wrap || !card || card.children.length <= 2) continue;
      if (card.querySelector('.' + BTN_CLASS)) continue;

      const btn = document.createElement('button');
      btn.className = BTN_CLASS;
      btn.type = 'button';
      btn.textContent = '🧠 Умная корзина — найти выгоднее';
      btn.addEventListener('click', openSmartCartModal);
      wrap.insertAdjacentElement('afterend', btn);
    }
  };

  const obs = new MutationObserver(mount);
  if (document.body) obs.observe(document.body, { childList: true, subtree: true });
  mount();
}
