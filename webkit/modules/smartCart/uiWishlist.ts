import { solveScroogeUnits } from './solvers';
import { addCandidateToCart, detectCurrencySymbol, formatMoney, getBudgetConfig } from './steamApi';
import { escapeHtml } from './styles';
import { ClusterAnalysis, PlanStepItem, ScroogeUnit, SoloDeal, WishlistGraphResult } from './types';
import { analyzeWishlistGraph } from './wishlistAnalyzer';

export interface WishlistTabState {
  graph: WishlistGraphResult | null;
  onlyDiscounted: boolean;
  mode: 'clusters' | 'solo' | 'scrooge';
  noBonus: boolean;
  query: string;
  budget: number;
  scroogeObj: 'savings' | 'games';
  selectedUnitIds: Set<string>;
}

function buildSelectableMap(graph: WishlistGraphResult | null) {
  const map = new Map<string, { priceCents: number; savingsCents: number; appIds: number[]; items: PlanStepItem[] }>();
  if (!graph) return map;
  for (const cl of graph.clusters) {
    map.set(cl.id, {
      priceCents: cl.optimalTotalCents,
      savingsCents: cl.savingsVsRetailCents,
      appIds: cl.appIds,
      items: cl.plan,
    });
  }
  for (const sd of graph.soloDeals) {
    map.set(sd.id, {
      priceCents: sd.bundlePriceCents,
      savingsCents: sd.savingsCents,
      appIds: [sd.appId],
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
    });
  }
  return map;
}

function renderStepsHtml(items: PlanStepItem[], sym: string): string {
  return `<div class="bsh-sc-steps">${items
    .map(
      (it) => `
    <div class="bsh-sc-step">
      <div style="min-width:0;flex:1;">
        ${it.step === 2 ? `<span class="bsh-sc-badge domino">ШАГ 2 (после оплаты Шага 1)</span> ` : ''}
        <a class="bsh-sc-row-title" style="font-size:12px;" href="${escapeHtml(it.url)}" target="_blank" rel="noopener">${escapeHtml(it.name)}</a>
        <span class="bsh-sc-covers"> — ${escapeHtml(it.coveredNames.join(', '))}</span>
        ${it.bonusCount > 0 ? ` <span class="bsh-sc-badge bonus">+${it.bonusCount} бонусом</span>` : ''}
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
        <strong>${escapeHtml(formatMoney(it.priceCents, sym))}</strong>
        <button type="button" class="bsh-sc-add" style="padding:4px 8px;font-size:11px;" data-step-add="${it.type}:${it.id}">В корзину</button>
      </div>
    </div>`
    )
    .join('')}</div>`;
}

export function renderWishlistTabView(
  body: HTMLElement,
  footer: HTMLElement,
  state: WishlistTabState
): void {
  const updateFooter = () => {
    if (!state.graph) {
      footer.style.display = 'none';
      return;
    }
    const selMap = buildSelectableMap(state.graph);
    const picked = Array.from(state.selectedUnitIds)
      .map((id) => selMap.get(id))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (picked.length === 0) {
      footer.style.display = 'none';
      return;
    }

    const sym = state.graph.currencySymbol;
    const totalCents = picked.reduce((a, x) => a + x.priceCents, 0);
    const saveCents = picked.reduce((a, x) => a + x.savingsCents, 0);
    const uniqueApps = new Set<number>();
    const step1Items: PlanStepItem[] = [];
    let hasStep2 = false;

    picked.forEach((p) => {
      p.appIds.forEach((id) => uniqueApps.add(id));
      p.items.forEach((it) => {
        if (it.step === 1) step1Items.push(it);
        else hasStep2 = true;
      });
    });

    footer.style.display = 'flex';
    footer.innerHTML = `
      <div class="bsh-sc-footer-info">
        Выбрано: <strong>${uniqueApps.size}</strong> игр • <strong>${escapeHtml(formatMoney(totalCents, sym))}</strong>
        <span class="save">(экономия ${escapeHtml(formatMoney(saveCents, sym))})</span>
        ${hasStep2 ? `<div class="bsh-sc-note">Есть планы «Домино»: в корзину добавится Шаг 1, Шаг 2 — после оплаты.</div>` : ''}
      </div>
      <button type="button" class="bsh-sc-add" id="bsh-sc-batch-add">Добавить в корзину (${step1Items.length})</button>
    `;

    const batchBtn = footer.querySelector<HTMLButtonElement>('#bsh-sc-batch-add')!;
    batchBtn.addEventListener('click', async () => {
      batchBtn.disabled = true;
      let okCount = 0;
      for (let i = 0; i < step1Items.length; i++) {
        batchBtn.textContent = `Добавляем (${i + 1}/${step1Items.length})...`;
        const ok = await addCandidateToCart({ type: step1Items[i].type, id: step1Items[i].id });
        if (ok) okCount++;
      }
      batchBtn.textContent = `✓ Добавлено ${okCount}/${step1Items.length} (F5)`;
    });
  };

  const bindButtons = (root: HTMLElement) => {
    root.querySelectorAll<HTMLButtonElement>('[data-step-add]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const [type, rawId] = (btn.getAttribute('data-step-add') || '').split(':');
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

    root.querySelectorAll<HTMLInputElement>('.bsh-sc-pick').forEach((cb) => {
      cb.addEventListener('change', () => {
        const uid = cb.getAttribute('data-uid') || '';
        if (cb.checked) state.selectedUnitIds.add(uid);
        else state.selectedUnitIds.delete(uid);
        cb.closest('.bsh-sc-card, .bsh-sc-row')?.classList.toggle('selected', cb.checked);
        updateFooter();
      });
    });
  };

  body.innerHTML = `
    <div class="bsh-sc-toolbar">
      <button type="button" class="bsh-sc-btn-primary" id="bsh-sc-run-wl">
        ${state.graph ? '⟳ Пересканировать' : '🧠 Анализировать желаемое'}
      </button>
      <label class="bsh-sc-check">
        <input type="checkbox" id="bsh-sc-wl-disc" ${state.onlyDiscounted ? 'checked' : ''} />
        Только со скидкой
      </label>
      <label class="bsh-sc-check">
        <input type="checkbox" id="bsh-sc-wl-nobonus" ${state.noBonus ? 'checked' : ''} />
        Без лишних игр
      </label>
      <input type="search" class="bsh-sc-search" id="bsh-sc-wl-search" placeholder="Поиск по игре или набору..." value="${escapeHtml(state.query)}" />
    </div>

    <div class="bsh-sc-toolbar" style="justify-content:space-between;">
      <div class="bsh-sc-modes">
        <button type="button" class="bsh-sc-mode ${state.mode === 'clusters' ? 'active' : ''}" data-mode="clusters">⚡ Кластеры (Вместе vs Вразбивку)</button>
        <button type="button" class="bsh-sc-mode ${state.mode === 'solo' ? 'active' : ''}" data-mode="solo">🧩 Соло-минимумы</button>
        <button type="button" class="bsh-sc-mode ${state.mode === 'scrooge' ? 'active' : ''}" data-mode="scrooge">💰 Скрудж (бюджет)</button>
      </div>
      <div id="bsh-sc-mode-controls" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"></div>
    </div>

    <div id="bsh-sc-wl-out" style="display:flex;flex-direction:column;gap:8px;"></div>
  `;

  const out = body.querySelector<HTMLElement>('#bsh-sc-wl-out')!;
  const modeCtrl = body.querySelector<HTMLElement>('#bsh-sc-mode-controls')!;
  const runBtn = body.querySelector<HTMLButtonElement>('#bsh-sc-run-wl')!;
  const discCb = body.querySelector<HTMLInputElement>('#bsh-sc-wl-disc')!;
  const noBonusCb = body.querySelector<HTMLInputElement>('#bsh-sc-wl-nobonus')!;
  const searchInp = body.querySelector<HTMLInputElement>('#bsh-sc-wl-search')!;

  const drawContent = () => {
    if (!state.graph) {
      out.innerHTML = `<div class="bsh-sc-note">Нажмите «Анализировать желаемое», чтобы построить граф связок и найти оптимальные комбинации.</div>`;
      updateFooter();
      return;
    }

    const sym = state.graph.currencySymbol;
    const q = state.query.trim().toLowerCase();

    if (state.mode === 'clusters') {
      let list: ClusterAnalysis[] = state.graph.clusters;
      if (state.noBonus) list = list.filter((c) => !c.hasBonusItems);
      if (q) {
        list = list.filter(
          (c) =>
            c.appNames.some((n) => n.toLowerCase().includes(q)) ||
            c.plan.some((p) => p.name.toLowerCase().includes(q)) ||
            (c.bestSingleBundle?.name.toLowerCase().includes(q) ?? false)
        );
      }

      if (list.length === 0) {
        out.innerHTML = `<div class="bsh-sc-note">Подходящих кластеров не найдено (всего кластеров: ${state.graph.clusters.length}).</div>`;
        updateFooter();
        return;
      }

      const cardsHtml = list
        .map((cl) => {
          const checked = state.selectedUnitIds.has(cl.id);
          const stratBadge =
            cl.strategy === 'split'
              ? `<span class="bsh-sc-badge split">⚡ ВРАЗБИВКУ ДЕШЕВЛЕ</span>`
              : cl.strategy === 'domino'
              ? `<span class="bsh-sc-badge domino">🎲 ДОМИНО (2 ЗАХОДА)</span>`
              : `<span class="bsh-sc-badge bundle">📦 ОБЩИЙ НАБОР ВЫГОДНЕЕ</span>`;
          const vsSingleHtml = cl.bestSingleBundle
            ? `<span>Общий бандл (${escapeHtml(cl.bestSingleBundle.name)}): <strong>${escapeHtml(formatMoney(cl.bestSingleBundle.priceCents, sym))}</strong></span>`
            : '';
          const winSingleBadge =
            cl.savingsVsSingleBundleCents > 0
              ? `<span class="bsh-sc-badge save">Выгоднее общего бандла на ${escapeHtml(formatMoney(cl.savingsVsSingleBundleCents, sym))}</span>`
              : '';

          return `
            <div class="bsh-sc-card ${checked ? 'selected' : ''}">
              <div class="bsh-sc-card-top">
                <div class="bsh-sc-card-left">
                  <input type="checkbox" class="bsh-sc-pick" data-uid="${escapeHtml(cl.id)}" ${checked ? 'checked' : ''} style="cursor:pointer;width:16px;height:16px;margin-top:2px;" />
                  <div class="bsh-sc-row-info">
                    <div style="font-size:14px;font-weight:700;color:#fff;">${escapeHtml(cl.appNames.join(' + '))}</div>
                    <div class="bsh-sc-badges">
                      ${stratBadge}
                      <span class="bsh-sc-badge save">-${escapeHtml(formatMoney(cl.savingsVsRetailCents, sym))} (-${cl.extraDiscountPct}%)</span>
                      ${winSingleBadge}
                    </div>
                  </div>
                </div>
                <div class="bsh-sc-price-col">
                  <div class="bsh-sc-price-old">${escapeHtml(formatMoney(cl.retailSumCents, sym))}</div>
                  <div class="bsh-sc-price">${escapeHtml(formatMoney(cl.optimalTotalCents, sym))}</div>
                </div>
              </div>
              <div class="bsh-sc-compare">
                <span>Розница: <strong>${escapeHtml(formatMoney(cl.retailSumCents, sym))}</strong></span>
                ${vsSingleHtml}
                <span>Оптимум: <span class="win">${escapeHtml(formatMoney(cl.optimalTotalCents, sym))}</span></span>
              </div>
              ${renderStepsHtml(cl.plan, sym)}
            </div>
          `;
        })
        .join('');

      out.innerHTML = `<div class="bsh-sc-note">Показано кластеров: <strong>${list.length}</strong> из ${state.graph.clusters.length} (проверено игр: ${state.graph.scannedAppsCount}).</div>${cardsHtml}`;
      bindButtons(out);
      updateFooter();
      return;
    }

    if (state.mode === 'solo') {
      let list: SoloDeal[] = state.graph.soloDeals;
      if (state.noBonus) list = list.filter((s) => s.bonusCount === 0);
      if (q) {
        list = list.filter(
          (s) => s.appName.toLowerCase().includes(q) || s.bundleName.toLowerCase().includes(q)
        );
      }

      if (list.length === 0) {
        out.innerHTML = `<div class="bsh-sc-note">Одиночных выгодных наборов не найдено.</div>`;
        updateFooter();
        return;
      }

      const rowsHtml = list
        .map((sd) => {
          const checked = state.selectedUnitIds.has(sd.id);
          return `
            <div class="bsh-sc-row ${checked ? 'selected' : ''}">
              <input type="checkbox" class="bsh-sc-pick" data-uid="${escapeHtml(sd.id)}" ${checked ? 'checked' : ''} style="cursor:pointer;width:16px;height:16px;flex-shrink:0;" />
              <div class="bsh-sc-row-info">
                <a class="bsh-sc-row-title" href="${escapeHtml(sd.bundleUrl)}" target="_blank" rel="noopener">${escapeHtml(sd.bundleName)}</a>
                <div class="bsh-sc-badges">
                  <span class="bsh-sc-badge bundle">${sd.ownedCount > 0 ? `У вас ${sd.ownedCount}/${sd.totalCount}` : 'НАБОР'}</span>
                  <span class="bsh-sc-badge save">-${escapeHtml(formatMoney(sd.savingsCents, sym))} (-${sd.extraDiscountPct}%)</span>
                  ${sd.bonusCount > 0 ? `<span class="bsh-sc-badge bonus">+${sd.bonusCount} бонусом</span>` : ''}
                  ${sd.exactVerified ? '' : `<span class="bsh-sc-badge">≈</span>`}
                </div>
                <div class="bsh-sc-covers">Игра из желаемого: <strong>${escapeHtml(sd.appName)}</strong></div>
              </div>
              <div class="bsh-sc-row-act">
                <div class="bsh-sc-price-col">
                  <div class="bsh-sc-price-old">${escapeHtml(formatMoney(sd.retailPriceCents, sym))}</div>
                  <div class="bsh-sc-price">${escapeHtml(formatMoney(sd.bundlePriceCents, sym))}</div>
                </div>
                <button type="button" class="bsh-sc-add" data-step-add="bundle:${sd.bundleId}">В корзину</button>
              </div>
            </div>
          `;
        })
        .join('');

      out.innerHTML = `<div class="bsh-sc-note">Показано соло-находок: <strong>${list.length}</strong> из ${state.graph.soloDeals.length}</div>${rowsHtml}`;
      bindButtons(out);
      updateFooter();
      return;
    }

    let pool: ScroogeUnit[] = state.graph.scroogeUnits;
    if (state.noBonus) pool = pool.filter((u) => !u.hasBonusItems);

    const bCfg = getBudgetConfig(sym);
    if (state.budget <= 0) state.budget = bCfg.defaultBudget;
    const budgetInp = body.querySelector<HTMLInputElement>('#bsh-sc-budget');
    if (budgetInp && Number(budgetInp.value) !== state.budget) budgetInp.value = String(state.budget);
    const budgetCents = Math.round(state.budget * 100);
    const picked = solveScroogeUnits(pool, budgetCents, state.scroogeObj);
    state.selectedUnitIds.clear();
    picked.forEach((u) => state.selectedUnitIds.add(u.id));

    const spentCents = picked.reduce((a, u) => a + u.priceCents, 0);
    const retailCents = picked.reduce((a, u) => a + u.retailSumCents, 0);
    const savCents = picked.reduce((a, u) => a + u.savingsCents, 0);
    const gamesCount = picked.reduce((a, u) => a + u.appIds.length, 0);
    const pct = retailCents > 0 ? Math.round((savCents / retailCents) * 100) : 0;

    const presets = bCfg.presets;
    const paretoHtml = `<div class="bsh-sc-pareto"><span class="bsh-sc-note" style="align-self:center;">Быстрый бюджет:</span>${presets
      .map((b) => {
        const p = solveScroogeUnits(pool, b * 100, state.scroogeObj);
        const games = p.reduce((a, u) => a + u.appIds.length, 0);
        const sav = p.reduce((a, u) => a + u.savingsCents, 0);
        return `<button type="button" class="bsh-sc-pareto-pill" data-preset-budget="${b}">${b} ${escapeHtml(sym)} → ${games} игр (-${escapeHtml(formatMoney(sav, sym))})</button>`;
      })
      .join('')}</div>`;

    const summaryHtml =
      picked.length > 0
        ? `
        <div class="bsh-sc-summary">
          <div>
            <div class="bsh-sc-stat-lbl">Потрачено / Остаток</div>
            <div class="bsh-sc-stat-val">${escapeHtml(formatMoney(spentCents, sym))} <span style="font-size:12px;color:#8f98a0;">(сдача ${escapeHtml(formatMoney(budgetCents - spentCents, sym))})</span></div>
          </div>
          <div>
            <div class="bsh-sc-stat-lbl">Игр из желаемого</div>
            <div class="bsh-sc-stat-val">${gamesCount} шт. <span style="font-size:12px;color:#8f98a0;">(вместо ${escapeHtml(formatMoney(retailCents, sym))})</span></div>
          </div>
          <div>
            <div class="bsh-sc-stat-lbl">Чистая экономия</div>
            <div class="bsh-sc-stat-val save">${escapeHtml(formatMoney(savCents, sym))} (-${pct}%)</div>
          </div>
        </div>`
        : '';

    if (picked.length === 0) {
      out.innerHTML = `${paretoHtml}<div class="bsh-sc-note">В бюджет ${escapeHtml(formatMoney(budgetCents, sym))} не поместился ни один оптимизированный набор.</div>`;
    } else {
      const cardsHtml = picked
        .map(
          (u) => `
          <div class="bsh-sc-card selected">
            <div class="bsh-sc-card-top">
              <div class="bsh-sc-card-left">
                <input type="checkbox" class="bsh-sc-pick" data-uid="${escapeHtml(u.id)}" checked style="cursor:pointer;width:16px;height:16px;margin-top:2px;" />
                <div class="bsh-sc-row-info">
                  <div style="font-size:14px;font-weight:700;color:#fff;">${escapeHtml(u.appNames.join(' + '))}</div>
                  <div class="bsh-sc-badges">
                    <span class="bsh-sc-badge split">${escapeHtml(u.strategyLabel)}</span>
                    <span class="bsh-sc-badge save">-${escapeHtml(formatMoney(u.savingsCents, sym))} (-${u.extraDiscountPct}%)</span>
                  </div>
                </div>
              </div>
              <div class="bsh-sc-price-col">
                <div class="bsh-sc-price-old">${escapeHtml(formatMoney(u.retailSumCents, sym))}</div>
                <div class="bsh-sc-price">${escapeHtml(formatMoney(u.priceCents, sym))}</div>
              </div>
            </div>
            ${renderStepsHtml(u.items, sym)}
          </div>`
        )
        .join('');
      out.innerHTML = `${paretoHtml}${summaryHtml}${cardsHtml}`;
    }

    out.querySelectorAll<HTMLButtonElement>('[data-preset-budget]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.budget = Number(btn.getAttribute('data-preset-budget') || bCfg.defaultBudget);
        const inp = body.querySelector<HTMLInputElement>('#bsh-sc-budget');
        if (inp) inp.value = String(state.budget);
        drawContent();
      });
    });

    bindButtons(out);
    updateFooter();
  };

  const renderModeControls = () => {
    if (state.mode === 'scrooge') {
      modeCtrl.innerHTML = `
        <span class="bsh-sc-note">Бюджет:</span>
        <input type="number" class="bsh-sc-input" id="bsh-sc-budget" value="${state.budget || getBudgetConfig(state.graph?.currencySymbol || detectCurrencySymbol()).defaultBudget}" min="${getBudgetConfig(state.graph?.currencySymbol || detectCurrencySymbol()).min}" step="${getBudgetConfig(state.graph?.currencySymbol || detectCurrencySymbol()).step}" />
        <select class="bsh-sc-select" id="bsh-sc-scrooge-obj">
          <option value="savings" ${state.scroogeObj === 'savings' ? 'selected' : ''}>Макс. экономия</option>
          <option value="games" ${state.scroogeObj === 'games' ? 'selected' : ''}>Макс. игр</option>
        </select>
      `;
      modeCtrl.querySelector<HTMLInputElement>('#bsh-sc-budget')?.addEventListener('input', (e) => {
        state.budget = Math.max(0, Number((e.target as HTMLInputElement).value || 0));
        drawContent();
      });
      modeCtrl.querySelector<HTMLSelectElement>('#bsh-sc-scrooge-obj')?.addEventListener('change', (e) => {
        state.scroogeObj = (e.target as HTMLSelectElement).value as 'savings' | 'games';
        drawContent();
      });
    } else {
      modeCtrl.innerHTML = '';
    }
  };

  discCb.addEventListener('change', () => {
    state.onlyDiscounted = discCb.checked;
  });
  noBonusCb.addEventListener('change', () => {
    state.noBonus = noBonusCb.checked;
    drawContent();
  });
  searchInp.addEventListener('input', () => {
    state.query = searchInp.value;
    drawContent();
  });

  body.querySelectorAll<HTMLButtonElement>('.bsh-sc-mode').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mode = btn.getAttribute('data-mode') as 'clusters' | 'solo' | 'scrooge';
      body.querySelectorAll('.bsh-sc-mode').forEach((b) => b.classList.toggle('active', b === btn));
      renderModeControls();
      drawContent();
    });
  });

  runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    state.selectedUnitIds.clear();
    updateFooter();
    out.innerHTML = `<div class="bsh-sc-note" id="bsh-sc-wl-status">Запускаем графовый анализ...</div>`;
    const st = out.querySelector<HTMLElement>('#bsh-sc-wl-status')!;
    try {
      state.graph = await analyzeWishlistGraph(state.onlyDiscounted, (msg) => {
        st.textContent = msg;
      });
      runBtn.textContent = '⟳ Пересканировать';
      renderModeControls();
      drawContent();
    } catch (err: any) {
      out.innerHTML = `<div class="bsh-sc-note" style="color:#f08a8a;">Ошибка анализа: ${escapeHtml(err?.message || String(err))}</div>`;
    } finally {
      runBtn.disabled = false;
    }
  });

  renderModeControls();
  drawContent();
}
