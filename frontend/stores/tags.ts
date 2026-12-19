const TAGS_STORAGE_KEY = 'bibliotekarsha_tags_v1';
const TAGS_TTL = 30 * 24 * 60 * 60 * 1000;

let tagsMap = new Map();
let loadingPromise: any = null;

function loadCachedTags(): boolean {
  try {
    const raw = localStorage.getItem(TAGS_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed?.data) return false;
    Object.entries(parsed.data).forEach(([id, name]) => tagsMap.set(Number(id), name));
    return Date.now() - parsed.timestamp < TAGS_TTL && tagsMap.size > 0;
  } catch {
    return false;
  }
}

export async function ensureTagsLoaded() {
  if (tagsMap.size > 0) return tagsMap;
  if (loadCachedTags()) return tagsMap;
  if (loadingPromise) {
    await loadingPromise;
    return tagsMap;
  }

  loadingPromise = (async () => {
    const obj: any = {};
    try {
      const res = await fetch('https://store.steampowered.com/tagdata/populartags/russian');
      if (res.ok) {
        const arr = await res.json();
        if (Array.isArray(arr)) {
          for (const entry of arr) {
            const id = Number(entry?.tagid);
            const name = String(entry?.name || '').trim();
            if (!isNaN(id) && id > 0 && name) {
              obj[String(id)] = name;
              tagsMap.set(id, name);
            }
          }
        }
      }
    } catch {}

    if (tagsMap.size === 0) {
      try {
        const res = await fetch('https://store.steampowered.com/search/?l=russian');
        if (res.ok) {
          const html = await res.text();
          const doc = new DOMParser().parseFromString(html, 'text/html');
          doc.querySelectorAll('[data-param="tags"][data-value][data-loc]').forEach((el) => {
            const id = el.getAttribute('data-value');
            const name = el.getAttribute('data-loc');
            if (id && name) {
              obj[id] = name;
              tagsMap.set(Number(id), name);
            }
          });
        }
      } catch {}
    }

    if (tagsMap.size > 0) {
      try {
        localStorage.setItem(TAGS_STORAGE_KEY, JSON.stringify({ timestamp: Date.now(), data: obj }));
      } catch {}
    }
  })();

  await loadingPromise;
  loadingPromise = null;
  return tagsMap;
}

export function getTagName(tagId: number): string {
  return tagsMap.get(tagId) || `Метка #${tagId}`;
}

export function getAllTags() {
  return tagsMap;
}
