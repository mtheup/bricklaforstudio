import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  Download,
  Gamepad2,
  Hammer,
  Home,
  LayoutGrid,
  LogIn,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  Search,
  Settings,
  ShoppingBag,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { User, signOut } from 'firebase/auth';
import { auth } from '../firebase';
import { UserProfile } from '../types';
import appConfig from '../config/appConfig';
import { useLanguage } from '../contexts/LanguageContext';

function formatPartsCompact(amount: number): string {
  if (amount >= 1000000) return `${(amount / 1000000).toFixed(1)}M`;
  if (amount >= 1000) return `${(amount / 1000).toFixed(1)}K`;
  return String(amount);
}

function getMobileTitle(pathname: string, language: string): string {
  const isPt = language === 'pt';
  if (pathname === '/m/home' || pathname === '/m' || pathname === '/m/default' || pathname === '/') {
    return isPt ? 'Início' : 'Home';
  }
  if (pathname.startsWith('/m/games/') || pathname.startsWith('/games/')) {
    return isPt ? 'Detalhes do Jogo' : 'Game Details';
  }
  if (pathname.startsWith('/m/games') || pathname === '/games') {
    return isPt ? 'Jogos' : 'Games';
  }
  if (pathname.startsWith('/m/catalog') || pathname.startsWith('/catalog')) {
    return isPt ? 'Catálogo' : 'Catalog';
  }
  if (pathname.startsWith('/m/avatar') || pathname === '/avatar') {
    return 'Avatar';
  }
  if (pathname.startsWith('/m/forum') || pathname.startsWith('/m/forun') || pathname.startsWith('/forum')) {
    return isPt ? 'Fórum' : 'Forum';
  }
  if (pathname.startsWith('/m/people') || pathname === '/people') {
    return isPt ? 'Pessoas' : 'People';
  }
  if (pathname.startsWith('/m/user') || pathname.startsWith('/user')) {
    return isPt ? 'Perfil' : 'Profile';
  }
  if (pathname === '/settings' || pathname === '/m/settings') {
    return isPt ? 'Configurações' : 'Settings';
  }
  if (pathname === '/create' || pathname === '/m/create') {
    return isPt ? 'Criar' : 'Build';
  }
  if (pathname === '/login' || pathname === '/m/login') {
    return isPt ? 'Entrar' : 'Log In';
  }
  if (pathname === '/signup' || pathname === '/m/signup') {
    return isPt ? 'Cadastrar' : 'Sign Up';
  }
  return isPt ? 'Início' : 'Home';
}

interface MobileAppShellProps {
  user: User | null;
  profile: UserProfile | null;
  isInstalled: boolean;
  onOpenInstallPrompt: () => void;
  children: React.ReactNode;
}

export function MobileAppShell({
  user,
  profile,
  isInstalled,
  onOpenInstallPrompt,
  children,
}: MobileAppShellProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { language, setLanguage } = useLanguage();
  const [moreOpen, setMoreOpen] = useState(false);
  const isPt = language === 'pt';
  const title = getMobileTitle(location.pathname, language);

  const isHomeActive =
    location.pathname === '/' ||
    location.pathname === '/default' ||
    location.pathname === '/m' ||
    location.pathname === '/m/home' ||
    location.pathname === '/m/default';
  const isGamesActive =
    location.pathname.startsWith('/m/games') || location.pathname.startsWith('/games');
  const isCatalogActive =
    location.pathname.startsWith('/m/catalog') || location.pathname.startsWith('/catalog');
  const isAvatarActive =
    location.pathname.startsWith('/m/avatar') || location.pathname === '/avatar';

  return (
    <div className="min-h-screen bg-[#f5f6f8] flex flex-col font-sans">
      {/* Classic Mobile App Top Blue Navigation Bar */}
      <header
        className="sticky top-0 z-40 bg-[#1976d2] text-white shadow-sm select-none"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <div className="h-12 px-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="p-1.5 rounded hover:bg-white/15 active:bg-white/25 cursor-pointer"
              aria-label={isPt ? 'Voltar' : 'Back'}
            >
              <ChevronLeft size={22} />
            </button>
            <button
              type="button"
              onClick={() => navigate(1)}
              className="p-1.5 rounded hover:bg-white/15 active:bg-white/25 cursor-pointer"
              aria-label={isPt ? 'Avançar' : 'Forward'}
            >
              <ChevronRight size={22} />
            </button>
          </div>

          <h1 className="text-base font-bold tracking-tight truncate text-center flex-1">
            {title}
          </h1>

          <div className="flex items-center gap-1.5 shrink-0">
            {user && profile ? (
              <div className="flex items-center gap-1 bg-black/20 px-2 py-0.5 rounded text-xs font-extrabold">
                <span className="text-[#4ade80]">P$</span>
                <span>{formatPartsCompact(profile.parts || 0)}</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/m/login')}
                className="px-2.5 py-1 bg-white/15 hover:bg-white/25 rounded text-xs font-bold cursor-pointer"
              >
                {isPt ? 'Entrar' : 'Login'}
              </button>
            )}
            {!isInstalled && (
              <button
                type="button"
                onClick={onOpenInstallPrompt}
                className="p-1.5 rounded bg-white/15 hover:bg-white/25 cursor-pointer"
                title={isPt ? 'Baixar App Brickla' : 'Get Brickla App'}
                aria-label={isPt ? 'Baixar App Brickla' : 'Get Brickla App'}
              >
                <Download size={17} />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Scrollable Content */}
      <div className="flex-1 w-full pb-20">{children}</div>

      {/* More Drawer / Sheet */}
      {moreOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-end justify-center"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white rounded-t-2xl shadow-2xl border-t border-gray-300 p-4 space-y-3 font-sans"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-200 pb-2">
              <div className="flex items-center gap-2">
                <span className="font-black text-sm text-gray-900">
                  {profile?.displayName || 'Brickla Mobile'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="p-1 text-gray-500 hover:text-gray-800 cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  navigate(user ? `/m/user/${user.uid}` : '/m/people');
                }}
                className="flex flex-col items-center gap-1.5 p-3 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 cursor-pointer"
              >
                <UserIcon size={20} className="text-[#1976d2]" />
                <span>{isPt ? 'Perfil' : 'Profile'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  navigate('/m/people');
                }}
                className="flex flex-col items-center gap-1.5 p-3 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 cursor-pointer"
              >
                <Users size={20} className="text-[#1976d2]" />
                <span>{isPt ? 'Pessoas' : 'People'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  navigate('/m/forum');
                }}
                className="flex flex-col items-center gap-1.5 p-3 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 cursor-pointer"
              >
                <MessageSquare size={20} className="text-[#1976d2]" />
                <span>{isPt ? 'Fórum' : 'Forum'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  navigate('/m/create');
                }}
                className="flex flex-col items-center gap-1.5 p-3 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 cursor-pointer"
              >
                <Hammer size={20} className="text-[#cc0000]" />
                <span>{isPt ? 'Criar' : 'Build'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  navigate('/m/settings');
                }}
                className="flex flex-col items-center gap-1.5 p-3 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 cursor-pointer"
              >
                <Settings size={20} className="text-gray-700" />
                <span>{isPt ? 'Config.' : 'Settings'}</span>
              </button>

              <button
                type="button"
                onClick={() => setLanguage(isPt ? 'en' : 'pt')}
                className="flex flex-col items-center gap-1.5 p-3 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 cursor-pointer"
              >
                <Compass size={20} className="text-emerald-600" />
                <span>{isPt ? 'PT -> EN' : 'EN -> PT'}</span>
              </button>
            </div>

            {!isInstalled && (
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenInstallPrompt();
                }}
                className="w-full py-2.5 bg-[#00a859] hover:bg-[#00944e] text-white font-bold text-xs rounded-lg flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download size={16} />
                <span>{isPt ? 'Instalar App Brickla (PWA)' : 'Install Brickla App (PWA)'}</span>
              </button>
            )}

            {user ? (
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  signOut(auth);
                  navigate('/m/home');
                }}
                className="w-full py-2 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-xs rounded-lg flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut size={15} />
                <span>{isPt ? 'Sair da Conta' : 'Log Out'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  navigate('/m/login');
                }}
                className="w-full py-2 bg-[#1976d2] hover:bg-[#1565c0] text-white font-bold text-xs rounded-lg flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogIn size={15} />
                <span>{isPt ? 'Entrar / Cadastrar' : 'Log In / Sign Up'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Fixed Bottom Tab Bar */}
      <nav
        className="fixed bottom-0 inset-x-0 z-40 bg-[#f1f2f4] border-t border-gray-300 shadow-[0_-2px_8px_rgba(0,0,0,0.06)] select-none"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        aria-label="Mobile Navigation"
      >
        <div className="max-w-xl mx-auto grid grid-cols-5 h-14">
          <Link
            to="/m/home"
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
              isHomeActive ? 'text-[#1976d2]' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Home size={20} strokeWidth={isHomeActive ? 2.4 : 1.9} />
            <span>{isPt ? 'Início' : 'Home'}</span>
          </Link>

          <Link
            to="/m/games"
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
              isGamesActive ? 'text-[#1976d2]' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Gamepad2 size={20} strokeWidth={isGamesActive ? 2.4 : 1.9} />
            <span>{isPt ? 'Jogos' : 'Games'}</span>
          </Link>

          <Link
            to="/m/catalog"
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
              isCatalogActive ? 'text-[#1976d2]' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <ShoppingBag size={20} strokeWidth={isCatalogActive ? 2.4 : 1.9} />
            <span>{isPt ? 'Catálogo' : 'Catalog'}</span>
          </Link>

          <Link
            to="/m/avatar"
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
              isAvatarActive ? 'text-[#1976d2]' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <UserIcon size={20} strokeWidth={isAvatarActive ? 2.4 : 1.9} />
            <span>Avatar</span>
          </Link>

          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors cursor-pointer ${
              moreOpen ? 'text-[#1976d2]' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <MoreHorizontal size={20} />
            <span>{isPt ? 'Mais' : 'More'}</span>
          </button>
        </div>
      </nav>
    </div>
  );
}

interface DesktopAppShellProps {
  user: User | null;
  profile: UserProfile | null;
  isInstalled: boolean;
  onOpenInstallPrompt: () => void;
  onExitAppShell?: () => void;
  children: React.ReactNode;
}

export function DesktopAppShell({
  user,
  profile,
  isInstalled,
  onOpenInstallPrompt,
  onExitAppShell,
  children,
}: DesktopAppShellProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { language } = useLanguage();
  const [searchText, setSearchText] = useState('');
  const isPt = language === 'pt';

  const navItems = [
    {
      key: 'home',
      label: isPt ? 'Início' : 'Home',
      to: user ? '/default' : '/',
      icon: Home,
      active: location.pathname === '/' || location.pathname === '/default',
    },
    {
      key: 'games',
      label: isPt ? 'Jogos' : 'Games',
      to: '/games',
      icon: Gamepad2,
      active: location.pathname.startsWith('/games'),
    },
    {
      key: 'people',
      label: isPt ? 'Amigos' : 'Friends',
      to: '/people',
      icon: Users,
      active: location.pathname === '/people',
    },
    {
      key: 'catalog',
      label: isPt ? 'Catálogo' : 'Catalog',
      to: '/catalog',
      icon: ShoppingBag,
      active: location.pathname.startsWith('/catalog'),
    },
    {
      key: 'profile',
      label: isPt ? 'Perfil' : 'Profile',
      to: user ? `/user/${user.uid}` : '/login',
      icon: UserIcon,
      active: location.pathname.startsWith('/user'),
    },
    {
      key: 'avatar',
      label: 'Avatar',
      to: '/avatar',
      icon: LayoutGrid,
      active: location.pathname === '/avatar',
    },
    {
      key: 'create',
      label: isPt ? 'Criar' : 'Build',
      to: '/create',
      icon: Hammer,
      active: location.pathname === '/create',
    },
    {
      key: 'forum',
      label: isPt ? 'Fórum' : 'Forum',
      to: '/forum',
      icon: MessageSquare,
      active: location.pathname.startsWith('/forum'),
    },
  ];

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchText.trim();
    if (!q) {
      navigate('/games');
      return;
    }
    navigate(`/games?q=${encodeURIComponent(q)}`);
  };

  return (
    <div className="min-h-screen bg-[#f4f5f7] flex font-sans">
      {/* Classic Dark Left Vertical Navigation Rail */}
      <aside className="w-[78px] shrink-0 bg-[#2b2b2b] text-gray-300 flex flex-col items-center py-1 border-r border-black/30 select-none sticky top-0 h-screen overflow-y-auto">
        <div className="w-full flex-1 flex flex-col">
          {navItems.map((item) => {
            const IconComp = item.icon;
            return (
              <Link
                key={item.key}
                to={item.to}
                className={`w-full py-2.5 px-1 flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition-colors border-l-[3px] ${
                  item.active
                    ? 'bg-[#464646] text-white border-[#00b06f]'
                    : 'border-transparent text-gray-300 hover:bg-[#383838] hover:text-white'
                }`}
              >
                <IconComp size={20} strokeWidth={item.active ? 2.3 : 1.8} />
                <span className="leading-tight text-center truncate max-w-[70px]">{item.label}</span>
              </Link>
            );
          })}
        </div>

        <div className="w-full pt-2 border-t border-white/10 flex flex-col items-center gap-1">
          <Link
            to="/settings"
            className={`w-full py-2 px-1 flex flex-col items-center gap-0.5 text-[10px] font-bold border-l-[3px] ${
              location.pathname === '/settings'
                ? 'bg-[#464646] text-white border-[#00b06f]'
                : 'border-transparent text-gray-300 hover:bg-[#383838] hover:text-white'
            }`}
          >
            <Settings size={18} />
            <span>{isPt ? 'Config.' : 'Settings'}</span>
          </Link>
          {user && (
            <button
              type="button"
              onClick={() => {
                signOut(auth);
                navigate('/');
              }}
              className="w-full py-2 px-1 flex flex-col items-center gap-0.5 text-[10px] font-bold text-gray-400 hover:text-red-300 hover:bg-[#383838] cursor-pointer"
            >
              <LogOut size={17} />
              <span>{isPt ? 'Sair' : 'Log Out'}</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area with Classic Top App Bar */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-12 bg-[#00a859] text-white px-4 flex items-center justify-between gap-4 shadow-sm select-none">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="p-1 rounded hover:bg-black/15 cursor-pointer"
              aria-label={isPt ? 'Voltar' : 'Back'}
            >
              <ChevronLeft size={19} />
            </button>
            <img
              src={appConfig.assets.logoWithText}
              alt="Brickla"
              className="h-7 object-contain drop-shadow-xs"
            />
          </div>

          <form onSubmit={handleSearchSubmit} className="flex-1 max-w-md relative">
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={isPt ? 'Pesquisar jogos no Brickla...' : 'Search games on Brickla...'}
              className="w-full bg-white/95 text-gray-900 placeholder:text-gray-500 rounded px-3 py-1 pr-8 text-xs font-semibold outline-none focus:ring-2 focus:ring-white"
            />
            <button
              type="submit"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-600 hover:text-black cursor-pointer"
              aria-label={isPt ? 'Pesquisar' : 'Search'}
            >
              <Search size={14} />
            </button>
          </form>

          <div className="flex items-center gap-3 text-xs font-bold shrink-0">
            {user && profile ? (
              <>
                <div className="bg-black/20 px-2.5 py-1 rounded flex items-center gap-1.5">
                  <span className="text-[#86efac] font-black italic">P$</span>
                  <span>{formatPartsCompact(profile.parts || 0)}</span>
                </div>
                <Link to={`/user/${user.uid}`} className="hover:underline max-w-[130px] truncate">
                  {profile.displayName || user.displayName}
                </Link>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Link to="/signup" className="hover:underline">
                  {isPt ? 'Cadastrar' : 'Sign Up'}
                </Link>
                <Link
                  to="/login"
                  className="bg-white text-[#008245] px-3 py-1 rounded font-extrabold hover:bg-gray-100"
                >
                  {isPt ? 'Entrar' : 'Log In'}
                </Link>
              </div>
            )}

            {!isInstalled && (
              <button
                type="button"
                onClick={onOpenInstallPrompt}
                className="bg-black/20 hover:bg-black/30 px-2.5 py-1 rounded flex items-center gap-1 cursor-pointer"
                title={isPt ? 'Instalar App Desktop' : 'Install Desktop App'}
              >
                <Download size={14} />
                <span className="hidden lg:inline">{isPt ? 'Instalar' : 'Install'}</span>
              </button>
            )}

            {!isInstalled && onExitAppShell && (
              <button
                type="button"
                onClick={onExitAppShell}
                className="bg-black/20 hover:bg-black/30 px-2 py-1 rounded text-[11px] cursor-pointer"
                title={isPt ? 'Voltar ao visual web clássico' : 'Switch to classic web layout'}
              >
                {isPt ? 'Modo Web' : 'Web View'}
              </button>
            )}
          </div>
        </header>

        <div className="flex-1 w-full">{children}</div>
      </div>
    </div>
  );
}
