import { useEffect, useState } from 'react';
import { TIER_INFO, formatLocDetail } from '../../config/tiers';
import { BibliotekarshaModule } from '../../core/types';
import {
  ReactRoot,
  classModuleFinder,
  getLibraryPath,
  libraryAppIdFromPath,
  mountReact,
} from '../../lib/steam';
import {
  LibraryEarlyAccessInfo,
  getLibraryEarlyAccessInfo,
} from '../../services/libraryEarlyAccessService';
import { cachedMeta, onMetaUpdate, requestMeta } from '../../stores/localization';
import { observeThrottled } from '../../utils/dom';

const overviewColFinders = [
  classModuleFinder('RightColumn', 'ColumnContainer'),
  classModuleFinder('RightColumn', 'HighlightAndDetails'),
  classModuleFinder('RightColumn', 'AppDetailsOverviewPanel'),
  classModuleFinder('RightColumn', 'LeftColumn'),
];
const rightSectionClasses = classModuleFinder('RightColumnSection', 'AppDetailsSectionContainer');

interface NativeSectionClasses {
  wrapper: string;
  section: string;
  header: string;
  label: string;
  labelText: string;
  container: string;
  body: string;
}

function findRightColumns(doc: Document): Element[] {
  const result = new Set<Element>();

  // 1. Поиск через CSS-модули Steam (с проверкой, что внутри реально есть секции игры)
  const selectors = ['.RightColumn'];
  for (const finder of overviewColFinders) {
    const cls = finder()?.RightColumn;
    if (cls) selectors.push('.' + cls);
  }
  doc.querySelectorAll(selectors.join(', ')).forEach((el) => {
    if (el.querySelector('[role="region"] h2') && !el.querySelector('textarea')) {
      result.add(el);
    }
  });
  if (result.size > 0) return Array.from(result);

  // 2. Поиск через RightColumnSection (есть только на карточках правой колонки)
  const rcsCls = rightSectionClasses()?.RightColumnSection;
  if (rcsCls) {
    doc.querySelectorAll('.' + rcsCls).forEach((secContainer) => {
      const region = secContainer.closest('[role="region"]');
      if (!region) return;
      const p1 = region.parentElement;
      const p2 = p1?.parentElement;
      const col = p2 && p2.querySelectorAll('[role="region"]').length > 1 ? p2 : p1;
      if (col && !col.querySelector('textarea') && !col.querySelector('[role="grid"]')) {
        result.add(col);
      }
    });
    if (result.size > 0) return Array.from(result);
  }

  // 3. Структурный фолбэк: сосед колонки активности (с textarea / [role="grid"]), содержащий карточки [role="region"] h2
  const anchors = doc.querySelectorAll('[role="region"] textarea, [role="region"] [role="grid"]');
  anchors.forEach((anchor) => {
    const reg = anchor.closest('[role="region"]');
    let cur: Element | null = reg?.parentElement || null;
    for (let depth = 0; cur && cur !== doc.body && depth < 6; depth++, cur = cur.parentElement) {
      const parent = cur.parentElement;
      if (!parent || parent === doc.body) break;
      for (const sib of Array.from(parent.children)) {
        if (sib === cur) continue;
        if (
          sib.querySelector('[role="region"] h2') &&
          !sib.querySelector('textarea') &&
          !sib.querySelector('[role="grid"]')
        ) {
          result.add(sib);
        }
      }
    }
  });

  return Array.from(result);
}

function extractNativeClasses(rightCol: Element): NativeSectionClasses {
  const regions = Array.from(rightCol.querySelectorAll('[role="region"]')).filter((el) =>
    Boolean(el.querySelector('h2'))
  );
  const sec =
    regions.find((el) => {
      const ctn = el.querySelector('h2')?.nextElementSibling;
      return ctn && ctn.children.length === 1;
    }) ||
    regions[0] ||
    rightCol.querySelector('[role="region"]');

  const h2 = sec?.querySelector('h2');
  const label = (h2?.querySelector('[class*="Label"]') || h2?.firstElementChild) as HTMLElement | null;
  const labelText = (h2?.querySelector('[class*="LabelText"]') || label?.firstElementChild) as HTMLElement | null;
  const container = (sec?.querySelector('[class*="RightColumnSection"]') || h2?.nextElementSibling) as HTMLElement | null;
  const body = (container?.querySelector('[class*="Body"]') || container?.lastElementChild) as HTMLElement | null;

  const wrapperEl = sec?.parentElement && sec.parentElement !== rightCol ? sec.parentElement : null;

  return {
    wrapper: wrapperEl?.className || '',
    section: sec?.className || 'AppDetailsSection Panel',
    header: h2?.className || 'SectionHeader PadLeft',
    label: label?.className || 'Label',
    labelText: labelText?.className || 'LabelText',
    container: container?.className || 'AppDetailsSectionContainer RightColumnSection Panel',
    body: body?.className || 'Body',
  };
}

function RightColumnStatusBadges({
  appId,
  nativeCls,
}: {
  appId: number;
  nativeCls: NativeSectionClasses;
}) {
  const [meta, setMeta] = useState(() => cachedMeta(appId));
  const [eaInfo, setEaInfo] = useState<LibraryEarlyAccessInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    setMeta(cachedMeta(appId));
    requestMeta(appId);

    const unsub = onMetaUpdate((updatedId, data) => {
      if (updatedId === appId) setMeta(data);
    });

    setEaInfo(null);
    getLibraryEarlyAccessInfo(appId).then((res) => {
      if (!cancelled) setEaInfo(res);
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [appId]);

  const locColor = meta ? TIER_INFO[meta.tier].color : '#8b929a';
  const locText = formatLocDetail(meta);

  return (
    <div role="region" className={nativeCls.section}>
      <h2 className={nativeCls.header}>
        <div className={nativeCls.label}>
          <div className={nativeCls.labelText}>Сведения об игре</div>
        </div>
      </h2>

      <div className={nativeCls.container}>
        <div
          className={nativeCls.body}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            padding: '12px 14px',
            fontSize: '13px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span
              style={{
                width: '9px',
                height: '9px',
                borderRadius: '50%',
                backgroundColor: locColor,
                flexShrink: 0,
              }}
            />
            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <span style={{ fontSize: '11px', color: 'var(--color-greyneutral-11, #8b929a)', lineHeight: 1.2 }}>
                Русский язык
              </span>
              <span
                style={{
                  fontSize: '13px',
                  fontWeight: 500,
                  color: 'var(--color-text-body-title, #e5e7eb)',
                  lineHeight: 1.35,
                  marginTop: '1px',
                }}
              >
                {locText}
              </span>
            </div>
          </div>

          {eaInfo?.hasEarlyAccess && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                paddingTop: '8px',
                borderTop: '1px solid rgba(255, 255, 255, 0.06)',
              }}
            >
              <span
                style={{
                  fontSize: '13px',
                  color: eaInfo.isReleased ? '#67c1f5' : '#f5a623',
                  flexShrink: 0,
                  lineHeight: 1,
                }}
              >
                {eaInfo.isReleased ? '➡️' : '⏳'}
              </span>
              <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span style={{ fontSize: '11px', color: 'var(--color-greyneutral-11, #8b929a)', lineHeight: 1.2 }}>
                  Ранний доступ
                </span>
                <span
                  style={{
                    fontSize: '13px',
                    fontWeight: 500,
                    color: 'var(--color-text-body-title, #e5e7eb)',
                    lineHeight: 1.35,
                    marginTop: '1px',
                  }}
                >
                  {eaInfo.message}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface MountedRightCol {
  host: HTMLElement;
  root: ReactRoot;
  appId: number;
}

function initRightColumnBadges(doc: Document): () => void {
  const mounts = new Map<Element, MountedRightCol>();

  const unmount = (col: Element) => {
    const m = mounts.get(col);
    if (!m) return;
    m.root.unmount();
    m.host.remove();
    mounts.delete(col);
  };

  const unmountAll = () => {
    for (const col of Array.from(mounts.keys())) unmount(col);
  };

  const scan = () => {
    const appId = libraryAppIdFromPath(getLibraryPath());
    if (!appId) {
      unmountAll();
      return;
    }

    const columns = new Set<Element>(findRightColumns(doc));

    for (const [col, m] of Array.from(mounts)) {
      if (!columns.has(col) || !col.contains(m.host) || m.appId !== appId) {
        unmount(col);
      }
    }

    for (const col of columns) {
      if (mounts.has(col)) continue;
      const nativeCls = extractNativeClasses(col);
      const host = doc.createElement('div');
      host.className = nativeCls.wrapper
        ? `${nativeCls.wrapper} bib-rightcol-status-host`
        : 'bib-rightcol-status-host';
      if (!nativeCls.wrapper) {
        host.style.marginBottom = '16px';
      }
      col.prepend(host);
      mounts.set(col, {
        host,
        root: mountReact(host, <RightColumnStatusBadges appId={appId} nativeCls={nativeCls} />),
        appId,
      });
    }
  };

  const stopObserver = observeThrottled(doc, scan, 250);
  return () => {
    stopObserver();
    unmountAll();
  };
}

export const gameLocBadgeModule: BibliotekarshaModule = {
  id: 'game-loc-badge',
  name: 'Сведения об игре: Русский язык и Ранний доступ (Библиотека)',
  description:
    'Отображает нативную секцию «Сведения об игре» со статусом русской локализации и раннего доступа в правой колонке библиотеки.',
  defaultEnabled: true,
  mountDocument: initRightColumnBadges,
};
