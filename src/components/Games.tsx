import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { collection, query, limit, onSnapshot, getDoc, doc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Game, UserProfile } from '../types';
import { Search } from 'lucide-react';
import { CreatorName } from './CreatorName';
import { useLanguage } from '../contexts/LanguageContext';
import { getGameThumbnail, filterBadWords } from '../utils';
import { fetchOnlinePlayerCounts } from '../services/gameServerClient';

export function GamesPage() {
  const { language, t } = useLanguage();
  const [activeMainTab, setActiveMainTab] = useState<'games' | 'recent' | 'favorites'>('games');
  const [sortBy, setSortBy] = useState<'popular' | 'featured' | 'brickla'>('popular');
  const [rawGames, setRawGames] = useState<Game[]>([]);
  const [recentGames, setRecentGames] = useState<Game[]>([]);
  const [favoriteGames, setFavoriteGames] = useState<Game[]>([]);
  const [adminCreatorIds, setAdminCreatorIds] = useState<Set<string>>(new Set());
  const [onlineCounts, setOnlineCounts] = useState<Record<string, number>>({});
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchField, setSearchField] = useState(searchParams.get('q') || '');
  const [currentPage, setCurrentPage] = useState(1);
  const navigate = useNavigate();
  const searchQuery = searchParams.get('q')?.toLowerCase() || '';

  // Real-time online players tracker per game from dedicated game server
  useEffect(() => {
    let active = true;
    const pollCounts = async () => {
      const counts = await fetchOnlinePlayerCounts();
      if (active) setOnlineCounts(counts);
    };
    pollCounts();
    const interval = setInterval(pollCounts, 6000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  // Fetch games
  useEffect(() => {
    const q = query(collection(db, 'games'), limit(100));
    const unsub = onSnapshot(q, async (snapshot) => {
      let fetchedGames = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Game));
      
      // Filter out moderated games unless user is owner/creator
      const currentUserId = auth.currentUser?.uid;
      fetchedGames = fetchedGames.filter(g => {
        if ((g as any).isModerated) {
          return currentUserId === g.creatorId;
        }
        return true;
      });
      
      setRawGames(fetchedGames);

      // Check which creators are admins
      const uniqueCreatorIds = Array.from(new Set(fetchedGames.map(g => g.creatorId)));
      const adminIds = new Set<string>();
      for (const cid of uniqueCreatorIds) {
        if (!cid) continue;
        try {
          const userDoc = await getDoc(doc(db, 'users', cid));
          if (userDoc.exists() && userDoc.data().isAdmin) {
            adminIds.add(cid);
          }
        } catch (e) {}
      }
      setAdminCreatorIds(adminIds);
    });
    return unsub;
  }, []);

  useEffect(() => {
    const fetchRecent = async () => {
      const recentIds = JSON.parse(localStorage.getItem('brickla_recent') || '[]');
      const results: Game[] = [];
      for (const id of recentIds) {
        if (id === 'template') continue;
        const d = await getDoc(doc(db, 'games', id));
        if (d.exists()) results.push({ id: d.id, ...d.data() } as Game);
      }
      setRecentGames(results);
    };
    fetchRecent();
  }, []);

  useEffect(() => {
    const fetchFavorites = async () => {
      const user = auth.currentUser;
      if (!user) return;
      const userDoc = await getDoc(doc(db, 'users', user.uid));
      if (userDoc.exists()) {
        const profile = userDoc.data() as UserProfile;
        const favIds = profile.favorites || [];
        const results: Game[] = [];
        for (const id of favIds) {
          const d = await getDoc(doc(db, 'games', id));
          if (d.exists()) results.push({ id: d.id, ...d.data() } as Game);
        }
        setFavoriteGames(results);
      }
    };
    if (activeMainTab === 'favorites') {
      fetchFavorites();
    }
  }, [activeMainTab]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setCurrentPage(1);
    if (searchField.trim()) {
      setSearchParams({ q: searchField.trim() });
    } else {
      setSearchParams({});
    }
  };

  const getOnlineCount = (game: Game): number => {
    return (
      onlineCounts[game.id] ||
      (game.sequentialId ? onlineCounts[String(game.sequentialId)] : 0) ||
      0
    );
  };

  const currentDisplayGames = useMemo(() => {
    let list: Game[] = [];
    if (activeMainTab === 'games') {
      list = [...rawGames];

      // Filter by search query first
      if (searchQuery) {
        list = list.filter(g => 
          g.title?.toLowerCase().includes(searchQuery) || 
          g.creator?.toLowerCase().includes(searchQuery) ||
          g.sequentialId?.toString() === searchQuery.trim()
        );
      }

      // Filter by tab
      if (sortBy === 'featured') {
        list = list.filter(g => (g as any).featured === true);
      } else if (sortBy === 'brickla') {
        list = list.filter(g => adminCreatorIds.has(g.creatorId));
      }

      // Sort: If someone is online in the game, it appears at the very top even with few visits!
      // Otherwise, sorted by visits.
      list.sort((a, b) => {
        const aOnline = getOnlineCount(a);
        const bOnline = getOnlineCount(b);
        const aHas = aOnline > 0 ? 1 : 0;
        const bHas = bOnline > 0 ? 1 : 0;

        // Games with online players ALWAYS appear at the top
        if (bHas !== aHas) {
          return bHas - aHas;
        }
        // If both have players online, sort by player count desc first, then visits desc
        if (aHas && bHas && bOnline !== aOnline) {
          return bOnline - aOnline;
        }
        // If neither has players online (or same count), sort by visits descending
        return (b.visits || 0) - (a.visits || 0);
      });
    } else if (activeMainTab === 'recent') {
      list = [...recentGames];
      list.sort((a, b) => {
        const aOnline = getOnlineCount(a);
        const bOnline = getOnlineCount(b);
        const aHas = aOnline > 0 ? 1 : 0;
        const bHas = bOnline > 0 ? 1 : 0;
        if (bHas !== aHas) return bHas - aHas;
        return (b.visits || 0) - (a.visits || 0);
      });
    } else if (activeMainTab === 'favorites') {
      list = [...favoriteGames];
      list.sort((a, b) => {
        const aOnline = getOnlineCount(a);
        const bOnline = getOnlineCount(b);
        const aHas = aOnline > 0 ? 1 : 0;
        const bHas = bOnline > 0 ? 1 : 0;
        if (bHas !== aHas) return bHas - aHas;
        return (b.visits || 0) - (a.visits || 0);
      });
    }

    return list;
  }, [activeMainTab, rawGames, recentGames, favoriteGames, searchQuery, sortBy, onlineCounts, adminCreatorIds]);

  const itemsPerPage = 12;
  const totalPages = Math.ceil(currentDisplayGames.length / itemsPerPage);
  const safeCurrentPage = Math.min(Math.max(1, currentPage), Math.max(1, totalPages));

  useEffect(() => {
    if (currentPage !== safeCurrentPage) {
      setCurrentPage(safeCurrentPage);
    }
  }, [safeCurrentPage, currentPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [activeMainTab, sortBy, searchQuery]);

  const startIndex = (safeCurrentPage - 1) * itemsPerPage;
  const paginatedGames = currentDisplayGames.slice(startIndex, startIndex + itemsPerPage);

  return (
    <div className="flex gap-4 min-h-[600px] select-none scale-90 origin-top">
      {/* Sidebar */}
      <div className="w-48 flex-shrink-0">
        <div className="border border-gray-400 bg-white shadow-sm overflow-hidden">
          <div className="bg-[#444444] text-white px-2 py-1 flex items-center justify-between">
            <span className="text-sm font-bold">{t('games.games')}</span>
            <div className="w-full h-px bg-white/20 ml-2" />
          </div>
          <div className="p-3 space-y-4">
            <div>
              <div className="text-xs font-bold text-gray-800 mb-2">{t('games.sortedby')}</div>
              <ul className="space-y-1">
                <li 
                  className="flex items-center gap-1 cursor-pointer group"
                  onClick={() => { setSortBy('popular'); setCurrentPage(1); }}
                >
                  <span className={`text-[10px] transform transition-transform ${sortBy === 'popular' ? 'text-red-600 block' : 'invisible'}`}>▶</span>
                  <span className={`text-xs ${sortBy === 'popular' ? 'font-bold text-blue-600 underline' : 'text-blue-600 hover:underline'}`}>{t('games.popular')}</span>
                </li>
                <li 
                  className="flex items-center gap-1 cursor-pointer group"
                  onClick={() => { setSortBy('featured'); setCurrentPage(1); }}
                >
                   <span className={`text-[10px] transform transition-transform ${sortBy === 'featured' ? 'text-red-600 block' : 'invisible'}`}>▶</span>
                  <span className={`text-xs ${sortBy === 'featured' ? 'font-bold text-blue-600 underline' : 'text-blue-600 hover:underline'}`}>{t('games.featured')}</span>
                </li>
                <li 
                  className="flex items-center gap-1 cursor-pointer group"
                  onClick={() => { setSortBy('brickla'); setCurrentPage(1); }}
                >
                   <span className={`text-[10px] transform transition-transform ${sortBy === 'brickla' ? 'text-red-600 block' : 'invisible'}`}>▶</span>
                  <span className={`text-xs ${sortBy === 'brickla' ? 'font-bold text-blue-600 underline' : 'text-blue-600 hover:underline'}`}>{t('games.bybrickla')}</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1">
        <div className="border border-gray-400 bg-[#eeeeee] min-h-full shadow-sm relative pb-12">
          {/* Header Row with Tabs and Search */}
          <div className="flex justify-between items-end px-1 pt-1">
            <div className="flex items-end">
              <button 
                onClick={() => { setActiveMainTab('games'); setCurrentPage(1); }}
                className={`px-6 py-1 text-xs font-bold border-t border-l border-r border-gray-400 rounded-t-lg transition-colors ${activeMainTab === 'games' ? 'bg-[#eeeeee] -mb-[1px] z-10' : 'bg-[#cccccc] text-gray-700 hover:bg-[#dddddd]'}`}
                style={{ clipPath: 'polygon(10% 0%, 90% 0%, 100% 100%, 0% 100%)' }}
              >
                {t('games.games')}
              </button>
              <button 
                onClick={() => { setActiveMainTab('recent'); setCurrentPage(1); }}
                className={`px-6 py-1 text-xs font-bold border-t border-l border-r border-gray-400 rounded-t-lg transition-colors ${activeMainTab === 'recent' ? 'bg-[#eeeeee] -mb-[1px] z-10' : 'bg-[#cccccc] text-gray-700 hover:bg-[#dddddd]'}`}
                style={{ clipPath: 'polygon(10% 0%, 90% 0%, 100% 100%, 0% 100%)' }}
              >
                {t('games.recentlyplayed')}
              </button>
              <button 
                onClick={() => { setActiveMainTab('favorites'); setCurrentPage(1); }}
                className={`px-6 py-1 text-xs font-bold border-t border-l border-r border-gray-400 rounded-t-lg transition-colors ${activeMainTab === 'favorites' ? 'bg-[#eeeeee] -mb-[1px] z-10' : 'bg-[#cccccc] text-gray-700 hover:bg-[#dddddd]'}`}
                style={{ clipPath: 'polygon(10% 0%, 90% 0%, 100% 100%, 0% 100%)' }}
              >
                {t('games.favorites')}
              </button>
            </div>
            <form onSubmit={handleSearch} className="mb-1 flex items-center gap-1">
               <div className="relative">
                  <input 
                    type="text"
                    value={searchField}
                    onChange={e => setSearchField(e.target.value)}
                    className="bg-white border border-gray-500 px-2 py-0.5 text-xs w-48 outline-none"
                  />
                  <Search size={12} className="absolute right-1 top-1/2 -translate-y-1/2 text-black" />
               </div>
            </form>
          </div>

          {/* Grid Area */}
          <div className="p-4 border-t border-gray-400 min-h-[500px]">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-6">
              {paginatedGames.map(game => {
                const onlineCount = getOnlineCount(game);
                return (
                  <div 
                    key={game.id} 
                    className="cursor-pointer group"
                    onClick={() => navigate(`/games/${game.sequentialId || game.id}`)}
                  >
                    <div className="aspect-[4/3] bg-white border border-gray-400 p-1 shadow-sm group-hover:brightness-95 transition-all">
                      <img 
                        src={getGameThumbnail(game.thumbnail, game.sequentialId || game.id)}
                        className="w-full h-full object-cover"
                        alt={game.title}
                        referrerPolicy="no-referrer"
                      />
                    </div>
                    <div className="mt-1">
                      <h3 className="text-xs font-bold text-blue-600 leading-tight group-hover:underline truncate">{filterBadWords(game.title)}</h3>
                      <p className="text-[9px] text-gray-500">{t('games.by')} <CreatorName userId={game.creatorId} fallback={game.creator} /></p>
                      
                      {/* Red online players text only when someone is online, no red dot */}
                      {onlineCount > 0 && (
                        <p className="text-[10px] font-bold text-red-600 mt-0.5 leading-tight">
                          {onlineCount} {onlineCount === 1 
                            ? (language === 'pt' ? 'pessoa online' : 'person online') 
                            : (language === 'pt' ? 'pessoas online' : 'people online')}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}

              {paginatedGames.length === 0 && (
                <div className="col-span-full py-20 text-center italic text-gray-500">
                  {t('games.nogames')}
                </div>
              )}
            </div>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="absolute bottom-3 left-0 right-0 flex items-center justify-between px-6 text-xs font-bold text-gray-700 bg-[#e0e0e0] py-1 border-t border-gray-400">
              <span className="text-[10px] text-gray-600 font-semibold">
                {language === 'pt' ? 'Exibindo' : 'Showing'} {startIndex + 1}-{Math.min(startIndex + itemsPerPage, currentDisplayGames.length)} {language === 'pt' ? 'de' : 'of'} {currentDisplayGames.length}
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeCurrentPage <= 1}
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  className="px-2 py-0.5 border border-gray-400 bg-white hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed text-[11px] rounded-xs cursor-pointer"
                >
                  ◀ {language === 'pt' ? 'Anterior' : 'Prev'}
                </button>

                <div className="flex items-center gap-1.5">
                  {Array.from({ length: totalPages }).map((_, i) => (
                    <span 
                      key={i}
                      onClick={() => setCurrentPage(i + 1)}
                      className={`cursor-pointer px-1.5 py-0.5 text-[11px] rounded-xs ${
                        safeCurrentPage === i + 1 ? 'bg-blue-600 text-white font-bold' : 'hover:bg-gray-200 text-gray-800'
                      }`}
                    >
                      {i + 1}
                    </span>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={safeCurrentPage >= totalPages}
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  className="px-2 py-0.5 border border-gray-400 bg-white hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed text-[11px] rounded-xs cursor-pointer"
                >
                  {language === 'pt' ? 'Próximo' : 'Next'} ▶
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function MobileGamesPage() {
  const { language, t } = useLanguage();
  const navigate = useNavigate();
  const [rawGames, setRawGames] = useState<Game[]>([]);
  const [recentGames, setRecentGames] = useState<Game[]>([]);
  const [favoriteGames, setFavoriteGames] = useState<Game[]>([]);
  const [onlineCounts, setOnlineCounts] = useState<Record<string, number>>({});
  const [expandedSection, setExpandedSection] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Real-time online players tracker per game from dedicated game server
  useEffect(() => {
    let active = true;
    const pollCounts = async () => {
      const counts = await fetchOnlinePlayerCounts();
      if (active) setOnlineCounts(counts);
    };
    pollCounts();
    const interval = setInterval(pollCounts, 6000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  // Fetch games
  useEffect(() => {
    const q = query(collection(db, 'games'), limit(100));
    const unsub = onSnapshot(q, async (snapshot) => {
      let fetchedGames = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Game));

      const currentUserId = auth.currentUser?.uid;
      fetchedGames = fetchedGames.filter(g => {
        if ((g as any).isModerated) {
          return currentUserId === g.creatorId;
        }
        return true;
      });

      setRawGames(fetchedGames);
    });
    return unsub;
  }, []);

  useEffect(() => {
    const fetchRecent = async () => {
      const recentIds = JSON.parse(localStorage.getItem('brickla_recent') || '[]');
      const results: Game[] = [];
      for (const id of recentIds) {
        if (id === 'template') continue;
        try {
          const d = await getDoc(doc(db, 'games', id));
          if (d.exists()) results.push({ id: d.id, ...d.data() } as Game);
        } catch (e) {}
      }
      setRecentGames(results);
    };
    fetchRecent();
  }, []);

  useEffect(() => {
    const fetchFavorites = async () => {
      const user = auth.currentUser;
      if (!user) return;
      try {
        const userDoc = await getDoc(doc(db, 'users', user.uid));
        if (userDoc.exists()) {
          const profile = userDoc.data() as UserProfile;
          const favIds = profile.favorites || [];
          const results: Game[] = [];
          for (const id of favIds) {
            const d = await getDoc(doc(db, 'games', id));
            if (d.exists()) results.push({ id: d.id, ...d.data() } as Game);
          }
          setFavoriteGames(results);
        }
      } catch (e) {}
    };
    fetchFavorites();
  }, []);

  const getOnlineCount = (game: Game): number => {
    return (
      onlineCounts[game.id] ||
      (game.sequentialId ? onlineCounts[String(game.sequentialId)] : 0) ||
      0
    );
  };

  const sortGamesByActivityAndVisits = (list: Game[]) => {
    return [...list].sort((a, b) => {
      const aOnline = getOnlineCount(a);
      const bOnline = getOnlineCount(b);
      const aHas = aOnline > 0 ? 1 : 0;
      const bHas = bOnline > 0 ? 1 : 0;

      if (bHas !== aHas) return bHas - aHas;
      if (aHas && bHas && bOnline !== aOnline) return bOnline - aOnline;
      return (b.visits || 0) - (a.visits || 0);
    });
  };

  const filterBySearch = (list: Game[]) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      g =>
        g.title?.toLowerCase().includes(q) ||
        g.creator?.toLowerCase().includes(q) ||
        g.sequentialId?.toString() === q
    );
  };

  // Top section: Populares (games that have active players or visits, or fallback to all sorted)
  const popularGames = useMemo(() => {
    const sorted = sortGamesByActivityAndVisits(rawGames);
    const activeOrVisited = sorted.filter(g => getOnlineCount(g) > 0 || (g.visits || 0) > 0);
    const base = activeOrVisited.length > 0 ? activeOrVisited : sorted;
    return filterBySearch(base);
  }, [rawGames, onlineCounts, searchQuery]);

  // Todos os mapas (all games)
  const allMapsGames = useMemo(() => {
    return filterBySearch(sortGamesByActivityAndVisits(rawGames));
  }, [rawGames, onlineCounts, searchQuery]);

  const renderGameCard = (game: Game, isExpandedGrid: boolean) => {
    const onlineCount = getOnlineCount(game);
    return (
      <div
        key={game.id}
        onClick={() => navigate(`/m/games/${game.sequentialId || game.id}`)}
        className={`cursor-pointer group ${
          isExpandedGrid ? 'w-full' : 'w-[140px] sm:w-[160px] shrink-0'
        }`}
      >
        <div className="aspect-[4/3] bg-white border border-gray-300 p-1 shadow-xs group-hover:brightness-95 transition-all">
          <img
            src={getGameThumbnail(game.thumbnail, game.sequentialId || game.id)}
            className="w-full h-full object-cover"
            alt={game.title}
            referrerPolicy="no-referrer"
          />
        </div>
        <div className="mt-1.5 px-0.5">
          <h3 className="text-xs font-bold text-gray-800 leading-tight group-hover:underline truncate">
            {filterBadWords(game.title)}
          </h3>
          <p className="text-[10px] text-gray-500 truncate mt-0.5">
            {language === 'pt' ? 'Por' : 'By'}{' '}
            <CreatorName userId={game.creatorId} fallback={game.creator} />
          </p>
          {onlineCount > 0 && (
            <p className="text-[10px] font-bold text-red-600 mt-0.5 leading-tight">
              {onlineCount}{' '}
              {onlineCount === 1
                ? language === 'pt'
                  ? 'pessoa online'
                  : 'person online'
                : language === 'pt'
                  ? 'pessoas online'
                  : 'people online'}
            </p>
          )}
        </div>
      </div>
    );
  };

  const renderShelf = (key: string, title: string, gamesList: Game[]) => {
    if (gamesList.length === 0 && key !== 'popular' && key !== 'all_maps') return null;
    const isExpanded = expandedSection === key;
    const visibleGames = isExpanded ? gamesList : gamesList.slice(0, 10);

    return (
      <div key={key} className="space-y-2.5">
        <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
          <h2 className="text-lg font-extrabold text-gray-800 tracking-tight">
            {title}
          </h2>
          {gamesList.length > 0 && (
            <button
              type="button"
              onClick={() => setExpandedSection(isExpanded ? null : key)}
              className="px-3 py-1 bg-[#e2e2e2] hover:bg-[#d5d5d5] border border-gray-400 text-gray-800 text-xs font-bold rounded shadow-2xs active:translate-y-px cursor-pointer"
            >
              {isExpanded
                ? language === 'pt'
                  ? 'Ver Menos'
                  : 'See Less'
                : language === 'pt'
                  ? 'Ver Tudo'
                  : 'See All'}
            </button>
          )}
        </div>

        {visibleGames.length === 0 ? (
          <div className="py-8 text-center text-xs text-gray-400 italic">
            {t('games.nogames')}
          </div>
        ) : isExpanded ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 pt-1">
            {visibleGames.map(g => renderGameCard(g, true))}
          </div>
        ) : (
          <div className="flex items-start gap-3.5 overflow-x-auto pb-2 pt-0.5">
            {visibleGames.map(g => renderGameCard(g, false))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="w-full max-w-5xl mx-auto px-2 py-2 space-y-6 select-none font-sans bg-white">
      {/* Top Map Search Bar */}
      <div className="bg-[#eeeeee] border border-gray-400 p-2 flex items-center gap-2 shadow-inner">
        <div className="relative flex-1">
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder={language === 'pt' ? 'Pesquisar mapas...' : 'Search maps...'}
            className="w-full bg-white border border-gray-400 pl-2.5 pr-7 py-1 text-xs text-gray-800 outline-none focus:border-blue-500"
          />
          <Search size={13} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
        </div>
        {searchQuery.trim() !== '' && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="px-2.5 py-1 bg-white border border-gray-400 text-gray-700 text-xs font-bold hover:bg-gray-100 cursor-pointer"
          >
            {language === 'pt' ? 'Limpar' : 'Clear'}
          </button>
        )}
      </div>

      {renderShelf(
        'popular',
        language === 'pt' ? 'Populares' : 'Popular',
        popularGames
      )}
      {renderShelf(
        'all_maps',
        language === 'pt' ? 'Todos os mapas' : 'All Maps',
        allMapsGames
      )}
      {recentGames.length > 0 &&
        renderShelf(
          'recent',
          language === 'pt' ? 'Jogados Recentemente' : 'Recently Played',
          filterBySearch(sortGamesByActivityAndVisits(recentGames))
        )}
      {favoriteGames.length > 0 &&
        renderShelf(
          'favorites',
          language === 'pt' ? 'Favoritos' : 'Favorites',
          filterBySearch(sortGamesByActivityAndVisits(favoriteGames))
        )}
    </div>
  );
}
