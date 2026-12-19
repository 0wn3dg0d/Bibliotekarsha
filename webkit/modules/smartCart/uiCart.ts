import { analyzeSmartCart } from './cartAnalyzer';
import { addCandidateToCart, formatMoney } from './steamApi';
import { escapeHtml } from './styles';
import { CartUpsellResult, PurchaseCandidate, SmartCartResult } from './types';
import { analyzeCartWishlistUpsells } from './upsellAnalyzer';

export interface CartTabState {
  cartResult: SmartCartResult | null;
  upsellResult: CartUpsellResult | null;
}

function drawCartResult(container: HTMLElement, res: SmartCartResult): void {
  if (res.targets.length === 0) {
    container.innerHTML = `<div class="bsh-sc-note">В корзине не найдено товаров «Для моего аккаунта» для оптимизации.</div>`;
    return;
  }

  const targetNameByPkg = new Map(res.targets.map((t) => [t.packageId, t.name]));
  const sym = res.currencySymbol;
  const pct =
    res.currentTotalCents > 0 && res.savingsCents > 0
      ? Math.round((res.savingsCents / res.currentTotalCents) * 100)
      : 0;

  const summaryHtml = `
    <div class="bsh-sc-summary">
      <div>
        <div class="bsh-sc-stat-lbl">Текущая корзина</div>
        <div class="bsh-sc-stat-val">${escapeHtml(formatMoney(res.currentTotalCents, sym))}</div>
      </div>
      <div>
        <div class="bsh-sc-stat-lbl">Оптимальный вариант</div>
        <div class="bsh-sc-stat-val">${escapeHtml(formatMoney(res.optimalTotalCents, sym))}</div>
      </div>
      <div>
        <div class="bsh-sc-stat-lbl">Экономия</div>
        <div class="bsh-sc-stat-val ${res.savingsCents > 0 ? 'save' : ''}">
          ${res.savingsCents > 0 ? `${escapeHtml(formatMoney(res.savingsCents, sym))} (-${pct}%)` : 'Уже оптимум'}
        </div>
      </div>
    </div>
  `;

  const rowsHtml = res.plan
    .map((c, idx) => {
      const coveredNames = c.coveredTargetPkgIds
        .map((pid) => targetNameByPkg.get(pid) || `Sub #${pid}`)
        .join(', ');
      const stepBadge =
        c.step === 2 ? `<span class="bsh-sc-badge domino">ШАГ 2 (после оплаты Шага 1)</span>` : '';
      const typeBadge =
        c.type === 'bundle'
          ? `<span class="bsh-sc-badge bundle">НАБОР${c.ownedInBundleCount > 0 ? ` (у вас ${c.ownedInBundleCount}/${c.totalInBundleCount})` : ''}</span>`
          : `<span class="bsh-sc-badge">ОТДЕЛЬНО</span>`;
      const bonusBadge =
        c.bonusCount > 0 ? `<span class="bsh-sc-badge bonus">+${c.bonusCount} бонусом</span>` : '';

      return `
        <div class="bsh-sc-row">
          <div class="bsh-sc-row-info">
            <a class="bsh-sc-row-title" href="${escapeHtml(c.url)}" target="_blank" rel="noopener">${escapeHtml(c.name)}</a>
            <div class="bsh-sc-badges">${stepBadge}${typeBadge}${bonusBadge}</div>
            <div class="bsh-sc-covers">Покрывает: ${escapeHtml(coveredNames)}</div>
          </div>
          <div class="bsh-sc-row-act">
            <div class="bsh-sc-price">${escapeHtml(formatMoney(c.priceCents, sym))}</div>
            <button type="button" class="bsh-sc-add" data-add-idx="${idx}">В корзину</button>
          </div>
        </div>
      `;
    })
    .join('');

  const giftNote =
    res.skippedGiftsCount > 0
      ? `<div class="bsh-sc-note">Позиции с пометкой «Подарок» (${res.skippedGiftsCount}) не учитывались.</div>`
      : '';

  container.innerHTML = `${summaryHtml}<div style="display:flex;flex-direction:column;gap:8px;">${rowsHtml}</div>${giftNote}`;

  container.querySelectorAll<HTMLButtonElement>('[data-add-idx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.getAttribute('data-add-idx'));
      const cand: PurchaseCandidate | undefined = res.plan[idx];
      if (!cand) return;
      btn.disabled = true;
      btn.textContent = '...';
      const ok = await addCandidateToCart(cand);
      if (ok) btn.textContent = '✓ В корзине';
      else {
        btn.disabled = false;
        btn.textContent = 'Ошибка';
      }
    });
  });
}

export function renderCartTabView(body: HTMLElement, state: CartTabState): void {
  body.innerHTML = `
    <div class="bsh-sc-toolbar">
      <button type="button" class="bsh-sc-btn-primary" id="bsh-sc-run-cart">Проверить текущую корзину</button>
      <span class="bsh-sc-note">Ищет оптимальную комбинацию (включая 2-шаговое домино) для игр в корзине.</span>
    </div>
    <div id="bsh-sc-cart-out" style="display:flex;flex-direction:column;gap:8px;"></div>
  `;
  const out = body.querySelector<HTMLElement>('#bsh-sc-cart-out')!;
  const runBtn = body.querySelector<HTMLButtonElement>('#bsh-sc-run-cart')!;

  if (state.cartResult) drawCartResult(out, state.cartResult);

  runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    out.innerHTML = `<div class="bsh-sc-note" id="bsh-sc-cart-status">Анализируем корзину...</div>`;
    const st = out.querySelector<HTMLElement>('#bsh-sc-cart-status')!;
    try {
      state.cartResult = await analyzeSmartCart((msg) => {
        st.textContent = msg;
      });
      drawCartResult(out, state.cartResult);
    } catch (err: any) {
      out.innerHTML = `<div class="bsh-sc-note" style="color:#f08a8a;">Ошибка: ${escapeHtml(err?.message || String(err))}</div>`;
    } finally {
      runBtn.disabled = false;
    }
  });
}

export function renderUpsellTabView(body: HTMLElement, state: CartTabState): void {
  body.innerHTML = `
    <div class="bsh-sc-toolbar">
      <button type="button" class="bsh-sc-btn-primary" id="bsh-sc-run-upsell">
        ${state.upsellResult ? '⟳ Обновить синергии' : '➕ Найти что добрать из желаемого'}
      </button>
      <span class="bsh-sc-note">Показывает наборы с играми из корзины и желаемого и честно проверяет, выгоднее ли брать вместе или вразбивку.</span>
    </div>
    <div id="bsh-sc-upsell-out" style="display:flex;flex-direction:column;gap:8px;"></div>
  `;

  const out = body.querySelector<HTMLElement>('#bsh-sc-upsell-out')!;
  const runBtn = body.querySelector<HTMLButtonElement>('#bsh-sc-run-upsell')!;

  const drawUpsell = (res: CartUpsellResult) => {
    const sym = res.currencySymbol;
    if (res.cartGamesCount === 0) {
      out.innerHTML = `<div class="bsh-sc-note">Корзина пуста — добавьте хотя бы 1 игру, чтобы искать пересечения с желаемым.</div>`;
      return;
    }
    if (res.deals.length === 0) {
      out.innerHTML = `<div class="bsh-sc-note">Для игр в корзине (${res.cartGamesCount}) не найдено общих наборов с играми из вашего списка желаемого.</div>`;
      return;
    }

    const cardsHtml = res.deals
      .map((d) => {
        const separateBest = d.cartBaselineCents + d.addedSoloMinCents;
        const isBundleWin = d.verdict === 'bundle_cheaper';
        const isDominoWin = d.verdict === 'domino_cheaper' && d.dominoPlan && d.dominoTotalCents !== undefined;

        const verdictBadge = isDominoWin
          ? `<span class="bsh-sc-badge domino">🎲 ДОМИНО (2 ЗАХОДА): ${escapeHtml(formatMoney(d.dominoTotalCents!, sym))}</span><span class="bsh-sc-badge save">Выгоднее общего бандла на ${escapeHtml(formatMoney(d.bundlePriceCents - d.dominoTotalCents!, sym))}</span>`
          : isBundleWin
          ? `<span class="bsh-sc-badge save">✅ ОБЩИЙ НАБОР ВЫГОДНЕЕ НА ${escapeHtml(formatMoney(d.realSavingsCents, sym))} (-${d.realDiscountPct}%)</span>`
          : `<span class="bsh-sc-badge bonus">⚠️ ВРАЗБИВКУ ДЕШЕВЛЕ НА ${escapeHtml(formatMoney(-d.realSavingsCents, sym))}</span>`;

        const splitHtml = isDominoWin
          ? `<div class="bsh-sc-note" style="color:#e2b5ff;">В 2 транзакции дешевле и общего бандла (${escapeHtml(formatMoney(d.bundlePriceCents, sym))}), и простой разбивки (${escapeHtml(formatMoney(separateBest, sym))}):</div>
             <div class="bsh-sc-steps">${d.dominoPlan!
               .map(
                 (st) => `
                 <div class="bsh-sc-step">
                   <div style="min-width:0;flex:1;">
                     ${st.step === 2 ? `<span class="bsh-sc-badge domino">ШАГ 2 (после оплаты Шага 1)</span> ` : `<span class="bsh-sc-badge split">ШАГ 1</span> `}
                     <a class="bsh-sc-row-title" style="font-size:12px;" href="${escapeHtml(st.url)}" target="_blank" rel="noopener">${escapeHtml(st.name)}</a>
                     <span class="bsh-sc-covers"> — ${escapeHtml(st.coveredNames.join(', '))}</span>
                   </div>
                   <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                     <strong>${escapeHtml(formatMoney(st.priceCents, sym))}</strong>
                     <button type="button" class="bsh-sc-add" style="padding:4px 8px;font-size:11px;" data-upsell-item="${st.type}:${st.id}">В корзину</button>
                   </div>
                 </div>`
               )
               .join('')}</div>`
          : !isBundleWin
          ? `<div class="bsh-sc-note" style="color:#f5cc6a;">Этот набор (${escapeHtml(formatMoney(d.bundlePriceCents, sym))}) дороже раздельной покупки (${escapeHtml(formatMoney(separateBest, sym))}). Выгоднее взять отдельно:</div>
             <div class="bsh-sc-steps">${d.splitPlan
               .map(
                 (s) => `
                 <div class="bsh-sc-step">
                   <div style="min-width:0;flex:1;">
                     <a class="bsh-sc-row-title" style="font-size:12px;" href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(s.name)}</a>
                     <span class="bsh-sc-covers"> — ${escapeHtml(s.appName)}${s.priceCents < s.retailCents ? ` (вместо ${escapeHtml(formatMoney(s.retailCents, sym))})` : ''}</span>
                   </div>
                   <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                     <strong>${escapeHtml(formatMoney(s.priceCents, sym))}</strong>
                     <button type="button" class="bsh-sc-add" style="padding:4px 8px;font-size:11px;" data-upsell-item="${s.type}:${s.id}">В корзину</button>
                   </div>
                 </div>`
               )
               .join('')}</div>`
          : '';

        const extraLabel = isBundleWin
          ? d.extraCostCents <= 0
            ? `<span class="win">БЕСПЛАТНО (${escapeHtml(formatMoney(d.extraCostCents, sym))} к минимуму корзины!)</span>`
            : `<span class="win">+${escapeHtml(formatMoney(d.extraCostCents, sym))}</span> вместо соло-минимума <strong>${escapeHtml(formatMoney(d.addedSoloMinCents, sym))}</strong>`
          : `<strong>+${escapeHtml(formatMoney(d.extraCostCents, sym))}</strong> (хуже соло-минимума <span class="win">${escapeHtml(formatMoney(d.addedSoloMinCents, sym))}</span>)`;

        return `
          <div class="bsh-sc-card">
            <div class="bsh-sc-card-top">
              <div class="bsh-sc-row-info">
                <a class="bsh-sc-row-title" href="${escapeHtml(d.bundleUrl)}" target="_blank" rel="noopener">${escapeHtml(d.bundleName)}</a>
                <div class="bsh-sc-badges">
                  ${verdictBadge}
                  ${d.ownedCount > 0 ? `<span class="bsh-sc-badge bundle">У вас ${d.ownedCount}/${d.totalCount}</span>` : ''}
                  ${d.bonusCount > 0 ? `<span class="bsh-sc-badge bonus">+${d.bonusCount} бонусом</span>` : ''}
                </div>
              </div>
              <div class="bsh-sc-row-act">
                <div class="bsh-sc-price-col">
                  <div class="bsh-sc-price-old">${escapeHtml(formatMoney(d.cartRetailCents + d.addedRetailCents, sym))}</div>
                  <div class="bsh-sc-price">${escapeHtml(formatMoney(d.bundlePriceCents, sym))}</div>
                </div>
                ${isBundleWin ? `<button type="button" class="bsh-sc-add" data-upsell-item="bundle:${d.bundleId}">В корзину</button>` : ''}
              </div>
            </div>
            <div class="bsh-sc-compare">
              <span>В корзине: <strong>${escapeHtml(d.cartAppNames.join(', '))}</strong> (мин. ${escapeHtml(formatMoney(d.cartBaselineCents, sym))})</span>
              <span>Из желаемого: <strong>${escapeHtml(d.addedWishlistNames.join(', '))}</strong></span>
              <span>Доплата в наборе: ${extraLabel}</span>
            </div>
            ${splitHtml}
          </div>
        `;
      })
      .join('');

    out.innerHTML = `<div class="bsh-sc-note">Найдено пересечений корзины с желаемым: <strong>${res.deals.length}</strong></div>${cardsHtml}`;
    out.querySelectorAll<HTMLButtonElement>('[data-upsell-item]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const [type, rawId] = (btn.getAttribute('data-upsell-item') || '').split(':');
        const id = Number(rawId);
        if (!id || (type !== 'bundle' && type !== 'package')) return;
        btn.disabled = true;
        btn.textContent = '...';
        const ok = await addCandidateToCart({ type, id });
        if (ok) btn.textContent = '✓ В корзине';
        else {
          btn.disabled = false;
          btn.textContent = 'Ошибка';
        }
      });
    });
  };

  if (state.upsellResult) drawUpsell(state.upsellResult);

  runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    out.innerHTML = `<div class="bsh-sc-note" id="bsh-sc-up-st">Ищем пересечения корзины и желаемого...</div>`;
    const st = out.querySelector<HTMLElement>('#bsh-sc-up-st')!;
    try {
      state.upsellResult = await analyzeCartWishlistUpsells((msg) => {
        st.textContent = msg;
      });
      runBtn.textContent = '⟳ Обновить синергии';
      drawUpsell(state.upsellResult);
    } catch (err: any) {
      out.innerHTML = `<div class="bsh-sc-note" style="color:#f08a8a;">Ошибка: ${escapeHtml(err?.message || String(err))}</div>`;
    } finally {
      runBtn.disabled = false;
    }
  });
}
