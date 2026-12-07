import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { collection, doc, getDoc, limit, onSnapshot, query } from 'firebase/firestore';
import { db } from '../firebase';
import { Game, UserProfile } from '../types';
import { AvatarDisplay } from './Avatar2D';
import { CreatorName } from './CreatorName';
import { useLanguage } from '../contexts/LanguageContext';
import { filterBadWords, getGameThumbnail } from '../utils';
import { UserPlus } from 'lucide-react';
import { fetchOnlinePlayerCounts } from '../services/gameServerClient';

interface MobileHomePageProps {
  profile: UserProfile | null;
}

export function MobileHomePage({ profile }: MobileHomePageProps) {
  const { language } = useLanguage();
  const navigate = useNavigate();
  const isPt = language === 'pt';

  const [friendsList, setFriendsList] = useState<UserProfile[]>([]);
  const [recentGames, setRecentGames] = useState<Game[]>([]);
  const [favoriteGames, setFavoriteGames] = useState<Game[]>([]);
  const [popularRaw, setPopularRaw] = useState<Game[]>([]);
  const [onlineCounts, setOnlineCounts] = useState<Record<string, number>>({});

  // Live online counts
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

  // Popular / All games
  useEffect(() => {
    const q = query(collection(db, 'games'), limit(40));
    const unsub = onSnapshot(q, (snapshot) => {
      const list = snapshot.docs
        .map((d) => ({ id: d.id, ...d.data() } as Game))
        .filter((g) => !(g as any).isModerated || g.creatorId === profile?.uid);
      setPopularRaw(list);
    });
    return unsub;
  }, [profile?.uid]);

  // Friends
  useEffect(() => {
    const friendIds = profile?.friends || [];
    if (!friendIds.length) {
      setFriendsList([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const loaded: UserProfile[] = [];
      for (const fid of friendIds.slice(0, 12)) {
        try {
          const snap = await getDoc(doc(db, 'users', fid));
          if (snap.exists()) {
            loaded.push({ uid: snap.id, ...(snap.data() as any) } as UserProfile);
          }
        } catch {}
      }
      if (!cancelled) setFriendsList(loaded);
    })();
    return () => {
      cancelled = true;
    };
  }, [profile?.friends]);

  // Recently played
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let recentIds: string[] = [];
      try {
        recentIds = JSON.parse(localStorage.getItem('brickla_recent') || '[]');
      } catch {}
      const loaded: Game[] = [];
      for (const gid of recentIds.slice(0, 10)) {
        if (!gid || gid === 'template') continue;
        try {
          const snap = await getDoc(doc(db, 'games', gid));
          if (snap.exists()) loaded.push({ id: snap.id, ...(snap.data() as any) } as Game);
        } catch {}
      }
      if (!cancelled) setRecentGames(loaded);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Favorites
  useEffect(() => {
    const favIds = profile?.favorites || [];
    if (!favIds.length) {
      setFavoriteGames([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const loaded: Game[] = [];
      for (const gid of favIds.slice(0, 10)) {
        try {
          const snap = await getDoc(doc(db, 'games', gid));
          if (snap.exists()) loaded.push({ id: snap.id, ...(snap.data() as any) } as Game);
        } catch {}
      }
      if (!cancelled) setFavoriteGames(loaded);
    })();
    return () => {
      cancelled = true;
    };
  }, [profile?.favorites]);

  const getOnlineCount = (game: Game): number => {
    return (
      onlineCounts[game.id] ||
      (game.sequentialId ? onlineCounts[String(game.sequentialId)] : 0) ||
      0
    );
  };

  const popularGames = useMemo(() => {
    return [...popularRaw]
      .sort((a, b) => {
        const ao = getOnlineCount(a);
        const bo = getOnlineCount(b);
        if ((bo > 0 ? 1 : 0) !== (ao > 0 ? 1 : 0)) return (bo > 0 ? 1 : 0) - (ao > 0 ? 1 : 0);
        if (bo !== ao) return bo - ao;
        return (b.visits || 0) - (a.visits || 0);
      })
      .slice(0, 12);
  }, [popularRaw, onlineCounts]);

  const renderGameShelf = (title: string, games: Game[], seeAllTo: string) => (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
        <h2 className="text-lg font-extrabold text-gray-800 tracking-tight">
          {title}
        </h2>
        <button
          type="button"
          onClick={() => navigate(seeAllTo)}
          className="px-3 py-1 bg-[#e2e2e2] hover:bg-[#d5d5d5] border border-gray-400 text-gray-800 text-xs font-bold shadow-2xs active:translate-y-px cursor-pointer"
        >
          {isPt ? 'Ver Tudo' : 'See All'}
        </button>
      </div>
      <div className="flex items-start gap-3.5 overflow-x-auto pb-2 pt-0.5">
        {games.map((g) => {
          const online = getOnlineCount(g);
          return (
            <div
              key={g.id}
              onClick={() => navigate(`/m/games/${g.sequentialId || g.id}`)}
              className="w-[140px] sm:w-[160px] shrink-0 cursor-pointer group"
            >
              <div className="aspect-[4/3] bg-white border border-gray-300 p-1 shadow-xs group-hover:brightness-95 transition-all">
                <img
                  src={getGameThumbnail(g.thumbnail, g.sequentialId || g.id)}
                  alt={g.title}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="mt-1.5 px-0.5">
                <h3 className="text-xs font-bold text-gray-800 leading-tight group-hover:underline truncate">
                  {filterBadWords(g.title)}
                </h3>
                <p className="text-[10px] text-gray-500 truncate mt-0.5">
                  {isPt ? 'Por' : 'By'} <CreatorName userId={g.creatorId} fallback={g.creator} />
                </p>
                {online > 0 ? (
                  <p className="text-[10px] font-bold text-red-600 mt-0.5 leading-tight">
                    {online}{' '}
                    {online === 1
                      ? isPt
                        ? 'pessoa online'
                        : 'person online'
                      : isPt
                        ? 'pessoas online'
                        : 'people online'}
                  </p>
                ) : (
                  <p className="text-[10px] text-gray-400 mt-0.5 leading-tight">
                    {g.visits || 0} {isPt ? 'visitas' : 'visits'}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="w-full max-w-5xl mx-auto px-2 py-2 space-y-6 select-none font-sans bg-white">
      {/* Greeting Banner */}
      {profile ? (
        <div className="bg-[#eeeeee] border border-gray-400 px-3 py-2 shadow-inner">
          <h2 className="text-base font-extrabold text-gray-800 tracking-tight truncate">
            {isPt ? `Olá, ${profile.displayName}!` : `Hello, ${profile.displayName}!`}
          </h2>
        </div>
      ) : (
        <div className="w-full bg-[#eeeeee] border border-gray-400 p-3 flex items-center justify-between gap-3 shadow-inner">
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold text-gray-800">
              {isPt ? 'Bem-vindo ao Brickla!' : 'Welcome to Brickla!'}
            </h2>
            <p className="text-[11px] text-gray-600">
              {isPt ? 'Entre para salvar seus jogos e amigos.' : 'Log in to save friends and favorites.'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Link
              to="/m/login"
              className="px-3 py-1 bg-[#1976d2] hover:bg-[#1565c0] border border-[#0d47a1] text-white text-xs font-bold shadow-2xs"
            >
              {isPt ? 'Entrar' : 'Log In'}
            </Link>
            <Link
              to="/m/signup"
              className="px-3 py-1 bg-[#00a859] hover:bg-[#008f4c] border border-[#006b38] text-white text-xs font-bold shadow-2xs"
            >
              {isPt ? 'Criar' : 'Sign Up'}
            </Link>
          </div>
        </div>
      )}

      {/* My Friends Section */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between border-b border-gray-200 pb-1.5">
          <h2 className="text-lg font-extrabold text-gray-800 tracking-tight">
            {isPt
              ? `Meus Amigos (${profile?.friends?.length || 0})`
              : `My Friends (${profile?.friends?.length || 0})`}
          </h2>
          <button
            type="button"
            onClick={() => navigate('/m/people')}
            className="px-3 py-1 bg-[#e2e2e2] hover:bg-[#d5d5d5] border border-gray-400 text-gray-800 text-xs font-bold shadow-2xs active:translate-y-px cursor-pointer"
          >
            {isPt ? 'Ver Tudo' : 'See All'}
          </button>
        </div>

        {friendsList.length > 0 ? (
          <div className="flex items-start gap-3.5 overflow-x-auto pb-2 pt-0.5">
            {friendsList.map((f) => (
              <div
                key={f.uid}
                onClick={() => navigate(`/m/user/${f.sequentialId || f.uid}`)}
                className="w-[88px] shrink-0 cursor-pointer group"
              >
                <div className="w-[88px] h-[88px] bg-white border border-gray-300 p-1 shadow-xs group-hover:brightness-95 transition-all flex items-center justify-center overflow-hidden">
                  <AvatarDisplay avatar={f.avatar} userId={f.uid} size="full" />
                </div>
                <span className="mt-1.5 px-0.5 block text-xs font-bold text-gray-800 leading-tight group-hover:underline truncate text-center">
                  {f.displayName}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div
            onClick={() => navigate('/m/people')}
            className="py-4 bg-[#f5f5f5] border border-gray-300 flex items-center justify-center gap-2 text-xs font-bold text-gray-700 cursor-pointer hover:bg-[#eeeeee]"
          >
            <UserPlus size={15} className="text-gray-700" />
            <span>
              {isPt ? 'Encontrar amigos no Brickla' : 'Find friends on Brickla'}
            </span>
          </div>
        )}
      </section>

      {/* Recently Played */}
      {recentGames.length > 0 &&
        renderGameShelf(
          isPt ? 'Jogados Recentemente' : 'Recently Played',
          recentGames,
          '/m/games'
        )}

      {/* Favorites */}
      {favoriteGames.length > 0 &&
        renderGameShelf(
          isPt ? 'Meus Favoritos' : 'My Favorites',
          favoriteGames,
          '/m/games'
        )}

      {/* Popular Games (always visible so Home is never empty) */}
      {popularGames.length > 0 &&
        renderGameShelf(
          isPt ? 'Populares' : 'Popular',
          popularGames,
          '/m/games'
        )}
    </div>
  );
}
