import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Game, GameServer, UserProfile, DEFAULT_GUEST_AVATAR } from '../types';
import { AvatarDisplay } from './Avatar2D';
import { useLanguage } from '../contexts/LanguageContext';
import { isRunningInPwa } from '../hooks/usePWAInstall';
import { fetchActiveGameServers } from '../services/gameServerClient';

export function MultiplayerServerList({
  game,
  profile: _profile,
  onPlayClick: _onPlayClick
}: {
  game: Game;
  profile?: UserProfile | null;
  onPlayClick?: () => void;
}) {
  const { language } = useLanguage();
  const navigate = useNavigate();
  const [servers, setServers] = useState<GameServer[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchServers = useCallback(async () => {
    if (!game?.id) return;
    setLoading(true);
    try {
      const list = await fetchActiveGameServers(game.id);
      setServers(list.filter(s => (s.currentPlayers ?? 0) > 0));
    } catch (err) {
      console.error("Error fetching game servers:", err);
    } finally {
      setLoading(false);
    }
  }, [game?.id]);

  useEffect(() => {
    if (!game?.id) return;
    let active = true;
    const poll = async () => {
      const list = await fetchActiveGameServers(game.id);
      if (!active) return;
      setServers(list.filter(s => (s.currentPlayers ?? 0) > 0));
      setLoading(false);
    };
    poll();
    const timer = setInterval(poll, 6000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [game?.id]);

  if (!game || game.maxPlayers === 1) {
    return null; // Single player games do not show multiplayer server list
  }

  const handleJoinServer = (server: GameServer) => {
    try {
      localStorage.setItem(
        "brickla_loading_game",
        JSON.stringify({
          id: game.id,
          sequentialId: game.sequentialId,
          title: game.title,
          creator: game.creator,
          creatorId: game.creatorId,
        }),
      );
    } catch (e) {}
    const isMobileRoute = window.location.pathname.startsWith("/m/");
    const prefix = isMobileRoute ? "/m" : "";
    const playUrl = `${prefix}/play/${game.sequentialId || game.id}?mode=play&serverId=${server.id}${isMobileRoute ? "&mobile=1" : ""}`;
    if (isMobileRoute || isRunningInPwa()) {
      navigate(playUrl);
      return;
    }
    const windowFeatures = "width=1280,height=720,resizable=yes,scrollbars=no,status=no,toolbar=no,menubar=no,location=no";
    const winName = `brickla_game_${game.sequentialId || game.id}`;
    const newWin = window.open(playUrl, winName, windowFeatures);
    if (!newWin || newWin.closed || typeof newWin.closed === "undefined") {
      const tabWin = window.open(playUrl, "_blank");
      if (!tabWin || tabWin.closed || typeof tabWin.closed === "undefined") {
        navigate(playUrl);
      }
    } else {
      newWin.focus();
    }
  };

  return (
    <div className="space-y-1 relative pt-4 font-sans select-none">
      {/* Slanted Header Banner using the exact dark header style */}
      <div 
        className="bg-[#333333] text-white px-4 py-2 text-xs font-bold uppercase tracking-wider relative flex justify-between items-center"
        style={{ clipPath: 'polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}
      >
        <span>{language === 'pt' ? 'Servidores Multiplayer!' : 'Multiplayer Games!'}</span>
      </div>

      {/* Main Container Container styled in light grey */}
      <div className="bg-[#eeeeee] border-b border-l border-r border-[#666666]/30 p-4 rounded-b-sm space-y-4">
        {loading ? (
          <div className="text-xs text-gray-500 font-bold py-4 text-center">
            {language === 'pt' ? 'Buscando servidores ativos...' : 'Searching for active servers...'}
          </div>
        ) : servers.length === 0 ? (
          <div className="text-xs text-gray-600 font-semibold py-4 px-2 space-y-2">
            <p>{language === 'pt' ? 'Nenhum servidor ativo no momento.' : 'No active servers at the moment.'}</p>
            <p className="text-[11px] text-gray-500">
              {language === 'pt' ? 'Clique no botão PLAY acima para criar o primeiro servidor!' : 'Click the PLAY button above to create the first server!'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {servers.map((server) => {
              const currentCount = server.currentPlayers || (server.players ? server.players.length : 1);
              const maxCount = server.maxPlayers || game.maxPlayers || 6;
              const isFull = currentCount >= maxCount;

              return (
                <div 
                  key={server.id} 
                  className="flex flex-col sm:flex-row sm:items-center justify-between bg-white border border-gray-300 p-3 rounded-sm shadow-xs gap-3"
                >
                  {/* Left: Player Count Text */}
                  <div className="w-44 text-xs font-bold text-gray-800 shrink-0">
                    {currentCount} {language === 'pt' ? 'jogador(es) de' : 'player(s) of'} {maxCount} max
                  </div>

                  {/* Middle: Clean Avatars of players in room */}
                  <div className="flex-1 flex flex-wrap gap-2 items-center min-h-[40px]">
                    {server.players && server.players.length > 0 ? (
                      server.players.map((p, idx) => (
                        <div 
                          key={p.uid ? `${p.uid}_${idx}` : `player_${idx}`} 
                          title={p.displayName}
                          className="w-10 h-10 bg-white border border-gray-300 rounded p-0.5 shadow-xs flex items-center justify-center shrink-0 overflow-hidden"
                        >
                          <AvatarDisplay 
                            userId={p.uid}
                            avatar={p.avatar || DEFAULT_GUEST_AVATAR} 
                            size="sm" 
                          />
                        </div>
                      ))
                    ) : (
                      <div className="w-10 h-10 bg-white border border-gray-300 rounded p-0.5 shadow-xs flex items-center justify-center shrink-0 overflow-hidden">
                        <AvatarDisplay 
                          avatar={DEFAULT_GUEST_AVATAR} 
                          size="sm" 
                        />
                      </div>
                    )}
                  </div>

                  {/* Right: Join Button */}
                  <div className="shrink-0 flex items-center">
                    <button
                      onClick={() => handleJoinServer(server)}
                      disabled={isFull}
                      className={`px-6 py-1.5 font-black text-xs uppercase shadow-sm cursor-pointer border transition-all ${
                        isFull 
                          ? 'bg-gray-200 text-gray-400 border-gray-300 cursor-not-allowed'
                          : 'bg-[#28b43f] hover:bg-[#229c36] text-white border-green-700 active:scale-95'
                      }`}
                    >
                      {isFull ? (language === 'pt' ? 'Lotado' : 'Full') : (language === 'pt' ? 'Entrar' : 'Join')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Bottom Left: Refresh Button */}
        <div className="pt-2">
          <button
            onClick={fetchServers}
            className="px-4 py-1 bg-white hover:bg-gray-100 active:bg-gray-200 border border-gray-400 font-bold text-xs text-gray-800 shadow-xs cursor-pointer"
          >
            {language === 'pt' ? 'Atualizar' : 'Refresh'}
          </button>
        </div>
      </div>
    </div>
  );
}
