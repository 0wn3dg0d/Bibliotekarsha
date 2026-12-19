import { classModuleFinder } from '../lib/steam';
import { throttle } from './throttle';

const titleBarClasses = classModuleFinder('TitleBarControls');

export function findTitleBarControls(doc: Document): HTMLElement | null {
  const direct = doc.querySelector<HTMLElement>('.TitleBarControls');
  if (direct) return direct;

  const cls = titleBarClasses()?.TitleBarControls;
  if (cls) {
    const byMod = doc.querySelector<HTMLElement>('.' + cls);
    if (byMod) return byMod;
  }

  const titleArea = doc.querySelector('.TitleBar.title-area, .TitleBar');
  const prev = titleArea?.parentElement?.previousElementSibling as HTMLElement | null;
  if (prev && prev.querySelector('.avatarHolder')) {
    return prev;
  }

  const avatar = doc.querySelector('.avatarHolder');
  let cur: HTMLElement | null = avatar?.parentElement || null;
  for (let d = 0; cur && d < 8; d++, cur = cur.parentElement) {
    const next = cur.nextElementSibling;
    if (next && next.querySelector('.TitleBar, .window-controls')) {
      return cur;
    }
  }

  return null;
}

export function observeThrottled(doc: Document, callback: () => void, delay = 200): () => void {
  const throttled = throttle(callback, delay);
  const observer = new MutationObserver(throttled);
  if (doc.body) {
    observer.observe(doc.body, { childList: true, subtree: true });
  }
  throttled();
  return () => observer.disconnect();
}
