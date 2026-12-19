export const BTN_CLASS = 'bsh-smart-cart-btn';
export const MODAL_ID = 'bsh-smart-cart-modal';

export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function injectSmartCartStyles(): void {
  if (document.getElementById('bsh-smart-cart-styles')) return;
  const style = document.createElement('style');
  style.id = 'bsh-smart-cart-styles';
  style.textContent = `
    .${BTN_CLASS} {
      display: flex; align-items: center; justify-content: center; gap: 8px;
      width: 100%; margin-top: 10px; padding: 10px 14px; border: 1px solid rgba(102, 192, 244, 0.45);
      border-radius: 3px; background: linear-gradient(90deg, #1b3b52, #244c6a);
      color: #c7e4f8; font-size: 13px; font-weight: 600; cursor: pointer;
      transition: filter 0.15s ease, border-color 0.15s ease; box-sizing: border-box;
    }
    .${BTN_CLASS}:hover { filter: brightness(1.15); border-color: #66c0f4; color: #fff; }
    #${MODAL_ID} {
      position: fixed; inset: 0; z-index: 99999; background: rgba(10, 14, 20, 0.84);
      display: flex; align-items: center; justify-content: center; padding: 20px;
      font-family: "Motiva Sans", Arial, sans-serif; color: #c7d5e0;
    }
    .bsh-sc-dialog {
      width: 880px; max-width: 96vw; height: 88vh; max-height: 90vh; display: flex; flex-direction: column;
      background: #1b2838; border: 1px solid #3d4f63; border-radius: 6px;
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.65); overflow: hidden;
    }
    .bsh-sc-head {
      display: flex; align-items: center; justify-content: space-between; flex-shrink: 0;
      padding: 12px 18px; background: #141e2a; border-bottom: 1px solid #2a3a4c;
    }
    .bsh-sc-title { font-size: 16px; font-weight: 700; color: #fff; display: flex; align-items: center; gap: 8px; }
    .bsh-sc-close {
      background: transparent; border: none; color: #8f98a0; font-size: 22px;
      cursor: pointer; padding: 0 6px; line-height: 1;
    }
    .bsh-sc-close:hover { color: #fff; }
    .bsh-sc-tabs {
      display: flex; flex-shrink: 0; background: #121b25; border-bottom: 1px solid #2a3a4c; padding: 0 18px; gap: 6px;
    }
    .bsh-sc-tab {
      background: transparent; border: none; border-bottom: 2px solid transparent;
      color: #8f98a0; font-size: 13px; font-weight: 600; padding: 10px 14px; cursor: pointer;
    }
    .bsh-sc-tab:hover { color: #c7d5e0; }
    .bsh-sc-tab.active { color: #66c0f4; border-bottom-color: #66c0f4; }
    .bsh-sc-body {
      padding: 14px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px;
      flex: 1 1 auto; min-height: 0;
    }
    .bsh-sc-toolbar {
      display: flex; flex-wrap: wrap; align-items: center; gap: 10px; flex-shrink: 0;
      background: #131d28; border: 1px solid #2a3a4c; border-radius: 5px; padding: 10px 12px;
    }
    .bsh-sc-modes { display: flex; gap: 6px; flex-wrap: wrap; }
    .bsh-sc-mode {
      padding: 6px 10px; border-radius: 3px; border: 1px solid #2f4358;
      background: #1b2838; color: #a9bac9; font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .bsh-sc-mode.active { background: #264863; border-color: #66c0f4; color: #fff; }
    .bsh-sc-btn-primary {
      padding: 7px 14px; border: none; border-radius: 3px; cursor: pointer;
      background: linear-gradient(90deg, #2b6cb0, #3182ce); color: #fff; font-size: 12px; font-weight: 600;
    }
    .bsh-sc-btn-primary:hover { filter: brightness(1.12); }
    .bsh-sc-btn-primary:disabled { opacity: 0.55; cursor: default; }
    .bsh-sc-check { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #c7d5e0; cursor: pointer; user-select: none; }
    .bsh-sc-select, .bsh-sc-input {
      background: #0f1720; border: 1px solid #32465b; border-radius: 3px; color: #fff;
      padding: 5px 8px; font-size: 12px;
    }
    .bsh-sc-input { width: 96px; }
    .bsh-sc-search {
      background: #0f1720; border: 1px solid #32465b; border-radius: 3px; color: #fff;
      padding: 5px 10px; font-size: 12px; min-width: 200px; flex: 1;
    }
    .bsh-sc-summary {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; flex-shrink: 0;
      background: #131d28; border: 1px solid #2a3a4c; border-radius: 5px; padding: 12px 14px;
    }
    .bsh-sc-stat-lbl { font-size: 11px; color: #8f98a0; text-transform: uppercase; letter-spacing: 0.4px; }
    .bsh-sc-stat-val { font-size: 17px; font-weight: 700; color: #fff; margin-top: 3px; }
    .bsh-sc-stat-val.save { color: #a4d007; }
    .bsh-sc-card {
      background: #16202d; border: 1px solid #28384a; border-radius: 5px; padding: 12px 14px;
      display: flex; flex-direction: column; gap: 8px; flex-shrink: 0;
    }
    .bsh-sc-card.selected { border-color: #66c0f4; background: #19293a; }
    .bsh-sc-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
    .bsh-sc-card-left { display: flex; align-items: flex-start; gap: 10px; min-width: 0; flex: 1; }
    .bsh-sc-row {
      display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0;
      background: #16202d; border: 1px solid #28384a; border-radius: 4px; padding: 10px 12px;
    }
    .bsh-sc-row.selected { border-color: #66c0f4; background: #19293a; }
    .bsh-sc-row-info { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1; }
    .bsh-sc-row-title { color: #66c0f4; font-weight: 600; font-size: 14px; text-decoration: none; }
    .bsh-sc-row-title:hover { color: #fff; text-decoration: underline; }
    .bsh-sc-badges { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
    .bsh-sc-badge { font-size: 11px; padding: 2px 6px; border-radius: 3px; background: #26384d; color: #b9d7ee; }
    .bsh-sc-badge.bundle { background: #2b4c24; color: #b8e986; }
    .bsh-sc-badge.split { background: #1e4b63; color: #8ed8ff; font-weight: 700; }
    .bsh-sc-badge.domino { background: #4e2b5c; color: #e2b5ff; font-weight: 700; }
    .bsh-sc-badge.bonus { background: #4a3b18; color: #f5cc6a; }
    .bsh-sc-badge.save { background: #22441b; color: #a4d007; font-weight: 700; }
    .bsh-sc-covers { font-size: 12px; color: #8f98a0; line-height: 1.35; }
    .bsh-sc-compare {
      display: flex; flex-wrap: wrap; gap: 12px; font-size: 12px; color: #9db0c1;
      background: #111923; border-radius: 4px; padding: 7px 10px;
    }
    .bsh-sc-compare strong { color: #fff; }
    .bsh-sc-compare .win { color: #a4d007; font-weight: 700; }
    .bsh-sc-steps { display: flex; flex-direction: column; gap: 5px; padding-left: 4px; }
    .bsh-sc-step {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      font-size: 12px; background: #121b26; border: 1px solid #223142; border-radius: 3px; padding: 6px 10px;
    }
    .bsh-sc-row-act { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
    .bsh-sc-price-col { text-align: right; }
    .bsh-sc-price-old { font-size: 11px; color: #7b8894; text-decoration: line-through; }
    .bsh-sc-price { font-size: 15px; font-weight: 700; color: #fff; white-space: nowrap; }
    .bsh-sc-add {
      padding: 6px 11px; border: none; border-radius: 3px; cursor: pointer;
      background: #5c7e10; color: #d2efa9; font-size: 12px; font-weight: 600; white-space: nowrap;
    }
    .bsh-sc-add:hover { background: #6f9814; color: #fff; }
    .bsh-sc-add:disabled { opacity: 0.6; cursor: default; }
    .bsh-sc-note { font-size: 12px; color: #8f98a0; line-height: 1.45; }
    .bsh-sc-pareto {
      display: flex; flex-wrap: wrap; gap: 8px; background: #111a24; border: 1px solid #253648;
      border-radius: 4px; padding: 8px 10px; font-size: 12px; flex-shrink: 0;
    }
    .bsh-sc-pareto-pill {
      background: #1b2a3a; border: 1px solid #2f465e; border-radius: 3px; padding: 4px 8px;
      cursor: pointer; color: #c7d5e0;
    }
    .bsh-sc-pareto-pill:hover { border-color: #66c0f4; color: #fff; }
    .bsh-sc-footer {
      display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0;
      padding: 12px 18px; background: #121b25; border-top: 1px solid #2a3a4c;
    }
    .bsh-sc-footer-info { font-size: 13px; color: #c7d5e0; }
    .bsh-sc-footer-info strong { color: #fff; }
    .bsh-sc-footer-info .save { color: #a4d007; font-weight: 700; }
  `;
  document.head.appendChild(style);
}
