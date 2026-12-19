import { useEffect, useState } from 'react';
import { registerNfoSection } from '../../core/nfo-registry';
import { BibliotekarshaModule } from '../../core/types';
import { getGameNames } from '../../services/net';
import {
  ZogGameDetails,
  ZogMatch,
  fetchZogLocalizations,
  searchGamesOnZog,
} from '../../services/zogService';

interface ZogSessionEntry {
  matches?: ZogMatch[];
  selectedLocs?: ZogGameDetails | null;
  error?: string | null;
}

const zogSessionCache = new Map<number, ZogSessionEntry>();

function ZogSectionView({ appId }: { appId: number }) {
  const [status, setStatus] = useState<string>('Поиск в базе Zone of Games...');
  const [matches, setMatches] = useState<ZogMatch[]>([]);
  const [selectedLocs, setSelectedLocs] = useState<ZogGameDetails | null>(null);
  const [loadingLocs, setLoadingLocs] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const handleRefresh = () => {
    zogSessionCache.delete(appId);
    setRetryTick((n) => n + 1);
  };

  const loadLocalizations = async (gamePath: string, allRanked: ZogMatch[]) => {
    setLoadingLocs(true);
    try {
      const result = await fetchZogLocalizations(gamePath);
      setSelectedLocs(result);
      zogSessionCache.set(appId, { matches: allRanked, selectedLocs: result });
    } catch {
      setError('Ошибка загрузки списка русификаторов.');
    } finally {
      setLoadingLocs(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      if (retryTick === 0 && zogSessionCache.has(appId)) {
        const cached = zogSessionCache.get(appId)!;
        setMatches(cached.matches || []);
        setSelectedLocs(cached.selectedLocs || null);
        setError(cached.error || null);
        return;
      }

      setError(null);
      setMatches([]);
      setSelectedLocs(null);
      setStatus('Определение названия игры...');

      const names = await getGameNames(appId);
      const searchName = names.englishName || names.localName;
      if (!cancelled) setStatus(`Поиск «${searchName}» на ZOG...`);

      try {
        const ranked = await searchGamesOnZog(searchName, retryTick > 0);
        if (cancelled) return;

        if (ranked.length === 0) {
          const msg = 'Игра не найдена в базе Zone of Games.';
          setError(msg);
          zogSessionCache.set(appId, { error: msg });
          return;
        }

        setMatches(ranked);
        zogSessionCache.set(appId, { matches: ranked, selectedLocs: null });

        const top = ranked[0];
        if (ranked.length === 1 || top.percentage >= 94) {
          await loadLocalizations(top.path, ranked);
        }
      } catch {
        if (!cancelled) {
          setError('Ошибка соединения с Zone of Games.');
        }
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [appId, retryTick]);

  if (error) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', color: '#8f98a0' }}>
        <span>{error}</span>
        <button type="button" onClick={handleRefresh} className="bib-nfo-pill-btn" title="Повторить запрос">
          ⟳
        </button>
      </div>
    );
  }

  if (loadingLocs) {
    return <div style={{ color: '#8f98a0' }}>Загрузка русификаторов...</div>;
  }

  if (selectedLocs) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
          <a
            href={selectedLocs.url}
            target="_blank"
            rel="noreferrer"
            className="bib-nfo-link"
            style={{ fontWeight: 700, fontSize: '14px' }}
          >
            {selectedLocs.title} ↗
          </a>
          <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
            {matches.length > 1 && (
              <button
                type="button"
                onClick={() => setSelectedLocs(null)}
                className="bib-nfo-pill-btn"
              >
                Другие совпадения
              </button>
            )}
            <button
              type="button"
              onClick={handleRefresh}
              className="bib-nfo-pill-btn"
              title="Обновить каталог ZoG без кэша"
            >
              ⟳
            </button>
          </div>
        </div>

        {selectedLocs.localizations.length === 0 ? (
          <div style={{ color: '#8f98a0' }}>Русификаторы для этой игры отсутствуют.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {selectedLocs.localizations.map((loc, idx) => (
              <a
                key={idx}
                href={loc.link}
                target="_blank"
                rel="noreferrer"
                className="bib-nfo-item-row"
              >
                <span>{loc.name}</span>
                {loc.size && (
                  <span style={{ color: '#66c0f4', fontSize: '11px', flexShrink: 0 }}>{loc.size}</span>
                )}
              </a>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (matches.length > 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
          <span style={{ color: '#a3d5f7', fontSize: '12px' }}>
            Возможные совпадения ({matches.length}):
          </span>
          <button
            type="button"
            onClick={handleRefresh}
            className="bib-nfo-pill-btn"
            title="Обновить каталог ZoG без кэша"
          >
            ⟳
          </button>
        </div>
        {matches.map((m) => (
          <div
            key={m.path}
            onClick={() => loadLocalizations(m.path, matches)}
            className="bib-nfo-item-row"
            style={{ cursor: 'pointer' }}
          >
            <span style={{ color: '#e2e8f0' }}>{m.title}</span>
            <span
              style={{
                fontSize: '11px',
                color: '#66c0f4',
                backgroundColor: 'rgba(102, 192, 244, 0.14)',
                padding: '1px 6px',
                borderRadius: '3px',
                flexShrink: 0,
              }}
            >
              {m.percentage}%
            </span>
          </div>
        ))}
      </div>
    );
  }

  return <div style={{ color: '#8f98a0' }}>{status}</div>;
}

export const nfoZogModule: BibliotekarshaModule = {
  id: 'nfo-zog',
  name: 'NFO: Русификаторы (Zone of Games)',
  description: 'Поиск игры на ZoneOfGames.ru и вывод доступных русификаторов в окне NFO.',
  defaultEnabled: true,
  mountGlobal: () =>
    registerNfoSection({
      id: 'zog',
      title: 'Zone of Games',
      subtitle: 'Русификаторы',
      order: 20,
      render: (appId: number) => <ZogSectionView appId={appId} />,
    }),
};
